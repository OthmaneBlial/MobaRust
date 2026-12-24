//! The TLS settings of FTPS connections.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use mobarust_tls::CertificateCheck;
pub use mobarust_tls::RefusedCertificate;
use rustls::client::danger::ServerCertVerifier;
use rustls::crypto::CryptoProvider;
use rustls::{ClientConfig, Error};
use suppaftp::tokio::AsyncRustlsConnector;

use crate::FtpError;

fn failed(error: Error) -> FtpError {
    FtpError::Tls(error.to_string())
}

pub(crate) struct Tls {
    provider: Arc<CryptoProvider>,
    check: Arc<CertificateCheck>,
    /// Set for servers that know nothing older than TLS 1.3.
    only_new: AtomicBool,
}

impl Tls {
    pub(crate) fn new(trusted: Option<&str>) -> Result<Self, FtpError> {
        let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
        let check = CertificateCheck::new(&provider, trusted).map_err(failed)?;
        Ok(Self {
            provider,
            check: Arc::new(check),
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
        self.check.take_refused()
    }
}
