//! RSA client authentication. Signing goes through AWS-LC because the `rsa`
//! crate behind russh's own RSA feature has an open timing advisory (ADR 0034).

use aws_lc_rs::rand::SystemRandom;
use aws_lc_rs::rsa::KeyPair;
use aws_lc_rs::signature::{self, KeyPair as _};
use base64::Engine as _;
use num_bigint::BigUint;
use russh::Signer;
use russh::keys::agent::AgentIdentity;
use russh::keys::ssh_key::{Mpint, private::RsaKeypair, public::RsaPublicKey};
use russh::keys::{HashAlg, PublicKey};
use zeroize::Zeroizing;

pub(crate) struct RsaSigner {
    key: KeyPair,
}

impl RsaSigner {
    pub(crate) fn from_openssh(pair: &RsaKeypair) -> Option<Self> {
        let number = |value: &Mpint| Some(BigUint::from_bytes_be(value.as_positive_bytes()?));
        let private = pair.private();
        let (d, p, q) = (
            number(private.d())?,
            number(private.p())?,
            number(private.q())?,
        );
        if p <= BigUint::from(1u8) || q <= BigUint::from(1u8) {
            return None;
        }
        let dp = &d % (&p - 1u8);
        let dq = &d % (&q - 1u8);
        let mut body = Zeroizing::new(vec![2, 1, 0]);
        for value in [
            number(pair.public().n())?,
            number(pair.public().e())?,
            d,
            p,
            q,
            dp,
            dq,
            number(private.iqmp())?,
        ] {
            let mut bytes = Zeroizing::new(value.to_bytes_be());
            if bytes[0] & 0x80 != 0 {
                bytes.insert(0, 0);
            }
            der_element(2, &bytes, &mut body);
        }
        let mut der = Zeroizing::new(Vec::new());
        der_element(0x30, &body, &mut der);
        KeyPair::from_der(&der).ok().map(|key| Self { key })
    }

    /// Unencrypted PEM, such as the `.pem` files cloud providers hand out.
    pub(crate) fn from_pem(text: &str) -> Option<Self> {
        // The closing line also proves the file is complete, and keeps key
        // headers out of the source so the push audit stays strict.
        let pkcs1 = text.contains("-----END RSA PRIVATE KEY-----");
        if text.contains("ENCRYPTED") || (!pkcs1 && !text.contains("-----END PRIVATE KEY-----")) {
            return None;
        }
        let encoded = Zeroizing::new(
            text.lines()
                .map(str::trim)
                .filter(|line| !line.starts_with("-----"))
                .collect::<String>(),
        );
        let der = Zeroizing::new(
            base64::engine::general_purpose::STANDARD
                .decode(encoded.as_bytes())
                .ok()?,
        );
        let key = if pkcs1 {
            KeyPair::from_der(&der)
        } else {
            KeyPair::from_pkcs8(&der)
        };
        key.ok().map(|key| Self { key })
    }

    pub(crate) fn public_key(&self) -> Option<PublicKey> {
        let public = self.key.public_key();
        let modulus =
            Mpint::from_positive_bytes(public.modulus().big_endian_without_leading_zero());
        let exponent =
            Mpint::from_positive_bytes(public.exponent().big_endian_without_leading_zero());
        Some(RsaPublicKey::new(exponent, modulus).ok()?.into())
    }

    fn sign(&self, hash: Option<HashAlg>, data: &mut Vec<u8>) -> Option<()> {
        let (name, encoding) = match hash {
            Some(HashAlg::Sha256) => ("rsa-sha2-256", &signature::RSA_PKCS1_SHA256),
            Some(HashAlg::Sha512) => ("rsa-sha2-512", &signature::RSA_PKCS1_SHA512),
            // SHA-1 signatures are refused by every maintained server.
            _ => return None,
        };
        let mut bytes = vec![0; self.key.public_modulus_len()];
        self.key
            .sign(encoding, &SystemRandom::new(), data, &mut bytes)
            .ok()?;
        data.extend(((8 + name.len() + bytes.len()) as u32).to_be_bytes());
        for field in [name.as_bytes(), &bytes] {
            data.extend((field.len() as u32).to_be_bytes());
            data.extend(field);
        }
        Some(())
    }
}

fn der_element(tag: u8, content: &[u8], out: &mut Vec<u8>) {
    out.push(tag);
    if content.len() < 0x80 {
        out.push(content.len() as u8);
    } else {
        let length = content.len().to_be_bytes();
        let start = length.iter().position(|byte| *byte != 0).unwrap_or(0);
        out.push(0x80 | (length.len() - start) as u8);
        out.extend(&length[start..]);
    }
    out.extend(content);
}

#[derive(Debug)]
pub(crate) struct RsaSignError;

impl From<russh::SendError> for RsaSignError {
    fn from(_: russh::SendError) -> Self {
        Self
    }
}

impl Signer for RsaSigner {
    type Error = RsaSignError;

    async fn auth_sign(
        &mut self,
        _key: &AgentIdentity,
        hash: Option<HashAlg>,
        mut data: Vec<u8>,
    ) -> Result<Vec<u8>, Self::Error> {
        self.sign(hash, &mut data).ok_or(RsaSignError)?;
        Ok(data)
    }
}
