//! The web page of a device, for a session that opens it.

use serde::{Deserialize, Serialize};

use crate::{SessionId, ftp::is_fingerprint};

const MAX_ADDRESS: usize = 8 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WebOptions {
    pub address: String,
    /// SHA-256 of a certificate the user trusts although this computer does not.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trusted_certificate: Option<String>,
    /// The SSH session whose server fetches the page.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub through: Option<SessionId>,
}

impl WebOptions {
    /// The host and port, for the list of sessions. The desktop program reads the address
    /// with a real parser before it opens it.
    pub fn server(&self) -> Option<(String, u16)> {
        let (scheme, rest) = self.address.split_once("://")?;
        let usual = match scheme {
            "http" => 80,
            "https" => 443,
            _ => return None,
        };
        let server = rest.split(['/', '?', '#']).next()?;
        let (host, port) = match server.rsplit_once(':') {
            Some((host, port)) if !port.contains(']') => (host, port.parse().ok()?),
            _ => (server, usual),
        };
        let host = host.trim_start_matches('[').trim_end_matches(']');
        (!host.is_empty() && !host.contains('@') && port > 0).then(|| (host.to_owned(), port))
    }

    pub(crate) fn is_valid(&self) -> bool {
        self.server().is_some()
            && self.address.len() <= MAX_ADDRESS
            && !self
                .address
                .chars()
                .any(|character| character.is_control() || character.is_whitespace())
            && self
                .trusted_certificate
                .as_deref()
                .is_none_or(is_fingerprint)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_address_is_a_plain_web_address() {
        let valid = |address: &str| {
            WebOptions {
                address: address.into(),
                trusted_certificate: None,
                through: None,
            }
            .is_valid()
        };
        for (address, host, port) in [
            ("https://10.0.0.1/", "10.0.0.1", 443),
            ("http://switch.lan:8080/ui?x=a@b", "switch.lan", 8080),
            ("https://[fd00::1]:8443", "fd00::1", 8443),
            ("http://[fd00::1]/", "fd00::1", 80),
        ] {
            assert!(valid(address), "{address}");
            let web = WebOptions {
                address: address.into(),
                trusted_certificate: None,
                through: None,
            };
            assert_eq!(web.server(), Some((host.into(), port)));
        }
        for address in [
            "",
            "10.0.0.1",
            "https://",
            "https:///x",
            "https://10.0.0.1:0/",
            "https://10.0.0.1:99999/",
            "file:///etc/passwd",
            "javascript://x",
            "https://admin:secret@10.0.0.1/",
            "https://10.0.0.1/ x",
            "https://10.0.0.1/\n",
        ] {
            assert!(!valid(address), "{address:?}");
        }
    }
}
