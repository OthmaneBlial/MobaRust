//! What a remote desktop session keeps besides its display profile.

use serde::{Deserialize, Serialize};

use crate::{SessionId, ftp::is_fingerprint};

fn is_false(value: &bool) -> bool {
    !value
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct DesktopOptions {
    /// SHA-256 of a certificate the user trusts although this computer does not.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trusted_certificate: Option<String>,
    /// The SSH session whose server opens the connection.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub through: Option<SessionId>,
    /// RDP only: sends keys instead of characters, for this Windows keyboard layout.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub keyboard_layout: Option<u32>,
    #[serde(skip_serializing_if = "is_false")]
    pub view_only: bool,
    /// Keeps the saved resolution instead of the size of the tab.
    #[serde(skip_serializing_if = "is_false")]
    pub fixed_size: bool,
    /// Asks for one remote pixel per pixel of a high-density screen.
    #[serde(skip_serializing_if = "is_false")]
    pub sharp: bool,
}

impl DesktopOptions {
    pub(crate) fn is_valid(&self) -> bool {
        self.trusted_certificate
            .as_deref()
            .is_none_or(is_fingerprint)
            && self.keyboard_layout != Some(0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_was_chosen_is_written() {
        assert_eq!(
            serde_json::to_string(&DesktopOptions::default()).unwrap(),
            "{}"
        );
        let chosen: DesktopOptions =
            serde_json::from_str(r#"{"view_only":true,"keyboard_layout":1036}"#).unwrap();
        assert!(chosen.view_only && chosen.is_valid());
        assert_eq!(chosen.keyboard_layout, Some(0x40c));
        let wrong = DesktopOptions {
            trusted_certificate: Some("AB:CD".into()),
            ..Default::default()
        };
        assert!(!wrong.is_valid());
    }
}
