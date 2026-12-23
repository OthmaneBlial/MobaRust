//! Where the shell of a terminal is, for servers whose shell does not say it.

use std::time::Duration;

use serde::Serialize;

use crate::{SshConnection, SshError};

/// Finds the program in front of the terminal through `/proc`: our own parent is
/// the server process of this connection, and its child with a terminal is the
/// shell. It holds no single quote, so every login shell passes it on unchanged.
const SCRIPT: &str = r#"echo "mobarust-host $(uname -n 2>/dev/null)"
stat() { IFS= read -r l 2>/dev/null < "/proc/$1/stat" || return 1; n=${l#*\(}; n=${n%\)*}; r=${l##*\) }; }
[ -r /proc/self/stat ] || exit 0
p=$$
while :; do stat "$p" || exit 0; case $n in sshd*|dropbear*) break;; esac; set -- $r; [ "$2" -gt 1 ] || exit 0; p=$2; done
f=; c=0
for d in /proc/[0-9]*; do stat "${d#/proc/}" || continue; set -- $r; [ "$2" = "$p" ] && [ "$5" != 0 ] && { f=$6; c=$((c+1)); }; done
[ "$c" = 1 ] || exit 0
stat "$f" || exit 0
case $n in ssh|slogin|mosh*|telnet|rlogin|docker|podman|kubectl|lxc*|incus|machinectl|nsenter|tmux*|screen*|su|sudo|doas) echo mobarust-elsewhere; exit 0;; esac
d=$(readlink "/proc/$f/cwd" 2>/dev/null) && [ -d "$d" ] && echo "mobarust-folder $d""#;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalFolder {
    /// The name the server gives itself.
    pub host: Option<String>,
    pub folder: Option<String>,
    /// The terminal shows another host, a container or another user.
    pub elsewhere: bool,
}

impl SshConnection {
    /// shortcut: with two terminals on one connection the answer has no folder,
    /// as they cannot be told apart. The shell can still report it by itself.
    pub async fn terminal_folder(&self) -> Result<TerminalFolder, SshError> {
        let output = self
            .exec_bounded(
                format!("sh -c '{SCRIPT}'").as_bytes(),
                &[],
                16 * 1024,
                Duration::from_secs(5),
            )
            .await?;
        Ok(read_answer(&String::from_utf8_lossy(&output.stdout)))
    }
}

fn read_answer(text: &str) -> TerminalFolder {
    let mut answer = TerminalFolder::default();
    for line in text.lines() {
        let Some(line) = line.strip_prefix("mobarust-") else {
            continue;
        };
        if line == "elsewhere" {
            answer.elsewhere = true;
        } else if let Some(host) = line.strip_prefix("host ") {
            answer.host = Some(host.trim().to_owned()).filter(|host| !host.is_empty());
        } else if let Some(folder) = line.strip_prefix("folder ") {
            answer.folder = folder.starts_with('/').then(|| folder.to_owned());
        }
    }
    answer
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_marked_lines_count() {
        let answer = read_answer(
            "Welcome\nmobarust-host web-1\nfolder /etc\nmobarust-folder /srv/a folder\n",
        );
        assert_eq!(answer.host.as_deref(), Some("web-1"));
        assert_eq!(answer.folder.as_deref(), Some("/srv/a folder"));
        assert!(!answer.elsewhere);
        assert!(read_answer("mobarust-elsewhere").elsewhere);
        assert_eq!(
            read_answer("mobarust-folder relative"),
            TerminalFolder::default()
        );
    }

    #[cfg(unix)]
    #[test]
    fn the_script_runs_in_a_plain_shell() {
        assert!(!SCRIPT.contains('\''));
        let output = std::process::Command::new("sh")
            .args(["-c", SCRIPT])
            .output()
            .unwrap();
        assert!(output.status.success());
        assert_eq!(String::from_utf8_lossy(&output.stderr), "");
        let answer = read_answer(&String::from_utf8_lossy(&output.stdout));
        assert!(answer.host.is_some());
    }
}
