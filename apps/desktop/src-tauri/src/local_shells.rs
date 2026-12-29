//! The shells of this computer: which ones exist, and how each one starts.
//!
//! Only shells with a name in `LocalShell` start, from `PATH`, from the folders where
//! their installers put them, or from the Unix commands that MobaRust downloaded. The
//! interface never sends a path.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use serde::de::value::{Error, StrDeserializer};
use serde::{Deserialize, Serialize, de::IntoDeserializer};

use crate::terminal::{LocalShell, LocalTerminalTarget};
use crate::unix_commands::UnixCommands;

/// The order of the menus.
const SHELLS: [LocalShell; 11] = [
    LocalShell::Pwsh,
    LocalShell::PowerShell,
    LocalShell::Cmd,
    LocalShell::GitBash,
    LocalShell::Msys2,
    LocalShell::Cygwin,
    LocalShell::Bash,
    LocalShell::Zsh,
    LocalShell::Fish,
    LocalShell::Nushell,
    LocalShell::UnixCommands,
];

#[derive(Debug, Serialize)]
pub struct OfferedShell {
    shell: LocalShell,
    /// Only the Unix commands are offered before they are on this computer.
    path: Option<PathBuf>,
    /// The bytes to download for them, or for a newer version of them.
    #[serde(skip_serializing_if = "Option::is_none")]
    download: Option<usize>,
    /// They left files here, even if their program is gone.
    removable: bool,
}

/// Looks for files only. No shell runs to find out.
pub fn offered(unix: &UnixCommands) -> Vec<OfferedShell> {
    SHELLS
        .into_iter()
        .map(|shell| {
            let ours = shell == LocalShell::UnixCommands;
            OfferedShell {
                shell,
                path: find(shell, unix),
                download: ours.then(|| unix.download()).flatten(),
                removable: ours && unix.is_there(),
            }
        })
        .filter(|offered| offered.path.is_some() || offered.download.is_some())
        .collect()
}

pub fn find(shell: LocalShell, unix: &UnixCommands) -> Option<PathBuf> {
    if shell == LocalShell::UnixCommands {
        return unix.program();
    }
    candidates(shell, cfg!(target_os = "windows"), |name| {
        std::env::var_os(name)
    })
    .into_iter()
    .find(|path| path.is_file())
}

/// How a shell starts so that it reads the user's setup and stays in its folder.
pub fn arguments(
    shell: LocalShell,
) -> (
    &'static [&'static str],
    &'static [(&'static str, &'static str)],
) {
    match shell {
        LocalShell::GitBash => (&["--login", "-i"], &[]),
        LocalShell::Msys2 => (
            &["--login", "-i"],
            &[("MSYSTEM", "UCRT64"), ("CHERE_INVOKING", "1")],
        ),
        LocalShell::Cygwin => (&["--login", "-i"], &[("CHERE_INVOKING", "1")]),
        // Without a title the tab gets the path of the program as its name.
        LocalShell::UnixCommands => (&["sh", "-t", "BusyBox"], &[]),
        _ => (&[], &[]),
    }
}

/// Puts the shell of the settings in the place of "default". A shell that this
/// computer does not have, for example with a portable copy, changes nothing.
pub fn with_default(
    target: LocalTerminalTarget,
    choice: Option<&str>,
    unix: &UnixCommands,
) -> LocalTerminalTarget {
    let LocalTerminalTarget::Default {
        shell: LocalShell::Default,
        cwd,
        environment,
        startup_command,
    } = target
    else {
        return target;
    };
    if cfg!(target_os = "windows")
        && let Some(distribution) = choice.and_then(|name| name.strip_prefix("wsl:"))
    {
        return LocalTerminalTarget::Wsl {
            distribution: distribution.into(),
            cwd,
            environment,
            startup_command,
        };
    }
    let shell = choice
        .and_then(|name| {
            let name: StrDeserializer<Error> = name.into_deserializer();
            LocalShell::deserialize(name).ok()
        })
        .filter(|shell| find(*shell, unix).is_some())
        .unwrap_or_default();
    LocalTerminalTarget::Default {
        shell,
        cwd,
        environment,
        startup_command,
    }
}

fn candidates(
    shell: LocalShell,
    windows: bool,
    variable: impl Fn(&str) -> Option<OsString>,
) -> Vec<PathBuf> {
    let under = |folder: &str, rest: &[&str]| -> Option<PathBuf> {
        let mut path = PathBuf::from(variable(folder).filter(|value| !value.is_empty())?);
        path.extend(rest);
        Some(path)
    };
    let mut on_path: Vec<PathBuf> = std::env::split_paths(&variable("PATH").unwrap_or_default())
        // An entry such as "." would start whatever lies in the current folder.
        .filter(|folder| folder.is_absolute())
        .collect();
    if !windows {
        // Apps that start from the desktop get a short PATH on macOS.
        on_path
            .extend(["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin"].map(PathBuf::from));
        on_path.extend(under("HOME", &[".local", "bin"]));
        on_path.extend(under("HOME", &[".cargo", "bin"]));
    }
    let named =
        |name: &str| -> Vec<PathBuf> { on_path.iter().map(|folder| folder.join(name)).collect() };
    if !windows {
        return match shell {
            LocalShell::Bash => named("bash"),
            LocalShell::Zsh => named("zsh"),
            LocalShell::Fish => named("fish"),
            LocalShell::Pwsh => named("pwsh"),
            LocalShell::Nushell => named("nu"),
            _ => Vec::new(),
        };
    }

    let system = |rest: &[&str]| under("SystemRoot", rest).into_iter().collect::<Vec<_>>();
    match shell {
        LocalShell::Cmd => system(&["System32", "cmd.exe"]),
        LocalShell::PowerShell => {
            system(&["System32", "WindowsPowerShell", "v1.0", "powershell.exe"])
        }
        LocalShell::Pwsh => named("pwsh.exe")
            .into_iter()
            .chain(under("ProgramFiles", &["PowerShell", "7", "pwsh.exe"]))
            .collect(),
        LocalShell::Nushell => named("nu.exe")
            .into_iter()
            .chain(under("ProgramFiles", &["nu", "bin", "nu.exe"]))
            .chain(under("LOCALAPPDATA", &["Programs", "nu", "bin", "nu.exe"]))
            .chain(under("USERPROFILE", &[".cargo", "bin", "nu.exe"]))
            .collect(),
        LocalShell::GitBash => {
            let bash = ["bin", "bash.exe"];
            // `git.exe` on PATH is in the folder `cmd` of the same installation.
            // `bash.exe` on PATH may be the one of WSL.
            on_path
                .iter()
                .filter(|folder| folder.join("git.exe").is_file())
                .filter_map(|folder| folder.parent())
                .map(|root| root.join(bash[0]).join(bash[1]))
                .chain(under("ProgramFiles", &["Git", bash[0], bash[1]]))
                .chain(under("ProgramFiles(x86)", &["Git", bash[0], bash[1]]))
                .chain(under(
                    "LOCALAPPDATA",
                    &["Programs", "Git", bash[0], bash[1]],
                ))
                .chain(under(
                    "USERPROFILE",
                    &["scoop", "apps", "git", "current", bash[0], bash[1]],
                ))
                .collect()
        }
        LocalShell::Msys2 => on_drive(
            &variable,
            &["msys64", "tools/msys64"],
            &["usr", "bin", "bash.exe"],
        )
        .chain(under(
            "USERPROFILE",
            &[
                "scoop", "apps", "msys2", "current", "usr", "bin", "bash.exe",
            ],
        ))
        .collect(),
        LocalShell::Cygwin => on_drive(
            &variable,
            &["cygwin64", "cygwin", "tools/cygwin"],
            &["bin", "bash.exe"],
        )
        .collect(),
        _ => Vec::new(),
    }
}

/// Folders at the top of the Windows drive.
fn on_drive(
    variable: impl Fn(&str) -> Option<OsString>,
    folders: &'static [&'static str],
    rest: &'static [&'static str],
) -> impl Iterator<Item = PathBuf> {
    let root = variable("SystemRoot")
        .and_then(|windows| Path::new(&windows).parent().map(Path::to_path_buf));
    folders.iter().filter_map(move |folder| {
        let mut path = root.clone()?;
        path.extend(folder.split('/'));
        path.extend(rest);
        Some(path)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target(shell: LocalShell) -> LocalTerminalTarget {
        LocalTerminalTarget::Default {
            shell,
            cwd: Some("/tmp".into()),
            environment: vec![("A".into(), "b".into())],
            startup_command: None,
        }
    }

    #[test]
    fn windows_shells_come_from_the_folders_of_their_installers() {
        let files = tempfile::tempdir().unwrap();
        let drive = files.path();
        let install = |path: &str| {
            let path = drive.join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "").unwrap();
        };
        let variable = |name: &str| {
            Some(match name {
                "SystemRoot" => drive.join("Windows").into(),
                "ProgramFiles" => drive.join("Program Files").into(),
                "PATH" => {
                    std::env::join_paths([Path::new("."), &drive.join("own/git/cmd")]).unwrap()
                }
                _ => return None,
            })
        };
        let found = |shell| {
            candidates(shell, true, variable)
                .into_iter()
                .find(|path| path.is_file())
        };
        assert!(SHELLS.into_iter().all(|shell| found(shell).is_none()));

        for (shell, path) in [
            (LocalShell::Pwsh, "Program Files/PowerShell/7/pwsh.exe"),
            (LocalShell::GitBash, "Program Files/Git/bin/bash.exe"),
            (LocalShell::Msys2, "msys64/usr/bin/bash.exe"),
            (LocalShell::Cygwin, "cygwin64/bin/bash.exe"),
            (LocalShell::Nushell, "Program Files/nu/bin/nu.exe"),
            (LocalShell::Cmd, "Windows/System32/cmd.exe"),
        ] {
            install(path);
            assert_eq!(found(shell), Some(drive.join(path)));
        }
        // The Git that the user works with comes first.
        install("own/git/cmd/git.exe");
        install("own/git/bin/bash.exe");
        assert_eq!(
            found(LocalShell::GitBash),
            Some(drive.join("own/git/bin/bash.exe"))
        );
        assert_eq!(found(LocalShell::Zsh), None);
    }

    #[test]
    fn a_relative_path_entry_is_never_searched() {
        let paths = candidates(LocalShell::Bash, false, |name| {
            (name == "PATH").then(|| std::env::join_paths(["", ".", "bin", "/usr/bin"]).unwrap())
        });
        assert_eq!(paths[0], Path::new("/usr/bin/bash"));
        assert!(paths.iter().all(|path| path.is_absolute()));
    }

    #[cfg(not(target_os = "windows"))]
    #[test]
    fn the_shell_of_the_settings_replaces_only_the_default_one() {
        let unix = UnixCommands::new(Path::new("/nowhere"));
        let with = |shell, choice| with_default(target(shell), choice, &unix);
        let bash = target(LocalShell::Bash);
        assert_eq!(with(LocalShell::Default, Some("bash")), bash);
        assert_eq!(with(LocalShell::Default, None), target(LocalShell::Default));
        assert_eq!(with(LocalShell::Zsh, Some("bash")), target(LocalShell::Zsh));
        // All but the last were chosen on Windows.
        for choice in ["cygwin", "unix-commands", "wsl:Ubuntu", "/tmp/shell"] {
            assert_eq!(
                with(LocalShell::Default, Some(choice)),
                target(LocalShell::Default)
            );
        }
    }
}
