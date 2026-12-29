//! Finds programs the user installed.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use tokio::io::AsyncWriteExt;
use tokio::process::Command;
use zeroize::Zeroizing;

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

/// A command-line tool, such as the one of a password manager.
#[derive(Clone, Copy)]
pub struct Tool {
    pub program: &'static str,
    pub name: &'static str,
}

const TOOL_TIME: Duration = Duration::from_secs(60);

impl Tool {
    pub fn is_installed(self) -> bool {
        find(self.program).is_some()
    }

    pub fn command(self) -> Result<Command, String> {
        let Self { program, name } = self;
        let path = find(program)
            .ok_or_else(|| format!("The {name} command-line tool ({program}) is not installed."))?;
        let mut command = Command::new(path);
        command.env("PATH", search_path());
        Ok(command)
    }

    /// Runs the command. `input` is written to its standard input.
    pub async fn output(
        self,
        mut command: Command,
        input: Option<&str>,
    ) -> Result<Zeroizing<Vec<u8>>, String> {
        let name = self.name;
        command
            .stdin(if input.is_some() {
                Stdio::piped()
            } else {
                Stdio::null()
            })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        #[cfg(windows)]
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        let run = async {
            let mut child = command.spawn()?;
            if let (Some(input), Some(mut pipe)) = (input, child.stdin.take()) {
                // A program that ends early says why in its own error.
                let _ = pipe.write_all(input.as_bytes()).await;
            }
            child.wait_with_output().await
        };
        let output = tokio::time::timeout(TOOL_TIME, run)
            .await
            .map_err(|_| format!("{name} did not answer in time."))?
            .map_err(|error| format!("{name} could not be started: {error}"))?;
        let stdout = Zeroizing::new(output.stdout);
        if output.status.success() {
            return Ok(stdout);
        }
        Err(failure(name, &String::from_utf8_lossy(&output.stderr)))
    }
}

pub async fn run_tool(
    tool: Tool,
    arguments: &[&str],
    input: Option<&str>,
) -> Result<Zeroizing<Vec<u8>>, String> {
    let mut command = tool.command()?;
    command.args(arguments);
    tool.output(command, input).await
}

/// One bounded line of what a program printed on its error stream.
fn failure(name: &str, stderr: &str) -> String {
    let line: String = stderr
        .lines()
        .map(str::trim)
        .rfind(|line| !line.is_empty())
        .unwrap_or("the command failed")
        .chars()
        .filter(|character| !character.is_control())
        .take(200)
        .collect();
    format!("{name}: {line}")
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn failures_are_one_bounded_line() {
        assert_eq!(
            failure("Bitwarden", "noise\nInvalid master password.\n\n"),
            "Bitwarden: Invalid master password."
        );
        assert!(failure("x", &"x".repeat(900)).len() < 220);
    }

    #[test]
    fn programs_come_from_full_paths_or_the_search_path_only() {
        assert_eq!(resolve("/bin/sh"), Some("/bin/sh".into()));
        assert!(resolve("sh").is_some_and(|path| path.is_absolute()));
        for wrong in ["", "./sh", "bin/sh", "../bin/sh", "/bin", "no-such-program"] {
            assert_eq!(resolve(wrong), None, "{wrong}");
        }
    }
}
