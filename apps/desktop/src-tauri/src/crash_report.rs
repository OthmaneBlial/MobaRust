//! Writes down where MobaRust broke, on this computer only. The next start
//! offers the report. It holds places in the program and no text that could
//! come from a session, so it is safe to show to others.

use std::{
    backtrace::Backtrace,
    fs::{self, OpenOptions},
    io::Write,
    panic,
    path::{Path, PathBuf},
    sync::{Mutex, PoisonError},
};

use chrono::Utc;
use tauri::State;

const MAX_BYTES: u64 = 64 * 1024;
const MAX_CALLS: usize = 40;

pub struct CrashReport(PathBuf);

/// From here on a panic in any thread leaves a report.
// shortcut: a crash inside a system library leaves none here, add a signal handler when users meet one.
pub fn watch(data_dir: &Path) -> CrashReport {
    let file = data_dir.join("crash-report.txt");
    let target = file.clone();
    let writing = Mutex::new(());
    let usual = panic::take_hook();
    panic::set_hook(Box::new(move |info| {
        usual(info);
        let _one = writing.lock().unwrap_or_else(PoisonError::into_inner);
        let what = match (
            info.payload().downcast_ref::<&'static str>(),
            info.payload().downcast_ref::<String>(),
        ) {
            (Some(text), _) => (*text).to_owned(),
            (None, Some(text)) => without_values(text),
            (None, None) => LEFT_OUT.to_owned(),
        };
        let place = info
            .location()
            .map_or_else(String::new, |place| short_place(&place.to_string()));
        let thread = std::thread::current().name().unwrap_or("-").to_owned();
        let calls = calls(&Backtrace::force_capture().to_string());
        write(
            &target,
            &format!("What:   {what}\nWhere:  {place}, thread {thread}\nCalls:\n{calls}"),
        );
    }));
    CrashReport(file)
}

const LEFT_OUT: &str = "(the text is left out, because it could come from a session)";

fn write(file: &Path, report: &str) {
    if fs::metadata(file).is_ok_and(|known| known.len() > MAX_BYTES) {
        return;
    }
    let mut options = OpenOptions::new();
    options.append(true).create(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    if let Ok(mut file) = options.open(file) {
        let _ = writeln!(
            file,
            "MobaRust {} on {} {}\nWhen:   {}\n{report}\n",
            env!("CARGO_PKG_VERSION"),
            std::env::consts::OS,
            std::env::consts::ARCH,
            Utc::now().format("%Y-%m-%d %H:%M UTC"),
        );
    }
}

/// A formatted message can hold anything. Only the known words of Rust stay.
fn without_values(text: &str) -> String {
    if text.starts_with("index out of bounds: the len is ") {
        return text.chars().take(100).collect();
    }
    match text.split_once(": ") {
        Some((start, _)) if start.starts_with("called `") => start.to_owned(),
        _ => LEFT_OUT.to_owned(),
    }
}

/// The end of a path tells the file. The rest is a folder of whoever built it.
fn short_place(place: &str) -> String {
    let parts: Vec<_> = place.split(['/', '\\']).collect();
    parts[parts.len().saturating_sub(4)..].join("/")
}

fn calls(backtrace: &str) -> String {
    backtrace
        .lines()
        .filter_map(|line| line.trim().split_once(": "))
        .filter(|(number, name)| {
            number.bytes().all(|byte| byte.is_ascii_digit())
                && !["std::", "core::", "<alloc::", "__", "_"]
                    .iter()
                    .any(|start| name.starts_with(start))
        })
        .take(MAX_CALLS)
        .map(|(_, name)| format!("  {name}\n"))
        .collect()
}

/// The interface broke. The message of the error stays in the interface.
#[tauri::command]
pub fn crash_report_interface(report: State<'_, CrashReport>, name: String, stack: String) {
    let name: String = name
        .chars()
        .filter(char::is_ascii_alphabetic)
        .take(40)
        .collect();
    write(
        &report.0,
        &format!(
            "What:   {name} in the interface\nCalls:\n{}",
            script_calls(&stack)
        ),
    );
}

/// `name@…/index-x.js:12:34` or `at name (…/index-x.js:12:34)`, and nothing else.
fn script_calls(stack: &str) -> String {
    stack
        .lines()
        .filter_map(|line| {
            let line = line.trim().trim_start_matches("at ").trim_end_matches(')');
            let (name, place) = line.split_once(['@', '(']).unwrap_or(("", line));
            let place = place.rsplit('/').next()?;
            let (file, position) = place.split_once(':')?;
            let known = |text: &str, more: &str| {
                text.len() <= 100
                    && text
                        .chars()
                        .all(|letter| letter.is_ascii_alphanumeric() || more.contains(letter))
            };
            let is_script = [".js", ".ts", ".tsx"].iter().any(|end| file.ends_with(end));
            (is_script
                && known(file, "._-")
                && known(position, ":")
                && known(name.trim(), "$_.<> "))
            .then(|| format!("  {} {file}:{position}\n", name.trim()))
        })
        .take(MAX_CALLS)
        .collect()
}

#[tauri::command]
pub fn crash_report_read(report: State<'_, CrashReport>) -> Option<String> {
    let bytes = fs::read(&report.0).ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

#[tauri::command]
pub fn crash_report_delete(report: State<'_, CrashReport>) -> Result<(), String> {
    fs::remove_file(&report.0).map_err(|error| format!("The report could not be deleted: {error}."))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_report_has_places_and_no_values() {
        assert_eq!(
            without_values(
                "called `Result::unwrap()` on an `Err` value: \"root@10.0.0.1 hunter2\""
            ),
            "called `Result::unwrap()` on an `Err` value"
        );
        assert_eq!(
            without_values("byte index 3 is not a char boundary; it is inside 'é' of `hunter2é`"),
            LEFT_OUT
        );
        assert_eq!(
            without_values("index out of bounds: the len is 3 but the index is 5"),
            "index out of bounds: the len is 3 but the index is 5"
        );
        assert_eq!(
            short_place("/Users/someone/work/app/src-tauri/src/ssh.rs:10:5"),
            "app/src-tauri/src/ssh.rs:10:5"
        );
        assert_eq!(
            calls(
                "   0: std::panicking::x\n             at /home/someone/a.rs:1\n   1: mobarust::ssh::connect\n"
            ),
            "  mobarust::ssh::connect\n"
        );
        assert_eq!(
            script_calls(
                "TypeError: cannot read hunter2 of root@10.0.0.1:22\nrender@tauri://localhost/assets/index-Bx_1.js:12:3456\n    at Pane (http://tauri.localhost/assets/index-Bx_1.js:7:8)\n    at https://evil/hunter 2.js:1:1"
            ),
            "  render index-Bx_1.js:12:3456\n  Pane index-Bx_1.js:7:8\n"
        );
    }

    #[test]
    fn a_panic_leaves_a_report() {
        let folder = tempfile::tempdir().unwrap();
        let CrashReport(file) = watch(folder.path());
        let secret = String::from("hunter2");
        let _ = panic::catch_unwind(|| panic!("password was {secret}"));
        let _ = panic::take_hook();
        let report = fs::read_to_string(file).unwrap();
        assert!(report.contains("src/crash_report.rs:"), "{report}");
        assert!(report.contains("a_panic_leaves_a_report"), "{report}");
        assert!(!report.contains("hunter2"), "{report}");
    }

    #[test]
    fn a_report_does_not_grow_without_end() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("crash-report.txt");
        for _ in 0..100 {
            write(&file, &"x".repeat(2000));
        }
        assert!(fs::metadata(&file).unwrap().len() < MAX_BYTES + 4096);
    }
}
