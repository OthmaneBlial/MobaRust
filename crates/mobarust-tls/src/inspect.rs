//! Shows the certificates of a server. Nothing is trusted or stored, and no
//! data is sent after the handshake.

use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{ClientConfig, DigitallySignedStruct, Error, SignatureScheme};
use serde::Serialize;
use thiserror::Error as ThisError;
use tokio::net::TcpStream;
use tokio_rustls::TlsConnector;
use x509_parser::extensions::GeneralName;
use x509_parser::objects::{oid_registry, oid2sn};
use x509_parser::prelude::{FromDer, X509Certificate};
use x509_parser::public_key::PublicKey;

use super::{CertificateCheck, fingerprint};

#[derive(Debug, ThisError)]
pub enum InspectError {
    #[error("the name of the server is not valid")]
    Name,
    #[error("no answer within the time limit")]
    Timeout,
    #[error("no connection: {0}")]
    Connect(std::io::Error),
    #[error("this port does not speak TLS, or the handshake failed: {0}")]
    Handshake(std::io::Error),
    #[error("TLS is not available: {0}")]
    Setup(Error),
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CertificateInfo {
    pub subject: String,
    pub issuer: String,
    /// DNS names and addresses the certificate is for.
    pub names: Vec<String>,
    /// Seconds since 1970.
    pub valid_from: i64,
    pub valid_to: i64,
    pub serial: String,
    pub fingerprint: String,
    pub key: String,
    pub signature: String,
    pub authority: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TlsReport {
    pub protocol: String,
    pub cipher: String,
    /// Why this computer does not trust the server; `None` when it does.
    pub problem: Option<String>,
    /// The server's own first, as it sent them.
    pub certificates: Vec<CertificateInfo>,
}

/// Lets the handshake finish and remembers what the real check said.
#[derive(Debug)]
struct Look {
    check: CertificateCheck,
    problem: Mutex<Option<String>>,
}

impl ServerCertVerifier for Look {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        intermediates: &[CertificateDer<'_>],
        server_name: &ServerName<'_>,
        ocsp_response: &[u8],
        now: UnixTime,
    ) -> Result<ServerCertVerified, Error> {
        if self
            .check
            .verify_server_cert(end_entity, intermediates, server_name, ocsp_response, now)
            .is_err()
        {
            *self.problem.lock().unwrap_or_else(PoisonError::into_inner) =
                self.check.take_refused().map(|refused| refused.reason);
        }
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        certificate: &CertificateDer<'_>,
        signature: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        self.check
            .verify_tls12_signature(message, certificate, signature)
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        certificate: &CertificateDer<'_>,
        signature: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, Error> {
        self.check
            .verify_tls13_signature(message, certificate, signature)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.check.supported_verify_schemes()
    }
}

/// `name` is what the server is asked for; it can differ from the address.
pub async fn inspect(
    host: &str,
    port: u16,
    name: Option<&str>,
    limit: Duration,
) -> Result<TlsReport, InspectError> {
    let server_name =
        ServerName::try_from(name.unwrap_or(host).to_owned()).map_err(|_| InspectError::Name)?;
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let look = Arc::new(Look {
        check: CertificateCheck::new(&provider, None).map_err(InspectError::Setup)?,
        problem: Mutex::default(),
    });
    let config = ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(InspectError::Setup)?
        .dangerous()
        .with_custom_certificate_verifier(Arc::clone(&look) as Arc<dyn ServerCertVerifier>)
        .with_no_client_auth();
    let handshake = async {
        let stream = TcpStream::connect((host, port))
            .await
            .map_err(InspectError::Connect)?;
        TlsConnector::from(Arc::new(config))
            .connect(server_name, stream)
            .await
            .map_err(InspectError::Handshake)
    };
    let stream = tokio::time::timeout(limit, handshake)
        .await
        .map_err(|_| InspectError::Timeout)??;
    let (_, connection) = stream.get_ref();
    let problem = look
        .problem
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .take();
    Ok(TlsReport {
        protocol: match connection.protocol_version() {
            Some(rustls::ProtocolVersion::TLSv1_3) => "TLS 1.3".into(),
            Some(rustls::ProtocolVersion::TLSv1_2) => "TLS 1.2".into(),
            other => format!("{other:?}"),
        },
        cipher: connection
            .negotiated_cipher_suite()
            .map(|suite| format!("{:?}", suite.suite()))
            .unwrap_or_default(),
        problem,
        certificates: connection
            .peer_certificates()
            .unwrap_or_default()
            .iter()
            .filter_map(|certificate| describe(certificate))
            .collect(),
    })
}

fn describe(certificate: &[u8]) -> Option<CertificateInfo> {
    let (_, parsed) = X509Certificate::from_der(certificate).ok()?;
    let names = parsed
        .subject_alternative_name()
        .ok()
        .flatten()
        .map(|extension| {
            extension
                .value
                .general_names
                .iter()
                .filter_map(|name| match name {
                    GeneralName::DNSName(name) => Some((*name).to_owned()),
                    GeneralName::IPAddress(bytes) => match bytes.len() {
                        4 => <[u8; 4]>::try_from(*bytes)
                            .ok()
                            .map(|bytes| std::net::Ipv4Addr::from(bytes).to_string()),
                        _ => <[u8; 16]>::try_from(*bytes)
                            .ok()
                            .map(|bytes| std::net::Ipv6Addr::from(bytes).to_string()),
                    },
                    _ => None,
                })
                .collect()
        })
        .unwrap_or_default();
    let oid = &parsed.signature_algorithm.algorithm;
    Some(CertificateInfo {
        subject: parsed.subject().to_string(),
        issuer: parsed.issuer().to_string(),
        names,
        valid_from: parsed.validity().not_before.timestamp(),
        valid_to: parsed.validity().not_after.timestamp(),
        serial: parsed.raw_serial_as_string().to_uppercase(),
        fingerprint: fingerprint(certificate),
        key: match parsed.public_key().parsed() {
            Ok(PublicKey::RSA(key)) => format!("RSA, {} bits", key.key_size()),
            Ok(PublicKey::EC(point)) => format!("ECDSA, {} bits", point.key_size()),
            _ => match parsed
                .public_key()
                .algorithm
                .algorithm
                .to_id_string()
                .as_str()
            {
                "1.3.101.112" => "Ed25519".into(),
                other => other.to_owned(),
            },
        },
        signature: oid2sn(oid, oid_registry()).map_or_else(|_| oid.to_id_string(), str::to_owned),
        authority: parsed.is_ca(),
    })
}
