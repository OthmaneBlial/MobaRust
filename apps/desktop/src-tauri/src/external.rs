//! Hands folders and web addresses to the program the system uses for them.

use std::{
    ffi::OsStr,
    io,
    path::Path,
    process::{Command, Stdio},
};

use tauri::Url;

const MAX_ADDRESS_LENGTH: usize = 2048;
#[cfg(target_os = "macos")]
const OPENER: &str = "/usr/bin/open";
#[cfg(windows)]
const OPENER: &str = "explorer.exe";
#[cfg(not(any(target_os = "macos", windows)))]
const OPENER: &str = "xdg-open";

/// Shows a local folder in Finder, Explorer or the Linux file manager.
pub fn open_folder(folder: &Path) -> Result<(), String> {
    start(OPENER, &[folder.as_os_str()])
        .map_err(|error| format!("The folder could not be opened: {error}"))
}

/// Opens a web address in the default browser. The text of a terminal comes from
/// other computers, so anything else (files, scripts, other programs) is refused.
#[tauri::command]
pub async fn open_link(url: String) -> Result<(), String> {
    let address = web_address(&url).ok_or("Only web addresses can be opened.")?;
    let address = OsStr::new(address.as_str());
    #[cfg(windows)]
    let started = start(
        "rundll32.exe",
        &[OsStr::new("url.dll,FileProtocolHandler"), address],
    );
    #[cfg(not(windows))]
    let started = start(OPENER, &[address]);
    started.map_err(|error| format!("The link could not be opened: {error}."))
}

fn web_address(text: &str) -> Option<Url> {
    if text.len() > MAX_ADDRESS_LENGTH || text.chars().any(char::is_control) {
        return None;
    }
    let url = Url::parse(text).ok()?;
    let allowed = matches!(url.scheme(), "http" | "https")
        && url.has_host()
        && url.username().is_empty()
        && url.password().is_none();
    allowed.then_some(url)
}

pub(crate) fn start(program: impl AsRef<OsStr>, arguments: &[&OsStr]) -> io::Result<()> {
    let mut child = Command::new(program)
        .args(arguments)
        .stdin(Stdio::null())
        .spawn()?;
    std::thread::spawn(move || child.wait());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_addresses_leave_the_application() {
        let opened = |text: &str| web_address(text).map(|url| url.to_string());
        assert_eq!(
            opened("https://example.com/a b?q=\"x\"&y=`id`").as_deref(),
            Some("https://example.com/a%20b?q=%22x%22&y=`id`")
        );
        assert_eq!(
            opened("HTTP://127.0.0.1:8080").as_deref(),
            Some("http://127.0.0.1:8080/")
        );
        for refused in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,x",
            "ssh://example.com",
            "--help",
            "/bin/sh",
            "https://",
            "https://example.com@other.example/",
            "https://exam\nple.com/",
            &format!("https://example.com/{}", "a".repeat(MAX_ADDRESS_LENGTH)),
        ] {
            assert_eq!(opened(refused), None, "{refused}");
        }
    }
}
