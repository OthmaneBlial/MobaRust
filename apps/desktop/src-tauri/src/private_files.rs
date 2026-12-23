//! Private copies of server files: for an editor on this computer, and for
//! dragging files into another program.

use std::collections::HashMap;
use std::ffi::OsString;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, State};

const MARK: &str = "synced";
/// Two equal looks in a row, so a half-written file is never taken as saved.
const LOOK: Duration = Duration::from_secs(1);

type Look = Option<(u64, std::time::SystemTime)>;

#[derive(Clone)]
pub(crate) struct PrivateFiles {
    base: PathBuf,
    /// The folders of this run, with the copies an editor has open.
    open: Arc<Mutex<HashMap<PathBuf, Option<PathBuf>>>>,
}

impl PrivateFiles {
    pub(crate) fn new(data_dir: &Path) -> Self {
        Self {
            base: data_dir.join("open-files"),
            open: Arc::default(),
        }
    }

    fn folders(&self) -> std::sync::MutexGuard<'_, HashMap<PathBuf, Option<PathBuf>>> {
        self.open.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn create(&self) -> std::io::Result<PathBuf> {
        private_folder(&self.base)?;
        let folder = self.base.join(uuid::Uuid::new_v4().to_string());
        private_folder(&folder)?;
        self.folders().insert(folder.clone(), None);
        Ok(folder)
    }

    /// The private folder that holds this path. The interface can name nothing else.
    fn folder_of(&self, path: &Path) -> Option<PathBuf> {
        let mut parts = path.strip_prefix(&self.base).ok()?.components();
        let Component::Normal(first) = parts.next()? else {
            return None;
        };
        if parts.any(|part| !matches!(part, Component::Normal(_))) {
            return None;
        }
        let folder = self.base.join(first);
        self.folders().contains_key(&folder).then_some(folder)
    }

    fn remove(&self, folder: &Path) {
        self.folders().remove(folder);
        remove_folder(folder);
    }

    /// Leaves only copies with changes that never reached the server.
    pub(crate) fn clean(&self) {
        let folders: Vec<_> = self.folders().drain().collect();
        for (folder, file) in folders {
            if !file.is_some_and(|file| has_changes(&folder, &file)) {
                remove_folder(&folder);
            }
        }
        // Only works when nothing is left in it.
        let _ = std::fs::remove_dir(&self.base);
    }

    /// Changed copies of an earlier run. What needs no keeping goes away.
    fn left_behind(&self) -> Vec<PathBuf> {
        let mut found = Vec::new();
        let Ok(entries) = std::fs::read_dir(&self.base) else {
            return found;
        };
        for folder in entries.flatten().map(|entry| entry.path()) {
            if self.folders().contains_key(&folder) || !folder.is_dir() {
                continue;
            }
            let changed = mark_of(&folder).is_file().then(|| {
                std::fs::read_dir(&folder)
                    .into_iter()
                    .flatten()
                    .flatten()
                    .map(|entry| entry.path())
                    .find(|file| file.is_file() && has_changes(&folder, file))
            });
            match changed.flatten() {
                Some(file) => found.push(file),
                // Another window of MobaRust may use a fresh one.
                None if is_old(&folder) => remove_folder(&folder),
                None => {}
            }
        }
        found
    }
}

fn private_folder(path: &Path) -> std::io::Result<()> {
    let mut builder = std::fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(path)
}

/// Beside the folder, so an editor that shows the folder does not show it.
fn mark_of(folder: &Path) -> PathBuf {
    folder.with_extension(MARK)
}

fn remove_folder(folder: &Path) {
    let _ = std::fs::remove_dir_all(folder);
    let _ = std::fs::remove_file(mark_of(folder));
}

fn is_old(folder: &Path) -> bool {
    folder
        .metadata()
        .and_then(|facts| facts.modified())
        .ok()
        .and_then(|time| time.elapsed().ok())
        .is_some_and(|age| age > Duration::from_secs(24 * 60 * 60))
}

fn hash(path: &Path) -> std::io::Result<String> {
    let mut hasher = Sha256::new();
    let mut file = std::fs::File::open(path)?;
    let mut buffer = vec![0; 64 * 1024];
    loop {
        match file.read(&mut buffer)? {
            0 => break,
            read => hasher.update(&buffer[..read]),
        }
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

/// In doubt the copy counts as changed, so nothing is lost.
fn has_changes(folder: &Path, file: &Path) -> bool {
    let Ok(synced) = std::fs::read_to_string(mark_of(folder)) else {
        return true;
    };
    match hash(file) {
        Ok(now) => now != synced,
        Err(error) => error.kind() != std::io::ErrorKind::NotFound,
    }
}

fn look(path: &Path) -> Look {
    let facts = path.metadata().ok()?;
    Some((facts.len(), facts.modified().ok()?))
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct EditorSaved {
    path: String,
    hash: String,
}

async fn watch(app: AppHandle, files: PrivateFiles, folder: PathBuf, path: PathBuf) {
    let mut seen = look(&path);
    let mut reported = String::new();
    let mut settling = false;
    loop {
        tokio::time::sleep(LOOK).await;
        if !files.folders().contains_key(&folder) {
            return;
        }
        let now = look(&path);
        if now != seen {
            seen = now;
            settling = true;
            continue;
        }
        if !std::mem::take(&mut settling) || now.is_none() {
            continue;
        }
        let file = path.clone();
        let Ok(Ok(hash)) = tokio::task::spawn_blocking(move || hash(&file)).await else {
            continue;
        };
        let synced = std::fs::read_to_string(mark_of(&folder)).unwrap_or_default();
        // Saving without a change is no news.
        if hash == synced || hash == reported {
            continue;
        }
        reported.clone_from(&hash);
        let Some(path) = path.to_str().map(str::to_owned) else {
            return;
        };
        let _ = app.emit("editor://saved", EditorSaved { path, hash });
    }
}

/// An editor that opens text, when the user chose none.
#[cfg(target_os = "macos")]
fn usual_editor() -> Option<Vec<OsString>> {
    // The text editor of the system. Never the program for the kind of file,
    // because that could run a script from a server.
    Some(vec!["/usr/bin/open".into(), "-t".into()])
}

#[cfg(windows)]
fn usual_editor() -> Option<Vec<OsString>> {
    Some(vec!["notepad.exe".into()])
}

#[cfg(not(any(target_os = "macos", windows)))]
fn usual_editor() -> Option<Vec<OsString>> {
    const EDITORS: [&str; 10] = [
        "gnome-text-editor",
        "gedit",
        "kate",
        "kwrite",
        "mousepad",
        "xed",
        "pluma",
        "featherpad",
        "geany",
        "code",
    ];
    let folders: Vec<PathBuf> = std::env::split_paths(&std::env::var_os("PATH")?).collect();
    EDITORS
        .iter()
        .flat_map(|name| folders.iter().map(move |folder| folder.join(name)))
        .find(|path| path.is_file())
        .map(|path| vec![path.into()])
}

/// The program and its arguments. A chosen program may have spaces in its path.
fn editor_words(chosen: Option<&str>) -> Result<Vec<OsString>, String> {
    let Some(chosen) = chosen.map(str::trim).filter(|text| !text.is_empty()) else {
        return usual_editor()
            .ok_or_else(|| "Choose your editor in Settings, under Files, first.".into());
    };
    let path = Path::new(chosen);
    #[cfg(target_os = "macos")]
    if path.extension().is_some_and(|extension| extension == "app") && path.is_dir() {
        return Ok(vec!["/usr/bin/open".into(), "-a".into(), chosen.into()]);
    }
    if path.is_file() {
        return Ok(vec![chosen.into()]);
    }
    let words = mobarust_core::split_simple_command(chosen)
        .filter(|words| !words.is_empty())
        .ok_or("The editor in the settings cannot be started. Choose the program again.")?;
    Ok(words.into_iter().map(OsString::from).collect())
}

/// A new empty folder that only this user can read.
#[tauri::command]
pub(crate) fn private_folder_create(files: State<'_, PrivateFiles>) -> Result<String, String> {
    let folder = files
        .create()
        .map_err(|error| format!("A private folder could not be created: {error}"))?;
    folder
        .to_str()
        .map(str::to_owned)
        .ok_or_else(|| "The data folder of MobaRust has a name that cannot be used.".into())
}

#[tauri::command]
pub(crate) fn private_folder_remove(files: State<'_, PrivateFiles>, path: String) {
    if let Some(folder) = files.folder_of(Path::new(&path)) {
        files.remove(&folder);
    }
}

/// Opens a finished private copy in an editor and reports each save.
#[tauri::command]
pub(crate) async fn editor_open(
    app: AppHandle,
    files: State<'_, PrivateFiles>,
    path: String,
    editor: Option<String>,
) -> Result<(), String> {
    let file = PathBuf::from(&path);
    let folder = files
        .folder_of(&file)
        .filter(|folder| folder != &file && file.is_file())
        .ok_or("Only a private copy can be opened in an editor.")?;
    let words = editor_words(editor.as_deref())?;
    if !mark_of(&folder).exists() {
        let synced = hash(&file).map_err(|error| error.to_string())?;
        std::fs::write(mark_of(&folder), synced).map_err(|error| error.to_string())?;
        files.folders().insert(folder.clone(), Some(file.clone()));
        tauri::async_runtime::spawn(watch(
            app,
            files.inner().clone(),
            folder.clone(),
            file.clone(),
        ));
    }
    let mut arguments: Vec<_> = words[1..].iter().map(OsString::as_os_str).collect();
    arguments.push(file.as_os_str());
    crate::external::start(&words[0], &arguments).map_err(|error| {
        format!(
            "The editor could not be started: {error}. Choose it again in Settings, under Files."
        )
    })
}

/// What an upload is about to send. The same value confirms it afterwards.
#[tauri::command]
pub(crate) async fn editor_state(
    files: State<'_, PrivateFiles>,
    path: String,
) -> Result<String, String> {
    let file = PathBuf::from(path);
    files
        .folder_of(&file)
        .ok_or("This copy is no longer open.")?;
    hash(&file).map_err(|_| "Your copy could not be read.".into())
}

/// The server has this version now.
#[tauri::command]
pub(crate) fn editor_synced(
    files: State<'_, PrivateFiles>,
    path: String,
    hash: String,
) -> Result<(), String> {
    let folder = files
        .folder_of(Path::new(&path))
        .ok_or("This copy is no longer open.")?;
    std::fs::write(mark_of(&folder), hash).map_err(|error| error.to_string())
}

/// Copies with changes that an earlier run did not upload.
#[tauri::command]
pub(crate) async fn editor_left_behind(
    files: State<'_, PrivateFiles>,
) -> Result<Vec<String>, String> {
    Ok(files
        .left_behind()
        .iter()
        .filter_map(|path| path.to_str().map(str::to_owned))
        .collect())
}

#[tauri::command]
pub(crate) fn editor_show_left_behind(files: State<'_, PrivateFiles>) -> Result<(), String> {
    crate::external::open_folder(&files.base)
}

#[tauri::command]
pub(crate) async fn local_pick_program(window: tauri::Window) -> Option<String> {
    let dialog = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title("Choose your editor");
    #[cfg(target_os = "macos")]
    let dialog = dialog.set_directory("/Applications");
    #[cfg(windows)]
    let dialog = dialog.add_filter("Programs", &["exe"]);
    dialog.pick_file().await?.path().to_str().map(str::to_owned)
}

/// Hands files on this computer to the drag of the system. The mouse button is
/// still down when this is called.
#[tauri::command]
pub(crate) fn drag_out(window: tauri::WebviewWindow, paths: Vec<PathBuf>) -> Result<(), String> {
    if paths.is_empty()
        || paths
            .iter()
            .any(|path| !path.is_absolute() || !path.exists())
    {
        return Err("The files to drag are not there any more.".into());
    }
    start_drag(&window, paths).map_err(|error| format!("The files could not be dragged: {error}"))
}

#[cfg(any(target_os = "macos", windows))]
fn start_drag(window: &tauri::WebviewWindow, paths: Vec<PathBuf>) -> Result<(), String> {
    drag::start_drag(
        window,
        drag::DragItem::Files(paths),
        drag::Image::Raw(include_bytes!("../icons/drag.png").to_vec()),
        |_, _| {},
        drag::Options::default(),
    )
    .map_err(|error| error.to_string())
}

#[cfg(target_os = "linux")]
fn start_drag(window: &tauri::WebviewWindow, paths: Vec<PathBuf>) -> Result<(), String> {
    use std::{cell::RefCell, rc::Rc};

    use gtk::{gdk, glib, prelude::*};

    let window = window.gtk_window().map_err(|error| error.to_string())?;
    let uris = paths
        .iter()
        .map(|path| glib::filename_to_uri(path, None))
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| error.to_string())?;
    let targets = gtk::TargetList::new(&[]);
    targets.add_uri_targets(0);
    let handlers = Rc::new(RefCell::new(Vec::new()));
    let give = window.connect_drag_data_get(move |_, _, data, _, _| {
        data.set_uris(&uris.iter().map(|uri| uri.as_str()).collect::<Vec<_>>());
    });
    let ended = Rc::clone(&handlers);
    let end = window.connect_drag_end(move |window, _| {
        for handler in ended.take() {
            window.disconnect(handler);
        }
    });
    handlers.borrow_mut().extend([give, end]);
    if window
        .drag_begin_with_coordinates(&targets, gdk::DragAction::COPY, 1, None, -1, -1)
        .is_none()
    {
        for handler in handlers.take() {
            window.disconnect(handler);
        }
        return Err("the system refused it".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_changes_that_never_reached_the_server_are_kept() {
        let data = tempfile::tempdir().unwrap();
        let files = PrivateFiles::new(data.path());
        let folder = files.create().unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = folder.metadata().unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o700);
        }
        let file = folder.join("notes.txt");
        std::fs::write(&file, "one").unwrap();
        std::fs::write(mark_of(&folder), hash(&file).unwrap()).unwrap();
        files.folders().insert(folder.clone(), Some(file.clone()));
        let dragged = files.create().unwrap();
        std::fs::write(dragged.join("big.bin"), "x").unwrap();

        std::fs::write(&file, "two").unwrap();
        files.clean();
        assert!(file.exists(), "a change was thrown away");
        assert!(!dragged.exists());

        let next = PrivateFiles::new(data.path());
        assert_eq!(next.left_behind(), std::slice::from_ref(&file));
        std::fs::write(mark_of(&folder), hash(&file).unwrap()).unwrap();
        assert!(next.left_behind().is_empty());
        next.folders().insert(folder.clone(), Some(file));
        next.clean();
        assert!(!data.path().join("open-files").exists());
    }

    #[test]
    fn the_interface_cannot_name_other_files() {
        let data = tempfile::tempdir().unwrap();
        let files = PrivateFiles::new(data.path());
        let folder = files.create().unwrap();
        assert_eq!(files.folder_of(&folder.join("a.txt")), Some(folder.clone()));
        for other in [
            data.path().join("vault.bin"),
            folder.join("../../vault.bin"),
            files.base.clone(),
            files.base.join("unknown/a.txt"),
            PathBuf::from("/etc/passwd"),
        ] {
            assert_eq!(files.folder_of(&other), None, "{other:?}");
        }
    }

    #[test]
    fn an_editor_is_a_path_or_a_command() {
        let data = tempfile::tempdir().unwrap();
        let program = data.path().join("my editor");
        std::fs::write(&program, "").unwrap();
        assert_eq!(
            editor_words(program.to_str()).unwrap(),
            [program.as_os_str()]
        );
        assert_eq!(
            editor_words(Some("code --new-window")).unwrap(),
            ["code", "--new-window"]
        );
        assert!(editor_words(Some("code; rm -rf x")).is_err());
    }
}
