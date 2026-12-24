//! How a VNC connection is protected and signed in to.
//!
//! The picture engine knows no TLS and reports a wrong password only as text,
//! so the first part of the protocol is spoken here: version, security type,
//! VeNCrypt with a checked certificate, password. The engine then gets a
//! connection that says "no sign-in needed" ([`Ready`]).

use std::io;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};

use des::Des;
use des::cipher::{Block, BlockCipherEncrypt, KeyInit};
use mobarust_remote_desktop::Refusal;
use mobarust_tls::CertificateCheck;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, ReadBuf};
use tokio_rustls::TlsConnector;
use tokio_rustls::rustls::ClientConfig;
use tokio_rustls::rustls::crypto::aws_lc_rs;
use tokio_rustls::rustls::pki_types::ServerName;
use zeroize::Zeroizing;

const NONE: u8 = 1;
const VNC_PASSWORD: u8 = 2;
const TLS_ANONYMOUS: u8 = 18;
const VENCRYPT: u8 = 19;
const MAC_ACCOUNT: u8 = 30;

const X509_NONE: u32 = 260;
const X509_PASSWORD: u32 = 261;
const X509_ACCOUNT: u32 = 262;

const MAX_REASON: u32 = 4096;
const NOT_UNDERSTOOD: &str = "The server does not answer like a VNC server.";

pub trait Duplex: AsyncRead + AsyncWrite + Unpin + Send + Sync {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send + Sync> Duplex for T {}

pub struct SignIn<'a> {
    /// The name the certificate must be for.
    pub host: &'a str,
    pub username: &'a str,
    pub password: &'a str,
    pub trusted_certificate: Option<&'a str>,
    /// The connection cannot be read on the way: a tunnel or this computer.
    pub private: bool,
    /// The user agreed to a connection that others can read.
    pub allow_insecure: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Problem {
    Refused(Refusal),
    /// Trying again with the same data cannot help.
    Final(String),
    /// The connection broke.
    Broken(String),
    /// VeNCrypt without certificates; the server also takes a sign-in without TLS.
    OnlyAnonymous,
}

impl From<io::Error> for Problem {
    fn from(error: io::Error) -> Self {
        Self::Broken(match error.kind() {
            io::ErrorKind::UnexpectedEof | io::ErrorKind::ConnectionReset => {
                "The VNC server closed the connection.".into()
            }
            _ => "The connection to the VNC server broke.".into(),
        })
    }
}

fn sign_in(again: bool, needs_name: bool) -> Problem {
    Problem::Refused(Refusal::SignIn { again, needs_name })
}

/// Speaks the start of the protocol. Says whether the connection is encrypted with TLS.
pub async fn settle<S: Duplex + 'static>(
    mut stream: S,
    sign: &SignIn<'_>,
    skip_vencrypt: bool,
) -> Result<(Ready, bool), Problem> {
    let mut version = [0_u8; 12];
    stream.read_exact(&mut version).await?;
    let minor = protocol_minor(&version).ok_or_else(|| Problem::Final(NOT_UNDERSTOOD.into()))?;
    stream
        .write_all(format!("RFB 003.00{minor}\n").as_bytes())
        .await?;

    let offered = offered_types(&mut stream, minor).await?;
    let plain_allowed = sign.private || sign.allow_insecure;
    let plain = [NONE, VNC_PASSWORD]
        .into_iter()
        .find(|kind| offered.contains(kind));
    // Inside a tunnel a second encryption only brings a second certificate question.
    let vencrypt =
        offered.contains(&VENCRYPT) && !skip_vencrypt && !(sign.private && plain.is_some());

    if vencrypt {
        stream.write_all(&[VENCRYPT]).await?;
        let (stream, kind) = vencrypt_start(stream, sign, plain_allowed && plain.is_some()).await?;
        let mut stream = stream;
        match kind {
            X509_PASSWORD => answer_challenge(&mut stream, sign.password).await?,
            X509_ACCOUNT => {
                let mut account = Zeroizing::new(Vec::new());
                for part in [sign.username, sign.password] {
                    account.extend_from_slice(&(part.len() as u32).to_be_bytes());
                }
                account.extend_from_slice(sign.username.as_bytes());
                account.extend_from_slice(sign.password.as_bytes());
                stream.write_all(&account).await?;
                stream.flush().await?;
            }
            _ => {}
        }
        read_result(&mut stream, minor, kind == X509_ACCOUNT).await?;
        return Ok((Ready::new(Box::new(stream)), true));
    }

    let Some(kind) = plain else {
        return Err(Problem::Final(unknown_types(&offered)));
    };
    if !plain_allowed {
        return Err(Problem::Refused(Refusal::Unencrypted));
    }
    if minor > 3 {
        stream.write_all(&[kind]).await?;
    }
    if kind == VNC_PASSWORD {
        answer_challenge(&mut stream, sign.password).await?;
    }
    if kind == VNC_PASSWORD || minor == 8 {
        read_result(&mut stream, minor, false).await?;
    }
    Ok((Ready::new(Box::new(stream)), false))
}

fn protocol_minor(version: &[u8; 12]) -> Option<u8> {
    let digits = std::str::from_utf8(version)
        .ok()?
        .strip_prefix("RFB ")?
        .strip_suffix('\n')?;
    let (major, minor) = digits.split_once('.')?;
    let (major, minor) = (major.parse::<u16>().ok()?, minor.parse::<u16>().ok()?);
    match (major, minor) {
        (3, 0..=6) => Some(3),
        (3, 7) => Some(7),
        // Newer versions and the 3.889 of macOS speak 3.8.
        (3.., _) => Some(8),
        _ => None,
    }
}

async fn offered_types<S: Duplex>(stream: &mut S, minor: u8) -> Result<Vec<u8>, Problem> {
    let offered = if minor == 3 {
        let kind = stream.read_u32().await?;
        vec![u8::try_from(kind).map_err(|_| Problem::Final(NOT_UNDERSTOOD.into()))?]
    } else {
        let count = stream.read_u8().await?;
        let mut offered = vec![0; usize::from(count)];
        stream.read_exact(&mut offered).await?;
        offered
    };
    if offered.is_empty() || offered == [0] {
        return Err(Problem::Final(refused_text(&reason(stream).await)));
    }
    Ok(offered)
}

/// The words of the server, made safe to show.
async fn reason<S: Duplex>(stream: &mut S) -> String {
    let Ok(length) = stream.read_u32().await else {
        return String::new();
    };
    let mut text = Vec::new();
    let _ = stream
        .take(u64::from(length.min(MAX_REASON)))
        .read_to_end(&mut text)
        .await;
    String::from_utf8_lossy(&text)
        .chars()
        .filter(|letter| !letter.is_control())
        .take(200)
        .collect()
}

fn too_many(reason: &str) -> bool {
    let reason = reason.to_ascii_lowercase();
    reason.contains("too many")
}

fn refused_text(reason: &str) -> String {
    if too_many(reason) {
        "The server refuses sign-ins for a while after too many wrong passwords. Wait a few minutes."
            .into()
    } else if reason.is_empty() {
        "The VNC server refused the connection.".into()
    } else {
        format!("The VNC server refused the connection: {reason}")
    }
}

fn unknown_types(offered: &[u8]) -> String {
    if offered.contains(&MAC_ACCOUNT) {
        "This Mac only accepts its own account sign-in. In its settings, under Sharing, turn on \"VNC viewers may control screen with password\"."
    } else if offered.contains(&TLS_ANONYMOUS) || offered.contains(&VENCRYPT) {
        ANONYMOUS
    } else {
        "This VNC server only offers sign-in methods that MobaRust does not know."
    }
    .into()
}

pub const ANONYMOUS: &str = "This server encrypts without a certificate, so nobody could tell it from a false server. Give it a certificate, or connect through an SSH session.";

async fn vencrypt_start<S: Duplex + 'static>(
    mut stream: S,
    sign: &SignIn<'_>,
    plain_instead: bool,
) -> Result<(tokio_rustls::client::TlsStream<S>, u32), Problem> {
    let mut version = [0_u8; 2];
    stream.read_exact(&mut version).await?;
    if version < [0, 2] {
        return Err(Problem::Final(
            "The encryption of this VNC server is too old.".into(),
        ));
    }
    stream.write_all(&[0, 2]).await?;
    if stream.read_u8().await? != 0 {
        return Err(Problem::Final(NOT_UNDERSTOOD.into()));
    }
    let count = stream.read_u8().await?;
    let mut offered = Vec::new();
    for _ in 0..count {
        offered.push(stream.read_u32().await?);
    }
    let kind = certificate_type(&offered, !sign.username.is_empty()).ok_or(if plain_instead {
        Problem::OnlyAnonymous
    } else {
        Problem::Final(ANONYMOUS.into())
    })?;
    if kind == X509_ACCOUNT && sign.username.is_empty() {
        return Err(sign_in(false, true));
    }
    stream.write_all(&kind.to_be_bytes()).await?;
    if stream.read_u8().await? != 1 {
        return Err(Problem::Final(
            "The VNC server refused its own encryption.".into(),
        ));
    }

    let provider = Arc::new(aws_lc_rs::default_provider());
    let failed = |_| Problem::Final("TLS could not be started.".into());
    let check =
        Arc::new(CertificateCheck::new(&provider, sign.trusted_certificate).map_err(failed)?);
    let config = ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(failed)?
        .dangerous()
        .with_custom_certificate_verifier(check.clone())
        .with_no_client_auth();
    let name = ServerName::try_from(sign.host.trim_matches(['[', ']']).to_owned())
        .map_err(|_| Problem::Final("The host name is not valid for a certificate.".into()))?;
    match TlsConnector::from(Arc::new(config))
        .connect(name, stream)
        .await
    {
        Ok(stream) => Ok((stream, kind)),
        Err(_) => Err(match check.take_refused() {
            Some(refused) => Problem::Refused(Refusal::Certificate {
                fingerprint: refused.fingerprint,
                reason: refused.reason,
                changed: refused.changed,
            }),
            None => Problem::Final(
                "The encrypted connection could not be started: the server and MobaRust share no safe method."
                    .into(),
            ),
        }),
    }
}

/// Only the types with a certificate; with a user name the account sign-in comes first.
fn certificate_type(offered: &[u32], named: bool) -> Option<u32> {
    let order = if named {
        [X509_ACCOUNT, X509_PASSWORD, X509_NONE]
    } else {
        [X509_NONE, X509_PASSWORD, X509_ACCOUNT]
    };
    order.into_iter().find(|kind| offered.contains(kind))
}

async fn answer_challenge<S: Duplex>(stream: &mut S, password: &str) -> Result<(), Problem> {
    if password.is_empty() {
        return Err(sign_in(false, false));
    }
    let mut challenge = [0_u8; 16];
    stream.read_exact(&mut challenge).await?;
    stream
        .write_all(&password_answer(&challenge, password))
        .await?;
    stream.flush().await?;
    Ok(())
}

/// The protocol uses the first eight characters as a DES key with reversed bits.
fn password_answer(challenge: &[u8; 16], password: &str) -> [u8; 16] {
    let mut key = Zeroizing::new([0_u8; 8]);
    for (slot, letter) in key.iter_mut().zip(password.chars()) {
        *slot = u8::try_from(letter).unwrap_or(b'?').reverse_bits();
    }
    let cipher = Des::new_from_slice(key.as_slice()).expect("a DES key has eight bytes");
    let mut answer = *challenge;
    for part in answer.as_chunks_mut::<8>().0 {
        let mut block = Block::<Des>::from(*part);
        cipher.encrypt_block(&mut block);
        part.copy_from_slice(&block);
    }
    answer
}

async fn read_result<S: Duplex>(
    stream: &mut S,
    minor: u8,
    needs_name: bool,
) -> Result<(), Problem> {
    let result = stream.read_u32().await?;
    if result == 0 {
        return Ok(());
    }
    let reason = if minor == 8 {
        reason(stream).await
    } else {
        String::new()
    };
    Err(if result == 2 || too_many(&reason) {
        Problem::Final(refused_text("too many"))
    } else {
        sign_in(true, needs_name)
    })
}

/// A signed-in connection for the picture engine: it reads the start of a
/// server without sign-in, and its answers to that go nowhere.
pub struct Ready {
    inner: Box<dyn Duplex>,
    prologue: &'static [u8],
    unsent: usize,
}

const PROLOGUE: &[u8] = b"RFB 003.008\n\x01\x01\0\0\0\0";
const PROLOGUE_ANSWER: usize = 12 + 1;

impl Ready {
    fn new(inner: Box<dyn Duplex>) -> Self {
        Self {
            inner,
            prologue: PROLOGUE,
            unsent: PROLOGUE_ANSWER,
        }
    }
}

impl AsyncRead for Ready {
    fn poll_read(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
        buffer: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        if !self.prologue.is_empty() {
            let (now, later) = self
                .prologue
                .split_at(self.prologue.len().min(buffer.remaining()));
            buffer.put_slice(now);
            self.prologue = later;
            return Poll::Ready(Ok(()));
        }
        Pin::new(&mut self.inner).poll_read(context, buffer)
    }
}

impl AsyncWrite for Ready {
    fn poll_write(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
        data: &[u8],
    ) -> Poll<io::Result<usize>> {
        if self.unsent > 0 && !data.is_empty() {
            let taken = self.unsent.min(data.len());
            self.unsent -= taken;
            return Poll::Ready(Ok(taken));
        }
        Pin::new(&mut self.inner).poll_write(context, data)
    }

    fn poll_flush(mut self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.inner).poll_flush(context)
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.inner).poll_shutdown(context)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::duplex;

    fn sign<'a>(username: &'a str, password: &'a str) -> SignIn<'a> {
        SignIn {
            host: "screen.example",
            username,
            password,
            trusted_certificate: None,
            private: false,
            allow_insecure: false,
        }
    }

    #[test]
    fn the_version_of_every_server_is_understood() {
        for (line, minor) in [
            (b"RFB 003.003\n", Some(3)),
            (b"RFB 003.005\n", Some(3)),
            (b"RFB 003.007\n", Some(7)),
            (b"RFB 003.008\n", Some(8)),
            (b"RFB 003.889\n", Some(8)),
            (b"RFB 005.000\n", Some(8)),
            (b"SSH-2.0-Open", None),
        ] {
            assert_eq!(protocol_minor(line), minor);
        }
    }

    #[test]
    fn anonymous_encryption_is_never_chosen() {
        assert_eq!(certificate_type(&[257, 258, 259, 256], true), None);
        assert_eq!(certificate_type(&[258, 261, 262], true), Some(262));
        assert_eq!(certificate_type(&[258, 262, 261], false), Some(261));
        assert_eq!(certificate_type(&[262], false), Some(262));
    }

    #[test]
    fn the_password_answer_uses_reversed_bits_and_eight_characters() {
        let challenge = [7_u8; 16];
        assert_eq!(
            password_answer(&challenge, "12345678"),
            password_answer(&challenge, "12345678 and more")
        );
        // Worked out with OpenSSL: DES-ECB, key 8c4c cc2c ac6c ec1c.
        assert_eq!(
            password_answer(&challenge, "12345678"),
            [
                0x30, 0x2e, 0x84, 0x25, 0x16, 0xcb, 0xed, 0x46, 0x30, 0x2e, 0x84, 0x25, 0x16, 0xcb,
                0xed, 0x46
            ]
        );
    }

    #[tokio::test]
    async fn a_server_without_encryption_is_refused_before_the_password() {
        let (client, mut server) = duplex(1024);
        let server = tokio::spawn(async move {
            server.write_all(b"RFB 003.008\n\x01\x02").await.unwrap();
            let mut heard = Vec::new();
            server.read_to_end(&mut heard).await.unwrap();
            heard
        });
        let problem = settle(client, &sign("", "secret"), false).await.err();
        assert_eq!(problem, Some(Problem::Refused(Refusal::Unencrypted)));
        assert_eq!(server.await.unwrap(), b"RFB 003.008\n");
    }

    #[tokio::test]
    async fn a_wrong_password_is_told_from_a_locked_server() {
        for (reason, again) in [("Authentication failed", true), ("Too many tries", false)] {
            let (client, mut server) = duplex(1024);
            tokio::spawn(async move {
                server.write_all(b"RFB 003.008\n\x01\x02").await.unwrap();
                server.write_all(&[0; 16]).await.unwrap();
                server.write_all(&[0, 0, 0, 1, 0, 0, 0]).await.unwrap();
                server.write_all(&[reason.len() as u8]).await.unwrap();
                server.write_all(reason.as_bytes()).await.unwrap();
                let mut heard = Vec::new();
                let _ = server.read_to_end(&mut heard).await;
            });
            let sign = SignIn {
                private: true,
                ..sign("", "secret")
            };
            let problem = settle(client, &sign, false).await.err().unwrap();
            assert_eq!(problem == sign_in(true, false), again, "{problem:?}");
        }
    }

    #[tokio::test]
    async fn the_engine_sees_a_server_without_sign_in() {
        let (client, mut server) = duplex(1024);
        let mut ready = Ready::new(Box::new(client));
        let mut start = [0_u8; 18];
        ready.read_exact(&mut start).await.unwrap();
        assert_eq!(&start, PROLOGUE);
        ready.write_all(b"RFB 003.008\n\x01\x01").await.unwrap();
        server.write_all(b"x").await.unwrap();
        assert_eq!(ready.read_u8().await.unwrap(), b'x');
        // Only the shared flag after the sign-in reaches the server.
        assert_eq!(server.read_u8().await.unwrap(), 1);
    }
}
