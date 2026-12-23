//! Session logs: one file and one worker thread per logged terminal.
//!
//! Output is handed over without waiting, so a slow disk never slows a
//! terminal. Only output is ever logged: what the user types appears when the
//! program echoes it, and a password prompt does not.

use chrono::{DateTime, Local, SecondsFormat, TimeZone, Utc};
use mobarust_core::{
    LogFormat, LogTimestamps, LoggingSettings, ScreenLine, ScreenText, html_style_sheet,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufWriter, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, mpsc};
use std::time::{Duration, Instant, SystemTime};
use tauri::{AppHandle, Emitter, Manager};

/// Output pauses this long before the lines above the cursor are written.
const QUIET: Duration = Duration::from_millis(700);
const FLUSH_EVERY: Duration = Duration::from_secs(1);
const MAX_WAITING_BYTES: usize = 32 * 1024 * 1024;
const TOTAL_CHECK_BYTES: u64 = 5 * 1024 * 1024;
const MEGABYTE: u64 = 1024 * 1024;
/// Names the files MobaRust wrote in a log folder. Nothing else is removed.
const INDEX_NAME: &str = ".mobarust-logs";

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LogContext {
    pub session: String,
    pub folder: String,
    pub host: String,
    pub user: String,
    pub protocol: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LogEvent {
    terminal_id: String,
    state: &'static str,
    path: String,
    error: Option<String>,
}

enum Message {
    Output(String),
    Resize(u16, u16),
    Close,
}

struct LogHandle {
    sender: mpsc::Sender<Message>,
    waiting: Arc<AtomicUsize>,
    lost: Arc<AtomicUsize>,
    worker: std::thread::JoinHandle<()>,
}

struct Inner {
    default_folder: PathBuf,
    open: Mutex<HashMap<String, LogHandle>>,
    /// Lets output skip the lock above while nothing is logged.
    count: AtomicUsize,
    /// Files being written. Held while files are created or removed.
    files: Mutex<HashSet<PathBuf>>,
}

#[derive(Clone)]
pub struct SessionLogs(Arc<Inner>);

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Hands terminal output to its log, if it has one.
pub fn output(app: &AppHandle, terminal_id: &str, data: &str) {
    app.state::<SessionLogs>().output(terminal_id, data);
}

pub fn close(app: &AppHandle, terminal_id: &str) {
    app.state::<SessionLogs>().close(terminal_id);
}

impl SessionLogs {
    pub fn new(data_dir: &Path) -> Self {
        Self(Arc::new(Inner {
            default_folder: data_dir.join("logs"),
            open: Mutex::default(),
            count: AtomicUsize::new(0),
            files: Mutex::default(),
        }))
    }

    pub fn folder(&self, settings: &LoggingSettings) -> PathBuf {
        match settings.folder.as_deref() {
            Some(folder) => crate::ssh::expand_user_path(folder.trim()),
            None => self.0.default_folder.clone(),
        }
    }

    /// Starts a log in place of the one this terminal may have. The file is
    /// opened by the worker, so a folder that hangs holds nothing up.
    pub fn start(
        &self,
        app: AppHandle,
        terminal_id: String,
        settings: LoggingSettings,
        context: LogContext,
        (columns, rows): (u16, u16),
    ) -> io::Result<()> {
        let earlier = self.forget(&terminal_id, None);
        let (sender, receiver) = mpsc::channel();
        let waiting = Arc::new(AtomicUsize::new(0));
        let lost = Arc::new(AtomicUsize::new(0));
        let logs = self.clone();
        let id = terminal_id.clone();
        let (still_waiting, missing) = (Arc::clone(&waiting), Arc::clone(&lost));
        // Held until the log is listed: a worker that fails at once must find it.
        let mut open = lock(&self.0.open);
        let worker = std::thread::Builder::new()
            .name("mobarust-session-log".into())
            .spawn(move || {
                let report = |state, path: &Path, error: Option<String>| {
                    let _ = app.emit(
                        "session-log://state",
                        LogEvent {
                            terminal_id: id.clone(),
                            state,
                            path: path.display().to_string(),
                            error,
                        },
                    );
                };
                // The earlier log ends first, so that this one may add to its file.
                if let Some(earlier) = earlier {
                    let _ = earlier.sender.send(Message::Close);
                    let _ = earlier.worker.join();
                }
                let mut path = logs.folder(&settings);
                let result = OpenLog::create(logs.clone(), settings, context, columns, rows)
                    .and_then(|mut log| {
                        report("writing", &log.path, None);
                        let result = log.run(&receiver, &still_waiting, &missing, &report);
                        lock(&logs.0.files).remove(&log.path);
                        path.clone_from(&log.path);
                        result
                    });
                match result {
                    Ok(()) => report("closed", &path, None),
                    Err(error) => {
                        // Later output has nowhere to go; the user is told once.
                        logs.forget(&id, Some(&still_waiting));
                        report("failed", &path, Some(error.to_string()));
                    }
                }
            })?;
        open.insert(
            terminal_id,
            LogHandle {
                sender,
                waiting,
                lost,
                worker,
            },
        );
        self.0.count.fetch_add(1, Ordering::Release);
        Ok(())
    }

    /// The folder of the file this terminal is logged to.
    pub fn open_folder(&self, path: &Path) -> Option<PathBuf> {
        lock(&self.0.files)
            .contains(path)
            .then(|| path.parent().map(Path::to_owned))
            .flatten()
    }

    pub fn output(&self, terminal_id: &str, data: &str) {
        if self.0.count.load(Ordering::Acquire) == 0 {
            return;
        }
        if let Some(log) = lock(&self.0.open).get(terminal_id) {
            if log.waiting.load(Ordering::Relaxed) + data.len() > MAX_WAITING_BYTES {
                log.lost.fetch_add(data.len(), Ordering::Relaxed);
            } else {
                log.waiting.fetch_add(data.len(), Ordering::Relaxed);
                let _ = log.sender.send(Message::Output(data.to_owned()));
            }
        }
    }

    pub fn resize(&self, terminal_id: &str, columns: u16, rows: u16) {
        if let Some(log) = lock(&self.0.open).get(terminal_id) {
            let _ = log.sender.send(Message::Resize(columns, rows));
        }
    }

    pub fn close(&self, terminal_id: &str) {
        if let Some(log) = self.forget(terminal_id, None) {
            let _ = log.sender.send(Message::Close);
        }
    }

    /// With `only`, leaves a newer log of the same terminal alone.
    fn forget(&self, terminal_id: &str, only: Option<&Arc<AtomicUsize>>) -> Option<LogHandle> {
        let mut open = lock(&self.0.open);
        if only.is_some_and(|waiting| {
            open.get(terminal_id)
                .is_some_and(|log| !Arc::ptr_eq(&log.waiting, waiting))
        }) {
            return None;
        }
        let log = open.remove(terminal_id);
        if log.is_some() {
            self.0.count.fetch_sub(1, Ordering::Release);
        }
        log
    }

    /// Writes the end of every log before the application exits.
    pub fn shutdown(&self) {
        let logs = std::mem::take(&mut *lock(&self.0.open));
        self.0.count.store(0, Ordering::Release);
        for log in logs.values() {
            let _ = log.sender.send(Message::Close);
        }
        let deadline = Instant::now() + Duration::from_secs(3);
        for log in logs.into_values() {
            while !log.worker.is_finished() && Instant::now() < deadline {
                std::thread::sleep(Duration::from_millis(5));
            }
        }
    }
}

struct OpenLog {
    logs: SessionLogs,
    root: PathBuf,
    settings: LoggingSettings,
    context: LogContext,
    /// Relative to `root`, without part number and extension.
    name: PathBuf,
    part: u32,
    path: PathBuf,
    file: BufWriter<File>,
    size: u64,
    unchecked: u64,
    screen: ScreenText,
    /// Output arrived since the last quiet moment.
    unsettled: bool,
    flushed: Instant,
}

impl OpenLog {
    fn create(
        logs: SessionLogs,
        settings: LoggingSettings,
        context: LogContext,
        columns: u16,
        rows: u16,
    ) -> io::Result<Self> {
        let root = logs.folder(&settings);
        let name = log_name(&settings.file_name, &context, Local::now());
        let (part, path, file, size) = open_file(&logs, &root, &name, 1, &settings)?;
        let mut log = Self {
            logs,
            root,
            settings,
            context,
            name,
            part,
            path,
            file: BufWriter::new(file),
            size,
            unchecked: 0,
            screen: ScreenText::new(columns, rows),
            unsettled: false,
            flushed: Instant::now(),
        };
        log.begin()?;
        log.file.flush()?;
        log.limit_total();
        Ok(log)
    }

    fn run(
        &mut self,
        receiver: &mpsc::Receiver<Message>,
        waiting: &AtomicUsize,
        lost: &AtomicUsize,
        report: &impl Fn(&'static str, &Path, Option<String>),
    ) -> io::Result<()> {
        loop {
            let message = if self.unsettled {
                match receiver.recv_timeout(QUIET) {
                    Ok(message) => message,
                    Err(mpsc::RecvTimeoutError::Timeout) => {
                        self.unsettled = false;
                        let lines = self.screen.settle();
                        self.lines(&lines)?;
                        self.file.flush()?;
                        continue;
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => Message::Close,
                }
            } else {
                receiver.recv().unwrap_or(Message::Close)
            };
            match message {
                Message::Output(data) => {
                    waiting.fetch_sub(data.len(), Ordering::Relaxed);
                    self.output(&data)?;
                    let missing = lost.swap(0, Ordering::Relaxed);
                    if missing > 0 {
                        let text =
                            format!("{missing} bytes are missing here: the disk was too slow");
                        self.note(&text)?;
                        report("incomplete", &self.path, Some(text));
                    }
                    if self.rotate()? {
                        report("writing", &self.path, None);
                    }
                    if self.flushed.elapsed() >= FLUSH_EVERY {
                        self.file.flush()?;
                        self.flushed = Instant::now();
                    }
                }
                Message::Resize(columns, rows) => {
                    let lines = self.screen.resize(columns, rows);
                    self.lines(&lines)?;
                }
                Message::Close => {
                    let lines = self.screen.finish();
                    self.lines(&lines)?;
                    self.end(&format!("Closed {}", stamp(Local::now())))?;
                    return self.file.flush();
                }
            }
        }
    }

    fn output(&mut self, data: &str) -> io::Result<()> {
        self.unsettled = true;
        if self.settings.format == LogFormat::Raw {
            return self.write(data);
        }
        let now = Utc::now().timestamp_millis().max(0) as u64;
        let lines = self.screen.feed(data, now);
        self.lines(&lines)
    }

    fn lines(&mut self, lines: &[ScreenLine]) -> io::Result<()> {
        if self.settings.format == LogFormat::Raw {
            return Ok(());
        }
        let html = self.settings.format == LogFormat::Html;
        for line in lines {
            let time = Utc.timestamp_millis_opt(line.started_ms as i64).single();
            let time = match self.settings.timestamps {
                LogTimestamps::None => None,
                LogTimestamps::Utc => {
                    time.map(|time| time.to_rfc3339_opts(SecondsFormat::Secs, true))
                }
                LogTimestamps::Local => time.map(|time| {
                    time.with_timezone(&Local)
                        .format("%Y-%m-%d %H:%M:%S")
                        .to_string()
                }),
            };
            let time = match time {
                Some(time) if html => format!("<span class=\"time\">[{time}]</span> "),
                Some(time) => format!("[{time}] "),
                None => String::new(),
            };
            let text = if html { line.html() } else { line.text() };
            self.write(&format!("{time}{text}\n"))?;
        }
        Ok(())
    }

    fn write(&mut self, text: &str) -> io::Result<()> {
        self.file.write_all(text.as_bytes())?;
        self.size += text.len() as u64;
        self.unchecked += text.len() as u64;
        if self.unchecked >= TOTAL_CHECK_BYTES {
            self.unchecked = 0;
            self.file.flush()?;
            self.limit_total();
        }
        Ok(())
    }

    /// A remark by MobaRust. A raw log holds only what the program sent.
    fn note(&mut self, text: &str) -> io::Result<()> {
        match self.settings.format {
            LogFormat::Raw => Ok(()),
            LogFormat::Text => self.write(&format!("# {text}\n")),
            LogFormat::Html => self.write(&format!(
                "<span class=\"note\">{}</span>\n",
                escape_html(text)
            )),
        }
    }

    fn begin(&mut self) -> io::Result<()> {
        let LogContext {
            session,
            host,
            user,
            protocol,
            ..
        } = self.context.clone();
        if self.settings.format == LogFormat::Html {
            let head = if self.size == 0 {
                format!(
                    "<!doctype html>\n<meta charset=\"utf-8\">\n<title>{}</title>\n<style>{}</style>\n",
                    escape_html(&session),
                    html_style_sheet()
                )
            } else {
                String::new()
            };
            self.write(&format!("{head}<pre>"))?;
        }
        if !self.settings.header {
            return Ok(());
        }
        let user = if user.is_empty() {
            user
        } else {
            format!("{user}@")
        };
        self.note(&format!("{session}: {user}{host} ({protocol})"))?;
        self.note(&format!("Started {}", stamp(Local::now())))
    }

    fn end(&mut self, text: &str) -> io::Result<()> {
        if self.settings.header {
            self.note(text)?;
        }
        if self.settings.format == LogFormat::Html {
            self.write("</pre>\n")?;
        }
        Ok(())
    }

    /// Goes on in a new file once this one is full.
    fn rotate(&mut self) -> io::Result<bool> {
        let limit = u64::from(self.settings.rotate_mb) * MEGABYTE;
        if limit == 0 || self.size < limit {
            return Ok(false);
        }
        // Always a higher number, also when the first parts were already removed.
        let next = self.part + 1;
        let (part, path, file, size) =
            open_file(&self.logs, &self.root, &self.name, next, &self.settings)?;
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        self.end(&format!("Continues in {name}"))?;
        self.file.flush()?;
        self.file = BufWriter::new(file);
        self.size = size;
        self.part = part;
        let previous = std::mem::replace(&mut self.path, path);
        lock(&self.logs.0.files).remove(&previous);
        self.begin()?;
        self.limit_total();
        Ok(true)
    }

    fn limit_total(&self) {
        let limit = u64::from(self.settings.total_mb) * MEGABYTE;
        if limit == 0 {
            return;
        }
        let open = lock(&self.logs.0.files);
        if let Err(error) = remove_oldest(&self.root, limit, &open) {
            tracing::warn!(event = "session_log_limit_failed", kind = ?error.kind());
        }
    }
}

fn stamp(time: DateTime<Local>) -> String {
    time.format("%Y-%m-%d %H:%M:%S %:z").to_string()
}

fn escape_html(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// Fills in a file name the settings accepted. Every part is a plain name that
/// Windows accepts too, so a session called `a/b:c` cannot leave the folder.
pub fn log_name(template: &str, context: &LogContext, now: DateTime<Local>) -> PathBuf {
    let fields = [
        ("{folder}", context.folder.replace('/', "-")),
        ("{host}", context.host.clone()),
        ("{user}", context.user.clone()),
        ("{session}", context.session.clone()),
        ("{date}", now.format("%Y-%m-%d").to_string()),
        ("{time}", now.format("%H-%M-%S").to_string()),
    ];
    let mut path = PathBuf::new();
    for part in template.trim().split(['/', '\\']) {
        let mut name = String::new();
        let mut rest = part;
        // One pass, so that a field's own text is never read as a field.
        while !rest.is_empty() {
            match fields.iter().find(|(field, _)| rest.starts_with(field)) {
                Some((field, value)) => {
                    name.push_str(value);
                    rest = &rest[field.len()..];
                }
                None => {
                    let next = rest.chars().next().map_or(1, char::len_utf8);
                    name.push_str(&rest[..next]);
                    rest = &rest[next..];
                }
            }
        }
        path.extend(safe_file_name(&name));
    }
    if path.as_os_str().is_empty() {
        path.push("session");
    }
    path
}

fn safe_file_name(name: &str) -> Option<String> {
    let mut safe = name
        .chars()
        .map(|character| {
            if character.is_control() || r#"<>:"/\|?*"#.contains(character) {
                '_'
            } else {
                character
            }
        })
        .collect::<String>();
    while safe.len() > 150 {
        safe.pop();
    }
    let safe = safe.trim().trim_end_matches(['.', ' ']);
    if safe.is_empty() {
        return None;
    }
    // Windows gives these names to devices, whatever the extension.
    let device = safe.split('.').next().unwrap_or(safe).trim().to_uppercase();
    let numbered = |prefix: &str| {
        device
            .strip_prefix(prefix)
            .is_some_and(|rest| rest.len() == 1 && rest.chars().all(|c| c.is_ascii_digit()))
    };
    let reserved = ["CON", "PRN", "AUX", "NUL"].contains(&device.as_str())
        || numbered("COM")
        || numbered("LPT");
    // A leading dot would hide the file.
    Some(if reserved || safe.starts_with('.') {
        format!("_{safe}")
    } else {
        safe.to_owned()
    })
}

/// Opens the first free name of `name`, `name-2`, `name-3`… from number `first`
/// on or, when adding to earlier logs, the first one that still has room.
fn open_file(
    logs: &SessionLogs,
    root: &Path,
    name: &Path,
    first: u32,
    settings: &LoggingSettings,
) -> io::Result<(u32, PathBuf, File, u64)> {
    let limit = u64::from(settings.rotate_mb) * MEGABYTE;
    let extension = settings.format.extension();
    let folder = root.join(name.parent().unwrap_or(Path::new("")));
    create_private_folder(&folder)?;
    let base = name.file_name().unwrap_or_default().to_string_lossy();
    let mut open = lock(&logs.0.files);
    for number in first..first.saturating_add(10_000) {
        let file_name = if number == 1 {
            format!("{base}.{extension}")
        } else {
            format!("{base}-{number}.{extension}")
        };
        let path = folder.join(&file_name);
        if open.contains(&path) {
            continue;
        }
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600).custom_flags(libc::O_NOFOLLOW);
        }
        match options.open(&path) {
            Ok(file) => {
                let relative = name.with_file_name(&file_name);
                add_to_index(root, &relative)?;
                open.insert(path.clone());
                return Ok((number, path, file, 0));
            }
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                if !settings.append {
                    continue;
                }
                let metadata = fs::symlink_metadata(&path)?;
                if !metadata.is_file() || (limit > 0 && metadata.len() >= limit) {
                    continue;
                }
                let file = options.create_new(false).append(true).open(&path)?;
                open.insert(path.clone());
                return Ok((number, path, file, metadata.len()));
            }
            Err(error) => return Err(error),
        }
    }
    Err(io::Error::other("too many logs have this name"))
}

pub fn create_private_folder(folder: &Path) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(folder)
}

fn add_to_index(root: &Path, relative: &Path) -> io::Result<()> {
    let mut options = OpenOptions::new();
    options.append(true).create(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let line = relative.to_string_lossy().replace('\\', "/");
    writeln!(options.open(root.join(INDEX_NAME))?, "{line}")
}

/// Removes the oldest logs MobaRust wrote in `root` until `limit` holds.
fn remove_oldest(root: &Path, limit: u64, open: &HashSet<PathBuf>) -> io::Result<()> {
    let index = root.join(INDEX_NAME);
    let mut total = 0;
    let mut logs: Vec<(SystemTime, u64, &str)> = Vec::new();
    let text = fs::read_to_string(&index)?;
    for line in text.lines().collect::<HashSet<_>>() {
        let plain = !line.is_empty()
            && Path::new(line)
                .components()
                .all(|part| matches!(part, Component::Normal(_)));
        if let Some(metadata) = plain
            .then(|| fs::symlink_metadata(root.join(line)).ok())
            .flatten()
            .filter(fs::Metadata::is_file)
        {
            total += metadata.len();
            logs.push((metadata.modified()?, metadata.len(), line));
        }
    }
    if total <= limit {
        return Ok(());
    }
    logs.sort_unstable();
    logs.retain(|(_, size, line)| {
        let path = root.join(line);
        if total <= limit || open.contains(&path) || fs::remove_file(&path).is_err() {
            return true;
        }
        total -= size;
        false
    });
    let mut left = tempfile::NamedTempFile::new_in(root)?;
    for (_, _, line) in &logs {
        writeln!(left, "{line}")?;
    }
    left.persist(index).map_err(|error| error.error)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn context(session: &str) -> LogContext {
        LogContext {
            session: session.into(),
            folder: "Prod/Web".into(),
            host: "web.example".into(),
            user: "deploy".into(),
            protocol: "SSH".into(),
        }
    }

    fn settings(file_name: &str) -> LoggingSettings {
        LoggingSettings {
            enabled: true,
            file_name: file_name.into(),
            ..LoggingSettings::default()
        }
    }

    /// Runs one log over `output` and returns its path.
    fn write(logs: &SessionLogs, settings: &LoggingSettings, output: &[&str]) -> PathBuf {
        let mut log =
            OpenLog::create(logs.clone(), settings.clone(), context("web"), 80, 24).unwrap();
        let (sender, receiver) = mpsc::channel();
        let waiting = AtomicUsize::new(output.iter().map(|text| text.len()).sum());
        for text in output {
            sender.send(Message::Output((*text).into())).unwrap();
        }
        sender.send(Message::Close).unwrap();
        log.run(&receiver, &waiting, &AtomicUsize::new(0), &|_, _, _| {})
            .unwrap();
        lock(&logs.0.files).remove(&log.path);
        log.path
    }

    #[test]
    fn names_are_safe_on_every_system() {
        let now = Local.with_ymd_and_hms(2026, 3, 9, 4, 5, 6).unwrap();
        let name = |template: &str, session: &str| {
            log_name(template, &context(session), now)
                .to_string_lossy()
                .replace('\\', "/")
        };
        assert_eq!(
            name("{folder}/{user}@{host}_{date}_{time}", ""),
            "Prod-Web/deploy@web.example_2026-03-09_04-05-06"
        );
        assert_eq!(name("{session}", "../../etc/passwd"), "_.._.._etc_passwd");
        assert_eq!(name("{session}", "a:b*c?\"<>|\n"), "a_b_c______");
        assert_eq!(name("{session}", "NUL"), "_NUL");
        assert_eq!(name("{session}", "com1.log"), "_com1.log");
        assert_eq!(name("{session}", "name. . "), "name");
        assert_eq!(name("{session}", ""), "session");
        // A session's name is text, even when it looks like a field.
        assert_eq!(name("{session}", "{host}"), "{host}");
        assert!(name("{session}", &"é".repeat(400)).len() <= 151);
    }

    #[test]
    fn a_text_log_holds_what_the_screen_showed() {
        let data = tempfile::tempdir().unwrap();
        let logs = SessionLogs::new(data.path());
        let output = [
            "$ sudo id\r\n[sudo] password: \r\n",
            "uid=0(\x1b[31mroot\x1b[0m)\r\n",
        ];
        let path = write(&logs, &settings("{session}"), &output);
        assert_eq!(path, data.path().join("logs/web.log"));
        let text = fs::read_to_string(&path).unwrap();
        let lines = text.lines().collect::<Vec<_>>();
        assert_eq!(lines[0], "# web: deploy@web.example (SSH)");
        assert!(lines[1].starts_with("# Started 20"));
        assert_eq!(
            &lines[2..5],
            ["$ sudo id", "[sudo] password:", "uid=0(root)"]
        );
        assert!(lines[5].starts_with("# Closed 20"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o077, 0);
        }

        // The next log of the same name does not touch the first one.
        assert!(write(&logs, &settings("{session}"), &["x"]).ends_with("web-2.log"));
        assert_eq!(fs::read_to_string(&path).unwrap(), text);

        let mut raw = settings("{session}");
        raw.format = LogFormat::Raw;
        let path = write(&logs, &raw, &output);
        assert_eq!(fs::read_to_string(path).unwrap(), output.concat());

        let mut html = settings("{session}");
        html.format = LogFormat::Html;
        html.timestamps = LogTimestamps::Utc;
        let text = fs::read_to_string(write(&logs, &html, &output)).unwrap();
        assert!(text.contains("Z]</span> uid=0(<span class=\"f1\">root</span>)\n"));
        assert!(text.ends_with("</pre>\n"));
    }

    #[test]
    fn adding_to_a_log_keeps_the_earlier_text() {
        let data = tempfile::tempdir().unwrap();
        let logs = SessionLogs::new(data.path());
        let mut settings = settings("{session}");
        settings.append = true;
        settings.header = false;
        write(&logs, &settings, &["one\r\n"]);
        let path = write(&logs, &settings, &["two\r\n"]);
        assert_eq!(fs::read_to_string(&path).unwrap(), "one\ntwo\n");
        // Two terminals never write to one file.
        lock(&logs.0.files).insert(path);
        assert!(write(&logs, &settings, &["three\r\n"]).ends_with("web-2.log"));
    }

    #[test]
    fn a_full_log_goes_on_in_the_next_file_and_old_ones_are_removed() {
        let data = tempfile::tempdir().unwrap();
        let logs = SessionLogs::new(data.path());
        let mut settings = settings("{session}");
        settings.rotate_mb = 1;
        let line = format!("{}\r\n", "x".repeat(60));
        let block = line.repeat(20_000);
        let last = write(&logs, &settings, &[&block, &block, &block]);
        assert!(last.ends_with("web-4.log"));
        let first = data.path().join("logs/web.log");
        let text = fs::read_to_string(&first).unwrap();
        assert!(
            text.lines()
                .last()
                .unwrap()
                .contains("Continues in web-2.log")
        );

        // Files MobaRust did not write are not counted and never removed.
        let other = data.path().join("logs/notes.txt");
        fs::write(&other, vec![b'x'; 5 * MEGABYTE as usize]).unwrap();
        fs::write(data.path().join("outside.txt"), "keep").unwrap();
        let index = data.path().join("logs").join(INDEX_NAME);
        let listed = fs::read_to_string(&index).unwrap();
        fs::write(&index, format!("{listed}../outside.txt\n")).unwrap();
        settings.total_mb = 2;
        write(&logs, &settings, &["end\r\n"]);
        assert!(!first.exists());
        // The name of a removed part is not used again for a later one.
        settings.total_mb = 1;
        settings.file_name = "again".into();
        assert!(write(&logs, &settings, &[&block, &block, &block]).ends_with("again-4.log"));
        assert!(!data.path().join("logs/again.log").exists());
        assert!(other.exists());
        assert!(data.path().join("outside.txt").exists());
        assert!(!fs::read_to_string(&index).unwrap().contains("web.log\n"));
    }

    #[test]
    fn a_log_that_cannot_be_written_is_an_error() {
        let data = tempfile::tempdir().unwrap();
        fs::write(data.path().join("logs"), "a file, not a folder").unwrap();
        let logs = SessionLogs::new(data.path());
        assert!(OpenLog::create(logs, settings("{session}"), context("web"), 80, 24).is_err());
    }
}
