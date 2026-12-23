//! Finds programs the user installed.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

/// Desktop launchers start applications with a short PATH, so the usual
/// install folders are searched too. Programs from npm
/// also need `node` there.
pub fn search_path() -> OsString {
    let mut folders: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|path| std::env::split_paths(&path).collect())
        .unwrap_or_default();
    #[cfg(unix)]
    {
        folders.extend(["/opt/homebrew/bin", "/usr/local/bin", "/snap/bin"].map(PathBuf::from));
        if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
            folders.extend([".local/bin", "bin", ".npm-global/bin"].map(|end| home.join(end)));
        }
    }
    #[cfg(windows)]
    if let Some(data) = std::env::var_os("APPDATA").map(PathBuf::from) {
        folders.push(data.join("npm"));
    }
    // An empty or relative entry would run a program from whatever folder this is.
    folders.retain(|folder| folder.is_absolute());
    std::env::join_paths(folders).unwrap_or_default()
}

pub fn find(name: &str) -> Option<PathBuf> {
    let endings: &[&str] = if cfg!(windows) {
        &[".exe", ".cmd"]
    } else {
        &[""]
    };
    std::env::split_paths(&search_path())
        .flat_map(|folder| {
            endings
                .iter()
                .map(move |ending| folder.join(format!("{name}{ending}")))
        })
        .find(|program| program.is_file())
}

/// A program named in a setting: a full path, a path from the home folder, or a
/// name to look up. A path from the current folder means something else every time.
pub fn resolve(program: &str) -> Option<PathBuf> {
    let path = crate::ssh::expand_user_path(program);
    if path.is_absolute() {
        return path.is_file().then_some(path);
    }
    let mut parts = Path::new(program).components();
    if parts.next().is_none() || parts.next().is_some() {
        return None;
    }
    find(program.strip_suffix(".exe").unwrap_or(program))
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn programs_come_from_full_paths_or_the_search_path_only() {
        assert_eq!(resolve("/bin/sh"), Some("/bin/sh".into()));
        assert!(resolve("sh").is_some_and(|path| path.is_absolute()));
        for wrong in ["", "./sh", "bin/sh", "../bin/sh", "/bin", "no-such-program"] {
            assert_eq!(resolve(wrong), None, "{wrong}");
        }
    }
}
