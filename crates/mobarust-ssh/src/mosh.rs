//! Starts a Mosh server through an SSH connection.

use std::net::IpAddr;
use std::time::Duration;

use mobarust_core::ShellStart;

use crate::{SshConnection, SshError, shell_quote, startup_program};

/// What the Mosh client of this computer needs. The key stays out of logs.
pub struct MoshServer {
    pub address: IpAddr,
    pub port: u16,
    pub key: String,
}

const MISSING: u32 = 127;

impl SshConnection {
    /// The Mosh server outlives this connection, which can close afterwards.
    pub async fn start_mosh(&self, ports: Option<(u16, u16)>) -> Result<MoshServer, SshError> {
        let address = self.peer().ok_or_else(|| {
            SshError::Mosh(
                "Mosh needs a direct way to the server. This session uses a proxy or a jump host."
                    .into(),
            )
        })?;
        let script = server_script(
            &self.environment,
            self.startup_directory.as_deref(),
            self.startup_command.as_deref(),
            self.start,
            ports,
        )?;
        let command = format!("exec sh -c {}", quoted_lines(&script));
        let output = self
            .run_command(
                &command,
                64 * 1024,
                Duration::from_secs(30),
                std::future::pending(),
            )
            .await?;
        let text = String::from_utf8_lossy(&output.stdout);
        if let Some((port, key)) = text.lines().find_map(connect_line) {
            return Ok(MoshServer { address, port, key });
        }
        Err(SshError::Mosh(if output.exit_status == Some(MISSING) {
            "Mosh is not installed on the server. Install its package mosh, or turn Mosh off in this session.".into()
        } else if output.timed_out {
            "The Mosh server did not answer in time.".into()
        } else {
            let errors = String::from_utf8_lossy(&output.stderr);
            let reason = errors.lines().rfind(|line| !line.trim().is_empty());
            format!(
                "The Mosh server did not start: {}",
                reason.unwrap_or("it gave no reason").trim()
            )
        }))
    }
}

/// Every login shell passes this on as one word, with its line breaks.
fn quoted_lines(text: &str) -> String {
    format!("'{}'", text.replace('\'', "'\\''"))
}

fn server_script(
    environment: &[(String, String)],
    directory: Option<&str>,
    command: Option<&str>,
    start: ShellStart,
    ports: Option<(u16, u16)>,
) -> Result<String, SshError> {
    // A command does not get the search path of a terminal.
    let mut script = format!(
        "PATH=\"$PATH:/usr/local/bin:/opt/homebrew/bin:/opt/local/bin\"\ncommand -v mosh-server >/dev/null || exit {MISSING}\n"
    );
    for (name, value) in environment.iter().filter(|(name, _)| name != "TERM") {
        script += &format!("export {name}={}\n", quoted_lines(value));
    }
    if let Some(directory) = directory {
        script += &format!("cd -- {}\n", shell_quote(directory)?);
    }
    let ports = ports.map_or(String::new(), |(first, last)| format!(" -p {first}:{last}"));
    let program = startup_program(start, None, command).map_or(String::new(), |program| {
        format!(" -- sh -c {}", quoted_lines(&program))
    });
    // The language is only used when the server has none with UTF-8.
    script += &format!(
        "start() {{ mosh-server new -s -c 256 -l LANG=\"$1\"{ports}{program}; }}\nstart C.UTF-8 || start en_US.UTF-8\n"
    );
    Ok(script)
}

fn connect_line(line: &str) -> Option<(u16, String)> {
    let (port, key) = line.trim().strip_prefix("MOSH CONNECT ")?.split_once(' ')?;
    let plain = |character: char| character.is_ascii_alphanumeric() || "+/".contains(character);
    (key.len() == 22 && key.chars().all(plain)).then_some((port.parse().ok()?, key.to_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_whole_answer_of_the_server_counts() {
        assert_eq!(
            connect_line("MOSH CONNECT 60001 abcdefghijklmnopqr+/12\r"),
            Some((60001, "abcdefghijklmnopqr+/12".into()))
        );
        for bad in [
            "MOSH CONNECT 60001 short",
            "MOSH CONNECT 99999 abcdefghijklmnopqr+/12",
            "MOSH CONNECT 60001 abcdefghijklmnopqr+/1; id",
            "say MOSH CONNECT 60001 abcdefghijklmnopqr+/12",
        ] {
            assert_eq!(connect_line(bad), None, "{bad}");
        }
    }

    #[test]
    fn names_and_commands_stay_one_word_for_the_shell() {
        let script = server_script(
            &[("NOTE".into(), "it's; id".into())],
            Some("/srv/o'neill"),
            Some("echo 'a b'"),
            ShellStart::Command,
            Some((60010, 60020)),
        )
        .unwrap();
        assert!(script.contains("export NOTE='it'\\''s; id'"));
        assert!(script.contains("cd -- '/srv/o'\\''neill'"));
        assert!(script.contains(" -p 60010:60020 -- sh -c 'echo '\\''a b'\\'''"));
        assert!(server_script(&[], Some("a\nb"), None, ShellStart::Shell, None).is_err());
    }
}
