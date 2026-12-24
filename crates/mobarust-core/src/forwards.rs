//! Port forwards that are saved with a session or on their own.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub const MAX_FORWARDS: usize = 32;
pub const MAX_SAVED_TUNNELS: usize = 200;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ForwardKind {
    /// This computer listens, and the server reaches the target.
    Local,
    /// The server listens, and this computer reaches the target.
    Remote,
    /// This computer listens as a SOCKS5 proxy, and the client names the target.
    Dynamic,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PortForward {
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub name: String,
    pub kind: ForwardKind,
    #[serde(default = "loopback")]
    pub bind_host: String,
    /// 0 lets the system choose a free port.
    #[serde(default)]
    pub bind_port: u16,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub target_host: String,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub target_port: u16,
    /// Start it with the tab of the session.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub auto: bool,
}

/// A tunnel that runs without a tab. It signs in like the session it names.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SavedTunnel {
    pub id: Uuid,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub group: String,
    /// The saved SSH session to connect with.
    pub session: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub start_with_app: bool,
    /// How often to try again after the connection was lost.
    #[serde(default = "default_reconnects")]
    pub reconnects: u8,
    pub forward: PortForward,
}

fn loopback() -> String {
    "127.0.0.1".into()
}

fn default_reconnects() -> u8 {
    5
}

#[allow(clippy::trivially_copy_pass_by_ref)]
fn is_zero(port: &u16) -> bool {
    *port == 0
}

fn is_plain(value: &str, max: usize) -> bool {
    value.len() <= max && !value.chars().any(char::is_control)
}

fn is_host(value: &str) -> bool {
    !value.is_empty() && is_plain(value, 255) && !value.contains(char::is_whitespace)
}

/// `host:port` or `[::1]:port`; a port alone is on this computer.
fn split_address(text: &str) -> Option<(String, u16)> {
    let (host, port) = text.rsplit_once(':').unwrap_or(("127.0.0.1", text));
    let host = host
        .strip_prefix('[')
        .and_then(|host| host.strip_suffix(']'))
        .unwrap_or(host);
    let host = match host {
        "*" => "0.0.0.0",
        "" => "127.0.0.1",
        host => host,
    };
    Some((host.to_owned(), port.parse().ok()?))
}

impl PortForward {
    /// Reads the words of an OpenSSH or PuTTY configuration. It starts with the
    /// session as it did there, unless other computers could reach it.
    pub fn from_config(kind: ForwardKind, listen: &str, target: Option<&str>) -> Option<Self> {
        let (bind_host, bind_port) = split_address(listen)?;
        let (target_host, target_port) = match target {
            Some(target) => split_address(target)?,
            None => (String::new(), 0),
        };
        let auto = matches!(bind_host.as_str(), "127.0.0.1" | "localhost" | "::1");
        let forward = Self {
            name: String::new(),
            kind,
            bind_host,
            bind_port,
            target_host,
            target_port,
            auto,
        };
        forward.validate().is_ok().then_some(forward)
    }

    pub fn validate(&self) -> Result<(), &'static str> {
        if !is_plain(&self.name, 128) {
            return Err("a forward has a name that is too long or has control characters");
        }
        if !is_host(&self.bind_host) {
            return Err("a forward has no valid address to listen on");
        }
        if self.kind == ForwardKind::Dynamic {
            return if self.target_host.is_empty() && self.target_port == 0 {
                Ok(())
            } else {
                Err("a SOCKS proxy has no fixed target")
            };
        }
        if !is_host(&self.target_host) || self.target_port == 0 {
            return Err("a forward has no valid target");
        }
        Ok(())
    }
}

impl SavedTunnel {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.reconnects > 10 {
            return Err("a tunnel can try again up to 10 times");
        }
        if !is_plain(&self.group, 128) || !is_plain(&self.session, 128) || self.session.is_empty() {
            return Err("a saved tunnel has an invalid group or session");
        }
        self.forward.validate()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn configuration_words_become_forwards() {
        let read = |kind, listen, target| PortForward::from_config(kind, listen, target);
        let web = read(ForwardKind::Local, "8080", Some("db.internal:5432")).unwrap();
        assert_eq!((web.bind_host.as_str(), web.bind_port), ("127.0.0.1", 8080));
        assert_eq!(
            (web.target_host.as_str(), web.target_port),
            ("db.internal", 5432)
        );
        assert!(web.auto);
        let open = read(ForwardKind::Dynamic, "*:1080", None).unwrap();
        assert_eq!(open.bind_host, "0.0.0.0");
        assert!(!open.auto, "a port for everyone waits for the user");
        let six = read(ForwardKind::Remote, "[::1]:80", Some("[fe80::1]:81")).unwrap();
        assert_eq!(
            (six.bind_host.as_str(), six.target_host.as_str()),
            ("::1", "fe80::1")
        );
        assert!(read(ForwardKind::Local, "/tmp/socket", Some("a:1")).is_none());
        assert!(read(ForwardKind::Local, "80", None).is_none());
    }

    #[test]
    fn only_complete_forwards_are_valid() {
        let read = |text: &str| serde_json::from_str::<PortForward>(text).unwrap();
        let web = read(r#"{"kind":"local","bind_port":8080,"target_host":"web","target_port":80}"#);
        assert_eq!(web.bind_host, "127.0.0.1");
        assert!(web.validate().is_ok());
        assert!(read(r#"{"kind":"dynamic"}"#).validate().is_ok());
        for text in [
            r#"{"kind":"local"}"#,
            r#"{"kind":"remote","target_host":"a b","target_port":1}"#,
            r#"{"kind":"dynamic","target_host":"x","target_port":1}"#,
            r#"{"kind":"local","bind_host":"","target_host":"x","target_port":1}"#,
        ] {
            assert!(read(text).validate().is_err(), "{text}");
        }
        assert_eq!(
            serde_json::to_string(&read(r#"{"kind":"dynamic","bind_port":1080}"#)).unwrap(),
            r#"{"kind":"dynamic","bind_host":"127.0.0.1","bind_port":1080}"#
        );
    }
}
