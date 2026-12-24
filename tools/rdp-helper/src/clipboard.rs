//! Text and files on the remote clipboard.
//!
//! This side of the clipboard channel never touches the clipboard of the
//! computer. Text goes to the app, and files are read or written only after a
//! command names them.

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use ironrdp_client::rdp::RdpInputSender;
use ironrdp_cliprdr::backend::{ClipboardMessage, CliprdrBackend, CliprdrBackendFactory};
use ironrdp_cliprdr::is_windows_device_name;
use ironrdp_cliprdr::pdu::{
    ClipboardFileAttributes, ClipboardFormat, ClipboardFormatId, ClipboardGeneralCapabilityFlags,
    FileContentsFlags, FileContentsRequest, FileContentsResponse, FileDescriptor,
    FormatDataRequest, FormatDataResponse, LockDataId, OwnedFormatDataResponse,
};
use mobarust_remote_desktop::{FileOffer, HelperEvent, MAX_CLIPBOARD_BYTES, MAX_OFFERED_FILES};
use tokio::sync::mpsc::UnboundedSender;

/// Also the most that one answer to the remote side reads from a file.
const PIECE: u32 = 1024 * 1024;
const MAX_MESSAGE: usize = 32 * 1024 * 1024;
/// Files in offered folders count too.
const MAX_LOCAL_FILES: usize = 20_000;
/// The longest name in the file list of the protocol, in UTF-16 units.
const MAX_NAME: usize = 259;
const FILE_LIST: &str = "FileGroupDescriptorW";
const PROGRESS_EVERY: Duration = Duration::from_millis(200);

type LocalFiles = Arc<Vec<(PathBuf, bool)>>;

#[derive(Default)]
struct State {
    text: Option<String>,
    local: LocalFiles,
    /// Lists that the remote side still reads after another copy here.
    locked: HashMap<u32, LocalFiles>,
    remote: Vec<FileDescriptor>,
    remote_lock: Option<u32>,
    saving: Option<Saving>,
    stream: u32,
}

#[derive(Clone)]
pub struct Clipboard {
    state: Arc<Mutex<State>>,
    rdp: RdpInputSender,
    events: UnboundedSender<HelperEvent>,
}

impl std::fmt::Debug for Clipboard {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("Clipboard")
    }
}

ironrdp_core::impl_as_any!(Clipboard);

impl CliprdrBackendFactory for Clipboard {
    fn build_cliprdr_backend(&self) -> Box<dyn CliprdrBackend> {
        Box::new(self.clone())
    }
}

impl Clipboard {
    pub fn new(rdp: RdpInputSender, events: UnboundedSender<HelperEvent>) -> Self {
        Self {
            state: Arc::default(),
            rdp,
            events,
        }
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn send(&self, message: ClipboardMessage) {
        let _ = self.rdp.send_clipboard(message);
    }

    pub fn offer_text(&self, text: &str) {
        {
            let mut state = self.state();
            state.text = Some(with_carriage_returns(text));
            state.local = Arc::default();
        }
        self.send(ClipboardMessage::SendInitiateCopy(vec![
            ClipboardFormat::new(ClipboardFormatId::CF_UNICODETEXT),
        ]));
    }

    pub fn offer_files(&self, paths: Vec<String>) {
        let clipboard = self.clone();
        // Large folders and network drives take time.
        tokio::task::spawn_blocking(move || match local_files(&paths) {
            Ok((files, descriptors)) => {
                {
                    let mut state = clipboard.state();
                    state.text = None;
                    state.local = Arc::new(files);
                }
                clipboard.send(ClipboardMessage::SendInitiateFileCopy(descriptors));
            }
            Err(problem) => clipboard.saved(0, Some(problem)),
        });
    }

    pub fn save_files(&self, folder: PathBuf) {
        let request = {
            let mut state = self.state();
            if state.saving.is_some() || state.remote.is_empty() {
                return;
            }
            state.saving = Some(Saving::new(folder, state.remote.clone(), state.remote_lock));
            self.next_request(&mut state)
        };
        self.go_on(request);
    }

    pub fn cancel(&self) {
        let saving = self.state().saving.take();
        if let Some(mut saving) = saving {
            saving.drop_unfinished();
            self.saved(saving.finished, Some("Stopped.".into()));
        }
    }

    fn saved(&self, count: usize, problem: Option<String>) {
        let _ = self.events.send(HelperEvent::FilesSaved { count, problem });
    }

    /// `Ok(None)` when every file is there.
    fn next_request(&self, state: &mut State) -> Result<Option<FileContentsRequest>, String> {
        state.stream = state.stream.wrapping_add(1);
        let stream = state.stream;
        let Some(saving) = state.saving.as_mut() else {
            return Ok(None);
        };
        saving.next_request(stream)
    }

    fn go_on(&self, request: Result<Option<FileContentsRequest>, String>) {
        let problem = match request {
            Ok(Some(request)) => {
                self.send(ClipboardMessage::SendFileContentsRequest(request));
                return;
            }
            Ok(None) => None,
            Err(problem) => Some(problem),
        };
        let saving = self.state().saving.take();
        if let Some(mut saving) = saving {
            saving.drop_unfinished();
            self.saved(saving.finished, problem);
        }
    }
}

impl CliprdrBackend for Clipboard {
    fn max_message_size(&self) -> Option<usize> {
        Some(MAX_MESSAGE)
    }

    fn temporary_directory(&self) -> &str {
        // Only an old kind of file copy uses it, which this side does not offer.
        "C:\\Windows\\Temp"
    }

    fn client_capabilities(&self) -> ClipboardGeneralCapabilityFlags {
        ClipboardGeneralCapabilityFlags::USE_LONG_FORMAT_NAMES
            | ClipboardGeneralCapabilityFlags::STREAM_FILECLIP_ENABLED
            | ClipboardGeneralCapabilityFlags::FILECLIP_NO_FILE_PATHS
            | ClipboardGeneralCapabilityFlags::CAN_LOCK_CLIPDATA
            | ClipboardGeneralCapabilityFlags::HUGE_FILE_SUPPORT_ENABLED
    }

    fn on_ready(&mut self) {}

    fn on_request_format_list(&mut self) {
        let formats = if self.state().text.is_some() {
            vec![ClipboardFormat::new(ClipboardFormatId::CF_UNICODETEXT)]
        } else {
            Vec::new()
        };
        self.send(ClipboardMessage::SendInitiateCopy(formats));
    }

    fn on_process_negotiated_capabilities(&mut self, _: ClipboardGeneralCapabilityFlags) {}

    fn on_remote_copy(&mut self, formats: &[ClipboardFormat]) {
        {
            let mut state = self.state();
            state.remote.clear();
            state.text = None;
        }
        let files = formats
            .iter()
            .find(|format| format.name().is_some_and(|name| name.value() == FILE_LIST));
        if let Some(format) = files {
            self.send(ClipboardMessage::SendInitiatePaste(format.id()));
        } else if formats
            .iter()
            .any(|format| format.id() == ClipboardFormatId::CF_UNICODETEXT)
        {
            self.send(ClipboardMessage::SendInitiatePaste(
                ClipboardFormatId::CF_UNICODETEXT,
            ));
        }
    }

    fn on_format_data_request(&mut self, request: FormatDataRequest) {
        let answer = match &self.state().text {
            Some(text) if request.format == ClipboardFormatId::CF_UNICODETEXT => {
                OwnedFormatDataResponse::new_unicode_string(text)
            }
            _ => OwnedFormatDataResponse::new_error(),
        };
        self.send(ClipboardMessage::SendFormatData(answer));
    }

    fn on_format_data_response(&mut self, response: FormatDataResponse<'_>) {
        if response.is_error() {
            return;
        }
        let Ok(text) = response.to_unicode_string() else {
            return;
        };
        let text = text.trim_end_matches('\0').replace("\r\n", "\n");
        if !text.is_empty() && text.len() <= MAX_CLIPBOARD_BYTES {
            let _ = self
                .events
                .send(HelperEvent::Clipboard { text: text.into() });
        }
    }

    fn on_file_contents_request(&mut self, request: FileContentsRequest) {
        let file = {
            let state = self.state();
            let files = request
                .data_id
                .and_then(|id| state.locked.get(&id))
                .unwrap_or(&state.local);
            usize::try_from(request.index)
                .ok()
                .and_then(|index| files.get(index))
                .filter(|(_, folder)| !folder)
                .map(|(path, _)| path.clone())
        };
        let clipboard = self.clone();
        tokio::task::spawn_blocking(move || {
            let answer = file
                .and_then(|path| read_piece(&path, &request).ok())
                .unwrap_or_else(|| FileContentsResponse::new_error(request.stream_id));
            clipboard.send(ClipboardMessage::SendFileContentsResponse(answer));
        });
    }

    fn on_file_contents_response(&mut self, response: FileContentsResponse<'_>) {
        let (request, progress) = {
            let mut state = self.state();
            let Some(saving) = state.saving.as_mut() else {
                return;
            };
            if saving.waiting != Some(response.stream_id()) {
                return;
            }
            let written = saving.take(&response);
            let progress = saving.progress();
            (
                written.and_then(|()| self.next_request(&mut state)),
                progress,
            )
        };
        if let Some(event) = progress {
            let _ = self.events.send(event);
        }
        self.go_on(request);
    }

    fn on_lock(&mut self, id: LockDataId) {
        let mut state = self.state();
        if state.locked.len() < 32 {
            let files = Arc::clone(&state.local);
            state.locked.insert(id.0, files);
        }
    }

    fn on_unlock(&mut self, id: LockDataId) {
        self.state().locked.remove(&id.0);
    }

    fn on_remote_file_list(&mut self, files: &[FileDescriptor], lock: Option<u32>) {
        let mut state = self.state();
        state.remote = files.to_vec();
        state.remote_lock = lock;
        let _ = self.events.send(HelperEvent::Files {
            files: files
                .iter()
                .take(MAX_OFFERED_FILES)
                .map(|file| FileOffer {
                    name: whole_name(file),
                    size: file.file_size,
                    folder: is_folder(file),
                })
                .collect(),
            total: files.len(),
        });
    }
}

fn is_folder(file: &FileDescriptor) -> bool {
    file.attributes
        .is_some_and(|attributes| attributes.contains(ClipboardFileAttributes::DIRECTORY))
}

fn whole_name(file: &FileDescriptor) -> String {
    match &file.relative_path {
        Some(folder) => format!("{folder}\\{}", file.name),
        None => file.name.clone(),
    }
}

/// Windows programs expect both characters at the end of a line.
fn with_carriage_returns(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\n', "\r\n")
}

fn read_piece(
    path: &Path,
    request: &FileContentsRequest,
) -> std::io::Result<FileContentsResponse<'static>> {
    let mut file = File::open(path)?;
    if request.flags.contains(FileContentsFlags::SIZE) {
        return Ok(FileContentsResponse::new_size_response(
            request.stream_id,
            file.metadata()?.len(),
        ));
    }
    file.seek(SeekFrom::Start(request.position))?;
    let mut data = Vec::new();
    file.take(request.requested_size.min(8 * PIECE).into())
        .read_to_end(&mut data)?;
    Ok(FileContentsResponse::new_data_response(
        request.stream_id,
        data,
    ))
}

/// The chosen files and all that is in the chosen folders. Links are left out.
#[allow(clippy::type_complexity)]
fn local_files(paths: &[String]) -> Result<(Vec<(PathBuf, bool)>, Vec<FileDescriptor>), String> {
    let mut files = Vec::new();
    let mut descriptors = Vec::new();
    let mut waiting: Vec<(PathBuf, Option<String>)> = paths
        .iter()
        .rev()
        .map(|path| (PathBuf::from(path), None))
        .collect();
    while let Some((path, inside)) = waiting.pop() {
        let name = path
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or("A file has a name that Windows cannot use.")?
            .to_owned();
        let facts = path
            .symlink_metadata()
            .map_err(|_| format!("\u{201c}{name}\u{201d} cannot be read."))?;
        if !facts.is_dir() && !facts.is_file() {
            if inside.is_none() {
                return Err(format!("\u{201c}{name}\u{201d} is not a file or a folder."));
            }
            continue;
        }
        if files.len() == MAX_LOCAL_FILES {
            return Err(format!("These are more than {MAX_LOCAL_FILES} files."));
        }
        let remote = match &inside {
            Some(folder) => format!("{folder}\\{name}"),
            None => name.clone(),
        };
        if name.contains('\\') || remote.encode_utf16().count() > MAX_NAME {
            return Err(format!(
                "\u{201c}{name}\u{201d} has a name that is too long or not possible on Windows."
            ));
        }
        let mut descriptor = FileDescriptor::new(name);
        if let Some(folder) = inside {
            descriptor = descriptor.with_relative_path(folder);
        }
        if facts.is_dir() {
            descriptor = descriptor.with_attributes(ClipboardFileAttributes::DIRECTORY);
            let mut children: Vec<PathBuf> = path
                .read_dir()
                .and_then(|entries| entries.map(|entry| Ok(entry?.path())).collect())
                .map_err(|_| "A folder cannot be read.")?;
            children.sort_unstable_by(|a, b| b.cmp(a));
            waiting.extend(
                children
                    .into_iter()
                    .map(|child| (child, Some(remote.clone()))),
            );
        } else {
            descriptor = descriptor
                .with_attributes(ClipboardFileAttributes::NORMAL)
                .with_file_size(facts.len());
        }
        files.push((path, facts.is_dir()));
        descriptors.push(descriptor);
    }
    Ok((files, descriptors))
}

/// The files of the remote clipboard on their way into a local folder.
struct Saving {
    folder: PathBuf,
    files: Vec<FileDescriptor>,
    lock: Option<u32>,
    /// What a name at the top is called here, so nothing is overwritten.
    top: HashMap<String, String>,
    index: usize,
    open: Option<(File, PathBuf)>,
    size: Option<u64>,
    position: u64,
    waiting: Option<u32>,
    finished: usize,
    told: Instant,
}

impl Saving {
    fn new(folder: PathBuf, files: Vec<FileDescriptor>, lock: Option<u32>) -> Self {
        Self {
            folder,
            files,
            lock,
            top: HashMap::new(),
            index: 0,
            open: None,
            size: None,
            position: 0,
            waiting: None,
            finished: 0,
            told: Instant::now(),
        }
    }

    fn progress(&mut self) -> Option<HelperEvent> {
        if self.told.elapsed() < PROGRESS_EVERY {
            return None;
        }
        self.told = Instant::now();
        Some(HelperEvent::FileProgress {
            name: self.files.get(self.index)?.name.clone(),
            done: self.position,
            total: self.size.unwrap_or(self.position),
        })
    }

    fn next_request(&mut self, stream: u32) -> Result<Option<FileContentsRequest>, String> {
        self.waiting = None;
        loop {
            let Some(file) = self.files.get(self.index) else {
                return Ok(None);
            };
            if self.open.is_none() {
                let folder = is_folder(file);
                let size = file.file_size;
                let path = self.place(&whole_name(file))?;
                if folder {
                    std::fs::create_dir_all(&path).map_err(|_| cannot_write())?;
                    self.index += 1;
                    continue;
                }
                if let Some(parent) = path.parent() {
                    std::fs::create_dir_all(parent).map_err(|_| cannot_write())?;
                }
                let new = File::options()
                    .write(true)
                    .create_new(true)
                    .open(&path)
                    .map_err(|_| cannot_write())?;
                self.open = Some((new, path));
                self.size = size;
                self.position = 0;
            }
            if self.size == Some(self.position) {
                self.open = None;
                self.index += 1;
                self.finished += 1;
                continue;
            }
            self.waiting = Some(stream);
            let left = self.size.map(|size| size - self.position);
            return Ok(Some(FileContentsRequest {
                stream_id: stream,
                index: i32::try_from(self.index).map_err(|_| "There are too many files.")?,
                flags: if left.is_some() {
                    FileContentsFlags::RANGE
                } else {
                    FileContentsFlags::SIZE
                },
                position: self.position,
                requested_size: left
                    .map_or(8, |left| u32::try_from(left).unwrap_or(PIECE).min(PIECE)),
                data_id: self.lock,
            }));
        }
    }

    fn take(&mut self, response: &FileContentsResponse<'_>) -> Result<(), String> {
        let refused = || "The remote side no longer gives these files.".to_owned();
        if response.is_error() {
            return Err(refused());
        }
        let Some(size) = self.size else {
            self.size = Some(response.data_as_size().map_err(|_| refused())?);
            return Ok(());
        };
        let data = response.data();
        let Some((file, _)) = self.open.as_mut() else {
            return Err(refused());
        };
        if data.is_empty() || data.len() as u64 > size - self.position {
            return Err(refused());
        }
        file.write_all(data).map_err(|_| cannot_write())?;
        self.position += data.len() as u64;
        Ok(())
    }

    fn drop_unfinished(&mut self) {
        if let Some((file, path)) = self.open.take() {
            drop(file);
            let _ = std::fs::remove_file(path);
        }
    }

    /// Where a remote name goes. It always stays inside of the chosen folder.
    fn place(&mut self, name: &str) -> Result<PathBuf, String> {
        let mut parts = name.split(['\\', '/']).map(|part| {
            let part = part.trim_end_matches(['.', ' ']);
            let possible = !part.is_empty()
                && !is_windows_device_name(part)
                && !part
                    .chars()
                    .any(|character| character.is_control() || "<>:\"|?*".contains(character));
            possible
                .then(|| part.to_owned())
                .ok_or_else(|| "A remote file has a name that is not possible here.".to_owned())
        });
        let first = parts.next().ok_or_else(cannot_write)??;
        let rest = parts.collect::<Result<PathBuf, String>>()?;
        let folder = &self.folder;
        let top = self
            .top
            .entry(first.clone())
            .or_insert_with(|| free_name(folder, &first));
        let mut path = folder.join(top);
        if !rest.as_os_str().is_empty() {
            path.push(rest);
        }
        Ok(path)
    }
}

fn cannot_write() -> String {
    "The files cannot be written into this folder.".into()
}

fn free_name(folder: &Path, name: &str) -> String {
    let (stem, ending) = match name.rfind('.') {
        Some(dot) if dot > 0 => name.split_at(dot),
        _ => (name, ""),
    };
    std::iter::once(name.to_owned())
        .chain((2..10_000).map(|number| format!("{stem} ({number}){ending}")))
        .find(|name| folder.join(name).symlink_metadata().is_err())
        .unwrap_or_else(|| name.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Folder(PathBuf);

    impl Folder {
        fn new(name: &str) -> Self {
            let path = std::env::temp_dir().join(format!(
                "mobarust-rdp-clipboard-{name}-{}",
                std::process::id()
            ));
            let _ = std::fs::remove_dir_all(&path);
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn remote_names_stay_in_the_folder_and_overwrite_nothing() {
        let folder = Folder::new("names");
        std::fs::write(folder.0.join("notes.txt"), "mine").unwrap();
        std::fs::create_dir(folder.0.join("photos")).unwrap();
        let mut saving = Saving::new(folder.0.clone(), Vec::new(), None);
        assert_eq!(
            saving.place("notes.txt"),
            Ok(folder.0.join("notes (2).txt"))
        );
        assert_eq!(
            saving.place("photos\\2026\\a.png"),
            Ok(folder.0.join("photos (2)").join("2026").join("a.png"))
        );
        assert_eq!(
            saving.place("photos\\b.png"),
            Ok(folder.0.join("photos (2)").join("b.png"))
        );
        for bad in [
            "",
            "..",
            "..\\up.txt",
            "a\\..\\..\\up.txt",
            "/etc/passwd",
            "C:\\x",
            "a\\.\\b",
            "nul.txt",
            "a\nb",
            "x:stream",
        ] {
            assert!(saving.place(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn files_arrive_in_pieces_and_a_stopped_one_is_removed() {
        let folder = Folder::new("pieces");
        let descriptors = vec![
            FileDescriptor::new("set").with_attributes(ClipboardFileAttributes::DIRECTORY),
            FileDescriptor::new("empty.txt")
                .with_relative_path("set")
                .with_file_size(0),
            FileDescriptor::new("large.bin").with_relative_path("set"),
            FileDescriptor::new("last.bin").with_file_size(10),
        ];
        let mut saving = Saving::new(folder.0.clone(), descriptors, Some(7));
        let request = saving.next_request(1).unwrap().unwrap();
        assert_eq!(
            (request.index, request.flags, request.data_id),
            (2, FileContentsFlags::SIZE, Some(7))
        );
        let size = u64::from(PIECE) + 5;
        saving
            .take(&FileContentsResponse::new_size_response(1, size))
            .unwrap();
        let request = saving.next_request(2).unwrap().unwrap();
        assert_eq!((request.position, request.requested_size), (0, PIECE));
        saving
            .take(&FileContentsResponse::new_data_response(
                2,
                vec![7; PIECE as usize],
            ))
            .unwrap();
        let request = saving.next_request(3).unwrap().unwrap();
        assert_eq!(
            (request.position, request.requested_size),
            (u64::from(PIECE), 5)
        );
        assert!(
            saving
                .take(&FileContentsResponse::new_data_response(3, vec![7; 6]))
                .is_err()
        );
        saving
            .take(&FileContentsResponse::new_data_response(3, vec![8; 5]))
            .unwrap();
        assert_eq!(saving.next_request(4).unwrap().unwrap().index, 3);
        assert_eq!(saving.finished, 2);
        assert_eq!(
            std::fs::metadata(folder.0.join("set/large.bin"))
                .unwrap()
                .len(),
            size
        );
        assert!(folder.0.join("last.bin").exists());
        saving.drop_unfinished();
        assert!(!folder.0.join("last.bin").exists());
        assert!(folder.0.join("set/empty.txt").exists());
    }

    #[test]
    fn an_offered_folder_lists_all_that_is_in_it() {
        let folder = Folder::new("offer");
        std::fs::create_dir_all(folder.0.join("set/inner")).unwrap();
        std::fs::write(folder.0.join("set/a.txt"), "hello").unwrap();
        std::fs::write(folder.0.join("set/inner/b.txt"), "").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink("/etc", folder.0.join("set/link")).unwrap();
        let (files, descriptors) =
            local_files(&[folder.0.join("set").to_string_lossy().into_owned()]).unwrap();
        assert_eq!(files.len(), 4);
        assert_eq!(
            descriptors
                .iter()
                .map(|file| (whole_name(file), file.file_size))
                .collect::<Vec<_>>(),
            [
                ("set".to_owned(), None),
                ("set\\a.txt".to_owned(), Some(5)),
                ("set\\inner".to_owned(), None),
                ("set\\inner\\b.txt".to_owned(), Some(0)),
            ]
        );
        let request = |flags, position, requested_size| FileContentsRequest {
            stream_id: 1,
            index: 1,
            flags,
            position,
            requested_size,
            data_id: None,
        };
        let answer = read_piece(&files[1].0, &request(FileContentsFlags::RANGE, 1, 3)).unwrap();
        assert_eq!(answer.data(), b"ell");
        let answer = read_piece(&files[1].0, &request(FileContentsFlags::SIZE, 0, 8)).unwrap();
        assert_eq!(answer.data_as_size().unwrap(), 5);
        assert!(local_files(&["/no/such/file".to_owned()]).is_err());
    }

    #[test]
    fn line_ends_are_written_the_windows_way() {
        assert_eq!(with_carriage_returns("a\nb\r\nc"), "a\r\nb\r\nc");
    }
}
