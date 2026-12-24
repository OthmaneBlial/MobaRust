//! Certificates: the trust store of the system decides, or a certificate the
//! user trusted by its fingerprint.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::crypto::CryptoProvider;
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{
    CertificateError, ClientConfig, DigitallySignedStruct, Error, OtherError, SignatureScheme,
};
use rustls_platform_verifier::Verifier;
use sha2::{Digest, Sha256};
use suppaftp::tokio::AsyncRustlsConnector;

use crate::FtpError;

/// A certificate this computer does not trust, for the user to judge.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RefusedCertificate {
    pub fingerprint: String,
    pub reason: String,
    /// Another certificate was trusted for this server before.
    pub changed: bool,
}

#[derive(Debug)]
struct Check {
    system: Arc<dyn ServerCertVerifier>,
    trusted: Option<String>,
    refused: Mutex<Option<RefusedCertificate>>,
}

fn fingerprint(certificate: &[u8]) -> String {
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
        CertificateError::Other(OtherError(error)) => error.to_string(),
        error => error.to_string(),
    }
}

impl ServerCertVerifier for Check {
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

fn failed(error: Error) -> FtpError {
    FtpError::Tls(error.to_string())
}

pub(crate) struct Tls {
    provider: Arc<CryptoProvider>,
    check: Arc<Check>,
    /// Set for servers that know nothing older than TLS 1.3.
    only_new: AtomicBool,
}

impl Tls {
    pub(crate) fn new(trusted: Option<&str>) -> Result<Self, FtpError> {
        let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
        let system = Verifier::new(Arc::clone(&provider)).map_err(failed)?;
        Ok(Self {
            provider,
            check: Arc::new(Check {
                system: Arc::new(system),
                trusted: trusted.map(str::to_owned),
                refused: Mutex::default(),
            }),
            only_new: AtomicBool::new(false),
        })
    }

    /// One for each control connection and its data connections, which must
    /// continue the TLS session of the control connection for many servers.
    /// TLS 1.2 can do that any number of times; TLS 1.3 only once for each
    /// ticket, and servers hand out two. So TLS 1.2 is asked for first.
    pub(crate) fn connector(&self) -> Result<AsyncRustlsConnector, FtpError> {
        let versions = if self.only_new.load(Ordering::Relaxed) {
            &[&rustls::version::TLS13]
        } else {
            &[&rustls::version::TLS12]
        };
        let config =
            ClientConfig::builder_with_provider(Arc::clone(&self.provider))
                .with_protocol_versions(versions)
                .map_err(failed)?
                .dangerous()
                .with_custom_certificate_verifier(
                    Arc::clone(&self.check) as Arc<dyn ServerCertVerifier>
                )
                .with_no_client_auth();
        Ok(tokio_rustls::TlsConnector::from(Arc::new(config)).into())
    }

    pub(crate) fn try_older(&self) {
        self.only_new.store(false, Ordering::Relaxed);
    }

    /// True when it is worth trying again with TLS 1.3.
    pub(crate) fn try_newer(&self) -> bool {
        !self.only_new.swap(true, Ordering::Relaxed)
    }

    pub(crate) fn take_refused(&self) -> Option<RefusedCertificate> {
        self.check
            .refused
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take()
    }
}
