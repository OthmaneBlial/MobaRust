//! Leaves this computer through a proxy before the SSH handshake starts. The
//! host key is still checked against the server's own name.

use crate::{Secret, SshError};
use base64::Engine as _;
use std::net::IpAddr;
use std::path::PathBuf;
use std::pin::Pin;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll};
use thiserror::Error;
use tokio::io::{
    AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader, ReadBuf,
};
use tokio::net::TcpStream;
use tokio::process::{Child, ChildStdin, ChildStdout};
use zeroize::Zeroizing;

const MAX_HTTP_ANSWER_BYTES: usize = 16 * 1024;
const MAX_STDERR_LINE_CHARS: usize = 300;

#[derive(Debug, Error, PartialEq, Eq)]
pub enum ProxyError {
    #[error("The proxy could not be reached. Check its address and port, and that it is running.")]
    Unreachable,
    #[error("There is no {0} proxy at this address. Check the type and the port of the proxy.")]
    NotAProxy(&'static str),
    #[error("The proxy asks for a user name and a password.")]
    LoginRequired,
    #[error("The proxy refused the user name or the password.")]
    LoginRefused,
    #[error("The proxy could not connect to the server: {0}.")]
    Refused(String),
    #[error("The name of the server or user cannot be passed to a proxy command.")]
    UnsafeName,
    #[error("The proxy command has an unknown placeholder. Use %h, %p, %r and %%.")]
    UnknownPlaceholder,
    #[error("The proxy command could not be started: {0}.")]
    CommandStart(String),
    #[error("The proxy command ended without a connection{0}")]
    CommandEnded(String),
}

pub enum SshProxy {
    Socks5(SshProxyServer),
    Http(SshProxyServer),
    /// Starts without a shell. `%h`, `%p`, `%r` and `%%` are replaced in the arguments.
    Command {
        program: PathBuf,
        arguments: Vec<String>,
        /// The PATH of the program, when it should not be the one of MobaRust.
        path: Option<std::ffi::OsString>,
    },
}

pub struct SshProxyServer {
    pub host: String,
    pub port: u16,
    pub login: Option<(String, Secret)>,
}

pub(crate) trait Transport: AsyncRead + AsyncWrite + Send + Unpin {}
impl<T: AsyncRead + AsyncWrite + Send + Unpin> Transport for T {}

/// What a proxy command wrote last to its error output.
#[derive(Clone, Default)]
pub(crate) struct Complaint(Arc<Mutex<String>>);

impl Complaint {
    fn text(&self) -> String {
        let line = self.0.lock().map(|line| line.clone()).unwrap_or_default();
        if line.is_empty() {
            ".".into()
        } else {
            format!(": {line}")
        }
    }
}

impl SshProxy {
    /// Opens the way to `host`. The error output of a command ends up in `complaint`.
    pub(crate) async fn open(
        &self,
        host: &str,
        port: u16,
        username: &str,
        complaint: &Complaint,
    ) -> Result<Box<dyn Transport>, SshError> {
        match self {
            Self::Socks5(server) => {
                let mut stream = server.connect().await?;
                socks5(&mut stream, host, port, server.login.as_ref()).await?;
                Ok(Box::new(stream))
            }
            Self::Http(server) => {
                let mut stream = BufReader::new(server.connect().await?);
                http_connect(&mut stream, host, port, server.login.as_ref()).await?;
                // The reader may already hold the greeting of the server.
                Ok(Box::new(stream))
            }
            Self::Command {
                program,
                arguments,
                path,
            } => {
                let arguments = fill_placeholders(arguments, host, port, username)?;
                let mut command = tokio::process::Command::new(program);
                command
                    .args(arguments)
                    .stdin(Stdio::piped())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped())
                    .kill_on_drop(true);
                if let Some(path) = path {
                    command.env("PATH", path);
                }
                #[cfg(windows)]
                command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
                let mut child = command
                    .spawn()
                    .map_err(|error| ProxyError::CommandStart(error.to_string()))?;
                let (Some(input), Some(output), Some(errors)) =
                    (child.stdin.take(), child.stdout.take(), child.stderr.take())
                else {
                    return Err(ProxyError::CommandStart("no input or output".into()).into());
                };
                tokio::spawn(keep_last_line(errors, complaint.clone()));
                Ok(Box::new(CommandStream {
                    input,
                    output,
                    _child: child,
                }))
            }
        }
    }

    /// A failed handshake after a proxy command says little; the command knows more.
    pub(crate) async fn explain(&self, error: SshError, complaint: &Complaint) -> SshError {
        if !matches!(self, Self::Command { .. })
            || !matches!(
                error,
                SshError::ConnectionFailed | SshError::Handshake(_) | SshError::Timeout
            )
        {
            return error;
        }
        // Its last words may still be on the way.
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        ProxyError::CommandEnded(complaint.text()).into()
    }
}

impl SshProxyServer {
    async fn connect(&self) -> Result<TcpStream, ProxyError> {
        TcpStream::connect((self.host.as_str(), self.port))
            .await
            .map_err(|_| ProxyError::Unreachable)
    }
}

/// RFC 1928 and 1929. The proxy resolves the name of the server.
async fn socks5(
    stream: &mut (impl AsyncRead + AsyncWrite + Unpin),
    host: &str,
    port: u16,
    login: Option<&(String, Secret)>,
) -> Result<(), ProxyError> {
    let foreign = |_| ProxyError::NotAProxy("SOCKS5");
    let greeting: &[u8] = if login.is_some() {
        &[5, 2, 0, 2]
    } else {
        &[5, 1, 0]
    };
    stream.write_all(greeting).await.map_err(foreign)?;
    let mut answer = [0; 2];
    stream.read_exact(&mut answer).await.map_err(foreign)?;
    match (answer, login) {
        ([5, 0], _) => {}
        ([5, 2], Some((username, password))) => {
            let password = password.as_str();
            let (Ok(username_length), Ok(password_length)) =
                (u8::try_from(username.len()), u8::try_from(password.len()))
            else {
                return Err(ProxyError::LoginRefused);
            };
            let mut message = Zeroizing::new(vec![1, username_length]);
            message.extend_from_slice(username.as_bytes());
            message.push(password_length);
            message.extend_from_slice(password.as_bytes());
            stream.write_all(&message).await.map_err(foreign)?;
            stream.read_exact(&mut answer).await.map_err(foreign)?;
            if answer[1] != 0 {
                return Err(ProxyError::LoginRefused);
            }
        }
        ([5, 0xff], None) => return Err(ProxyError::LoginRequired),
        ([5, 0xff], Some(_)) => return Err(ProxyError::LoginRefused),
        _ => return Err(ProxyError::NotAProxy("SOCKS5")),
    }

    let mut request = vec![5, 1, 0];
    match host.parse::<IpAddr>() {
        Ok(IpAddr::V4(address)) => {
            request.push(1);
            request.extend(address.octets());
        }
        Ok(IpAddr::V6(address)) => {
            request.push(4);
            request.extend(address.octets());
        }
        Err(_) => {
            let length = u8::try_from(host.len())
                .map_err(|_| ProxyError::Refused("its name is too long".into()))?;
            request.extend([3, length]);
            request.extend(host.as_bytes());
        }
    }
    request.extend(port.to_be_bytes());
    stream.write_all(&request).await.map_err(foreign)?;
    let mut head = [0; 4];
    stream.read_exact(&mut head).await.map_err(foreign)?;
    if head[0] != 5 {
        return Err(ProxyError::NotAProxy("SOCKS5"));
    }
    if head[1] != 0 {
        return Err(ProxyError::Refused(
            match head[1] {
                2 => "its rules do not allow it",
                3 => "the network is unreachable",
                4 => "the host is unreachable or its name is unknown",
                5 => "the connection was refused",
                6 => "it took too long",
                _ => "it gave no reason",
            }
            .into(),
        ));
    }
    let length = match head[3] {
        1 => 4,
        4 => 16,
        3 => usize::from(stream.read_u8().await.map_err(foreign)?),
        _ => return Err(ProxyError::NotAProxy("SOCKS5")),
    };
    let mut bound = [0; 257];
    stream
        .read_exact(&mut bound[..length + 2])
        .await
        .map_err(foreign)?;
    Ok(())
}

async fn http_connect(
    stream: &mut (impl AsyncBufReadExt + AsyncWrite + Unpin),
    host: &str,
    port: u16,
    login: Option<&(String, Secret)>,
) -> Result<(), ProxyError> {
    let foreign = |_| ProxyError::NotAProxy("HTTP");
    if host.contains(|character: char| character.is_control() || character.is_whitespace()) {
        return Err(ProxyError::UnsafeName);
    }
    let target = if host.contains(':') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    };
    let mut request = Zeroizing::new(format!("CONNECT {target} HTTP/1.1\r\nHost: {target}\r\n"));
    if let Some((username, password)) = login {
        let login = Zeroizing::new(format!("{username}:{}", password.as_str()));
        let login = Zeroizing::new(base64::engine::general_purpose::STANDARD.encode(&*login));
        request.push_str("Proxy-Authorization: Basic ");
        request.push_str(&login);
        request.push_str("\r\n");
    }
    request.push_str("\r\n");
    stream
        .write_all(request.as_bytes())
        .await
        .map_err(foreign)?;

    let mut answer = Vec::new();
    loop {
        let line_start = answer.len();
        (&mut *stream)
            .take((MAX_HTTP_ANSWER_BYTES - line_start) as u64)
            .read_until(b'\n', &mut answer)
            .await
            .map_err(foreign)?;
        match &answer[line_start..] {
            b"\r\n" | b"\n" if line_start > 0 => break,
            line if line.ends_with(b"\n") => {}
            _ => return Err(ProxyError::NotAProxy("HTTP")),
        }
    }
    let answer = String::from_utf8_lossy(&answer);
    let status = answer.lines().next().unwrap_or_default();
    let mut parts = status.splitn(3, ' ');
    let code = parts
        .next()
        .filter(|version| version.starts_with("HTTP/1."))
        .and(parts.next())
        .and_then(|code| code.parse::<u16>().ok())
        .ok_or(ProxyError::NotAProxy("HTTP"))?;
    match (code, login) {
        (200..=299, _) => Ok(()),
        (407, None) => Err(ProxyError::LoginRequired),
        (407, Some(_)) => Err(ProxyError::LoginRefused),
        _ => Err(ProxyError::Refused(shown(&format!(
            "{code} {}",
            parts.next().unwrap_or_default()
        )))),
    }
}

fn fill_placeholders(
    arguments: &[String],
    host: &str,
    port: u16,
    username: &str,
) -> Result<Vec<String>, ProxyError> {
    // A name such as "-oOption" would become an option of the program.
    let unsafe_name = |name: &str| name.starts_with('-') || name.contains(char::is_control);
    arguments
        .iter()
        .map(|argument| {
            let mut filled = String::with_capacity(argument.len());
            let mut characters = argument.chars();
            while let Some(character) = characters.next() {
                if character != '%' {
                    filled.push(character);
                    continue;
                }
                match characters.next() {
                    Some('h') if !unsafe_name(host) => filled.push_str(host),
                    Some('r') if !unsafe_name(username) => filled.push_str(username),
                    Some('h' | 'r') => return Err(ProxyError::UnsafeName),
                    Some('p') => filled.push_str(&port.to_string()),
                    Some('%') => filled.push('%'),
                    _ => return Err(ProxyError::UnknownPlaceholder),
                }
            }
            Ok(filled)
        })
        .collect()
}

/// Text from elsewhere, safe to show on one line.
fn shown(text: &str) -> String {
    text.trim()
        .chars()
        .filter(|character| !character.is_control())
        .take(MAX_STDERR_LINE_CHARS)
        .collect()
}

async fn keep_last_line(errors: impl AsyncRead + Unpin, complaint: Complaint) {
    let mut errors = BufReader::new(errors);
    loop {
        let mut line = Vec::new();
        // Keeps reading to the end, so a talkative program never blocks.
        match (&mut errors).take(4096).read_until(b'\n', &mut line).await {
            Ok(0) | Err(_) => return,
            Ok(_) => {
                let line = shown(&String::from_utf8_lossy(&line));
                if !line.is_empty()
                    && let Ok(mut last) = complaint.0.lock()
                {
                    *last = line;
                }
            }
        }
    }
}

/// The program ends with the connection.
struct CommandStream {
    input: ChildStdin,
    output: ChildStdout,
    _child: Child,
}

impl AsyncRead for CommandStream {
    fn poll_read(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
        buffer: &mut ReadBuf<'_>,
    ) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.output).poll_read(context, buffer)
    }
}

impl AsyncWrite for CommandStream {
    fn poll_write(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
        bytes: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        Pin::new(&mut self.input).poll_write(context, bytes)
    }

    fn poll_flush(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
    ) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.input).poll_flush(context)
    }

    fn poll_shutdown(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
    ) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.input).poll_shutdown(context)
    }
}

#[cfg(test)]
#[path = "proxy_test.rs"]
mod tests;
