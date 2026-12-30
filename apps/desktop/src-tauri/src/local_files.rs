//! This computer's own folders, for downloads and the left side of the file manager.

use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;
use tauri::{AppHandle, Manager};

/// Same shape as an entry on the server, so both sides share one list.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LocalEntry {
    name: String,
    path: String,
    size: Option<u64>,
    is_directory: bool,
    is_regular: bool,
    is_symlink: bool,
    modified_unix_seconds: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LocalFolder {
    /// Empty for the list of drives on Windows.
    folder: String,
    parent: Option<String>,
    entries: Vec<LocalEntry>,
    /// Names this program cannot show, such as ones that are not Unicode.
    hidden: usize,
}

/// Where downloads go when the user chose no folder.
#[tauri::command]
pub(crate) fn local_download_folder(app: AppHandle) -> Result<String, String> {
    app.path()
        .download_dir()
        .or_else(|_| app.path().home_dir())
        .ok()
        .and_then(|folder| folder.to_str().map(str::to_owned))
        .ok_or_else(|| "Choose a download folder in the settings first.".into())
}

/// Which of these names a folder already holds, so one question can cover them all.
#[tauri::command]
pub(crate) async fn local_names_in_use(
    folder: String,
    names: Vec<String>,
) -> Result<Vec<String>, String> {
    let folder = Path::new(&folder);
    let mut used = Vec::new();
    for name in names {
        if tokio::fs::symlink_metadata(folder.join(&name))
            .await
            .is_ok()
        {
            used.push(name);
        }
    }
    Ok(used)
}

#[tauri::command]
pub(crate) async fn local_list_folder(
    app: AppHandle,
    path: Option<String>,
) -> Result<LocalFolder, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    tokio::task::spawn_blocking(move || list_folder(path.as_deref(), &home))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn local_create_folder(path: String) -> Result<(), String> {
    tokio::fs::create_dir(full_path(&path)?)
        .await
        .map_err(|error| reason(&error))
}

/// Never replaces anything.
#[tauri::command]
pub(crate) async fn local_rename(from: String, name: String) -> Result<(), String> {
    let from = full_path(&from)?;
    if !matches!(
        Path::new(&name)
            .components()
            .collect::<Vec<_>>()
            .as_slice(),
        [Component::Normal(only)] if only.to_str() == Some(name.as_str())
    ) {
        return Err("Enter a name without a folder.".into());
    }
    let to = from.with_file_name(&name);
    // The same file under another case is a rename, not a conflict.
    let same = from
        .file_name()
        .and_then(|old| old.to_str())
        .is_some_and(|old| old != name && old.to_lowercase() == name.to_lowercase());
    if !same && tokio::fs::symlink_metadata(&to).await.is_ok() {
        return Err("This name is already in use.".into());
    }
    tokio::fs::rename(&from, &to)
        .await
        .map_err(|error| reason(&error))
}

fn full_path(path: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(path);
    if path.is_absolute() {
        Ok(path)
    } else {
        Err("Enter a full path.".into())
    }
}

fn reason(error: &std::io::Error) -> String {
    match error.kind() {
        std::io::ErrorKind::NotFound => "It does not exist.".into(),
        std::io::ErrorKind::PermissionDenied => {
            "This computer does not let MobaRust open it.".into()
        }
        std::io::ErrorKind::AlreadyExists => "This name is already in use.".into(),
        std::io::ErrorKind::NotADirectory => "It is not a folder.".into(),
        _ => error.to_string(),
    }
}

fn list_folder(path: Option<&str>, home: &Path) -> Result<LocalFolder, String> {
    let folder = match path.map(str::trim) {
        #[cfg(windows)]
        Some("") => return Ok(drives()),
        #[cfg(not(windows))]
        Some("") => home.to_path_buf(),
        None | Some("~") => home.to_path_buf(),
        Some(path) => match path.strip_prefix("~/").or(path.strip_prefix("~\\")) {
            Some(rest) => home.join(rest),
            None => full_path(path)?,
        },
    };
    // Without resolving links, so the way up is the way the user came.
    let mut plain = PathBuf::new();
    for part in folder.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                plain.pop();
            }
            part => plain.push(part),
        }
    }
    let shown = plain
        .to_str()
        .ok_or("The name of this folder cannot be shown.")?
        .to_owned();
    let mut entries = Vec::new();
    let mut hidden = 0;
    for entry in std::fs::read_dir(&plain).map_err(|error| reason(&error))? {
        let Ok(entry) = entry else {
            hidden += 1;
            continue;
        };
        let (name, path) = (entry.file_name(), entry.path());
        let (Some(name), Some(path), Ok(facts)) = (name.to_str(), path.to_str(), entry.metadata())
        else {
            hidden += 1;
            continue;
        };
        entries.push(LocalEntry {
            name: name.to_owned(),
            path: path.to_owned(),
            size: facts.is_file().then_some(facts.len()),
            is_directory: facts.is_dir(),
            is_regular: facts.is_file(),
            is_symlink: facts.is_symlink(),
            modified_unix_seconds: facts
                .modified()
                .ok()
                .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                .map(|time| time.as_secs()),
        });
    }
    let parent = match plain.parent() {
        Some(parent) => parent.to_str().map(str::to_owned),
        None => cfg!(windows).then(String::new),
    };
    Ok(LocalFolder {
        folder: shown,
        parent,
        entries,
        hidden,
    })
}

#[cfg(windows)]
fn drives() -> LocalFolder {
    let entries = ('A'..='Z')
        .map(|letter| format!("{letter}:\\"))
        .filter(|drive| Path::new(drive).is_dir())
        .map(|drive| LocalEntry {
            name: drive.clone(),
            path: drive,
            size: None,
            is_directory: true,
            is_regular: false,
            is_symlink: false,
            modified_unix_seconds: None,
        })
        .collect();
    LocalFolder {
        folder: String::new(),
        parent: None,
        entries,
        hidden: 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn folders_are_listed_and_names_are_never_replaced() {
        let folder = tempfile::tempdir().unwrap();
        let home = folder.path();
        std::fs::create_dir(home.join("sub")).unwrap();
        std::fs::write(home.join("a.txt"), "abc").unwrap();
        std::fs::write(home.join("b.txt"), "").unwrap();

        let listed = list_folder(Some("~"), home).unwrap();
        assert_eq!(listed.folder, home.to_str().unwrap());
        let mut names: Vec<_> = listed.entries.iter().map(|entry| &entry.name).collect();
        names.sort();
        assert_eq!(names, ["a.txt", "b.txt", "sub"]);
        let below = list_folder(Some("~/sub/../sub/."), home).unwrap();
        assert_eq!(below.folder, home.join("sub").to_str().unwrap());
        assert_eq!(below.parent.as_deref(), home.to_str());
        assert!(list_folder(Some("relative"), home).is_err());
        assert_eq!(
            list_folder(Some("~/none"), home).unwrap_err(),
            "It does not exist."
        );

        let from = home.join("a.txt").to_str().unwrap().to_owned();
        assert!(local_rename(from.clone(), "b.txt".into()).await.is_err());
        assert!(local_rename(from.clone(), "../c.txt".into()).await.is_err());
        assert!(local_rename(from.clone(), "..".into()).await.is_err());
        local_rename(from, "c.txt".into()).await.unwrap();
        assert_eq!(std::fs::read(home.join("c.txt")).unwrap(), b"abc");
        assert!(
            local_create_folder(home.join("sub").to_str().unwrap().into())
                .await
                .is_err()
        );
    }
}
