//! Looks at a `known_hosts` file and takes lines out of it. Every other line
//! keeps its bytes, also the ones MobaRust does not understand.

use aws_lc_rs::hmac;
use base64::Engine as _;
use base64::engine::general_purpose::{STANDARD as BASE64, STANDARD_NO_PAD as BASE64_NO_PAD};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::Path;

const MAX_KNOWN_HOSTS_BYTES: u64 = 16 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownHost {
    /// The first line of the file is 0.
    pub line: usize,
    /// Empty when the file keeps only a hash of the name.
    pub names: Vec<String>,
    /// `cert-authority` or `revoked`.
    pub marker: Option<String>,
    pub algorithm: String,
    pub sha256: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownHostsPage {
    /// Changes with every change of the file.
    pub revision: String,
    pub total: usize,
    pub found: usize,
    pub hosts: Vec<KnownHost>,
}

#[derive(Debug, thiserror::Error)]
pub enum KnownHostsError {
    #[error("The known hosts file could not be read.")]
    Read,
    #[error("The known hosts file is too large.")]
    TooLarge,
    #[error(
        "The known hosts file has changed in the meantime. Look at it again, then remove the host."
    )]
    Changed,
    #[error("The known hosts file could not be written. It is unchanged.")]
    Write,
}

fn read(path: &Path) -> Result<Vec<u8>, KnownHostsError> {
    let file = match std::fs::File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(_) => return Err(KnownHostsError::Read),
    };
    if !file.metadata().is_ok_and(|metadata| metadata.is_file()) {
        return Err(KnownHostsError::Read);
    }
    let mut bytes = Vec::new();
    file.take(MAX_KNOWN_HOSTS_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| KnownHostsError::Read)?;
    if bytes.len() as u64 > MAX_KNOWN_HOSTS_BYTES {
        return Err(KnownHostsError::TooLarge);
    }
    Ok(bytes)
}

fn revision(bytes: &[u8]) -> String {
    BASE64.encode(Sha256::digest(bytes))
}

/// One host line, and whether its name is hashed: `|1|salt|hash`.
fn parse(line: usize, bytes: &[u8]) -> Option<(KnownHost, Option<&str>)> {
    let text = std::str::from_utf8(bytes).ok()?.trim();
    if text.starts_with('#') {
        return None;
    }
    let mut fields = text.split_ascii_whitespace();
    let mut names = fields.next()?;
    let marker = names.strip_prefix('@').map(str::to_owned);
    if marker.is_some() {
        names = fields.next()?;
    }
    let algorithm = fields.next()?;
    let key = BASE64.decode(fields.next()?).ok()?;
    // A key repeats its type, so a line of words is no host.
    let (length, rest) = key.split_first_chunk()?;
    if rest.get(..u32::from_be_bytes(*length) as usize)? != algorithm.as_bytes() {
        return None;
    }
    let hashed = names.starts_with("|1|").then_some(names);
    Some((
        KnownHost {
            line,
            names: if hashed.is_some() {
                Vec::new()
            } else {
                names.split(',').map(str::to_owned).collect()
            },
            marker,
            algorithm: algorithm.to_owned(),
            sha256: format!("SHA256:{}", BASE64_NO_PAD.encode(Sha256::digest(&key))),
        },
        hashed,
    ))
}

fn hash_matches(hashed: &str, name: &str) -> bool {
    let mut parts = hashed.split('|').skip(2);
    let mut decoded = || BASE64.decode(parts.next()?).ok();
    let (Some(salt), Some(hash)) = (decoded(), decoded()) else {
        return false;
    };
    let key = hmac::Key::new(hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, &salt);
    hmac::verify(&key, name.as_bytes(), &hash).is_ok()
}

/// `host:2222` as people type it, and as the file writes it: `[host]:2222`.
fn spellings(search: &str) -> Vec<String> {
    let mut all = vec![search.to_owned()];
    if !search.starts_with('[')
        && let Some((host, port)) = search.rsplit_once(':')
        && !host.contains(':')
        && port.parse::<u16>().is_ok()
    {
        all.push(if port == "22" {
            host.to_owned()
        } else {
            format!("[{host}]:{port}")
        });
    }
    all
}

/// Lists the hosts whose name contains `search`. A hashed name is only found
/// by the exact name, because the file does not say more.
pub fn list_known_hosts(
    path: &Path,
    search: &str,
    limit: usize,
) -> Result<KnownHostsPage, KnownHostsError> {
    let bytes = read(path)?;
    let search = spellings(&search.trim().to_lowercase());
    let (mut total, mut found, mut hosts) = (0, 0, Vec::new());
    for (line, bytes) in bytes.split_inclusive(|byte| *byte == b'\n').enumerate() {
        let Some((host, hashed)) = parse(line, bytes) else {
            continue;
        };
        total += 1;
        let matches = search.iter().any(|search| match hashed {
            _ if search.is_empty() => true,
            Some(hashed) => hash_matches(hashed, search),
            None => host
                .names
                .iter()
                .any(|name| name.to_lowercase().contains(search.as_str())),
        });
        if matches {
            found += 1;
            if hosts.len() < limit {
                hosts.push(host);
            }
        }
    }
    Ok(KnownHostsPage {
        revision: revision(&bytes),
        total,
        found,
        hosts,
    })
}

/// Takes host lines out of the file the user looked at.
pub fn remove_known_hosts(path: &Path, seen: &str, lines: &[usize]) -> Result<(), KnownHostsError> {
    // A link stays a link: the file behind it changes.
    let path = &path.canonicalize().map_err(|_| KnownHostsError::Read)?;
    let bytes = read(path)?;
    if revision(&bytes) != seen {
        return Err(KnownHostsError::Changed);
    }
    let folder = path.parent().ok_or(KnownHostsError::Write)?;
    let write = || -> std::io::Result<()> {
        let mut file = tempfile::NamedTempFile::new_in(folder)?;
        for (line, bytes) in bytes.split_inclusive(|byte| *byte == b'\n').enumerate() {
            // Comments and unknown lines stay, whatever the caller says.
            if !lines.contains(&line) || parse(line, bytes).is_none() {
                file.write_all(bytes)?;
            }
        }
        file.as_file()
            .set_permissions(std::fs::metadata(path)?.permissions())?;
        file.as_file().sync_all()?;
        // shortcut: a line that ssh adds in this very moment is lost, lock the
        // file if OpenSSH ever starts to lock it.
        file.persist(path).map_err(|error| error.error)?;
        Ok(())
    };
    write().map_err(|_| KnownHostsError::Write)
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: &str =
        "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIJdD7y3aLq454yWBdwLWbieU1ebz9/cu7/QEXn9OIeZJ";
    fn hashed(name: &str) -> String {
        let key = hmac::Key::new(hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, b"twenty bytes of salt");
        let hash = hmac::sign(&key, name.as_bytes());
        format!(
            "|1|{}|{}",
            BASE64.encode(b"twenty bytes of salt"),
            BASE64.encode(hash)
        )
    }

    #[test]
    fn lines_are_found_and_removed_without_touching_the_rest() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("known_hosts");
        assert_eq!(list_known_hosts(&path, "", 10).unwrap().total, 0);
        let text = [
            "# my servers\r\n".to_owned(),
            format!("web.lab,10.0.0.5 {KEY} comment\r\n"),
            "\n".into(),
            "this is not a host\n".into(),
            format!("[db.lab]:2222 {KEY}\n"),
            format!("{} {KEY}\n", hashed("secret.lab")),
            format!("{} {KEY}\n", hashed("[secret.lab]:2222")),
            format!("@revoked *.lab {KEY}\n"),
            format!("last.lab {KEY}"),
        ];
        let mut bytes = text.concat().into_bytes();
        // Bytes that are not text must survive as well.
        bytes.splice(0..0, *b"# caf\xe9\n");
        std::fs::write(&path, &bytes).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o640)).unwrap();
        }
        let lines = |search: &str| {
            let page = list_known_hosts(&path, search, 10).unwrap();
            assert_eq!(page.found, page.hosts.len());
            page.hosts.iter().map(|host| host.line).collect::<Vec<_>>()
        };
        assert_eq!(lines("LAB"), [2, 5, 8, 9]);
        assert_eq!(lines("10.0.0.5:22"), [2]);
        assert_eq!(lines("db.lab:2222"), [5]);
        assert_eq!(lines("secret.lab"), [6]);
        assert_eq!(lines("secret.lab:2222"), [7]);
        assert_eq!(lines("secret"), [0usize; 0]);
        let page = list_known_hosts(&path, "", 3).unwrap();
        assert_eq!((page.total, page.found, page.hosts.len()), (6, 6, 3));
        assert_eq!(page.hosts[0].names, ["web.lab", "10.0.0.5"]);
        assert_eq!(
            page.hosts[0].sha256,
            "SHA256:T7SvZ2cslqpPj6nKzitCBHHlpVF3r3MvLwmFL0fk0IE"
        );

        assert!(matches!(
            remove_known_hosts(&path, "old", &[2]),
            Err(KnownHostsError::Changed)
        ));
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
        // Line 4 is not a host, so it stays.
        remove_known_hosts(&path, &page.revision, &[2, 4, 6]).unwrap();
        let mut expected = b"# caf\xe9\n".to_vec();
        for line in [0, 2, 3, 4, 6, 7, 8] {
            expected.extend(text[line].as_bytes());
        }
        assert_eq!(std::fs::read(&path).unwrap(), expected);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o640);
        }
        assert_eq!(std::fs::read_dir(folder.path()).unwrap().count(), 1);
    }
}
