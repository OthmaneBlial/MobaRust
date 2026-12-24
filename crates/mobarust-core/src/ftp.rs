use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FtpSecurity {
    /// Nothing is encrypted.
    None,
    /// Encryption starts before the user name is sent.
    #[default]
    Explicit,
    /// Encrypted from the first byte, usually on port 990.
    Implicit,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct FtpOptions {
    pub security: FtpSecurity,
    /// SHA-256 of a certificate the user trusts although this computer does not.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trusted_certificate: Option<String>,
}

impl FtpOptions {
    pub(crate) fn is_valid(&self) -> bool {
        self.trusted_certificate
            .as_deref()
            .is_none_or(is_fingerprint)
    }
}

/// `AB:CD:…`, the usual way to show SHA-256 of a certificate.
pub(crate) fn is_fingerprint(text: &str) -> bool {
    text.split(':').count() == 32
        && text
            .split(':')
            .all(|part| part.len() == 2 && part.bytes().all(|byte| byte.is_ascii_hexdigit()))
}
