//! Certificates: the trust store of the system decides, or a certificate the
//! user trusted by its fingerprint.

mod inspect;

use std::sync::{Arc, Mutex, PoisonError};

use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::CryptoProvider;
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{CertificateError, DigitallySignedStruct, Error, OtherError, SignatureScheme};
use rustls_platform_verifier::Verifier;
use sha2::{Digest, Sha256};

pub use inspect::{CertificateInfo, InspectError, TlsReport, inspect};

/// A certificate this computer does not trust, for the user to judge.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RefusedCertificate {
    pub fingerprint: String,
    pub reason: String,
    /// Another certificate was trusted for this server before.
    pub changed: bool,
}

/// Trusts what the system trusts, or one certificate by its fingerprint.
#[derive(Debug)]
pub struct CertificateCheck {
    system: Arc<dyn ServerCertVerifier>,
    trusted: Option<String>,
    refused: Mutex<Option<RefusedCertificate>>,
}

/// SHA-256 in the form that browsers and `openssl` show.
pub fn fingerprint(certificate: &[u8]) -> String {
    Sha256::digest(certificate)
        .iter()
        .map(|byte| format!("{byte:02X}"))
        .collect::<Vec<_>>()
        .join(":")
}

fn reason(error: &Error) -> String {
    let Error::InvalidCertificate(error) = error else {
        return error.to_string();
    };
    match error {
        CertificateError::Expired | CertificateError::ExpiredContext { .. } => {
            "it has expired".into()
        }
        CertificateError::NotValidYet | CertificateError::NotValidYetContext { .. } => {
            "it is not valid yet".into()
        }
        CertificateError::NotValidForName | CertificateError::NotValidForNameContext { .. } => {
            "it belongs to another server name".into()
        }
        CertificateError::Revoked => "it was withdrawn".into(),
        CertificateError::UnknownIssuer => "nobody this computer trusts has signed it".into(),
        // What rustls-webpki says of a certificate that signed itself.
        CertificateError::Other(OtherError(error)) if error.to_string() == "CaUsedAsEndEntity" => {
            "it signed itself".into()
        }
        // macOS adds its own error number.
        CertificateError::Other(OtherError(error)) => {
            let text = error.to_string();
            match text.rsplit_once(": -") {
                Some((said, number)) if number.bytes().all(|byte| byte.is_ascii_digit()) => {
                    said.to_owned()
                }
                _ => text,
            }
        }
        error => error.to_string(),
    }
}

impl CertificateCheck {
    pub fn new(provider: &Arc<CryptoProvider>, trusted: Option<&str>) -> Result<Self, Error> {
        Ok(Self {
            system: Arc::new(Verifier::new(Arc::clone(provider))?),
            trusted: trusted.map(str::to_owned),
            refused: Mutex::default(),
        })
    }

    /// The certificate of the last handshake that this check stopped.
    pub fn take_refused(&self) -> Option<RefusedCertificate> {
        self.refused
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take()
    }
}

impl ServerCertVerifier for CertificateCheck {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        intermediates: &[CertificateDer<'_>],
        server_name: &ServerName<'_>,
        ocsp_response: &[u8],
        now: UnixTime,
    ) -> Result<ServerCertVerified, Error> {
        let error = match self.system.verify_server_cert(
            end_entity,
            intermediates,
            server_name,
            ocsp_response,
            now,
        ) {
            Ok(verified) => return Ok(verified),
            Err(error) => error,
        };
        let fingerprint = fingerprint(end_entity);
        if self.trusted.as_ref() == Some(&fingerprint) {
            return Ok(ServerCertVerified::assertion());
        }
        *self.refused.lock().unwrap_or_else(PoisonError::into_inner) = Some(RefusedCertificate {
            fingerprint,
            reason: reason(&error),
            changed: self.trusted.is_some(),
        });
        Err(error)
    }

    // The server must still prove that it owns the key of a trusted certificate.
    fn verify_tls12_signature(
        &self,
        message: &[u8],
        certificate: &CertificateDer<'_>,
        signature: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        self.system
            .verify_tls12_signature(message, certificate, signature)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        certificate: &CertificateDer<'_>,
        signature: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        self.system
            .verify_tls13_signature(message, certificate, signature)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.system.supported_verify_schemes()
    }
}
