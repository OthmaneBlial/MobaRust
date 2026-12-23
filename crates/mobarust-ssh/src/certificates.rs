//! OpenSSH user certificates: `<key>-cert.pub` next to a private key.

use crate::SshError;
use russh::client::AuthResult;
use russh::keys::ssh_key::certificate::CertType;
use russh::keys::{Certificate, HashAlg, PublicKey};
use serde::Serialize;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_CERTIFICATE_BYTES: u64 = 64 * 1024;

/// What a certificate allows, for the user to read.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CertificateInfo {
    pub key_id: String,
    /// The user names it signs in. Empty means every name.
    pub principals: Vec<String>,
    /// Seconds since 1970. `None` means no limit.
    pub valid_from: Option<u64>,
    pub valid_until: Option<u64>,
    /// The key that signed it.
    pub authority: String,
    pub state: CertificateState,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum CertificateState {
    Valid,
    Expired,
    NotYetValid,
    /// It belongs to another key, so it is not used.
    OtherKey,
    /// It names a server, not a user, so it is not used.
    ForServers,
}

fn path_for(key: &Path) -> PathBuf {
    let mut name = key.as_os_str().to_owned();
    name.push("-cert.pub");
    name.into()
}

fn read(key: &Path) -> Option<Certificate> {
    let file = std::fs::File::open(path_for(key)).ok()?;
    if !file.metadata().ok()?.is_file() {
        return None;
    }
    let mut text = String::new();
    file.take(MAX_CERTIFICATE_BYTES)
        .read_to_string(&mut text)
        .ok()?;
    Certificate::from_openssh(text.trim()).ok()
}

fn state(certificate: &Certificate, key: Option<&PublicKey>, now: u64) -> CertificateState {
    if certificate.cert_type() != CertType::User {
        CertificateState::ForServers
    } else if key.is_some_and(|key| key.key_data() != certificate.public_key()) {
        CertificateState::OtherKey
    } else if now < certificate.valid_after() {
        CertificateState::NotYetValid
    } else if now >= certificate.valid_before() {
        CertificateState::Expired
    } else {
        CertificateState::Valid
    }
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_secs())
}

/// The certificate to offer together with this key. An outdated one is offered
/// as well: the clock of the server decides.
pub(crate) fn for_key(path: &Path, key: &PublicKey) -> Option<Certificate> {
    read(path).filter(|certificate| {
        !matches!(
            state(certificate, Some(key), now()),
            CertificateState::ForServers | CertificateState::OtherKey
        )
    })
}

/// Says that the certificate is the likely reason when the server refuses.
pub(crate) fn explain(
    result: AuthResult,
    certificate: Option<&Certificate>,
) -> Result<AuthResult, SshError> {
    if !crate::made_progress(&result)
        && certificate
            .is_some_and(|certificate| state(certificate, None, now()) != CertificateState::Valid)
    {
        return Err(SshError::CertificateOutdated);
    }
    Ok(result)
}

/// Reads the certificate next to a private key. The private key is not opened.
#[must_use]
pub fn certificate_info(key: &Path) -> Option<CertificateInfo> {
    let certificate = read(key)?;
    let mut public = key.as_os_str().to_owned();
    public.push(".pub");
    let public = std::fs::read_to_string(public)
        .ok()
        .and_then(|text| PublicKey::from_openssh(text.trim()).ok());
    let limit = |time: u64, none: u64| (time != none).then_some(time);
    Some(CertificateInfo {
        key_id: certificate.key_id().to_owned(),
        principals: certificate.valid_principals().to_vec(),
        valid_from: limit(certificate.valid_after(), 0),
        valid_until: limit(certificate.valid_before(), u64::MAX),
        authority: certificate
            .signature_key()
            .fingerprint(HashAlg::Sha256)
            .to_string(),
        state: state(&certificate, public.as_ref(), now()),
    })
}
