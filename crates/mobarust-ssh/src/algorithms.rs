//! Which algorithms a connection offers, and what to say when none fits.

use crate::{SshError, SshExtras};
use mobarust_core::OldAlgorithms;
use russh::client::GexParams;
use russh::keys::Algorithm;
use russh::{AlgorithmKind, Preferred, cipher, compression, kex, mac};
use std::borrow::Cow;

/// The modern algorithms, then the old ones that the session allows.
pub(crate) fn preferred(extras: &SshExtras) -> Preferred {
    let OldAlgorithms {
        sha1_key_exchange,
        group1,
        ssh_rsa_host_key,
        aes_cbc,
        hmac_sha1,
    } = extras.old_algorithms;
    let mut offer = Preferred::DEFAULT;
    let ssh_rsa = Algorithm::Rsa { hash: None };
    offer.key.to_mut().retain(|key| *key != ssh_rsa);
    if ssh_rsa_host_key {
        offer.key.to_mut().push(ssh_rsa);
    }
    if sha1_key_exchange {
        offer
            .kex
            .to_mut()
            .extend([kex::DH_G14_SHA1, kex::DH_GEX_SHA1]);
    }
    if group1 {
        offer.kex.to_mut().push(kex::DH_G1_SHA1);
    }
    if aes_cbc {
        offer.cipher.to_mut().extend([
            cipher::AES_256_CBC,
            cipher::AES_192_CBC,
            cipher::AES_128_CBC,
        ]);
    }
    if hmac_sha1 {
        offer
            .mac
            .to_mut()
            .extend([mac::HMAC_SHA1_ETM, mac::HMAC_SHA1]);
    }
    if extras.compression {
        // The name of `zlib@openssh.com`, which starts after the sign-in.
        offer.compression = Cow::Borrowed(&[compression::ZLIB_LEGACY, compression::NONE]);
    }
    offer
}

/// How large a group to ask for in a group exchange. Old devices have small
/// groups and need seconds for a large one.
pub(crate) fn group_exchange(extras: &SshExtras) -> GexParams {
    if extras.old_algorithms.sha1_key_exchange {
        GexParams::for_client_config(2048, 3072, 8192).unwrap_or_default()
    } else {
        GexParams::default()
    }
}

/// Names the switch that would help. The interface uses the same names.
pub(crate) fn no_common(kind: &AlgorithmKind, theirs: &[String]) -> SshError {
    let offers = |names: &[&str]| theirs.iter().any(|name| names.contains(&name.as_str()));
    let old = match kind {
        AlgorithmKind::Kex
            if offers(&[
                "diffie-hellman-group14-sha1",
                "diffie-hellman-group-exchange-sha1",
            ]) =>
        {
            Some("SHA-1 key exchange")
        }
        AlgorithmKind::Kex if offers(&["diffie-hellman-group1-sha1"]) => {
            Some("1024-bit key exchange")
        }
        AlgorithmKind::Key if offers(&["ssh-rsa"]) => Some("RSA host key with SHA-1"),
        AlgorithmKind::Cipher if offers(&["aes256-cbc", "aes192-cbc", "aes128-cbc"]) => {
            Some("AES-CBC encryption")
        }
        AlgorithmKind::Mac if offers(&["hmac-sha1", "hmac-sha1-etm@openssh.com"]) => {
            Some("SHA-1 integrity check")
        }
        _ => None,
    };
    if let Some(switch) = old {
        return SshError::OldAlgorithms(switch);
    }
    // The names come from the server, before it is trusted.
    let mut list = theirs.join(", ");
    list.retain(|c| c.is_ascii_graphic() || c == ' ');
    list.truncate(200);
    let what = match kind {
        AlgorithmKind::Kex => "key exchange",
        AlgorithmKind::Key => "host key type",
        AlgorithmKind::Cipher => "encryption",
        AlgorithmKind::Compression => "compression",
        AlgorithmKind::Mac => "integrity check",
    };
    SshError::NoCommonAlgorithm(what, list)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_algorithms_are_off_and_come_last() {
        let names = |extras: &SshExtras| {
            let offer = preferred(extras);
            let mut names: Vec<String> = offer.kex.iter().map(|n| n.as_ref().into()).collect();
            names.extend(offer.key.iter().map(|n| n.to_string()));
            names.extend(offer.cipher.iter().map(|n| n.as_ref().into()));
            names.extend(offer.mac.iter().map(|n| n.as_ref().into()));
            names
        };
        let modern = names(&SshExtras::default());
        assert!(
            !modern
                .iter()
                .any(|name| name.contains("sha1") || name.contains("cbc") || name == "ssh-rsa")
        );
        let old = preferred(&SshExtras {
            old_algorithms: OldAlgorithms {
                sha1_key_exchange: true,
                group1: true,
                ssh_rsa_host_key: true,
                aes_cbc: true,
                hmac_sha1: true,
            },
            compression: true,
            ..Default::default()
        });
        let new = Preferred::DEFAULT;
        assert!(old.kex.starts_with(&new.kex) && old.cipher.starts_with(&new.cipher));
        assert!(old.mac.starts_with(&new.mac));
        assert_eq!(old.kex.last(), Some(&kex::DH_G1_SHA1));
        assert_eq!(old.key.last(), Some(&Algorithm::Rsa { hash: None }));
        assert_eq!(old.compression[0].as_ref(), "zlib@openssh.com");
    }

    #[test]
    fn a_refusal_names_the_switch_or_what_the_server_has() {
        let error = |kind, names: &[&str]| {
            let names: Vec<_> = names.iter().map(|name| (*name).to_owned()).collect();
            no_common(&kind, &names).to_string()
        };
        assert!(
            error(AlgorithmKind::Kex, &["diffie-hellman-group1-sha1"])
                .contains("1024-bit key exchange")
        );
        assert!(error(AlgorithmKind::Cipher, &["3des-cbc", "aes128-cbc"]).contains("AES-CBC"));
        let text = error(
            AlgorithmKind::Cipher,
            &["3des-cbc\u{1b}[31m", &"x".repeat(5000)],
        );
        assert!(text.contains("3des-cbc[31m") && text.len() < 400, "{text}");
    }
}
