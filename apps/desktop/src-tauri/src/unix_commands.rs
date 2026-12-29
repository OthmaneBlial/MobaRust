//! Unix commands for Windows: one program that MobaRust can download.
//!
//! It is BusyBox for Windows, a shell with `ls`, `grep`, `sed`, `awk`, `less` and many more
//! in one file. It is no part of MobaRust. Only a file with a SHA-256 from here is used, all
//! of it lies in one folder, and Windows itself is not changed. See ADR 0065.

use std::fs::{self, OpenOptions};
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};
use std::time::Duration;

use portable_pty::CommandBuilder;
use rustls::crypto::{CryptoProvider, aws_lc_rs};
use sha2::{Digest, Sha256};
use tauri::State;

use crate::programs::Tool;
use crate::session_log::create_private_folder;
use crate::terminal::LocalShell;

/// A file that the author of BusyBox for Windows published.
struct Release {
    version: &'static str,
    bytes: usize,
    sha256: &'static str,
}

/// The first one is downloaded. The others still run, and the settings offer the first one.
/// How to add one is in docs/release/packaging.md.
const RELEASES: &[Release] = &[Release {
    version: "FRP-6354-g5f09fb446",
    bytes: 683_520,
    sha256: "36b266923fc5765b42f5f981319f39568498fba60b53ccf26e8fc1e575e2a9a9",
}];

const PROGRAM: &str = "busybox.exe";

/// What cmd and PowerShell find too. The Unix terminal has all commands of the program.
///
/// Left out are names that Windows or its shells have (`find`, `sort`, `date`, `uptime`),
/// that other tools look for and mean something else (`sh`, `bash`, `make`, `link`, `patch`,
/// `xxd`), that change rights or open ports (`su`, `nc`, `httpd`), and rare ones (`factor`,
/// `rpm`). Meson stops when `patch --version` fails, and Vim's own `xxd` is last on its `PATH`.
#[rustfmt::skip]
const COMMANDS: &[&str] = &[
    "awk", "base32", "base64", "basename", "bc", "bunzip2", "bzcat", "bzip2", "cal", "cat",
    "chmod", "cksum", "clear", "cmp", "comm", "cp", "cpio", "crc32", "cut", "dc", "dd", "df",
    "diff", "dirname", "dos2unix", "du", "egrep", "env", "expr", "false", "fgrep", "fold", "free",
    "grep", "gunzip", "gzip", "head", "hexdump", "iconv", "id", "ipcalc", "join", "kill",
    "killall", "less", "ln", "ls", "md5sum", "mktemp", "mv", "nl", "nproc", "od", "paste",
    "pgrep", "pidof", "pkill", "printenv", "printf", "ps", "pwd", "readlink", "realpath",
    "rev", "rm", "sed", "seq", "sha1sum", "sha256sum", "sha384sum", "sha512sum", "shred", "shuf",
    "sleep", "split", "stat", "strings", "tac", "tail", "tee", "touch", "tr", "true", "truncate",
    "uname", "uniq", "unix2dos", "unxz", "unzip", "uudecode", "uuencode", "uuidgen", "vi",
    "watch", "wc", "wget", "which", "whois", "xargs", "xz", "xzcat", "yes", "zcat",
];

/// Windows gives a program five seconds to end after its terminal closed, and a virus
/// scanner holds a new file for a moment.
const TRIES: u32 = 24;
const PAUSE: Duration = Duration::from_millis(250);

pub struct UnixCommands {
    /// All of it: the program, `bin` with the names for other shells, and the shell history.
    folder: PathBuf,
    releases: &'static [Release],
    windows: bool,
    /// Held while the folder changes, so that a second click waits for the first.
    changing: tokio::sync::Mutex<()>,
}

impl UnixCommands {
    pub fn new(data_dir: &Path) -> Self {
        Self {
            folder: data_dir.join("unix-commands"),
            releases: RELEASES,
            windows: cfg!(windows),
            changing: tokio::sync::Mutex::default(),
        }
    }

    fn bin(&self) -> PathBuf {
        self.folder.join("bin")
    }

    /// Its place in the list. A damaged or changed file is in no place and never runs.
    fn release(&self) -> Option<usize> {
        let hash = sha256(&fs::read(self.folder.join(PROGRAM)).ok()?);
        self.releases.iter().position(|known| known.sha256 == hash)
    }

    pub fn program(&self) -> Option<PathBuf> {
        (self.windows && self.release().is_some()).then(|| self.folder.join(PROGRAM))
    }

    /// Whether something can be removed, also when a virus scanner took the program away.
    pub fn is_there(&self) -> bool {
        self.windows && self.folder.exists()
    }

    /// The bytes to download until the newest program is here.
    pub fn download(&self) -> Option<usize> {
        (self.windows && self.release() != Some(0)).then(|| self.releases[0].bytes)
    }

    /// Lets a terminal of MobaRust find the commands, behind everything else on its `PATH`.
    pub fn prepare(&self, command: &mut CommandBuilder, shell: LocalShell) {
        // These bring their own Unix commands and have their own form of paths.
        let own = [LocalShell::GitBash, LocalShell::Msys2, LocalShell::Cygwin].contains(&shell);
        if own || self.program().is_none() {
            return;
        }
        let path = command.get_env("PATH").unwrap_or_default().to_owned();
        let folders = std::env::split_paths(&path)
            // BusyBox takes an empty entry for the current folder. Windows' own PATH has one.
            .filter(|folder| !folder.as_os_str().is_empty())
            .chain([self.bin()]);
        if let Ok(path) = std::env::join_paths(folders) {
            command.env("PATH", path);
        }
        if shell == LocalShell::UnixCommands {
            command.env("HISTFILE", self.folder.join("history"));
            // Its own `ping` can need administrator rights, so the one of Windows runs. `su`
            // would open a window that MobaRust cannot show or close.
            command.env("BB_OVERRIDE_APPLETS", "ping su");
        }
    }

    async fn install(&self) -> Result<(), String> {
        let _one = self.changing.lock().await;
        if self.release() == Some(0) {
            return Ok(());
        }
        let program = download(&self.releases[0]).await?;
        self.put(&program, try_out).await
    }

    /// The new program has to run before anything of an old one is touched.
    async fn put(
        &self,
        program: &[u8],
        try_out: impl AsyncFnOnce(&Path) -> Result<(), String>,
    ) -> Result<(), String> {
        if sha256(program) != self.releases[0].sha256 {
            return Err(
                "The downloaded file is not the one MobaRust knows. It was thrown away.".into(),
            );
        }
        let first = !self.folder.exists();
        let new = self.folder.join("busybox.new.exe");
        let done = async {
            create_private_folder(&self.folder).map_err(not_written)?;
            fs::write(&new, program).map_err(not_written)?;
            try_out(&new).await?;
            self.wait_until_free().await?;
            patiently(|| gone(fs::remove_dir_all(self.bin())))
                .await
                .map_err(not_written)?;
            create_private_folder(&self.bin()).map_err(not_written)?;
            for name in COMMANDS {
                // A stick with exFAT has no links. The Unix terminal needs none.
                if fs::hard_link(&new, self.bin().join(format!("{name}.exe"))).is_err() {
                    break;
                }
            }
            patiently(|| fs::rename(&new, self.folder.join(PROGRAM)))
                .await
                .map_err(not_written)
        }
        .await;
        if done.is_err() {
            // What was here before stays.
            let _ = patiently(|| {
                gone(if first {
                    fs::remove_dir_all(&self.folder)
                } else {
                    fs::remove_file(&new)
                })
            })
            .await;
        }
        done
    }

    async fn remove(&self) -> Result<(), String> {
        let _one = self.changing.lock().await;
        self.wait_until_free().await?;
        patiently(|| gone(fs::remove_dir_all(&self.folder)))
            .await
            .map_err(|error| format!("The Unix commands could not be removed: {error}."))
    }

    async fn wait_until_free(&self) -> Result<(), String> {
        patiently(|| self.check_free()).await.map_err(|error| {
            // `httpd` and `crond` go on without a terminal.
            format!(
                "Close the terminals that use the Unix commands, then try again. If none is \
                 open, end busybox.exe in the Task Manager. {error}"
            )
        })
    }

    /// Nobody can write to a program that runs. The names are links to one file, but a copy
    /// of the folder has a file for each, so all are asked.
    fn check_free(&self) -> io::Result<()> {
        let names = fs::read_dir(self.bin()).into_iter().flatten().flatten();
        for file in names
            .map(|entry| entry.path())
            .chain([self.folder.join(PROGRAM)])
        {
            gone(OpenOptions::new().write(true).open(file).map(drop))?;
        }
        Ok(())
    }
}

fn sha256(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn not_written(error: io::Error) -> String {
    format!("The Unix commands could not be written: {error}.")
}

fn gone(result: io::Result<()>) -> io::Result<()> {
    match result {
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

async fn patiently(mut step: impl FnMut() -> io::Result<()>) -> io::Result<()> {
    for _ in 0..TRIES {
        if step().is_ok() {
            return Ok(());
        }
        tokio::time::sleep(PAUSE).await;
    }
    step()
}

async fn download(release: &Release) -> Result<Vec<u8>, String> {
    let address = format!(
        "https://frippery.org/files/busybox/busybox-w64u-{}.exe",
        release.version
    );
    // reqwest needs one for the whole program. The updater sets its own when there is none.
    if CryptoProvider::get_default().is_none() {
        let _ = aws_lc_rs::default_provider().install_default();
    }
    let fetch = async {
        let mut answer = reqwest::Client::builder()
            .https_only(true)
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(120))
            .build()?
            .get(address)
            .send()
            .await?
            .error_for_status()?;
        let mut program = Vec::with_capacity(release.bytes);
        while let Some(part) = answer.chunk().await? {
            program.extend_from_slice(&part);
            // Something else. The hash says so.
            if program.len() > release.bytes {
                break;
            }
        }
        Ok(program)
    };
    fetch.await.map_err(|error: reqwest::Error| {
        let why = match error.status() {
            Some(status) => format!("it answered “{status}”"),
            None if error.is_timeout() => "it did not answer in time".into(),
            None => innermost(&error),
        };
        format!("The Unix commands could not be downloaded from frippery.org: {why}.")
    })
}

/// reqwest only says that a request failed. The reason is in the errors below.
fn innermost(mut error: &dyn std::error::Error) -> String {
    while let Some(source) = error.source() {
        error = source;
    }
    error.to_string()
}

/// An old Windows or a security program refuses it here, before it replaces anything.
async fn try_out(program: &Path) -> Result<(), String> {
    let busybox = Tool {
        program: "busybox",
        name: "BusyBox",
    };
    let mut command = tokio::process::Command::new(program);
    command.arg("true");
    match busybox.output(command, None).await {
        Err(error) if error.contains("UTF8 manifest") => Err(
            "The Unix commands need Windows 10 version 1903, Windows Server 2022 or newer.".into(),
        ),
        result => result.map(drop),
    }
}

/// Downloads the newest program, also in place of an older one.
#[tauri::command]
pub async fn unix_commands_install(unix: State<'_, UnixCommands>) -> Result<(), String> {
    if !unix.windows {
        return Err("The Unix commands are made for Windows.".into());
    }
    unix.install().await
}

#[tauri::command]
pub async fn unix_commands_remove(unix: State<'_, UnixCommands>) -> Result<(), String> {
    unix.remove().await
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The hashes of the words "new" and "old", which stand for two programs.
    const MADE_UP: &[Release] = &[
        Release {
            version: "2",
            bytes: 3,
            sha256: "11507a0e2f5e69d5dfa40a62a1bd7b6ee57e6bcd85c67c9b8431b36fff21c437",
        },
        Release {
            version: "1",
            bytes: 3,
            sha256: "cba06b5736faf67e54b07b561eae94395e774c517a7d910a54369e1263ccfbd4",
        },
    ];

    fn on_windows(data_dir: &Path) -> UnixCommands {
        UnixCommands {
            releases: MADE_UP,
            windows: true,
            ..UnixCommands::new(data_dir)
        }
    }

    fn names_in(folder: &Path) -> Vec<String> {
        let mut names: Vec<_> = fs::read_dir(folder)
            .into_iter()
            .flatten()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    #[tokio::test]
    async fn a_set_comes_and_goes_without_a_trace() {
        let data = tempfile::tempdir().unwrap();
        let unix = on_windows(data.path());
        assert_eq!((unix.program(), unix.download()), (None, Some(3)));
        assert!(!unix.is_there());

        unix.put(b"new", async |new| {
            assert_eq!(fs::read(new).unwrap(), b"new");
            Ok(())
        })
        .await
        .unwrap();
        let program = data.path().join("unix-commands/busybox.exe");
        assert_eq!((unix.program(), unix.download()), (Some(program), None));
        assert_eq!(names_in(&unix.folder), ["bin", "busybox.exe"]);
        assert_eq!(names_in(&unix.bin()).len(), COMMANDS.len());
        assert_eq!(fs::read(unix.bin().join("ls.exe")).unwrap(), b"new");

        fs::write(unix.folder.join("history"), "ls\n").unwrap();
        unix.remove().await.unwrap();
        assert!(names_in(data.path()).is_empty());
        unix.remove().await.unwrap();

        // Somebody else took the program away. The rest can still go.
        unix.put(b"new", async |_| Ok(())).await.unwrap();
        fs::remove_file(unix.folder.join(PROGRAM)).unwrap();
        assert_eq!((unix.program(), unix.is_there()), (None, true));
        unix.remove().await.unwrap();
        assert!(!unix.is_there());
    }

    #[tokio::test]
    async fn only_a_known_file_counts() {
        let data = tempfile::tempdir().unwrap();
        let unix = on_windows(data.path());
        for wrong in [&b""[..], b"ne", b"new!", b"old", b"<html>"] {
            let refused = unix.put(wrong, async |_| panic!("it must not run")).await;
            assert!(refused.unwrap_err().contains("thrown away"));
            assert!(names_in(data.path()).is_empty());
        }
        // A file that somebody changed later is as good as none.
        unix.put(b"new", async |_| Ok(())).await.unwrap();
        fs::write(unix.folder.join(PROGRAM), "other").unwrap();
        assert_eq!((unix.program(), unix.download()), (None, Some(3)));
        unix.put(b"new", async |_| Ok(())).await.unwrap();
        assert!(unix.program().is_some());
    }

    #[tokio::test]
    async fn an_older_program_runs_until_the_new_one_has_proved_itself() {
        let data = tempfile::tempdir().unwrap();
        let unix = on_windows(data.path());
        fs::create_dir_all(unix.bin()).unwrap();
        fs::write(unix.folder.join(PROGRAM), "old").unwrap();
        fs::write(unix.bin().join("ls.exe"), "old").unwrap();
        fs::write(unix.folder.join("history"), "ls\n").unwrap();
        assert!(unix.program().is_some());
        assert_eq!(unix.download(), Some(3));

        let blocked = unix.put(b"new", async |_| Err("blocked".into())).await;
        assert_eq!(blocked, Err("blocked".into()));
        assert_eq!(names_in(&unix.folder), ["bin", "busybox.exe", "history"]);
        assert_eq!(fs::read(unix.folder.join(PROGRAM)).unwrap(), b"old");
        assert_eq!(fs::read(unix.bin().join("ls.exe")).unwrap(), b"old");

        unix.put(b"new", async |_| Ok(())).await.unwrap();
        assert_eq!(unix.download(), None);
        assert_eq!(names_in(&unix.folder), ["bin", "busybox.exe", "history"]);
        assert_eq!(fs::read(unix.bin().join("ls.exe")).unwrap(), b"new");
    }

    #[tokio::test]
    async fn a_failure_leaves_nothing_and_leftovers_of_a_crash_are_no_obstacle() {
        let data = tempfile::tempdir().unwrap();
        let unix = on_windows(data.path());
        let blocked = unix.put(b"new", async |_| Err("blocked".into())).await;
        assert_eq!(blocked, Err("blocked".into()));
        assert!(names_in(data.path()).is_empty());

        fs::create_dir_all(unix.bin()).unwrap();
        fs::write(unix.bin().join("ls.exe"), "ne").unwrap();
        fs::write(unix.folder.join("busybox.new.exe"), "ne").unwrap();
        fs::write(unix.folder.join("history"), "ls\n").unwrap();
        assert_eq!(unix.program(), None);
        let blocked = unix.put(b"new", async |_| Err("blocked".into())).await;
        assert_eq!(blocked, Err("blocked".into()));
        assert_eq!(names_in(&unix.folder), ["bin", "history"]);
        unix.put(b"new", async |_| Ok(())).await.unwrap();
        assert_eq!(names_in(&unix.folder), ["bin", "busybox.exe", "history"]);
        assert_eq!(fs::read(unix.bin().join("ls.exe")).unwrap(), b"new");
    }

    /// Linux refuses to write to a program that runs, as Windows does.
    #[cfg(target_os = "linux")]
    #[tokio::test(start_paused = true)]
    async fn nothing_is_deleted_while_a_command_runs() {
        let data = tempfile::tempdir().unwrap();
        let unix = on_windows(data.path());
        fs::create_dir_all(unix.bin()).unwrap();
        fs::copy("/bin/sh", unix.bin().join("tail.exe")).unwrap();
        fs::copy("/bin/sh", unix.folder.join(PROGRAM)).unwrap();
        let mut command = std::process::Command::new(unix.bin().join("tail.exe"));
        command
            .args(["-c", "read line"])
            .stdin(std::process::Stdio::piped());
        let mut running = loop {
            match command.spawn() {
                // Another test started a program while the copy was still open here.
                Err(error) if error.kind() == ErrorKind::ExecutableFileBusy => {
                    std::thread::sleep(Duration::from_millis(10));
                }
                child => break child.unwrap(),
            }
        };

        let before = (names_in(&unix.folder), names_in(&unix.bin()));
        assert!(unix.remove().await.unwrap_err().starts_with("Close the"));
        let refused = unix.put(b"new", async |_| Ok(())).await.unwrap_err();
        assert!(refused.starts_with("Close the"), "{refused}");
        assert_eq!((names_in(&unix.folder), names_in(&unix.bin())), before);

        running.kill().unwrap();
        running.wait().unwrap();
        unix.remove().await.unwrap();
        assert!(names_in(data.path()).is_empty());
    }

    #[tokio::test]
    async fn terminals_find_the_commands_behind_everything_else() {
        let data = tempfile::tempdir().unwrap();
        let unix = on_windows(data.path());
        let join = |folders: &[&Path]| std::env::join_paths(folders).unwrap();
        let (one, two, bin) = (Path::new("/one"), Path::new("/two"), unix.bin());
        let with = |shell, path: &std::ffi::OsStr| {
            let mut command = CommandBuilder::new("shell");
            command.env_clear();
            command.env("PATH", path);
            unix.prepare(&mut command, shell);
            let value = |name| command.get_env(name).map(std::ffi::OsStr::to_owned);
            (value("PATH").unwrap(), value("HISTFILE"))
        };
        let own = join(&[one, two]);
        assert_eq!(with(LocalShell::Cmd, &own), (own.clone(), None));

        unix.put(b"new", async |_| Ok(())).await.unwrap();
        let all = join(&[one, two, &bin]);
        for shell in [LocalShell::Default, LocalShell::Cmd, LocalShell::PowerShell] {
            assert_eq!(with(shell, &own), (all.clone(), None));
        }
        let history = Some(unix.folder.join("history").into_os_string());
        let empty = Path::new("");
        for path in [&own, &join(&[one, two, empty]), &join(&[one, empty, two])] {
            assert_eq!(
                with(LocalShell::UnixCommands, path),
                (all.clone(), history.clone())
            );
        }
        assert_eq!(with(LocalShell::Cmd, &join(&[empty])).0, join(&[&bin]));
        for shell in [LocalShell::GitBash, LocalShell::Msys2, LocalShell::Cygwin] {
            assert_eq!(with(shell, &own), (own.clone(), None));
        }
        // The same folder on a stick, opened on another system.
        let elsewhere = UnixCommands {
            windows: false,
            ..on_windows(data.path())
        };
        assert_eq!((elsewhere.program(), elsewhere.download()), (None, None));
    }

    #[test]
    fn a_failed_download_names_the_reason_below() {
        let refused = io::Error::from(ErrorKind::ConnectionRefused);
        let outer = anyhow::Error::new(refused).context("error sending request");
        assert_eq!(innermost(&*outer), "connection refused");
    }

    #[test]
    fn the_names_for_other_shells_change_the_meaning_of_none() {
        let windows = "bash comp curl date echo expand fc find ftp hostname label mkdir more \
            mount ping print replace reset rmdir sort tar time timeout tree uptime where whoami";
        let others = "[ ar ash install lash link make man patch pdpmake sh test xxd";
        let rights_and_ports =
            "cdrop crond crontab drop ftpget ftpput httpd nc pdrop ssl_client su";
        for name in [windows, others, rights_and_ports]
            .iter()
            .flat_map(|names| names.split_whitespace())
        {
            assert!(!COMMANDS.contains(&name), "{name}");
        }
        assert!(COMMANDS.is_sorted_by(|one, next| one < next));
    }
}
