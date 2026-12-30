//! The user's key files: list them, create new ones, and read the agent.
//! Nothing here changes or replaces a file that already exists.

use crate::certificates::{CertificateInfo, certificate_info};
use crate::{SshError, private_key_is_encrypted, rsa::RsaSigner};
use aws_lc_rs::encoding::{AsDer, Pkcs8V1Der};
use aws_lc_rs::rsa::{KeyPair, KeySize};
use russh::keys::ssh_key::private::{KeypairData, RsaKeypair, RsaPrivateKey};
use russh::keys::ssh_key::{LineEnding, Mpint, public::KeyData, public::RsaPublicKey};
use russh::keys::{Algorithm, EcdsaCurve, HashAlg, PrivateKey, PublicKey};
use serde::{Deserialize, Serialize};
use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use zeroize::Zeroizing;

const MAX_KEY_FILE_BYTES: u64 = 64 * 1024;
/// A folder with more files than this is not a folder of keys.
const MAX_FILES: usize = 2000;
const RESERVED_NAMES: [&str; 5] = [
    "authorized_keys",
    "config",
    "environment",
    "known_hosts",
    "rc",
];

/// The public half of a key, as people compare it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyFacts {
    pub algorithm: String,
    pub bits: Option<u32>,
    pub sha256: String,
    pub md5: String,
    pub comment: String,
    /// The line for `authorized_keys`.
    pub public_key: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyFile {
    pub name: String,
    pub path: PathBuf,
    /// Missing when the public half is only readable with the passphrase.
    pub key: Option<KeyFacts>,
    /// `None` when only the public key is here.
    pub encrypted: Option<bool>,
    pub certificate: Option<CertificateInfo>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum NewKeyKind {
    Ed25519,
    EcdsaP256,
    EcdsaP384,
    EcdsaP521,
    Rsa3072,
    Rsa4096,
}

#[derive(Debug, thiserror::Error)]
pub enum KeyFileError {
    #[error("The folder of the keys could not be read.")]
    Folder,
    #[error("Use a file name of letters, digits, dots, dashes and underscores.")]
    Name,
    #[error("{0} exists already. MobaRust never replaces a key file.")]
    Exists(String),
    #[error("The comment must fit on one line.")]
    Comment,
    #[error("The key could not be created.")]
    Create,
    #[error("The key file could not be written: {0}")]
    Write(std::io::ErrorKind),
}

impl KeyFacts {
    fn new(key: &PublicKey) -> Option<Self> {
        let comment = one_line(&String::from_utf8_lossy(key.comment().as_bytes()));
        let mut key = key.clone();
        key.set_comment(comment.as_str());
        let bytes = key.to_bytes().ok()?;
        let bits = match key.key_data() {
            KeyData::Rsa(key) => key
                .n()
                .as_positive_bytes()
                .map(|n| u32::try_from(n.len()).unwrap_or(0) * 8 - n[0].leading_zeros()),
            KeyData::Ecdsa(_) => match key.algorithm() {
                Algorithm::Ecdsa { curve } => Some(match curve {
                    EcdsaCurve::NistP256 => 256,
                    EcdsaCurve::NistP384 => 384,
                    EcdsaCurve::NistP521 => 521,
                }),
                _ => None,
            },
            KeyData::Ed25519(_) => Some(256),
            _ => None,
        };
        let md5 = md5::compute(&bytes).0.map(|byte| format!("{byte:02x}"));
        Some(Self {
            algorithm: match key.algorithm() {
                Algorithm::Ed25519 => "Ed25519".into(),
                Algorithm::Ecdsa { .. } => "ECDSA".into(),
                Algorithm::Rsa { .. } => "RSA".into(),
                Algorithm::Dsa => "DSA".into(),
                Algorithm::SkEd25519 => "Ed25519 on a security key".into(),
                Algorithm::SkEcdsaSha2NistP256 => "ECDSA on a security key".into(),
                other => other.to_string(),
            },
            bits,
            sha256: key.fingerprint(HashAlg::Sha256).to_string(),
            md5: format!("MD5:{}", md5.join(":")),
            comment,
            public_key: key.to_openssh().ok()?,
        })
    }
}

fn one_line(text: &str) -> String {
    text.replace(char::is_control, " ").trim().to_owned()
}

fn read_text(path: &Path) -> Option<Zeroizing<String>> {
    let file = File::open(path).ok()?;
    let metadata = file.metadata().ok()?;
    if !metadata.is_file() || metadata.len() > MAX_KEY_FILE_BYTES {
        return None;
    }
    let mut text = Zeroizing::new(String::new());
    file.take(MAX_KEY_FILE_BYTES)
        .read_to_string(&mut text)
        .ok()?;
    Some(text)
}

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    name.into()
}

fn is_private(text: &str) -> bool {
    text.starts_with("PuTTY-User-Key-File-")
        || text
            .lines()
            .take(5)
            .any(|line| line.starts_with("-----BEGIN ") && line.trim_end().ends_with(" KEY-----"))
            && text.contains("PRIVATE KEY")
}

/// The part of a private key file that is readable without its passphrase.
fn public_half(text: &str) -> Option<PublicKey> {
    if let Ok(key) = PrivateKey::from_openssh(text) {
        return Some(key.public_key().clone());
    }
    if let Some(signer) = RsaSigner::from_pem(text) {
        return signer.public_key();
    }
    if text.starts_with("PuTTY-User-Key-File-") {
        let mut lines = text.lines();
        let mut comment = "";
        let count = loop {
            let line = lines.next()?;
            if let Some(text) = line.strip_prefix("Comment: ") {
                comment = text;
            } else if let Some(count) = line.strip_prefix("Public-Lines: ") {
                break count.trim().parse::<usize>().ok()?;
            }
        };
        let encoded = lines.take(count).map(str::trim).collect::<String>();
        use base64::Engine as _;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(encoded)
            .ok()?;
        let mut key = PublicKey::from_bytes(&bytes).ok()?;
        key.set_comment(comment);
        return Some(key);
    }
    russh::keys::decode_secret_key(text, None)
        .ok()
        .map(|key| key.public_key().clone())
}

/// Reads one private key file, or a public key that has no private half here.
fn read_key(path: &Path) -> Option<KeyFile> {
    let name = path.file_name()?.to_string_lossy().into_owned();
    let text = read_text(path)?;
    let beside = |suffix| {
        read_text(&with_suffix(path, suffix))
            .and_then(|text| PublicKey::from_openssh(text.trim()).ok())
    };
    if is_private(&text) {
        // The `.pub` file has the comment of an encrypted key. It only counts
        // when it belongs to this key.
        let public = public_half(&text);
        let public = match (public, beside(".pub")) {
            (Some(key), Some(file)) if key.key_data() == file.key_data() => Some(file),
            (Some(key), _) => Some(key),
            (None, file) => file,
        };
        return Some(KeyFile {
            encrypted: Some(private_key_is_encrypted(&text)),
            certificate: certificate_info(path),
            key: public.as_ref().and_then(KeyFacts::new),
            path: path.to_owned(),
            name,
        });
    }
    let private = name.strip_suffix(".pub")?;
    if name.ends_with("-cert.pub") || path.with_file_name(private).exists() {
        return None;
    }
    let key = PublicKey::from_openssh(text.trim()).ok()?;
    Some(KeyFile {
        key: KeyFacts::new(&key),
        encrypted: None,
        certificate: None,
        path: path.to_owned(),
        name,
    })
}

/// Lists the keys of a folder. A folder that does not exist has no keys.
pub fn list_key_files(folder: &Path) -> Result<Vec<KeyFile>, KeyFileError> {
    let entries = match std::fs::read_dir(folder) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(_) => return Err(KeyFileError::Folder),
    };
    let mut keys: Vec<_> = entries
        .take(MAX_FILES)
        .filter_map(|entry| read_key(&entry.ok()?.path()))
        .collect();
    keys.sort_by_key(|key| key.name.to_lowercase());
    Ok(keys)
}

fn valid_name(name: &str) -> bool {
    let plain = |c: char| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '@');
    (1..=100).contains(&name.len())
        && name.chars().all(plain)
        && !name.starts_with(['.', '-'])
        && !name.ends_with('.')
        && !name.ends_with(".pub")
        && !RESERVED_NAMES.contains(&name)
}

/// Creates a key pair in `folder`. Existing files are never touched.
pub fn create_key_file(
    folder: &Path,
    name: &str,
    kind: NewKeyKind,
    comment: &str,
    passphrase: &str,
) -> Result<KeyFile, KeyFileError> {
    if !valid_name(name) {
        return Err(KeyFileError::Name);
    }
    if comment.chars().any(char::is_control) || comment.len() > 500 {
        return Err(KeyFileError::Comment);
    }
    let path = folder.join(name);
    let public_path = with_suffix(&path, ".pub");
    for path in [&path, &public_path] {
        if path.symlink_metadata().is_ok() {
            return Err(exists(path));
        }
    }
    let mut key = generate(kind).ok_or(KeyFileError::Create)?;
    key.set_comment(comment.trim());
    let public = key
        .public_key()
        .to_openssh()
        .map_err(|_| KeyFileError::Create)?;
    if !passphrase.is_empty() {
        key = key
            .encrypt(&mut russh::keys::key::safe_rng(), passphrase)
            .map_err(|_| KeyFileError::Create)?;
    }
    let private = key
        .to_openssh(LineEnding::LF)
        .map_err(|_| KeyFileError::Create)?;
    create_folder(folder).map_err(|error| KeyFileError::Write(error.kind()))?;
    write_new(&path, private.as_bytes(), 0o600)?;
    if let Err(error) = write_new(&public_path, format!("{public}\n").as_bytes(), 0o644) {
        // Only the file written a moment ago, so no half of a pair stays.
        let _ = std::fs::remove_file(&path);
        return Err(error);
    }
    read_key(&path).ok_or(KeyFileError::Create)
}

fn exists(path: &Path) -> KeyFileError {
    KeyFileError::Exists(
        path.file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into(),
    )
}

fn create_folder(folder: &Path) -> std::io::Result<()> {
    #[cfg_attr(not(unix), allow(unused_mut))]
    let mut builder = std::fs::DirBuilder::new();
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    match builder.create(folder) {
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => Ok(()),
        other => other,
    }
}

fn write_new(path: &Path, bytes: &[u8], mode: u32) -> Result<(), KeyFileError> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, mode);
    #[cfg(not(unix))]
    let _ = mode;
    let mut file = options.open(path).map_err(|error| match error.kind() {
        std::io::ErrorKind::AlreadyExists => exists(path),
        kind => KeyFileError::Write(kind),
    })?;
    file.write_all(bytes)
        .and_then(|()| file.sync_all())
        .map_err(|error| {
            let _ = std::fs::remove_file(path);
            KeyFileError::Write(error.kind())
        })
}

fn generate(kind: NewKeyKind) -> Option<PrivateKey> {
    let curve = |curve| Algorithm::Ecdsa { curve };
    let algorithm = match kind {
        NewKeyKind::Ed25519 => Algorithm::Ed25519,
        NewKeyKind::EcdsaP256 => curve(EcdsaCurve::NistP256),
        NewKeyKind::EcdsaP384 => curve(EcdsaCurve::NistP384),
        NewKeyKind::EcdsaP521 => curve(EcdsaCurve::NistP521),
        NewKeyKind::Rsa3072 => return generate_rsa(KeySize::Rsa3072),
        NewKeyKind::Rsa4096 => return generate_rsa(KeySize::Rsa4096),
    };
    PrivateKey::random(&mut russh::keys::key::safe_rng(), algorithm).ok()
}

/// AWS-LC makes RSA keys (ADR 0034) and hands them out as PKCS#8.
fn generate_rsa(size: KeySize) -> Option<PrivateKey> {
    let pair = KeyPair::generate(size).ok()?;
    let der: Pkcs8V1Der<'_> = pair.as_der().ok()?;
    let (info, _) = element(0x30, der.as_ref())?;
    let (_version, rest) = element(2, info)?;
    let (_algorithm, rest) = element(0x30, rest)?;
    let (key, _) = element(4, rest)?;
    let (mut fields, _) = element(0x30, key)?;
    let mut numbers = Vec::new();
    // Version, n, e, d, p, q, d mod p-1, d mod q-1, 1/q mod p.
    for _ in 0..9 {
        let (number, rest) = element(2, fields)?;
        numbers.push(Mpint::from_positive_bytes(number));
        fields = rest;
    }
    let [_, n, e, d, p, q, _, _, iqmp] = numbers.try_into().ok()?;
    let pair = RsaKeypair::new(
        RsaPublicKey::new(e, n).ok()?,
        RsaPrivateKey::new(d, iqmp, p, q).ok()?,
    )
    .ok()?;
    PrivateKey::new(KeypairData::Rsa(pair), "").ok()
}

/// Splits one DER element with this tag off the front.
fn element(tag: u8, data: &[u8]) -> Option<(&[u8], &[u8])> {
    let (&[found, length], rest) = data.split_first_chunk()?;
    if found != tag {
        return None;
    }
    let (length, rest) = if length < 0x80 {
        (usize::from(length), rest)
    } else {
        let (bytes, rest) = rest.split_at_checked(usize::from(length & 0x7f))?;
        let length = bytes.iter().try_fold(0usize, |sum, byte| {
            Some(sum.checked_mul(256)? + usize::from(*byte))
        })?;
        (length, rest)
    };
    rest.split_at_checked(length)
}

/// The public keys that the SSH agent of this computer holds.
pub async fn list_agent_keys() -> Result<Vec<KeyFacts>, SshError> {
    let keys = tokio::time::timeout(crate::AGENT_CONNECT_TIMEOUT, async {
        crate::connect_default_agent()
            .await?
            .request_identities()
            .await
    })
    .await
    .map_err(|_| SshError::AgentUnavailable)?
    .map_err(|_| SshError::AgentUnavailable)?;
    Ok(keys
        .iter()
        .filter_map(|identity| {
            let mut key = identity.public_key().into_owned();
            key.set_comment(identity.comment());
            KeyFacts::new(&key)
        })
        .collect())
}

#[cfg(test)]
#[path = "key_files_test.rs"]
mod tests;
