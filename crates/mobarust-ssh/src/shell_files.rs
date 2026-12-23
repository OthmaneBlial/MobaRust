//! Files of a server that refuses SFTP: a fixed script reads and changes them,
//! and `scp` carries their contents.

use std::sync::Arc;
use std::time::Duration;

use tokio::io::{AsyncRead, AsyncWrite};
use tokio::sync::oneshot;

use crate::{
    MAX_SFTP_DIRECTORY_ENTRIES, MAX_SFTP_DIRECTORY_TEXT_BYTES, RemoteEntry, RemoteFacts,
    RemoteKind, SFTP_DIRECTORY_TYPE, SFTP_FILE_TYPE_MASK, SFTP_REGULAR_TYPE, SFTP_SYMLINK_TYPE,
    SshConnection, SshError, sftp_entry_path, shell_quote,
};

const LIMIT: Duration = Duration::from_secs(60);
const SMALL_OUTPUT: usize = 64 * 1024;

/// `show` prints one marked line for each name. Small systems have no `stat`:
/// there `ls` describes the file and `date` gives its time.
const SHOW: &str = r#"
l=; if stat -c %f . >/dev/null 2>&1; then style=gnu; elif stat -f %p . >/dev/null 2>&1; then style=bsd; else style=old; fi
show() {
  case $style in
    gnu) stat $l -c 'mobarust-file %f %s %Y %u %g %U|%G|%n' -- "$@" ;;
    bsd) stat $l -f 'mobarust-file %Xp %z %m %u %g %Su|%Sg|%N' -- "$@" ;;
    old) for f in "$@"; do echo "mobarust-old $(date -r "$f" +%s 2>/dev/null || echo -) $f"; ls $l -ldn -- "$f"; done ;;
  esac
}
"#;

const LIST: &str = r#"
if [ ! -d "$p" ]; then if [ -e "$p" ] || [ -L "$p" ]; then echo mobarust-folder; else echo mobarust-missing; fi; exit; fi
cd -- "$p" 2>/dev/null && ls >/dev/null 2>&1 || { echo mobarust-denied; exit; }
newline='
'
n=0; set --
for f in * .*; do
  case $f in .|..|*"$newline"*) continue ;; esac
  if [ -e "$f" ] || [ -L "$f" ]; then
    set -- "$@" "$f"; n=$((n + 1))
    if [ $n = 50 ]; then show "$@"; n=0; set --; fi
  fi
done
[ $n = 0 ] || show "$@"
echo mobarust-done
"#;

const FACTS: &str = r#"
if [ -e "$p" ] || { [ -z "$l" ] && [ -L "$p" ]; }; then show "$p"; echo mobarust-done; else echo mobarust-missing; fi
"#;

/// Never takes the place of something, and never moves into a folder unseen.
const RENAME: &str = r#"
if [ -e "$q" ] || [ -L "$q" ]; then echo mobarust-exists; else mv -- "$p" "$q" && echo mobarust-done; fi
"#;
const REPLACE: &str = r#"
if [ -d "$q" ]; then echo mobarust-folder; else mv -f -- "$p" "$q" && echo mobarust-done; fi
"#;
const REMOVE: &str = r#"
if [ -d "$p" ] && [ ! -L "$p" ]; then rmdir -- "$p" && echo mobarust-done
elif [ -e "$p" ] || [ -L "$p" ]; then rm -f -- "$p" && echo mobarust-done
else echo mobarust-missing; fi
"#;
const ATTRIBUTES: &str = r#"
if [ -L "$p" ]; then echo mobarust-link; exit; fi
if [ -n "$m" ]; then chmod "$m" "$p" || exit; fi
if [ -n "$t" ]; then touch -d "@$t" "$p" 2>/dev/null || touch -t "$(date -r "$t" +%Y%m%d%H%M.%S)" "$p" || exit; fi
echo mobarust-done
"#;

pub struct ShellFiles {
    connection: Arc<SshConnection>,
    has_scp: bool,
}

impl ShellFiles {
    /// Fails when the server runs no ordinary shell either.
    pub async fn open(connection: Arc<SshConnection>) -> Result<Self, SshError> {
        let answers = run(
            &connection,
            "echo mobarust-shell; command -v scp >/dev/null 2>&1 && echo mobarust-scp; :",
            SMALL_OUTPUT,
        )
        .await?;
        if !answers.iter().any(|answer| answer == "shell") {
            return Err(SshError::NoFileAccess);
        }
        Ok(Self {
            has_scp: answers.iter().any(|answer| answer == "scp"),
            connection,
        })
    }

    async fn act(&self, assignments: &str, script: &str) -> Result<(), SshError> {
        let answers = run(
            &self.connection,
            &format!("{assignments}\n{script}"),
            SMALL_OUTPUT,
        )
        .await?;
        finished(&answers)
    }

    pub async fn read_dir(&self, path: &str) -> Result<Vec<RemoteEntry>, SshError> {
        let script = format!("{SHOW}\np={}\n{LIST}", quote(path)?);
        let answers = run(&self.connection, &script, MAX_SFTP_DIRECTORY_TEXT_BYTES).await?;
        finished(&answers)?;
        let mut entries = Vec::new();
        for (name, entry) in described(&answers) {
            if entries.len() == MAX_SFTP_DIRECTORY_ENTRIES {
                return Err(SshError::SftpDirectoryTooLarge);
            }
            entries.push(RemoteEntry {
                path: sftp_entry_path(path, &name)?,
                name,
                ..entry
            });
        }
        Ok(entries)
    }

    /// The full path of a folder, without following links in it.
    pub async fn full_path(&self, path: &str) -> Result<String, SshError> {
        let script = format!(
            "p={}\ncd -- \"$p\" 2>/dev/null || {{ echo mobarust-missing; exit; }}\necho \"mobarust-at $(pwd)\"\necho mobarust-done",
            quote(path)?
        );
        let answers = run(&self.connection, &script, SMALL_OUTPUT).await?;
        finished(&answers)?;
        answers
            .iter()
            .find_map(|answer| answer.strip_prefix("at "))
            .filter(|path| path.starts_with('/'))
            .map(str::to_owned)
            .ok_or(SshError::SftpProtocol)
    }

    pub async fn facts(
        &self,
        path: &str,
        follow_link: bool,
    ) -> Result<Option<RemoteFacts>, SshError> {
        let link = if follow_link { "l=-L" } else { "" };
        let script = format!("{SHOW}\n{link}\np={}\n{FACTS}", quote(path)?);
        let answers = run(&self.connection, &script, SMALL_OUTPUT).await?;
        match finished(&answers) {
            Err(SshError::SftpPathMissing) => return Ok(None),
            result => result?,
        }
        let (_, entry) = described(&answers).next().ok_or(SshError::SftpProtocol)?;
        Ok(Some(RemoteFacts {
            kind: match entry {
                RemoteEntry {
                    is_directory: true, ..
                } => RemoteKind::Directory,
                RemoteEntry {
                    is_regular: true, ..
                } => RemoteKind::File,
                RemoteEntry {
                    is_symlink: true, ..
                } => RemoteKind::Symlink,
                _ => RemoteKind::Other,
            },
            size: entry.size,
            modified: entry
                .modified_unix_seconds
                .and_then(|seconds| u32::try_from(seconds).ok()),
            permissions: entry.permissions.map(|mode| mode & 0o7777),
        }))
    }

    pub async fn create_dir(&self, path: &str) -> Result<(), SshError> {
        self.act(
            &format!("p={}", quote(path)?),
            "mkdir -- \"$p\" && echo mobarust-done",
        )
        .await
    }

    pub async fn rename(&self, from: &str, to: &str) -> Result<(), SshError> {
        self.act(&format!("p={} q={}", quote(from)?, quote(to)?), RENAME)
            .await
    }

    /// One rename puts the finished copy in place, also over an old file.
    pub async fn promote(
        &self,
        temporary: &str,
        destination: &str,
        overwrite: bool,
    ) -> Result<(), SshError> {
        let paths = format!("p={} q={}", quote(temporary)?, quote(destination)?);
        self.act(&paths, if overwrite { REPLACE } else { RENAME })
            .await
    }

    pub async fn remove(&self, path: &str) -> Result<(), SshError> {
        self.act(&format!("p={}", quote(path)?), REMOVE).await
    }

    pub async fn set_attributes(
        &self,
        path: &str,
        modified: Option<u32>,
        permissions: Option<u32>,
    ) -> Result<(), SshError> {
        let mode = permissions.map_or(String::new(), |mode| format!("{:o}", mode & 0o7777));
        let time = modified.map_or(String::new(), |time| time.to_string());
        self.act(&format!("p={} m={mode} t={time}", quote(path)?), ATTRIBUTES)
            .await
    }

    pub async fn download<W, F>(
        &self,
        path: &str,
        destination: W,
        cancel: &mut oneshot::Receiver<()>,
        mut on_progress: F,
    ) -> Result<u64, SshError>
    where
        W: AsyncWrite + Unpin,
        F: FnMut(u64),
    {
        self.need_scp()?;
        self.connection
            .scp_download_with_cancel(plain(path), destination, cancel, |bytes, _| {
                on_progress(bytes);
            })
            .await
    }

    /// Writes into a new file only its owner can read. After an error nothing is left.
    pub async fn upload<R, F>(
        &self,
        source: R,
        size: u64,
        temporary: &str,
        cancel: &mut oneshot::Receiver<()>,
        on_progress: F,
    ) -> Result<u64, SshError>
    where
        R: AsyncRead + Unpin,
        F: FnMut(u64),
    {
        self.need_scp()?;
        self.act(
            &format!("p={}", quote(temporary)?),
            "umask 077; set -C; : > \"$p\" && echo mobarust-done",
        )
        .await?;
        let copied = self
            .connection
            .scp_upload_with_cancel(plain(temporary), size, source, cancel, on_progress)
            .await;
        if copied.is_err() {
            match self.remove(temporary).await {
                Ok(()) | Err(SshError::SftpPathMissing) => {}
                Err(_) => return Err(SshError::RemoteTemporaryCleanupFailed),
            }
        }
        copied
    }

    fn need_scp(&self) -> Result<(), SshError> {
        if self.has_scp {
            Ok(())
        } else {
            Err(SshError::NoCopyProgram)
        }
    }
}

/// A name that starts with "-" must not look like an option.
fn plain(path: &str) -> String {
    if path.starts_with('-') {
        format!("./{path}")
    } else {
        path.to_owned()
    }
}

fn quote(path: &str) -> Result<String, SshError> {
    shell_quote(&plain(path))
}

/// The marked lines of the answer. Login scripts may print other text.
async fn run(
    connection: &SshConnection,
    script: &str,
    output_limit: usize,
) -> Result<Vec<String>, SshError> {
    let output = connection
        .exec_bounded(b"sh", script.as_bytes(), output_limit, LIMIT)
        .await
        .map_err(|error| match error {
            SshError::RemoteMonitorOutputTooLarge => SshError::SftpDirectoryTooLarge,
            error => error,
        })?;
    let text = String::from_utf8_lossy(&output.stdout);
    let mut answers = Vec::new();
    let mut lines = text.lines();
    while let Some(line) = lines.next() {
        if let Some(answer) = line.strip_prefix("mobarust-") {
            answers.push(answer.to_owned());
            if answer.starts_with("old ") {
                answers.push(lines.next().unwrap_or_default().to_owned());
            }
        }
    }
    if answers.is_empty() {
        let reason = String::from_utf8_lossy(&output.stderr).to_ascii_lowercase();
        if reason.contains("denied") || reason.contains("not permitted") {
            return Err(SshError::SftpPermissionDenied);
        }
    }
    Ok(answers)
}

fn finished(answers: &[String]) -> Result<(), SshError> {
    match answers.last().map(String::as_str) {
        Some("done") => Ok(()),
        Some("missing") => Err(SshError::SftpPathMissing),
        Some("denied") => Err(SshError::SftpPermissionDenied),
        Some("exists") => Err(SshError::CopyDestinationExists),
        Some("folder") => Err(SshError::CopyDestinationFolder),
        Some("link") => Err(SshError::RemotePermissionsTargetSymlink),
        _ => Err(SshError::Sftp("the server refused the change".into())),
    }
}

fn described(answers: &[String]) -> impl Iterator<Item = (String, RemoteEntry)> + '_ {
    answers.iter().enumerate().filter_map(|(at, answer)| {
        if let Some(line) = answer.strip_prefix("file ") {
            stat_line(line)
        } else {
            let (time, name) = answer.strip_prefix("old ")?.split_once(' ')?;
            Some((
                name.to_owned(),
                ls_line(answers.get(at + 1)?, time.parse().ok())?,
            ))
        }
    })
}

fn entry(mode: u32, size: Option<u64>, modified: Option<u64>) -> RemoteEntry {
    let kind = mode & SFTP_FILE_TYPE_MASK;
    RemoteEntry {
        name: String::new(),
        path: String::new(),
        size,
        is_directory: kind == SFTP_DIRECTORY_TYPE,
        is_regular: kind == SFTP_REGULAR_TYPE,
        is_symlink: kind == SFTP_SYMLINK_TYPE,
        modified_unix_seconds: modified,
        uid: None,
        owner: None,
        gid: None,
        group: None,
        permissions: Some(mode),
    }
}

fn stat_line(line: &str) -> Option<(String, RemoteEntry)> {
    let mut fields = line.splitn(6, ' ');
    let mode = u32::from_str_radix(fields.next()?, 16).ok()?;
    let size = fields.next()?.parse().ok();
    let modified = fields.next()?.parse().ok();
    let uid = fields.next()?.parse().ok();
    let gid = fields.next()?.parse().ok();
    let mut names = fields.next()?.splitn(3, '|');
    let known = |name: &str| (!matches!(name, "" | "UNKNOWN")).then(|| name.to_owned());
    let (owner, group) = (known(names.next()?), known(names.next()?));
    Some((
        names.next()?.to_owned(),
        RemoteEntry {
            uid,
            owner,
            gid,
            group,
            ..entry(mode, size, modified)
        },
    ))
}

/// `-rw-r--r--    1 0        0             1234 Jan  1 12:00 name`
fn ls_line(line: &str, modified: Option<u64>) -> Option<RemoteEntry> {
    let mut fields = line.split_whitespace();
    let mode = fields.next()?.as_bytes();
    let kind = match mode.first()? {
        b'd' => SFTP_DIRECTORY_TYPE,
        b'-' => SFTP_REGULAR_TYPE,
        b'l' => SFTP_SYMLINK_TYPE,
        _ => 0,
    };
    let bits = mode.get(1..10)?;
    let mut permissions = 0;
    for (at, bit) in bits.iter().enumerate() {
        if !matches!(bit, b'-' | b'S' | b'T') {
            permissions |= 0o400 >> at;
        }
        permissions |= match (at, bit) {
            (2, b's' | b'S') => 0o4000,
            (5, b's' | b'S') => 0o2000,
            (8, b't' | b'T') => 0o1000,
            _ => 0,
        };
    }
    let uid = fields.nth(1)?.parse().ok();
    let gid = fields.next()?.parse().ok();
    let size = fields.next()?.parse().ok();
    Some(RemoteEntry {
        uid,
        gid,
        ..entry(kind | permissions, size, modified)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_descriptions_give_the_same_file() {
        let (name, by_stat) = stat_line("81a4 1234 1700000000 0 1000 root|UNKNOWN|a b|c").unwrap();
        assert_eq!(name, "a b|c");
        assert_eq!(by_stat.owner.as_deref(), Some("root"));
        assert_eq!(by_stat.group, None);
        let by_ls = ls_line(
            "-rw-r--r--    1 0        1000          1234 Nov 14 22:13 a b|c",
            Some(1_700_000_000),
        )
        .unwrap();
        for entry in [&by_stat, &by_ls] {
            assert!(entry.is_regular && !entry.is_directory);
            assert_eq!(entry.size, Some(1234));
            assert_eq!(entry.permissions, Some(0o100644));
            assert_eq!((entry.uid, entry.gid), (Some(0), Some(1000)));
        }
        let odd = ls_line("drwsr-S--T 2 5 6 4096 Jan 1 2020 x", None).unwrap();
        assert!(odd.is_directory);
        assert_eq!(odd.permissions.unwrap() & 0o7777, 0o7740);
        // A device file has two numbers in place of a size.
        assert!(
            !ls_line("crw-rw-rw- 1 0 0 1, 3 Jan 1 2020 null", None)
                .unwrap()
                .is_regular
        );
    }

    #[test]
    fn a_name_is_never_an_option() {
        assert_eq!(quote("-rf").unwrap(), "'./-rf'");
        assert_eq!(quote("it's").unwrap(), "'it'\\''s'");
        assert!(quote("two\nlines").is_err());
    }

    /// The scripts run in a real shell, on a folder of their own.
    #[cfg(unix)]
    #[test]
    fn the_scripts_list_and_change_files() {
        use std::io::Write as _;
        let folder = tempfile::tempdir().unwrap();
        let sh = |script: &str, small: bool| {
            let mut child = std::process::Command::new("sh")
                .current_dir(folder.path())
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::piped())
                .stderr(std::process::Stdio::null())
                .spawn()
                .unwrap();
            let without_stat = if small { "stat() { return 1; }\n" } else { "" };
            child
                .stdin
                .take()
                .unwrap()
                .write_all(format!("{without_stat}{script}").as_bytes())
                .unwrap();
            let output = child.wait_with_output().unwrap();
            let text = String::from_utf8(output.stdout).unwrap();
            let mut answers = Vec::new();
            let mut lines = text.lines();
            while let Some(line) = lines.next() {
                if let Some(answer) = line.strip_prefix("mobarust-") {
                    answers.push(answer.to_owned());
                    if answer.starts_with("old ") {
                        answers.push(lines.next().unwrap().to_owned());
                    }
                }
            }
            answers
        };
        std::fs::create_dir(folder.path().join("sub")).unwrap();
        std::fs::write(folder.path().join("it's $HOME"), b"four").unwrap();
        std::fs::write(folder.path().join(".hidden"), b"").unwrap();
        std::os::unix::fs::symlink("sub", folder.path().join("link")).unwrap();
        for small in [false, true] {
            let answers = sh(&format!("{SHOW}\np=.\n{LIST}"), small);
            finished(&answers).unwrap();
            let mut found = described(&answers).collect::<Vec<_>>();
            found.sort_by(|first, second| first.0.cmp(&second.0));
            let names = found
                .iter()
                .map(|(name, _)| name.as_str())
                .collect::<Vec<_>>();
            assert_eq!(names, [".hidden", "it's $HOME", "link", "sub"]);
            assert_eq!(found[1].1.size, Some(4));
            assert!(found[2].1.is_symlink && found[3].1.is_directory);
        }
        let paths =
            |from: &str, to: &str| format!("p={} q={}", quote(from).unwrap(), quote(to).unwrap());
        let act = |paths: String, script: &str| finished(&sh(&format!("{paths}\n{script}"), false));
        // A name in use is refused, and a finished copy never lands in a folder.
        assert!(matches!(
            act(paths(".hidden", "it's $HOME"), RENAME),
            Err(SshError::CopyDestinationExists)
        ));
        assert!(matches!(
            act(paths(".hidden", "link"), REPLACE),
            Err(SshError::CopyDestinationFolder)
        ));
        act(paths(".hidden", "it's $HOME"), REPLACE).unwrap();
        assert_eq!(
            std::fs::read(folder.path().join("it's $HOME")).unwrap(),
            b""
        );
        act("p='link'".into(), REMOVE).unwrap();
        assert!(folder.path().join("sub").is_dir());
        assert!(matches!(
            act("p='gone'".into(), REMOVE),
            Err(SshError::SftpPathMissing)
        ));
        act("p='sub' m=700 t=1700000000".into(), ATTRIBUTES).unwrap();
        let sub = std::fs::metadata(folder.path().join("sub")).unwrap();
        assert_eq!(
            sub.modified()
                .unwrap()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_secs(),
            1_700_000_000
        );
    }
}
