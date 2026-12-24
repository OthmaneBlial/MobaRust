//! What one SSH session asks for beyond its address and sign-in.

use serde::{Deserialize, Serialize};

use crate::forwards::{MAX_FORWARDS, PortForward};

const MAX_ARGUMENTS: usize = 64;
const MAX_COMMAND_BYTES: usize = 8 * 1024;

/// Every field stays out of the file while it has its default.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct SshOptions {
    /// How the first connection of the session leaves this computer.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub proxy: Option<Proxy>,
    /// Programs on the server may ask the agent of this computer to sign.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub agent_forwarding: bool,
    /// Compress the connection after the sign-in.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub compression: bool,
    #[serde(skip_serializing_if = "OldAlgorithms::is_default")]
    pub old_algorithms: OldAlgorithms,
    /// Forwarded X11 programs cannot see other windows. Sessions from before
    /// this choice existed keep full access.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub x11_limited: bool,
    #[serde(skip_serializing_if = "ShellStart::is_default")]
    pub start: ShellStart,
    /// Files beside the terminal. Without a choice the settings decide.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub files: Option<FilesPanel>,
    /// Port forwards of the session.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub forwards: Vec<PortForward>,
    /// The terminal runs over Mosh, which SSH only starts.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mosh: Option<Mosh>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Mosh {
    /// The first and last UDP port the server may take.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ports: Option<(u16, u16)>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FilesPanel {
    Always,
    Never,
}

/// What runs in the terminal after the sign-in.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ShellStart {
    /// The login shell. A startup command is typed into it.
    #[default]
    Shell,
    /// Only the startup command. The session ends with it.
    Command,
    CommandThenShell,
    /// A root shell. The user types the password into the terminal.
    Su,
    Sudo,
}

impl ShellStart {
    fn is_default(&self) -> bool {
        *self == Self::default()
    }
}

/// Weak algorithms that an old device still needs. All off by default, and only
/// used when the server knows nothing better.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct OldAlgorithms {
    pub sha1_key_exchange: bool,
    pub group1: bool,
    pub ssh_rsa_host_key: bool,
    pub aes_cbc: bool,
    pub hmac_sha1: bool,
}

impl OldAlgorithms {
    fn is_default(&self) -> bool {
        *self == Self::default()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Proxy {
    Socks5(ProxyServer),
    /// HTTP CONNECT.
    Http(ProxyServer),
    /// A program on this computer whose input and output are the connection. It
    /// starts without a shell. `%h`, `%p` and `%r` stand for host, port and user.
    Command {
        arguments: Vec<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProxyServer {
    pub host: String,
    pub port: u16,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    /// The name of the password in the vault, never the password.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub credential_ref: Option<String>,
}

impl SshOptions {
    pub fn is_default(&self) -> bool {
        *self == Self::default()
    }

    /// What is wrong, in words for the user.
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.forwards.len() > MAX_FORWARDS {
            return Err("a session can have up to 32 port forwards");
        }
        self.forwards.iter().try_for_each(PortForward::validate)?;
        if self
            .mosh
            .and_then(|mosh| mosh.ports)
            .is_some_and(|(first, last)| first == 0 || first > last)
        {
            return Err("the UDP ports of Mosh are invalid");
        }
        self.proxy.as_ref().map_or(Ok(()), Proxy::validate)
    }
}

impl Proxy {
    fn validate(&self) -> Result<(), &'static str> {
        match self {
            Self::Socks5(server) | Self::Http(server) => {
                let plain = |text: &str| {
                    !text.trim().is_empty()
                        && text.len() <= 255
                        && !text.chars().any(char::is_control)
                };
                if !plain(&server.host) || server.host.contains(char::is_whitespace) {
                    return Err("the address of the proxy is invalid");
                }
                if server.port == 0 {
                    return Err("the port of the proxy is invalid");
                }
                if [&server.username, &server.credential_ref]
                    .into_iter()
                    .flatten()
                    .any(|text| !plain(text))
                {
                    return Err("the login of the proxy is invalid");
                }
                if server.username.is_none() && server.credential_ref.is_some() {
                    return Err("the password of the proxy needs a user name");
                }
                Ok(())
            }
            Self::Command { arguments } => {
                if arguments.first().is_none_or(|program| program.is_empty()) {
                    return Err("the proxy command is empty");
                }
                if arguments.len() > MAX_ARGUMENTS
                    || arguments.iter().map(String::len).sum::<usize>() > MAX_COMMAND_BYTES
                {
                    return Err("the proxy command is too long");
                }
                if arguments.iter().any(|part| part.contains(char::is_control)) {
                    return Err("the proxy command has control characters");
                }
                Ok(())
            }
        }
    }
}

/// The words of a command written for a shell, or `None` when only a shell can
/// run it: pipes, variables, wildcards, several commands.
pub fn split_simple_command(text: &str) -> Option<Vec<String>> {
    let mut words = Vec::new();
    let mut word: Option<String> = None;
    let mut quote = None;
    let mut characters = text.chars();
    while let Some(character) = characters.next() {
        match (quote, character) {
            (Some(open), _) if open == character => quote = None,
            (Some('\''), _) => word.get_or_insert_default().push(character),
            (_, '$' | '`') => return None,
            (Some(_), '\\') => {
                let next = characters.next()?;
                let word = word.get_or_insert_default();
                if !matches!(next, '"' | '\\' | '$' | '`') {
                    word.push('\\');
                }
                word.push(next);
            }
            // On Windows it separates folders.
            (None, '\\') if !cfg!(windows) => {
                word.get_or_insert_default().push(characters.next()?);
            }
            (None, '"' | '\'') => {
                quote = Some(character);
                word.get_or_insert_default();
            }
            (None, '|' | '&' | ';' | '<' | '>' | '(' | ')' | '*' | '?' | '[' | '{' | '\n') => {
                return None;
            }
            (None, '~' | '#') if word.is_none() => return None,
            (None, _) if character.is_whitespace() => words.extend(word.take()),
            _ => word.get_or_insert_default().push(character),
        }
    }
    words.extend(word);
    if words.first().is_some_and(|first| first == "exec") {
        words.remove(0);
    }
    let assignment = words.first().is_some_and(|first| first.contains('='));
    (quote.is_none() && !words.is_empty() && !assignment).then_some(words)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn options_keep_their_form_in_the_file_and_refuse_nonsense() {
        let text = r#"{"proxy":{"kind":"socks5","host":"proxy.test","port":1080,"username":"ana","credential_ref":"proxy"}}"#;
        let options: SshOptions = serde_json::from_str(text).unwrap();
        assert_eq!(serde_json::to_string(&options).unwrap(), text);
        assert_eq!(options.validate(), Ok(()));
        assert_eq!(serde_json::to_string(&SshOptions::default()).unwrap(), "{}");
        assert!(
            serde_json::from_str::<SshOptions>(
                r#"{"proxy":{"kind":"http","host":"a","port":1,"password":"x"}}"#
            )
            .is_err()
        );
        for wrong in [
            r#"{"kind":"http","host":" ","port":80}"#,
            r#"{"kind":"http","host":"a\r\nb","port":80}"#,
            r#"{"kind":"http","host":"a","port":0}"#,
            r#"{"kind":"http","host":"a","port":80,"credential_ref":"b"}"#,
            r#"{"kind":"command","arguments":[]}"#,
            r#"{"kind":"command","arguments":["nc","a\nb"]}"#,
        ] {
            let proxy: Proxy = serde_json::from_str(wrong).unwrap();
            assert!(proxy.validate().is_err(), "{wrong}");
        }
    }

    #[test]
    fn a_command_for_a_shell_is_split_only_when_no_shell_is_needed() {
        let words = |text| split_simple_command(text);
        assert_eq!(
            words(r#"exec  nc -X 5 -x "my proxy:1080" '%h' %p"#).unwrap(),
            ["nc", "-X", "5", "-x", "my proxy:1080", "%h", "%p"]
        );
        assert_eq!(
            words(r#""C:\\Tools\\a b.exe" x"#).unwrap(),
            [r"C:\Tools\a b.exe", "x"]
        );
        #[cfg(not(windows))]
        assert_eq!(words(r"a\ b c").unwrap(), ["a b", "c"]);
        for shell in [
            "",
            "nc %h %p | tee log",
            "nc $HOST %p",
            "nc `cat host` %p",
            "a; b",
            "a && b",
            "nc %h %p 2>/dev/null",
            "~/bin/connect %h",
            "KEY=1 connect %h",
            "nc 'open",
        ] {
            assert_eq!(words(shell), None, "{shell}");
        }
    }
}
