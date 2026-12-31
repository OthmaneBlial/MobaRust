//! Rust-owned SSH transport. The crate deliberately keeps credential material
//! out of serde models and out of the frontend-facing data types.

use std::collections::VecDeque;
use std::fmt;
use std::future::Future;
use std::io::{self, Read};
use std::net::SocketAddr;
use std::path::PathBuf;
use std::pin::Pin;
use std::str::FromStr;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use encoding_rs::WINDOWS_1252;
use mobarust_core::{
    ConnectionEvent, ConnectionLifecycle, ConnectionState, MAX_SSH_JUMP_HOSTS, ShellStart,
};
use russh::client;
use russh::keys::{HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::{
    Channel, ChannelMsg, ChannelOpenFailure, ChannelReadHalf, ChannelWriteHalf, Disconnect,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use thiserror::Error;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, copy_bidirectional};
use tokio::net::TcpStream;
#[cfg(unix)]
use tokio::net::UnixStream;
use tokio::sync::{Mutex as AsyncMutex, mpsc, oneshot};
use uuid::Uuid;
use zeroize::Zeroizing;

mod agent_forwarding;
mod algorithms;
mod certificates;
mod checksum;
mod key_files;
mod known_hosts;
mod mosh;
mod proxy;
mod rsa;
mod shell_files;
mod terminal_folder;
mod x11;

use agent_forwarding::ForwardedAgent;
pub use certificates::{CertificateInfo, CertificateState, certificate_info};
pub use checksum::{HasherOutOfStep, Hashing, RemoteHasher};
pub use key_files::{
    KeyFacts, KeyFile, KeyFileError, NewKeyKind, create_key_file, list_agent_keys, list_key_files,
};
pub use known_hosts::{
    KnownHost, KnownHostsError, KnownHostsPage, list_known_hosts, remove_known_hosts,
};
pub use mosh::MoshServer;
pub use proxy::{ProxyError, SshProxy, SshProxyServer};
pub use shell_files::ShellFiles;
pub use terminal_folder::TerminalFolder;
pub use x11::{X11Server, find_x11_servers, x11_hint};

/// Keep a hostile keyboard-interactive server from multiplying a secret into
/// an unbounded number of response allocations. The static-response path repeats
/// one secret; distinct password/OTP challenges need an interactive responder.
const MAX_KEYBOARD_INTERACTIVE_PROMPTS: usize = 8;
const MAX_KEYBOARD_INTERACTIVE_ROUNDS: usize = 16;
const MAX_KEYBOARD_INTERACTIVE_TEXT_BYTES: usize = 4096;
const FILE_OPERATION_TIMEOUT: Duration = Duration::from_secs(12);
pub const MAX_KEYBOARD_INTERACTIVE_RESPONSE_BYTES: usize = 16 * 1024;
const INTERACTIVE_AUTH_TIMEOUT: Duration = Duration::from_secs(120);
const INSTALL_KEY_OUTPUT_LIMIT: usize = 64 * 1024;
const INSTALL_KEY_TIMEOUT: Duration = Duration::from_secs(15);
const AGENT_CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_PRIVATE_KEY_FILE_BYTES: usize = 4 * 1024 * 1024;
const MAX_QUEUED_FORWARDED_CHANNELS: usize = 16;
const MAX_QUEUED_X11_CHANNELS: usize = 8;
pub const MAX_FORWARD_HOST_BYTES: usize = 255;
const MAX_SFTP_DIRECTORY_ENTRIES: usize = 10_000;
const MAX_SFTP_DIRECTORY_TEXT_BYTES: usize = 16 * 1024 * 1024;
const MAX_SHELL_SETUP_BUFFER_BYTES: usize = 1024 * 1024;

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub enum HostKeyPolicy {
    /// Match against the OpenSSH known_hosts format. Unknown keys are rejected.
    KnownHosts(PathBuf),
    /// Match one operator-confirmed SHA-256 fingerprint.
    PinnedFingerprint(String),
    /// Reject every key unless the caller explicitly supplies a trust source.
    /// This keeps the native transport from discovering a user's files.
    #[default]
    RejectUnknown,
}

#[derive(Debug, Error)]
pub enum SshError {
    #[error("SSH host and username are required")]
    InvalidOptions,
    #[error("SSH jump chain cannot exceed 8 hosts")]
    TooManyJumpHosts,
    #[error(transparent)]
    Proxy(#[from] ProxyError),
    #[error(
        "SSH host key rejected. Observed fingerprint {fingerprint}. Verify the server's key before retrying."
    )]
    HostKeyRejected { fingerprint: String },
    #[error(
        "SSH host key rejected for jump host [{host}]:{port}. Observed fingerprint {fingerprint}. Verify the jump host's key before retrying."
    )]
    JumpHostKeyRejected {
        host: String,
        port: u16,
        fingerprint: String,
    },
    #[error("The server rejected SSH authentication. Check the username and selected credentials.")]
    AuthenticationRejected,
    #[error(
        "The server refused the key. The certificate next to it is out of date: sign the key again."
    )]
    CertificateOutdated,
    #[error(
        "This server only knows old, weak algorithms. To connect anyway, turn on \"{0}\" under \"Old devices\" on the Connection page of the session."
    )]
    OldAlgorithms(&'static str),
    #[error("MobaRust and the server have no {0} in common. The server offers: {1}")]
    NoCommonAlgorithm(&'static str, String),
    #[error("{0}")]
    Mosh(String),
    #[error("the server does not run single commands")]
    CommandRefused,
    #[error(
        "The server did not confirm the new key. Its authorized_keys file may not be writable, or it is not a Unix server."
    )]
    InstallKey,
    #[error(
        "SSH agent authentication failed. Check that the agent is running and has the right key."
    )]
    Agent(String),
    #[error(
        "The selected SSH agent could not be reached. Check that it is running and that its pipe or socket path is right."
    )]
    AgentUnavailable,
    #[error(
        "The SSH agent is running, but no keys are loaded. Unlock your password manager or add a key to the agent."
    )]
    AgentEmpty,
    #[error(
        "The selected SSH agent refused to bind to this server's session. No signature was requested and no other sign-in was tried."
    )]
    AgentBinding,
    #[error("SSH keyboard-interactive authentication requires non-echo prompts")]
    KeyboardInteractiveEchoPrompt,
    #[error("SSH keyboard-interactive authentication requested too many prompts")]
    KeyboardInteractiveTooManyPrompts,
    #[error("SSH keyboard-interactive challenge exceeded its safety limit")]
    KeyboardInteractiveChallengeLimit,
    #[error("SSH keyboard-interactive response count or size is invalid")]
    KeyboardInteractiveInvalidResponses,
    #[error("SSH authentication was cancelled")]
    AuthenticationCancelled,
    #[error("The SSH operation timed out. Check that the server is reachable and try again.")]
    Timeout,
    #[error(
        "remote listener state is uncertain; SSH connection closed for cleanup. Reconnect before starting another tunnel."
    )]
    RemoteForwardUncertain,
    #[error(
        "SSH startup input timed out; some input may have reached the server. Check the remote session and startup settings before reconnecting."
    )]
    StartupInputTimeout,
    #[error(
        "SSH startup input failed; some input may have reached the server. Check the remote session and startup settings before reconnecting."
    )]
    StartupInputFailed(#[source] Box<SshError>),
    #[error("SSH connection lifecycle transition failed")]
    Lifecycle,
    #[error("SSH could not resolve the host. Check the hostname or IP address.")]
    DnsFailure,
    #[error("The SSH connection was refused. Check the port and that the server is running SSH.")]
    ConnectionRefused,
    #[error("The SSH host is unreachable. Check your network connection and any required VPN.")]
    HostUnreachable,
    #[error("The SSH network connection failed. Check the network and try again.")]
    ConnectionFailed,
    #[error("{}", private_key_error_message(.0))]
    PrivateKey(#[source] russh::keys::Error),
    #[error(
        "MobaRust cannot read this {0} key file. Convert a copy with ssh-keygen -p, or select another key."
    )]
    UnsupportedKeyAlgorithm(String),
    #[error("SSH private key exceeds the 4 MiB safety limit")]
    PrivateKeyTooLarge,
    #[error("SSH known_hosts could not be checked; verify the selected trust file")]
    KnownHosts(#[source] russh::keys::Error),
    #[error("SSH transport failed")]
    Transport(#[source] russh::Error),
    #[error("SSH handshake failed")]
    Handshake(String),
    #[error("{}", channel_error_message(.0))]
    Channel(#[source] russh::Error),
    #[error(
        "SSH server rejected the {request} request; check account permissions and server configuration"
    )]
    ChannelRequestRejected { request: &'static str },
    #[error("SSH channel closed before the {request} request was accepted")]
    ChannelRequestClosed { request: &'static str },
    #[error("SSH shell setup output exceeded the 1 MiB safety limit")]
    ShellSetupOutputTooLarge,
    #[error("SFTP setup output exceeded the 1 MiB safety limit")]
    SftpSetupOutputTooLarge,
    #[error("remote monitoring command failed with exit status {0}")]
    RemoteMonitorCommandFailed(u32),
    #[error("remote monitoring output exceeded its safety limit")]
    RemoteMonitorOutputTooLarge,
    #[error("remote monitoring is not supported by this host")]
    RemoteMonitorUnsupported,
    #[error("The SFTP operation failed. Check the remote path, permissions and available space.")]
    Sftp(String),
    #[error(
        "SFTP could not find the path. Refresh the directory and check the file or folder name."
    )]
    SftpPathMissing,
    #[error("The server denied file access. Check your account's permissions on the remote path.")]
    SftpPermissionDenied,
    #[error("The SFTP connection was lost. Reconnect SSH before trying again.")]
    SftpConnectionLost,
    /// Says what happened, without a secret or a file name.
    #[error("{0}")]
    FileServer(String),
    #[error("SFTP protocol operation failed")]
    SftpProtocol,
    #[error("SFTP server limit was reached")]
    SftpLimit,
    #[error("SFTP directory exceeds its entry or 16 MiB text limit; open a smaller directory")]
    SftpDirectoryTooLarge,
    #[error("SFTP I/O failed")]
    SftpIo,
    #[error("remote file changed since it was opened")]
    RemoteConflict,
    #[error("remote save target already exists")]
    RemoteTargetExists,
    #[error("remote editor does not open symbolic links")]
    RemoteFileSymlink,
    #[error("remote editor requires a regular file with type metadata")]
    RemoteFileNotRegular,
    #[error(
        "remote save failed and the original could not be confirmed restored; inspect the target and nearby .mobarust-edit files before retrying"
    )]
    RemoteSaveRestoreUncertain,
    #[error(
        "remote upload failed and the original could not be confirmed restored; inspect the target and nearby .mobarust-upload files before retrying"
    )]
    RemoteUploadRestoreUncertain,
    #[error(
        "remote upload completed, but its backup could not be removed; inspect the nearby .mobarust-upload-backup file"
    )]
    RemoteUploadBackupCleanupFailed,
    #[error("upload destination is a directory; choose a file path")]
    RemoteUploadDestinationDirectory,
    #[error("upload destination type is missing or unsupported; choose an unused file path")]
    RemoteUploadDestinationUnsupported,
    #[error("download source is a directory; enable recursive SFTP transfer")]
    RemoteDownloadSourceDirectory,
    #[error("download source type is missing or unsupported; choose a regular file")]
    RemoteDownloadSourceUnsupported,
    #[error(
        "remote mutation must name a file or directory; root and dot references are not allowed"
    )]
    InvalidRemoteMutationPath,
    #[error("select the link target explicitly to change its permissions")]
    RemotePermissionsTargetSymlink,
    #[error("permissions target type is missing or unsupported; refresh and choose a known entry")]
    RemotePermissionsTargetUnsupported,
    #[error(
        "The operation failed and a temporary file could not be removed from the server. Reconnect and look for names containing .mobarust- in the destination folder, including hidden files."
    )]
    RemoteTemporaryCleanupFailed,
    #[error("remote text file exceeds the 4 MiB editor limit")]
    RemoteFileTooLarge,
    #[error("remote file is not valid UTF-8 text")]
    RemoteFileNotUtf8,
    #[error("remote text cannot be represented in the selected encoding")]
    RemoteTextEncodingUnsupported,
    #[error("SCP operation failed")]
    Scp(String),
    #[error("The server offers neither SFTP nor a shell to work with files.")]
    NoFileAccess,
    #[error("The server has neither SFTP nor the scp program, so files cannot be copied.")]
    NoCopyProgram,
    #[error("Something with this name already exists at the destination.")]
    CopyDestinationExists,
    #[error("The destination is a folder.")]
    CopyDestinationFolder,
    #[error("The destination is a symbolic link.")]
    CopyDestinationLink,
    #[error("The copy does not match the original (SHA-256), so it was not kept. Try again.")]
    CopyDiffers,
    #[error(
        "The copy does not have the size of the original, so it was not kept. Check the free space, then try again."
    )]
    CopySizeDiffers,
    #[error(
        "It changed on the server since the list was read, so it was kept. Refresh the list first."
    )]
    DeleteTargetChanged,
    #[error("The folder to move to does not exist.")]
    MoveTargetMissing,
    #[error("Folders were not included in this copy.")]
    CopySourceFolder,
    #[error("{failed} of {total} files were not copied. {name}: {reason}")]
    CopyIncomplete {
        failed: usize,
        total: usize,
        name: String,
        reason: String,
    },
    #[error("upload source is a symbolic link; select a regular file or directory")]
    LocalUploadSymlink,
    #[error("{}", local_file_error_message(.0))]
    LocalIo(#[source] std::io::Error),
    #[error(
        "The download failed and its temporary file could not be removed. Check the destination folder for a hidden file with .mobarust- in its name and a .part extension."
    )]
    LocalPartialDownloadCleanupFailed,
    #[error(
        "Two remote entries use the same destination name on this drive. Rename one on the server or choose a destination that supports both names."
    )]
    LocalDownloadNameCollision,
    #[error(
        "A remote name cannot be saved as-is on Windows. Rename the entry on the server and retry."
    )]
    LocalDownloadNameUnsupported,
    #[error("SFTP transfer cancelled")]
    Cancelled,
    #[error("SSH credential material is unavailable")]
    MissingCredentials,
    #[error("invalid X11 display target: {0}")]
    X11Display(#[from] X11DisplayError),
    #[error("X11 display connection failed: {0}")]
    X11Transport(String),
}

fn channel_error_message(error: &russh::Error) -> &'static str {
    use russh::ChannelOpenFailure::{AdministrativelyProhibited, ConnectFailed};
    match error {
        russh::Error::ChannelOpenFailure(AdministrativelyProhibited) => {
            "The SSH server refused to forward this connection. Check that it allows TCP forwarding to this target."
        }
        russh::Error::ChannelOpenFailure(ConnectFailed) => {
            "The SSH server could not reach the target. Check the target host and port from that server."
        }
        _ => "SSH channel operation failed",
    }
}

fn private_key_error_message(error: &russh::keys::Error) -> &'static str {
    match error {
        russh::keys::Error::KeyIsEncrypted
        | russh::keys::Error::SshKey(russh::keys::ssh_key::Error::Encrypted) => {
            "The SSH key is encrypted. Add its passphrase to the vault and select it for this profile."
        }
        russh::keys::Error::SshKey(russh::keys::ssh_key::Error::PpkResourceLimit) => {
            "The PuTTY key needs more resources than MobaRust allows. Export it as an OpenSSH key in PuTTYgen."
        }
        russh::keys::Error::IO(error) if error.kind() == io::ErrorKind::NotFound => {
            "The SSH key file was not found. Select the key's current location."
        }
        russh::keys::Error::IO(error) if error.kind() == io::ErrorKind::PermissionDenied => {
            "MobaRust could not read the SSH key file. Check its local read permissions."
        }
        _ => "The SSH key could not be read. Check its format and passphrase.",
    }
}

fn local_file_error_message(error: &io::Error) -> &'static str {
    match error.kind() {
        io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded => {
            "The local destination is out of space. Free some space or choose another folder."
        }
        io::ErrorKind::PermissionDenied => {
            "The local file could not be accessed. Check its permissions or choose another location."
        }
        _ => "The local file operation failed. Check the file and destination before retrying.",
    }
}

/// Require a named final entry for remote mutations. Strip trailing separators
/// so LSTAT still inspects the link itself; preserve spaces and parent prefixes.
/// This does not resolve ancestor symlinks or normalize the server's namespace.
pub fn validate_remote_mutation_path(path: &str) -> Result<String, SshError> {
    if path.trim().is_empty() || path.contains('\0') {
        return Err(SshError::InvalidRemoteMutationPath);
    }
    let path = path.trim_end_matches('/');
    if matches!(path.rsplit('/').next(), Some("" | "." | "..")) {
        return Err(SshError::InvalidRemoteMutationPath);
    }
    Ok(path.to_owned())
}

/// Validate a host name or address used by an SSH forwarding channel.
///
/// Forwarding targets are protocol data, never shell fragments. Keep the
/// value bounded and reject control characters before it reaches russh or a
/// user-visible tunnel event.
pub fn validate_forward_host(value: &str) -> Result<(), SshError> {
    if value.trim().is_empty()
        || value != value.trim()
        || value.len() > MAX_FORWARD_HOST_BYTES
        || value.chars().any(char::is_control)
    {
        return Err(SshError::InvalidOptions);
    }
    Ok(())
}

/// The local X11 display of a session.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum X11Display {
    /// The X server of this desktop, looked up when a program opens a window.
    Auto,
    Tcp(SocketAddr),
    Unix(PathBuf),
}

#[derive(Debug, Clone, Error, PartialEq, Eq)]
pub enum X11DisplayError {
    #[error("display target is required")]
    Empty,
    #[error("display target contains a control character")]
    ControlCharacter,
    #[error("TCP display must be an explicit socket address such as tcp://127.0.0.1:6000")]
    InvalidTcpAddress,
    #[error("TCP display port must be between 1 and 65535")]
    InvalidTcpPort,
    #[error("TCP display must use a loopback address")]
    NonLocalTcpAddress,
    #[error("Unix display path must be absolute")]
    UnixPathNotAbsolute,
    #[error("Unix display path is empty or invalid")]
    InvalidUnixPath,
    #[error("Unix display sockets are not supported on this platform; use a loopback TCP display")]
    UnixNotSupported,
}

impl X11Display {
    /// Parses `auto`, a loopback TCP address or a Unix socket.
    pub fn parse(input: &str) -> Result<Self, X11DisplayError> {
        let input = input.trim();
        if input.is_empty() {
            return Err(X11DisplayError::Empty);
        }
        if input.contains('\0') || input.chars().any(char::is_control) {
            return Err(X11DisplayError::ControlCharacter);
        }

        if let Some(path) = input.strip_prefix("unix://") {
            if !cfg!(unix) {
                return Err(X11DisplayError::UnixNotSupported);
            }
            let path = PathBuf::from(path);
            if path.as_os_str().is_empty() {
                return Err(X11DisplayError::InvalidUnixPath);
            }
            if !path.is_absolute() {
                return Err(X11DisplayError::UnixPathNotAbsolute);
            }
            return Ok(Self::Unix(path));
        }

        if input == "auto" {
            return Ok(Self::Auto);
        }
        let address = input.strip_prefix("tcp://").unwrap_or(input);
        let address =
            SocketAddr::from_str(address).map_err(|_| X11DisplayError::InvalidTcpAddress)?;
        if address.port() == 0 {
            return Err(X11DisplayError::InvalidTcpPort);
        }
        if !address.ip().is_loopback() {
            return Err(X11DisplayError::NonLocalTcpAddress);
        }
        Ok(Self::Tcp(address))
    }

    async fn connect(&self) -> Result<X11Stream, SshError> {
        let result = match self {
            Self::Tcp(address) => {
                tokio::time::timeout(Duration::from_secs(5), TcpStream::connect(address))
                    .await
                    .map_err(|_| map_x11_connect_error(io::Error::from(io::ErrorKind::TimedOut)))?
                    .map(X11Stream::Tcp)
            }
            #[cfg(unix)]
            Self::Unix(path) => {
                tokio::time::timeout(Duration::from_secs(5), UnixStream::connect(path))
                    .await
                    .map_err(|_| map_x11_connect_error(io::Error::from(io::ErrorKind::TimedOut)))?
                    .map(X11Stream::Unix)
            }
            #[cfg(not(unix))]
            Self::Unix(_) => return Err(X11DisplayError::UnixNotSupported.into()),
            // `x11::let_in` looks the real one up first.
            Self::Auto => return Err(X11DisplayError::Empty.into()),
        };
        result.map_err(map_x11_connect_error)
    }
}

fn map_x11_connect_error(error: io::Error) -> SshError {
    let message = match error.kind() {
        io::ErrorKind::NotFound => {
            "The configured X11 socket was not found. Start a local X server and enter its Unix socket."
        }
        io::ErrorKind::ConnectionRefused => {
            "The configured X11 display refused the connection. Start a local X server and use its listening loopback address or Unix socket."
        }
        io::ErrorKind::TimedOut => {
            "The local X11 display did not respond. Start a local X server and check its loopback address or Unix socket."
        }
        io::ErrorKind::PermissionDenied => {
            "Access to the local X11 display was denied. Check the socket permissions and your X server's local access settings."
        }
        _ => return map_x11_io_error(error),
    };
    SshError::X11Transport(message.into())
}

fn map_x11_io_error(error: std::io::Error) -> SshError {
    let message = match error.kind() {
        std::io::ErrorKind::NotFound => "X11 display socket was not found",
        std::io::ErrorKind::ConnectionRefused => "X11 display connection was refused",
        std::io::ErrorKind::TimedOut => "X11 display connection timed out",
        _ => "X11 display transport failed",
    };
    SshError::X11Transport(message.into())
}

/// Opt-in X11 forwarding configuration. The authentication cookie is
/// generated inside Rust when the shell is opened and is never serialized.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct X11ForwardingOptions {
    pub display: X11Display,
    pub single_connection: bool,
    /// Programs cannot see other windows or what is typed there.
    pub limited: bool,
}

impl X11ForwardingOptions {
    pub fn new(display: X11Display, single_connection: bool) -> Self {
        Self {
            display,
            single_connection,
            limited: false,
        }
    }

    pub fn parse(display: &str, single_connection: bool) -> Result<Self, X11DisplayError> {
        Ok(Self::new(X11Display::parse(display)?, single_connection))
    }
}

enum X11Stream {
    Tcp(TcpStream),
    #[cfg(unix)]
    Unix(UnixStream),
}

impl AsyncRead for X11Stream {
    fn poll_read(
        self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
        buffer: &mut tokio::io::ReadBuf<'_>,
    ) -> std::task::Poll<std::io::Result<()>> {
        match self.get_mut() {
            Self::Tcp(stream) => std::pin::Pin::new(stream).poll_read(cx, buffer),
            #[cfg(unix)]
            Self::Unix(stream) => std::pin::Pin::new(stream).poll_read(cx, buffer),
        }
    }
}

impl AsyncWrite for X11Stream {
    fn poll_write(
        self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
        bytes: &[u8],
    ) -> std::task::Poll<std::io::Result<usize>> {
        match self.get_mut() {
            Self::Tcp(stream) => std::pin::Pin::new(stream).poll_write(cx, bytes),
            #[cfg(unix)]
            Self::Unix(stream) => std::pin::Pin::new(stream).poll_write(cx, bytes),
        }
    }

    fn poll_flush(
        self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<std::io::Result<()>> {
        match self.get_mut() {
            Self::Tcp(stream) => std::pin::Pin::new(stream).poll_flush(cx),
            #[cfg(unix)]
            Self::Unix(stream) => std::pin::Pin::new(stream).poll_flush(cx),
        }
    }

    fn poll_shutdown(
        self: std::pin::Pin<&mut Self>,
        cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<std::io::Result<()>> {
        match self.get_mut() {
            Self::Tcp(stream) => std::pin::Pin::new(stream).poll_shutdown(cx),
            #[cfg(unix)]
            Self::Unix(stream) => std::pin::Pin::new(stream).poll_shutdown(cx),
        }
    }
}

/// A password is intentionally not serializable or cloneable. The value is
/// only borrowed across the native authentication call and is zeroized on drop.
pub struct Secret(Zeroizing<String>);

impl Secret {
    pub fn new(value: impl Into<String>) -> Self {
        Self(Zeroizing::new(value.into()))
    }

    /// Adopt an already zeroizing native buffer without cloning its plaintext.
    pub fn from_zeroizing(value: Zeroizing<String>) -> Self {
        Self(value)
    }

    pub fn into_zeroizing(self) -> Zeroizing<String> {
        self.0
    }

    fn as_str(&self) -> &str {
        &self.0
    }

    pub fn len(&self) -> usize {
        self.0.len()
    }
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl fmt::Debug for Secret {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("<redacted>")
    }
}

/// Bounded, non-echo server text received only after host-key verification.
/// Does not derive Debug, avoiding accidental server-text diagnostics.
pub struct KeyboardInteractiveChallenge {
    pub name: String,
    pub instructions: String,
    pub prompts: Vec<String>,
}

type InteractiveResponder = Box<
    dyn FnMut(
            KeyboardInteractiveChallenge,
        ) -> Pin<Box<dyn Future<Output = Result<Vec<Secret>, SshError>> + Send>>
        + Send,
>;

pub enum SshCredentials {
    Password {
        username: String,
        password: Secret,
    },
    PrivateKey {
        username: String,
        path: PathBuf,
        passphrase: Option<Secret>,
        /// Asked only when the key is encrypted and no passphrase was supplied.
        responder: Option<InteractiveResponder>,
    },
    Agent {
        username: String,
    },
    /// One specific local agent, never replaced by the default one.
    AgentSocket {
        username: String,
        path: String,
        /// Send `session-bind@openssh.com` first and stop if it is refused.
        require_binding: bool,
    },
    KeyboardInteractive {
        username: String,
        response: Secret,
    },
    KeyboardInteractivePrompt {
        username: String,
        responder: InteractiveResponder,
    },
}

impl fmt::Debug for SshCredentials {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("SshCredentials")
            .field("username", &self.username())
            .field("method", &self.method_name())
            .finish()
    }
}

impl SshCredentials {
    pub fn password(username: impl Into<String>, password: impl Into<String>) -> Self {
        Self::Password {
            username: username.into(),
            password: Secret::new(password),
        }
    }

    pub fn password_secret(username: impl Into<String>, password: Secret) -> Self {
        Self::Password {
            username: username.into(),
            password,
        }
    }

    pub fn private_key(
        username: impl Into<String>,
        path: impl Into<PathBuf>,
        passphrase: Option<impl Into<String>>,
    ) -> Self {
        Self::PrivateKey {
            username: username.into(),
            path: path.into(),
            passphrase: passphrase.map(|value| Secret::new(value)),
            responder: None,
        }
    }

    pub fn private_key_secret(
        username: impl Into<String>,
        path: impl Into<PathBuf>,
        passphrase: Option<Secret>,
    ) -> Self {
        Self::PrivateKey {
            username: username.into(),
            path: path.into(),
            passphrase,
            responder: None,
        }
    }

    /// Ask for the passphrase, after host-key verification, if the key needs one.
    pub fn private_key_prompt<F, Fut>(
        username: impl Into<String>,
        path: impl Into<PathBuf>,
        mut responder: F,
    ) -> Self
    where
        F: FnMut(KeyboardInteractiveChallenge) -> Fut + Send + 'static,
        Fut: Future<Output = Result<Vec<Secret>, SshError>> + Send + 'static,
    {
        Self::PrivateKey {
            username: username.into(),
            path: path.into(),
            passphrase: None,
            responder: Some(Box::new(move |challenge| Box::pin(responder(challenge)))),
        }
    }

    pub fn agent(username: impl Into<String>) -> Self {
        Self::Agent {
            username: username.into(),
        }
    }

    pub fn agent_socket(
        username: impl Into<String>,
        path: impl Into<String>,
        require_binding: bool,
    ) -> Self {
        Self::AgentSocket {
            username: username.into(),
            path: path.into(),
            require_binding,
        }
    }

    pub fn keyboard_interactive(username: impl Into<String>, response: impl Into<String>) -> Self {
        Self::KeyboardInteractive {
            username: username.into(),
            response: Secret::new(response),
        }
    }

    pub fn keyboard_interactive_secret(username: impl Into<String>, response: Secret) -> Self {
        Self::KeyboardInteractive {
            username: username.into(),
            response,
        }
    }

    /// Ask for distinct ephemeral responses; no response is persisted by this
    /// transport. The complete authentication exchange has a 120-second bound.
    pub fn keyboard_interactive_prompt<F, Fut>(
        username: impl Into<String>,
        mut responder: F,
    ) -> Self
    where
        F: FnMut(KeyboardInteractiveChallenge) -> Fut + Send + 'static,
        Fut: Future<Output = Result<Vec<Secret>, SshError>> + Send + 'static,
    {
        Self::KeyboardInteractivePrompt {
            username: username.into(),
            responder: Box::new(move |challenge| Box::pin(responder(challenge))),
        }
    }

    fn username(&self) -> &str {
        match self {
            Self::Password { username, .. }
            | Self::PrivateKey { username, .. }
            | Self::Agent { username }
            | Self::AgentSocket { username, .. }
            | Self::KeyboardInteractive { username, .. }
            | Self::KeyboardInteractivePrompt { username, .. } => username,
        }
    }

    fn method_name(&self) -> &'static str {
        match self {
            Self::Password { .. } => "password",
            Self::PrivateKey { .. } => "private-key",
            Self::Agent { .. } => "agent",
            Self::AgentSocket { .. } => "agent-socket",
            Self::KeyboardInteractive { .. } => "keyboard-interactive",
            Self::KeyboardInteractivePrompt { .. } => "keyboard-interactive-prompt",
        }
    }
}

/// What a connection asks for beyond the usual.
#[derive(Default)]
pub struct SshExtras {
    /// How this connection leaves the computer. Hops after the first one travel
    /// inside the hop before them and have none.
    pub proxy: Option<SshProxy>,
    /// Programs on the server may ask the agent of this computer to sign.
    pub agent_forwarding: bool,
    pub compression: bool,
    pub old_algorithms: mobarust_core::OldAlgorithms,
    pub start: ShellStart,
}

pub struct SshConnectOptions {
    pub host: String,
    pub port: u16,
    pub host_key_policy: HostKeyPolicy,
    pub timeout: Duration,
    /// Optional SSH keepalive interval. `None` disables keepalives.
    pub keepalive_interval: Option<Duration>,
    pub credentials: SshCredentials,
    pub x11: Option<X11ForwardingOptions>,
    /// Explicit environment requests applied to the target session shell.
    /// Values are never included in Debug output or logs.
    pub environment: Vec<(String, String)>,
    /// Optional explicit shell startup configuration. Values are never
    /// included in Debug output or logs.
    pub startup_directory: Option<String>,
    pub startup_command: Option<String>,
    pub extras: SshExtras,
}

/// A complete SSH connection description for one hop in a jump chain. The
/// credentials remain native and are consumed during authentication.
pub type SshJumpOptions = SshConnectOptions;

/// An SSH host-key observation that contains no authentication material.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshHostKeyInspection {
    pub host: String,
    pub port: u16,
    pub fingerprint: String,
}

/// Options for a one-shot host-key inspection. This deliberately has no
/// username, credential, known_hosts path, or SSH-agent setting.
pub struct SshFingerprintOptions {
    pub host: String,
    pub port: u16,
    pub timeout: Duration,
}

impl fmt::Debug for SshConnectOptions {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("SshConnectOptions")
            .field("host", &self.host)
            .field("port", &self.port)
            .field("host_key_policy", &self.host_key_policy)
            .field("timeout", &self.timeout)
            .field("keepalive_interval", &self.keepalive_interval)
            .field("credentials", &self.credentials)
            .field("x11", &self.x11.as_ref().map(|_| "enabled"))
            .field("environment_count", &self.environment.len())
            .field(
                "startup_directory_configured",
                &self.startup_directory.is_some(),
            )
            .field(
                "startup_command_configured",
                &self.startup_command.is_some(),
            )
            .field("proxy", &self.extras.proxy.is_some())
            .finish()
    }
}

struct ClientHandler {
    host: String,
    port: u16,
    policy: HostKeyPolicy,
    inspection_only: bool,
    observed_fingerprint: Arc<Mutex<Option<String>>>,
    forwarded_channels: mpsc::Sender<SshForwardedChannel>,
    x11_channels: mpsc::Sender<SshX11Channel>,
    x11_enabled: bool,
    forwarded_agent: Option<ForwardedAgent>,
    session_binding: SessionBinding,
}

/// `session-bind@openssh.com` contents for this connection, filled only once
/// the server's host key is trusted.
type SessionBinding = Arc<Mutex<Option<Vec<u8>>>>;

struct ConnectionParts {
    session_binding: SessionBinding,
    observed_fingerprint: Arc<Mutex<Option<String>>>,
    handler: ClientHandler,
    config: Arc<client::Config>,
    forwarded_channels: mpsc::Receiver<SshForwardedChannel>,
    x11_channels: mpsc::Receiver<SshX11Channel>,
}

fn lock_observed_fingerprint(
    observation: &Mutex<Option<String>>,
) -> MutexGuard<'_, Option<String>> {
    // The snapshot holds only the server's public-key fingerprint.
    observation
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

impl client::Handler for ClientHandler {
    type Error = anyhow::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let public_key = server_public_key.public_key();
        let fingerprint = public_key.fingerprint(HashAlg::Sha256).to_string();
        *lock_observed_fingerprint(&self.observed_fingerprint) = Some(fingerprint.clone());

        if self.inspection_only {
            return Ok(true);
        }

        match &self.policy {
            HostKeyPolicy::PinnedFingerprint(expected) => Ok(expected == &fingerprint),
            HostKeyPolicy::KnownHosts(path) => {
                match russh::keys::check_known_hosts_path(&self.host, self.port, &public_key, path)
                {
                    Ok(trusted) => Ok(trusted),
                    Err(russh::keys::Error::KeyChanged { .. }) => Ok(false),
                    Err(error) => Err(anyhow::Error::new(SshError::KnownHosts(error))),
                }
            }
            HostKeyPolicy::RejectUnknown => Ok(false),
        }
    }

    async fn host_key_accepted(
        &mut self,
        host_key: &[u8],
        session_id: &[u8],
        signature: &[u8],
    ) -> Result<(), Self::Error> {
        let mut contents = Vec::new();
        for field in [host_key, session_id, signature] {
            contents.extend_from_slice(&u32::try_from(field.len())?.to_be_bytes());
            contents.extend_from_slice(field);
        }
        contents.push(0); // is_forwarding = false
        *self
            .session_binding
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(contents);
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn server_channel_open_forwarded_tcpip(
        &mut self,
        channel: Channel<client::Msg>,
        connected_address: &str,
        connected_port: u32,
        originator_address: &str,
        originator_port: u32,
        reply: client::ChannelOpenHandle,
        _session: &mut client::Session,
    ) -> impl std::future::Future<Output = Result<(), Self::Error>> + Send {
        let forwarded_channels = self.forwarded_channels.clone();
        let connected_address = connected_address.to_owned();
        let originator_address = originator_address.to_owned();
        async move {
            let Ok(slot) = forwarded_channels.try_reserve() else {
                reply.reject(ChannelOpenFailure::ResourceShortage).await;
                return Ok(());
            };
            reply.accept().await;
            slot.send(SshForwardedChannel {
                channel,
                connected_address,
                connected_port,
                originator_address,
                originator_port,
            });
            Ok(())
        }
    }

    fn server_channel_open_agent_forward(
        &mut self,
        channel: Channel<client::Msg>,
        reply: client::ChannelOpenHandle,
        _session: &mut client::Session,
    ) -> impl std::future::Future<Output = Result<(), Self::Error>> + Send {
        let refused = match &self.forwarded_agent {
            Some(agent) => {
                agent.serve(channel, reply, &self.session_binding);
                None
            }
            None => Some(reply),
        };
        async move {
            if let Some(reply) = refused {
                reply
                    .reject(ChannelOpenFailure::AdministrativelyProhibited)
                    .await;
            }
            Ok(())
        }
    }

    fn server_channel_open_x11(
        &mut self,
        channel: Channel<client::Msg>,
        originator_address: &str,
        originator_port: u32,
        reply: client::ChannelOpenHandle,
        _session: &mut client::Session,
    ) -> impl std::future::Future<Output = Result<(), Self::Error>> + Send {
        let x11_channels = self.x11_channels.clone();
        let originator_address = originator_address.to_owned();
        let x11_enabled = self.x11_enabled;
        async move {
            if !x11_enabled {
                reply
                    .reject(ChannelOpenFailure::AdministrativelyProhibited)
                    .await;
                return Ok(());
            }
            let Ok(slot) = x11_channels.try_reserve() else {
                reply.reject(ChannelOpenFailure::ResourceShortage).await;
                return Ok(());
            };
            reply.accept().await;
            slot.send(SshX11Channel {
                channel,
                originator_address,
                originator_port,
            });
            Ok(())
        }
    }
}

pub struct SshConnection {
    handle: Arc<client::Handle<ClientHandler>>,
    connect_timeout: Duration,
    lifecycle: Mutex<ConnectionLifecycle>,
    disconnect_guard: AsyncMutex<()>,
    parent: Option<Arc<SshConnection>>,
    forwarded_channels: AsyncMutex<mpsc::Receiver<SshForwardedChannel>>,
    parked_channels: Mutex<std::collections::VecDeque<SshForwardedChannel>>,
    parked_channel: tokio::sync::Notify,
    x11_channels: AsyncMutex<mpsc::Receiver<SshX11Channel>>,
    x11: Option<X11ForwardingOptions>,
    x11_cookie: String,
    environment: Vec<(String, String)>,
    startup_directory: Option<String>,
    startup_command: Option<String>,
    start: ShellStart,
    agent_forwarding: bool,
    peer: Option<std::net::IpAddr>,
    /// Learned once: asking again would delay every copy.
    no_hasher: std::sync::atomic::AtomicBool,
}

// A global forward request can take effect even if its reply future is dropped.
// Until approval/revocation is confirmed, transport retirement is the fallback
// that makes an unknown server listener belong to a closing SSH connection.
struct PendingRemoteForward<'a> {
    connection: &'a SshConnection,
    armed: bool,
}

impl Drop for PendingRemoteForward<'_> {
    fn drop(&mut self) {
        if self.armed {
            self.connection.handle.abort_transport();
            let mut lifecycle = lock_lifecycle(&self.connection.lifecycle);
            let _ = lifecycle.apply(ConnectionEvent::DisconnectRequested);
            let _ = lifecycle.apply(ConnectionEvent::Disconnected);
        }
    }
}

/// Performs a one-shot SSH handshake to observe the server host key, then
/// closes the transport immediately. No authentication is attempted and no
/// user key, agent, or known_hosts file is consulted.
pub async fn inspect_host_key(
    options: SshFingerprintOptions,
) -> Result<SshHostKeyInspection, SshError> {
    validate_fingerprint_options(&options)?;
    let ConnectionParts {
        observed_fingerprint,
        handler,
        config,
        ..
    } = inspection_connection_parts(&options);
    let connect = tokio::time::timeout(
        options.timeout,
        connect_to_host(
            config,
            &options.host,
            options.port,
            handler,
            &Default::default(),
        ),
    )
    .await;
    let handle = map_connect_result(connect, Arc::clone(&observed_fingerprint))?;
    let fingerprint = lock_observed_fingerprint(&observed_fingerprint)
        .clone()
        .ok_or_else(|| SshError::Handshake("SSH server did not present a host key".into()))?;

    // Dropping the handle also closes the transport, but attempt the protocol
    // disconnect first. A failed close must not hide the already observed key.
    let _ = tokio::time::timeout(
        options.timeout,
        handle.disconnect(Disconnect::ByApplication, "", "en"),
    )
    .await;

    Ok(SshHostKeyInspection {
        host: options.host,
        port: options.port,
        fingerprint,
    })
}

const REMOTE_MONITOR_OUTPUT_LIMIT: usize = 64 * 1024;
const REMOTE_MONITOR_TEXT_LIMIT: usize = 256;
const REMOTE_MONITOR_TIMEOUT: Duration = Duration::from_secs(6);

/// A best-effort, one-shot snapshot collected with a fixed command. Missing
/// fields are represented as `None` because remote systems are not assumed to
/// be GNU/Linux and no agent is installed on the host.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteMonitorSnapshot {
    pub hostname: Option<String>,
    pub kernel: Option<String>,
    pub uptime_seconds: Option<u64>,
    pub load_average: Option<[f64; 3]>,
    pub memory_total_bytes: Option<u64>,
    pub memory_available_bytes: Option<u64>,
    pub root_disk_used_percent: Option<u8>,
    pub process_count: Option<u64>,
    pub cpu_used_percent: Option<f64>,
    /// Monitoring software whose usual files exist on the host.
    pub monitoring_tools: Vec<String>,
    pub supported_metrics: Vec<String>,
    /// The server an `ssh` running in this connection's terminal is showing.
    pub nested: Option<NestedMonitor>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NestedMonitor {
    pub destination: String,
    /// `None` when the first server cannot sign in there without a question.
    pub snapshot: Option<Box<RemoteMonitorSnapshot>>,
}

/// What monitoring software already on the server says about its checks.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitoringSource {
    pub tool: String,
    /// Age of the file the results came from, when they came from a file.
    pub age_seconds: Option<u64>,
    /// `None` when the tool lists only its raised alarms.
    pub ok: Option<u32>,
    pub warning: u32,
    pub critical: u32,
    pub unknown: u32,
    /// Checks that are not OK, most serious first. Large servers are cut off.
    pub problems: Vec<MonitoringProblem>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitoringProblem {
    pub state: MonitoringState,
    pub host: String,
    pub name: String,
    pub output: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum MonitoringState {
    Critical,
    Warning,
    Unknown,
}

const NESTED_MONITOR_SCRIPT: &str = include_str!("nested_monitor.sh");
const NESTED_MONITOR_TIMEOUT: Duration = Duration::from_secs(12);
const MONITORING_CHECKS_SCRIPT: &[u8] = include_bytes!("monitoring_checks.sh");
const MONITORING_CHECKS_OUTPUT_LIMIT: usize = 512 * 1024;
const MONITORING_CHECKS_TIMEOUT: Duration = Duration::from_secs(25);

/// What a command wrote and how it ended.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct CommandOutput {
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
    pub exit_status: Option<u32>,
    pub signal: Option<String>,
    pub truncated: bool,
    pub timed_out: bool,
}

struct RemoteCommandOutput {
    stdout: Vec<u8>,
    #[allow(dead_code)]
    stderr: Vec<u8>,
    exit_status: Option<u32>,
}

// This string is intentionally constant. User input never reaches a remote
// shell through the monitoring API. Every individual metric is optional so a
// BSD host, a minimal appliance, or a host without /proc can degrade cleanly.
const REMOTE_MONITOR_COMMAND: &[u8] = br#"sh -c 'if [ -r /proc/stat ]; then read cpu_label cpu_ticks < /proc/stat; printf "__MOBARUST__cpu_before=%s\n" "$cpu_ticks"; fi; printf "__MOBARUST__hostname=%s\n" "$(hostname 2>/dev/null || true)"; printf "__MOBARUST__kernel=%s\n" "$(uname -sr 2>/dev/null || true)"; if [ -r /proc/uptime ]; then read uptime_seconds uptime_rest < /proc/uptime; printf "__MOBARUST__uptime_seconds=%s\n" "$uptime_seconds"; fi; if [ -r /proc/loadavg ]; then read load_one load_two load_three load_rest < /proc/loadavg; printf "__MOBARUST__load=%s,%s,%s\n" "$load_one" "$load_two" "$load_three"; elif command -v sysctl >/dev/null 2>&1; then load_line=$(sysctl -n vm.loadavg 2>/dev/null | tr -d "{}" | tr , .); set -- $load_line; printf "__MOBARUST__load=%s,%s,%s\n" "$1" "$2" "$3"; fi; if [ -r /proc/meminfo ]; then mem_total=$(grep ^MemTotal: /proc/meminfo 2>/dev/null || true); set -- $mem_total; printf "__MOBARUST__mem_total_kib=%s\n" "$2"; mem_available=$(grep ^MemAvailable: /proc/meminfo 2>/dev/null || true); set -- $mem_available; printf "__MOBARUST__mem_available_kib=%s\n" "$2"; elif command -v sysctl >/dev/null 2>&1; then printf "__MOBARUST__mem_total_bytes=%s\n" "$(sysctl -n hw.memsize 2>/dev/null || true)"; fi; disk_line=$(df -P / 2>/dev/null | tail -n 1 || true); set -- $disk_line; printf "__MOBARUST__disk_root_used_percent=%s\n" "$(printf %s "$5" | tr -d "%")"; if command -v ps >/dev/null 2>&1; then printf "__MOBARUST__process_count=%s\n" "$(ps -e 2>/dev/null | tail -n +2 | wc -l | tr -d " ")"; fi; for entry in "Nagios:/usr/local/nagios" "Nagios:/usr/lib/nagios" "Nagios:/usr/lib64/nagios" "Icinga:/etc/icinga2" "Icinga:/etc/icinga" "Zabbix:/etc/zabbix" "Prometheus node_exporter:/usr/bin/node_exporter" "Prometheus node_exporter:/usr/local/bin/node_exporter" "Prometheus node_exporter:/usr/bin/prometheus-node-exporter" "Netdata:/etc/netdata" "Netdata:/opt/netdata" "Splunk:/opt/splunkforwarder" "Splunk:/opt/splunk" "PRTG:/var/prtg" "Telegraf:/etc/telegraf" "Datadog:/etc/datadog-agent" "Checkmk:/etc/check_mk" "Checkmk:/omd" "Munin:/etc/munin" "collectd:/etc/collectd" "collectd:/etc/collectd.conf"; do if [ -e "${entry#*:}" ]; then printf "__MOBARUST__tool=%s\n" "${entry%%:*}"; fi; done; if [ -r /proc/stat ]; then sleep 1; read cpu_label cpu_ticks < /proc/stat; printf "__MOBARUST__cpu_after=%s\n" "$cpu_ticks"; elif command -v ps >/dev/null 2>&1; then printf "__MOBARUST__cpu_processes=%s\n" "$(ps -A -o pcpu= 2>/dev/null | tr , . | awk "{total += \$1} END {print total}")"; printf "__MOBARUST__cpu_cores=%s\n" "$(sysctl -n hw.ncpu 2>/dev/null || true)"; fi'"#;

/// A server-initiated channel created by an SSH remote `-R` forward.
///
/// The channel is delivered only after the server-side open request has been
/// accepted. The caller owns the stream and must apply its own bounded worker
/// and cancellation policy.
pub struct SshForwardedChannel {
    channel: Channel<client::Msg>,
    pub connected_address: String,
    pub connected_port: u32,
    pub originator_address: String,
    pub originator_port: u32,
}

impl SshForwardedChannel {
    pub fn into_stream(self) -> russh::ChannelStream<client::Msg> {
        self.channel.into_stream()
    }
}

/// A server-initiated X11 channel. The caller owns the local display bridge
/// and its cancellation policy; no display bytes cross the frontend boundary.
pub struct SshX11Channel {
    channel: Channel<client::Msg>,
    pub originator_address: String,
    pub originator_port: u32,
}

impl SshX11Channel {
    pub fn into_stream(self) -> russh::ChannelStream<client::Msg> {
        self.channel.into_stream()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Socks5Request {
    pub target_host: String,
    pub target_port: u16,
}

#[derive(Debug, Error)]
pub enum Socks5Error {
    #[error("SOCKS5 I/O failed: {0}")]
    Io(#[source] std::io::Error),
    #[error("unsupported SOCKS version {0}")]
    UnsupportedVersion(u8),
    #[error("SOCKS5 client offered no unauthenticated method")]
    NoUnauthenticatedMethod,
    #[error("SOCKS5 command is not CONNECT: {0}")]
    UnsupportedCommand(u8),
    #[error("SOCKS5 address type is unsupported: {0}")]
    UnsupportedAddressType(u8),
    #[error("SOCKS5 domain name is empty")]
    EmptyDomain,
    #[error("SOCKS5 domain name is invalid")]
    InvalidDomain,
    #[error("SOCKS5 target port is zero")]
    InvalidPort,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum Socks5ReplyCode {
    Succeeded = 0,
    GeneralFailure = 1,
    ConnectionNotAllowed = 2,
    NetworkUnreachable = 3,
    HostUnreachable = 4,
    ConnectionRefused = 5,
    TtlExpired = 6,
    CommandNotSupported = 7,
    AddressTypeNotSupported = 8,
}

/// Performs the bounded unauthenticated SOCKS5 CONNECT handshake. SSH
/// authentication protects the upstream connection; local proxy clients are
/// deliberately not given a second arbitrary authentication surface here.
pub async fn negotiate_socks5<S>(stream: &mut S) -> Result<Socks5Request, Socks5Error>
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    let version = stream.read_u8().await.map_err(Socks5Error::Io)?;
    if version != 5 {
        return Err(Socks5Error::UnsupportedVersion(version));
    }
    let method_count = stream.read_u8().await.map_err(Socks5Error::Io)? as usize;
    if method_count > 32 {
        stream
            .write_all(&[5, 0xff])
            .await
            .map_err(Socks5Error::Io)?;
        return Err(Socks5Error::NoUnauthenticatedMethod);
    }
    let mut methods = vec![0_u8; method_count];
    stream
        .read_exact(&mut methods)
        .await
        .map_err(Socks5Error::Io)?;
    if !methods.contains(&0) {
        stream
            .write_all(&[5, 0xff])
            .await
            .map_err(Socks5Error::Io)?;
        return Err(Socks5Error::NoUnauthenticatedMethod);
    }
    stream.write_all(&[5, 0]).await.map_err(Socks5Error::Io)?;

    let version = stream.read_u8().await.map_err(Socks5Error::Io)?;
    if version != 5 {
        return Err(Socks5Error::UnsupportedVersion(version));
    }
    let command = stream.read_u8().await.map_err(Socks5Error::Io)?;
    if command != 1 {
        let _ = send_socks5_reply(stream, Socks5ReplyCode::CommandNotSupported).await;
        return Err(Socks5Error::UnsupportedCommand(command));
    }
    let _reserved = stream.read_u8().await.map_err(Socks5Error::Io)?;
    let address_type = stream.read_u8().await.map_err(Socks5Error::Io)?;
    let target_host = match address_type {
        1 => {
            let mut bytes = [0_u8; 4];
            stream
                .read_exact(&mut bytes)
                .await
                .map_err(Socks5Error::Io)?;
            std::net::Ipv4Addr::from(bytes).to_string()
        }
        3 => {
            let length = stream.read_u8().await.map_err(Socks5Error::Io)? as usize;
            let mut bytes = vec![0_u8; length];
            stream
                .read_exact(&mut bytes)
                .await
                .map_err(Socks5Error::Io)?;
            let host = String::from_utf8(bytes).map_err(|_| Socks5Error::InvalidDomain)?;
            if host.is_empty() {
                let _ = send_socks5_reply(stream, Socks5ReplyCode::GeneralFailure).await;
                return Err(Socks5Error::EmptyDomain);
            }
            if host != host.trim() || host.chars().any(char::is_control) {
                let _ = send_socks5_reply(stream, Socks5ReplyCode::GeneralFailure).await;
                return Err(Socks5Error::InvalidDomain);
            }
            host
        }
        4 => {
            let mut bytes = [0_u8; 16];
            stream
                .read_exact(&mut bytes)
                .await
                .map_err(Socks5Error::Io)?;
            std::net::Ipv6Addr::from(bytes).to_string()
        }
        other => {
            let _ = send_socks5_reply(stream, Socks5ReplyCode::AddressTypeNotSupported).await;
            return Err(Socks5Error::UnsupportedAddressType(other));
        }
    };
    let target_port = stream.read_u16().await.map_err(Socks5Error::Io)?;
    if target_port == 0 {
        let _ = send_socks5_reply(stream, Socks5ReplyCode::GeneralFailure).await;
        return Err(Socks5Error::InvalidPort);
    }
    Ok(Socks5Request {
        target_host,
        target_port,
    })
}

pub async fn send_socks5_reply<S>(stream: &mut S, reply: Socks5ReplyCode) -> Result<(), Socks5Error>
where
    S: AsyncWrite + Unpin,
{
    stream
        .write_all(&[5, reply as u8, 0, 1, 0, 0, 0, 0, 0, 0])
        .await
        .map_err(Socks5Error::Io)
}

impl SshConnection {
    pub async fn connect(mut options: SshConnectOptions) -> Result<Self, SshError> {
        validate_options(&options)?;
        let ConnectionParts {
            observed_fingerprint,
            handler,
            config,
            forwarded_channels,
            x11_channels,
            session_binding,
        } = connection_parts(&options);
        let peer = std::sync::OnceLock::new();
        let handle = if let Some(proxy) = options.extras.proxy.take() {
            let complaint = proxy::Complaint::default();
            let (host, port) = (options.host.clone(), options.port);
            let username = options.credentials.username().to_owned();
            let connect = tokio::time::timeout(options.timeout, async {
                let stream = proxy.open(&host, port, &username, &complaint).await?;
                client::connect_stream(config, stream, handler).await
            })
            .await;
            match map_connect_result(connect, observed_fingerprint) {
                Ok(handle) => handle,
                Err(error) => return Err(proxy.explain(error, &complaint).await),
            }
        } else {
            let connect = tokio::time::timeout(
                options.timeout,
                connect_to_host(config, &options.host, options.port, handler, &peer),
            )
            .await;
            map_connect_result(connect, observed_fingerprint)?
        };
        let mut connection = Self::finish_authenticated(
            options,
            handle,
            None,
            session_binding,
            forwarded_channels,
            x11_channels,
        )
        .await?;
        connection.peer = peer.into_inner();
        Ok(connection)
    }

    /// The address this connection goes to, unless a proxy or jump host is between.
    pub fn peer(&self) -> Option<std::net::IpAddr> {
        self.peer
    }

    /// Connects through one or more already described jump hosts. Every hop
    /// is a real SSH connection; the target handshake travels through the
    /// previous hop's `direct-tcpip` channel.
    pub async fn connect_with_jump_chain(
        options: SshConnectOptions,
        mut jumps: Vec<SshJumpOptions>,
    ) -> Result<Self, SshError> {
        if jumps.len() > MAX_SSH_JUMP_HOSTS {
            return Err(SshError::TooManyJumpHosts);
        }
        validate_options(&options)?;
        let Some(first) = jumps.first() else {
            return Self::connect(options).await;
        };
        validate_options(first)?;
        let first = jumps.remove(0);
        let mut upstream = Arc::new(Self::connect_as_jump(first, None).await?);
        for jump in jumps {
            upstream = Arc::new(Self::connect_as_jump(jump, Some(upstream)).await?);
        }
        Self::connect_via_upstream(options, upstream).await
    }

    async fn connect_as_jump(
        options: SshJumpOptions,
        upstream: Option<Arc<SshConnection>>,
    ) -> Result<Self, SshError> {
        let host = options.host.clone();
        let port = options.port;
        let result = match upstream {
            Some(upstream) => Self::connect_via_upstream(options, upstream).await,
            None => Self::connect(options).await,
        };
        result.map_err(|error| match error {
            SshError::HostKeyRejected { fingerprint } => SshError::JumpHostKeyRejected {
                host,
                port,
                fingerprint,
            },
            error => error,
        })
    }

    async fn connect_via_upstream(
        options: SshConnectOptions,
        upstream: Arc<SshConnection>,
    ) -> Result<Self, SshError> {
        validate_options(&options)?;
        let stream = upstream
            .open_direct_tcpip_with_timeout(
                options.host.clone(),
                u32::from(options.port),
                options.timeout,
            )
            .await?;
        let ConnectionParts {
            observed_fingerprint,
            handler,
            config,
            forwarded_channels,
            x11_channels,
            session_binding,
        } = connection_parts(&options);
        let connect = tokio::time::timeout(
            options.timeout,
            client::connect_stream(config, stream, handler),
        )
        .await;
        let handle = map_connect_result(connect, observed_fingerprint)?;
        Self::finish_authenticated(
            options,
            handle,
            Some(upstream),
            session_binding,
            forwarded_channels,
            x11_channels,
        )
        .await
    }

    async fn finish_authenticated(
        options: SshConnectOptions,
        mut handle: client::Handle<ClientHandler>,
        parent: Option<Arc<SshConnection>>,
        session_binding: SessionBinding,
        forwarded_channels: mpsc::Receiver<SshForwardedChannel>,
        x11_channels: mpsc::Receiver<SshX11Channel>,
    ) -> Result<Self, SshError> {
        let x11 = options.x11.clone();
        let environment = options.environment.clone();
        let startup_directory = options.startup_directory.clone();
        let startup_command = options.startup_command.clone();
        let authentication_timeout = if matches!(
            options.credentials,
            // A chosen agent may wait for approval on a phone or hardware key.
            SshCredentials::KeyboardInteractivePrompt { .. } | SshCredentials::AgentSocket { .. }
        ) {
            INTERACTIVE_AUTH_TIMEOUT
        } else {
            options.timeout
        };
        let credentials = tokio::time::timeout(
            INTERACTIVE_AUTH_TIMEOUT,
            unlock_private_key(&mut handle, options.credentials),
        )
        .await
        .map_err(|_| SshError::Timeout)??;
        let authentication = tokio::time::timeout(
            authentication_timeout,
            authenticate(&mut handle, credentials, &session_binding),
        )
        .await
        .map_err(|_| SshError::Timeout)??;
        if !authentication.success() {
            return Err(SshError::AuthenticationRejected);
        }

        let mut lifecycle = ConnectionLifecycle::new();
        lifecycle
            .apply(ConnectionEvent::BeginConnect)
            .expect("SSH connection lifecycle must begin from Created");
        lifecycle
            .apply(ConnectionEvent::BeginAuthentication)
            .expect("SSH connection lifecycle must authenticate after connecting");
        lifecycle
            .apply(ConnectionEvent::AuthenticationSucceeded)
            .expect("SSH connection lifecycle must connect after authentication");

        Ok(Self {
            handle: Arc::new(handle),
            connect_timeout: options.timeout,
            lifecycle: Mutex::new(lifecycle),
            disconnect_guard: AsyncMutex::new(()),
            parent,
            forwarded_channels: AsyncMutex::new(forwarded_channels),
            parked_channels: Mutex::default(),
            parked_channel: tokio::sync::Notify::new(),
            x11_channels: AsyncMutex::new(x11_channels),
            x11,
            x11_cookie: Uuid::new_v4().simple().to_string(),
            environment,
            startup_directory,
            startup_command,
            agent_forwarding: options.extras.agent_forwarding,
            peer: None,
            no_hasher: false.into(),
            start: options.extras.start,
        })
    }

    pub fn state(&self) -> ConnectionState {
        lock_lifecycle(&self.lifecycle).state()
    }

    pub async fn open_shell(&self, cols: u32, rows: u32) -> Result<SshShell, SshError> {
        self.open_shell_with_command(cols, rows, self.startup_command.as_deref())
            .await
    }

    /// Opens a plain login shell in a folder of the user's choice.
    pub async fn open_shell_in(
        &self,
        folder: &str,
        cols: u32,
        rows: u32,
    ) -> Result<SshShell, SshError> {
        self.open_shell_as(cols, rows, ShellStart::Shell, Some(folder), None)
            .await
    }

    /// Opens a fresh shell in the configured startup directory after transport recovery.
    pub async fn open_shell_after_reconnect(
        &self,
        cols: u32,
        rows: u32,
    ) -> Result<SshShell, SshError> {
        self.open_shell_with_command(cols, rows, None).await
    }

    async fn open_shell_with_command(
        &self,
        cols: u32,
        rows: u32,
        command: Option<&str>,
    ) -> Result<SshShell, SshError> {
        self.open_shell_as(
            cols,
            rows,
            self.start,
            self.startup_directory.as_deref(),
            command,
        )
        .await
    }

    async fn open_shell_as(
        &self,
        cols: u32,
        rows: u32,
        start: ShellStart,
        startup_directory: Option<&str>,
        command: Option<&str>,
    ) -> Result<SshShell, SshError> {
        let program = startup_program(start, startup_directory, command);
        let deadline = tokio::time::Instant::now() + self.connect_timeout;
        let mut channel = tokio::time::timeout_at(deadline, self.handle.channel_open_session())
            .await
            .map_err(|_| SshError::Timeout)?
            .map_err(SshError::Channel)?;
        let mut pending_output = VecDeque::new();
        let mut buffered_bytes = 0;
        let setup = tokio::time::timeout_at(deadline, async {
            channel
                .request_pty(
                    false,
                    terminal_type(&self.environment),
                    cols.max(1),
                    rows.max(1),
                    0,
                    0,
                    &[],
                )
                .await
                .map_err(SshError::Channel)?;
            if let Some(options) = &self.x11 {
                // RFC 4254 carries a temporary cookie in the request. The
                // value is generated natively and is intentionally absent
                // from all serde/debug/frontend-facing models. Every program
                // has to show it, see `x11.rs`.
                let cookie = self.x11_cookie.clone();
                channel
                    .request_x11(
                        true,
                        options.single_connection,
                        "MIT-MAGIC-COOKIE-1",
                        cookie,
                        0,
                    )
                    .await
                    .map_err(SshError::Channel)?;
                wait_for_channel_request(
                    &mut channel,
                    "X11 forwarding",
                    &mut pending_output,
                    &mut buffered_bytes,
                )
                .await?;
            }
            if self.agent_forwarding {
                channel
                    .agent_forward(true)
                    .await
                    .map_err(SshError::Channel)?;
                wait_for_channel_request(
                    &mut channel,
                    "agent forwarding",
                    &mut pending_output,
                    &mut buffered_bytes,
                )
                .await?;
            }
            for (name, value) in &self.environment {
                channel
                    .set_env(false, name.clone(), value.clone())
                    .await
                    .map_err(SshError::Channel)?;
            }
            match &program {
                Some(program) => channel.exec(true, program.as_bytes()).await,
                None => channel.request_shell(true).await,
            }
            .map_err(SshError::Channel)?;
            wait_for_channel_request(
                &mut channel,
                "shell",
                &mut pending_output,
                &mut buffered_bytes,
            )
            .await?;
            Ok::<(), SshError>(())
        })
        .await
        .map_err(|_| SshError::Timeout)
        .and_then(|result| result);
        let (reader, writer) = channel.split();
        if let Err(error) = setup {
            close_failed_shell_setup(reader, writer).await;
            return Err(error);
        }
        let mut reader = SshShellReader {
            channel: reader,
            pending_output,
            exit_status: None,
            output_eof: false,
            finished: false,
        };
        let writer = SshShellWriter { channel: writer };
        if program.is_none()
            && let Some(startup) = build_startup_input(startup_directory, command)
        {
            let write = tokio::time::timeout_at(
                deadline,
                write_shell_startup(&mut reader, &writer, startup, &mut buffered_bytes),
            )
            .await
            .map_err(|_| SshError::StartupInputTimeout)
            .and_then(|result| {
                result.map_err(|error| SshError::StartupInputFailed(Box::new(error)))
            });
            if let Err(error) = write {
                close_failed_shell_setup(reader.channel, writer.channel).await;
                return Err(error);
            }
        }
        Ok(SshShell { reader, writer })
    }

    /// Collects a bounded, one-shot system snapshot through a fixed remote
    /// command. This is deliberately separate from an arbitrary remote exec
    /// API: the frontend can request monitoring, but cannot provide shell text.
    ///
    /// When the terminal shows a second `ssh`, that server is read as well.
    pub async fn remote_monitor_snapshot(&self) -> Result<RemoteMonitorSnapshot, SshError> {
        let (snapshot, nested) = tokio::join!(self.own_snapshot(), self.nested_snapshot());
        Ok(RemoteMonitorSnapshot {
            // Most connections have no second server, so its failure is not an error.
            nested: nested.unwrap_or_default(),
            ..snapshot?
        })
    }

    async fn nested_snapshot(&self) -> Result<Option<NestedMonitor>, SshError> {
        let command = std::str::from_utf8(REMOTE_MONITOR_COMMAND).unwrap_or_default();
        let output = self
            .exec_bounded(
                b"sh",
                NESTED_MONITOR_SCRIPT
                    .replace("@SNAPSHOT_COMMAND@", command)
                    .as_bytes(),
                REMOTE_MONITOR_OUTPUT_LIMIT,
                NESTED_MONITOR_TIMEOUT,
            )
            .await?;
        Ok(parse_nested_monitor(&output.stdout))
    }

    async fn own_snapshot(&self) -> Result<RemoteMonitorSnapshot, SshError> {
        let output = self
            .exec_bounded(
                REMOTE_MONITOR_COMMAND,
                &[],
                REMOTE_MONITOR_OUTPUT_LIMIT,
                REMOTE_MONITOR_TIMEOUT,
            )
            .await?;
        if let Some(status) = output.exit_status
            && status != 0
        {
            return Err(SshError::RemoteMonitorCommandFailed(status));
        }
        parse_remote_monitor_snapshot(&output.stdout)
    }

    /// Reads results from monitoring software installed on the server, through
    /// a fixed script like the snapshot above.
    pub async fn monitoring_checks(&self) -> Result<Vec<MonitoringSource>, SshError> {
        let output = self
            .exec_bounded(
                b"sh",
                MONITORING_CHECKS_SCRIPT,
                MONITORING_CHECKS_OUTPUT_LIMIT,
                MONITORING_CHECKS_TIMEOUT,
            )
            .await?;
        if let Some(status) = output.exit_status
            && status != 0
        {
            return Err(SshError::RemoteMonitorCommandFailed(status));
        }
        Ok(parse_monitoring_checks(&output.stdout))
    }

    /// Adds a public key to `authorized_keys` of the signed-in user. Returns
    /// whether it was new. The file is only ever appended to.
    pub async fn install_public_key(&self, key: &str) -> Result<bool, SshError> {
        let key = russh::keys::PublicKey::from_openssh(key)
            .map_err(|_| SshError::PrivateKey(russh::keys::Error::CouldNotReadKey))?;
        let line = key
            .to_openssh()
            .map_err(|_| SshError::PrivateKey(russh::keys::Error::CouldNotReadKey))?;
        let data = line.split(' ').nth(1).unwrap_or_default();
        let script = include_str!("install_key.sh")
            .replace("@DATA@", data)
            .replace("'@KEY@'", &shell_quote(&line)?);
        let output = self
            .exec_bounded(
                b"sh",
                script.as_bytes(),
                INSTALL_KEY_OUTPUT_LIMIT,
                INSTALL_KEY_TIMEOUT,
            )
            .await?;
        let text = String::from_utf8_lossy(&output.stdout);
        if text.contains("MOBARUST_KEY_ADDED") {
            Ok(true)
        } else if text.contains("MOBARUST_KEY_PRESENT") {
            Ok(false)
        } else {
            Err(SshError::InstallKey)
        }
    }

    /// Runs one command without a terminal and without input. Keeps the first
    /// `output_limit` bytes, and what arrived until `limit`.
    pub async fn run_command(
        &self,
        command: &str,
        output_limit: usize,
        limit: Duration,
        stop: impl Future<Output = ()>,
    ) -> Result<CommandOutput, SshError> {
        let mut output = CommandOutput::default();
        let end = async {
            tokio::select! {
                () = tokio::time::sleep(limit) => true,
                () = stop => false,
            }
        };
        tokio::pin!(end);
        let start = async {
            let channel = self.handle.channel_open_session().await?;
            channel.exec(true, command).await?;
            channel.eof().await?;
            Ok(channel)
        };
        let mut channel = tokio::select! {
            channel = start => channel.map_err(SshError::Channel)?,
            late = &mut end => {
                output.timed_out = late;
                return Ok(output);
            }
        };
        let mut room = output_limit;
        loop {
            let message = tokio::select! {
                message = channel.wait() => message,
                late = &mut end => {
                    // Without a terminal the server goes on with it when the line ends.
                    let _ = channel.signal(russh::Sig::TERM).await;
                    output.timed_out = late;
                    break;
                }
            };
            let (data, target) = match &message {
                Some(ChannelMsg::Data { data }) => (data, &mut output.stdout),
                Some(ChannelMsg::ExtendedData { data, .. }) => (data, &mut output.stderr),
                Some(ChannelMsg::ExitStatus { exit_status }) => {
                    output.exit_status = Some(*exit_status);
                    continue;
                }
                Some(ChannelMsg::ExitSignal { signal_name, .. }) => {
                    output.signal = Some(format!("{signal_name:?}"));
                    continue;
                }
                Some(ChannelMsg::Failure) => return Err(SshError::CommandRefused),
                Some(ChannelMsg::Close) | None => break,
                Some(_) => continue,
            };
            let kept = data.len().min(room);
            target.extend_from_slice(&data[..kept]);
            room -= kept;
            output.truncated |= kept < data.len();
        }
        Ok(output)
    }

    async fn exec_bounded(
        &self,
        command: &[u8],
        input: &[u8],
        output_limit: usize,
        limit: Duration,
    ) -> Result<RemoteCommandOutput, SshError> {
        tokio::time::timeout(limit, async {
            let channel = self
                .handle
                .channel_open_session()
                .await
                .map_err(SshError::Channel)?;
            channel
                .exec(true, command.to_vec())
                .await
                .map_err(SshError::Channel)?;
            if !input.is_empty() {
                channel.data(input).await.map_err(SshError::Channel)?;
                channel.eof().await.map_err(SshError::Channel)?;
            }
            let mut channel = channel;
            let mut stdout = Vec::new();
            let mut stderr = Vec::new();
            let mut exit_status = None;
            while let Some(message) = channel.wait().await {
                match message {
                    ChannelMsg::Data { data } => {
                        if stdout
                            .len()
                            .saturating_add(stderr.len())
                            .saturating_add(data.len())
                            > output_limit
                        {
                            return Err(SshError::RemoteMonitorOutputTooLarge);
                        }
                        stdout.extend_from_slice(&data);
                    }
                    ChannelMsg::ExtendedData { data, .. } => {
                        if stdout
                            .len()
                            .saturating_add(stderr.len())
                            .saturating_add(data.len())
                            > output_limit
                        {
                            return Err(SshError::RemoteMonitorOutputTooLarge);
                        }
                        stderr.extend_from_slice(&data);
                    }
                    ChannelMsg::ExitStatus {
                        exit_status: status,
                    } => exit_status = Some(status),
                    ChannelMsg::Eof | ChannelMsg::Close => break,
                    _ => {}
                }
            }
            Ok(RemoteCommandOutput {
                stdout,
                stderr,
                exit_status,
            })
        })
        .await
        .map_err(|_| SshError::Timeout)?
    }

    /// Whether the server still answers. A dead line looks open for a while.
    pub async fn responds(&self, within: Duration) -> bool {
        tokio::time::timeout(within, self.handle.send_ping())
            .await
            .is_ok_and(|sent| sent.is_ok())
    }

    pub async fn disconnect(&self) -> Result<(), SshError> {
        let _guard = self.disconnect_guard.lock().await;
        let result = self.disconnect_one().await;
        // A broken leaf transport must not keep its otherwise-healthy jump
        // hosts open after the caller has explicitly requested disconnect.
        let mut parent = self.parent.clone();
        while let Some(connection) = parent {
            parent = connection.parent.clone();
            let _ = connection.disconnect_one().await;
        }
        result
    }

    async fn disconnect_one(&self) -> Result<(), SshError> {
        {
            let mut lifecycle = lock_lifecycle(&self.lifecycle);
            match lifecycle.state() {
                ConnectionState::Disconnected | ConnectionState::Cancelled => return Ok(()),
                ConnectionState::Disconnecting => {}
                _ => {
                    lifecycle
                        .apply(ConnectionEvent::DisconnectRequested)
                        .map_err(|_| SshError::Lifecycle)?;
                }
            }
        }
        let result = self
            .handle
            .disconnect(Disconnect::ByApplication, "", "en")
            .await
            .map_err(SshError::Transport);
        if result.is_ok() {
            lock_lifecycle(&self.lifecycle)
                .apply(ConnectionEvent::Disconnected)
                .map_err(|_| SshError::Lifecycle)?;
        }
        result
    }

    pub async fn open_sftp(&self) -> Result<SftpConnection, SshError> {
        let deadline = tokio::time::Instant::now() + FILE_OPERATION_TIMEOUT;
        let stream = open_sftp_stream(self.handle.clone(), deadline).await?;
        let session =
            tokio::time::timeout_at(deadline, russh_sftp::client::SftpSession::new(stream))
                .await
                .map_err(|_| SshError::Timeout)?
                .map_err(map_sftp_error)?;
        session.set_timeout(12);
        Ok(SftpConnection {
            session,
            handle: self.handle.clone(),
            listing_session: AsyncMutex::new(None),
        })
    }

    pub async fn scp_upload<R>(
        &self,
        remote_path: impl Into<String>,
        size: u64,
        source: R,
    ) -> Result<u64, SshError>
    where
        R: AsyncRead + Unpin,
    {
        let (_cancel_sender, mut cancel) = oneshot::channel();
        self.scp_upload_with_cancel(remote_path, size, source, &mut cancel, |_| {})
            .await
    }

    pub async fn scp_upload_with_cancel<R, F>(
        &self,
        remote_path: impl Into<String>,
        size: u64,
        mut source: R,
        cancel: &mut oneshot::Receiver<()>,
        mut on_progress: F,
    ) -> Result<u64, SshError>
    where
        R: AsyncRead + Unpin,
        F: FnMut(u64),
    {
        let remote_path = remote_path.into();
        let file_name = scp_file_name(&remote_path)?;
        let command = format!("scp -t {}", shell_quote(&remote_path)?);
        let mut channel = tokio::select! {
            _ = &mut *cancel => return Err(SshError::Cancelled),
            result = self.open_scp_channel(command.into_bytes()) => result?,
        };
        channel.read_ack_with_cancel(cancel).await?;
        channel
            .write_bytes_with_cancel(format!("C0600 {size} {file_name}\n").into_bytes(), cancel)
            .await?;
        channel.read_ack_with_cancel(cancel).await?;

        let mut buffer = vec![0_u8; 64 * 1024];
        let mut copied = 0_u64;
        while copied < size {
            let remaining = size - copied;
            let read_limit = remaining.min(buffer.len() as u64) as usize;
            let read = tokio::select! {
                _ = &mut *cancel => return Err(SshError::Cancelled),
                result = source.read(&mut buffer[..read_limit]) => result.map_err(SshError::LocalIo)?,
            };
            if read == 0 {
                return Err(SshError::Scp(format!(
                    "source ended before declared size ({copied}/{size} bytes)"
                )));
            }
            channel
                .write_bytes_with_cancel(buffer[..read].to_vec(), cancel)
                .await?;
            copied += read as u64;
            on_progress(copied);
            if cancel.try_recv().is_ok() {
                return Err(SshError::Cancelled);
            }
        }
        channel.write_bytes_with_cancel(vec![0], cancel).await?;
        channel.read_ack_with_cancel(cancel).await?;
        channel.close().await?;
        Ok(copied)
    }

    pub async fn scp_download<W>(
        &self,
        remote_path: impl Into<String>,
        destination: W,
    ) -> Result<u64, SshError>
    where
        W: AsyncWrite + Unpin,
    {
        let (_cancel_sender, mut cancel) = oneshot::channel();
        self.scp_download_with_cancel(remote_path, destination, &mut cancel, |_, _| {})
            .await
    }

    pub async fn scp_download_with_cancel<W, F>(
        &self,
        remote_path: impl Into<String>,
        mut destination: W,
        cancel: &mut oneshot::Receiver<()>,
        mut on_progress: F,
    ) -> Result<u64, SshError>
    where
        W: AsyncWrite + Unpin,
        F: FnMut(u64, u64),
    {
        let remote_path = remote_path.into();
        let command = format!("scp -f {}", shell_quote(&remote_path)?);
        let mut channel = tokio::select! {
            _ = &mut *cancel => return Err(SshError::Cancelled),
            result = self.open_scp_channel(command.into_bytes()) => result?,
        };
        channel.write_bytes_with_cancel(vec![0], cancel).await?;
        let metadata = channel.read_line_with_cancel(cancel).await?;
        let size = parse_scp_metadata(&metadata)?;
        channel.write_bytes_with_cancel(vec![0], cancel).await?;
        let mut remaining = size;
        let mut copied = 0_u64;
        let mut buffer = vec![0_u8; 64 * 1024];
        while remaining > 0 {
            let read = tokio::select! {
                _ = &mut *cancel => return Err(SshError::Cancelled),
                result = tokio::time::timeout(FILE_OPERATION_TIMEOUT, channel.read_bytes(&mut buffer, remaining)) => {
                    result.map_err(|_| SshError::Timeout)??
                },
            };
            if read == 0 {
                return Err(SshError::Scp("source ended before declared size".into()));
            }
            tokio::select! {
                _ = &mut *cancel => return Err(SshError::Cancelled),
                result = destination.write_all(&buffer[..read]) => result.map_err(SshError::LocalIo)?,
            }
            copied += read as u64;
            remaining -= read as u64;
            on_progress(copied, size);
            if cancel.try_recv().is_ok() {
                return Err(SshError::Cancelled);
            }
        }
        tokio::select! {
            _ = &mut *cancel => return Err(SshError::Cancelled),
            result = destination.flush() => result.map_err(SshError::LocalIo)?,
        }
        channel.read_ack_with_cancel(cancel).await?;
        channel.write_bytes_with_cancel(vec![0], cancel).await?;
        channel.close().await?;
        Ok(copied)
    }

    async fn open_scp_channel(&self, command: Vec<u8>) -> Result<ScpChannel, SshError> {
        let channel = tokio::time::timeout(Duration::from_secs(12), async {
            let channel = self
                .handle
                .channel_open_session()
                .await
                .map_err(SshError::Channel)?;
            channel
                .exec(true, command)
                .await
                .map_err(SshError::Channel)?;
            Ok::<_, SshError>(channel)
        })
        .await
        .map_err(|_| SshError::Timeout)??;
        Ok(ScpChannel {
            channel,
            buffer: VecDeque::new(),
            closed: false,
        })
    }

    /// Opens one SSH direct-tcpip channel for local port forwarding. The
    /// caller owns the local listener and the lifecycle of the returned
    /// bidirectional stream.
    pub async fn open_direct_tcpip(
        &self,
        target_host: impl Into<String>,
        target_port: u32,
    ) -> Result<russh::ChannelStream<client::Msg>, SshError> {
        self.open_direct_tcpip_with_timeout(target_host, target_port, Duration::from_secs(12))
            .await
    }

    async fn open_direct_tcpip_with_timeout(
        &self,
        target_host: impl Into<String>,
        target_port: u32,
        timeout: Duration,
    ) -> Result<russh::ChannelStream<client::Msg>, SshError> {
        if target_port == 0 {
            return Err(SshError::InvalidOptions);
        }
        let target_host = target_host.into();
        validate_forward_host(&target_host)?;
        let channel = tokio::time::timeout(
            timeout,
            self.handle
                .channel_open_direct_tcpip(target_host, target_port, "127.0.0.1", 0),
        )
        .await
        .map_err(|_| SshError::Timeout)?
        .map_err(SshError::Channel)?;
        Ok(channel.into_stream())
    }

    /// Requests the SSH server to listen on a remote endpoint and returns its
    /// actual port, including when an explicit port was requested. A returned
    /// forwarded channel becomes available through `next_forwarded_channel`.
    /// Dropping a polled request or receiving an uncertain reply retires this
    /// SSH transport; server-managed listener cleanup then follows its teardown.
    pub async fn request_remote_forward(
        &self,
        address: impl Into<String>,
        port: u32,
    ) -> Result<u16, SshError> {
        let address = address.into();
        validate_forward_host(&address)?;
        if port > u32::from(u16::MAX) {
            return Err(SshError::InvalidOptions);
        }
        let mut pending = PendingRemoteForward {
            connection: self,
            armed: true,
        };
        let allocated = match tokio::time::timeout(
            Duration::from_secs(12),
            self.handle.tcpip_forward(address, port),
        )
        .await
        {
            Ok(Ok(port)) => port,
            Ok(Err(russh::Error::RequestDenied)) => {
                pending.armed = false;
                return Err(SshError::Channel(russh::Error::RequestDenied));
            }
            _ => return Err(SshError::RemoteForwardUncertain),
        };
        // Success for an explicit port has an empty RFC 4254 reply; russh
        // represents it as zero. Keep the requested port for later cancellation.
        let bound = u16::try_from(if allocated == 0 { port } else { allocated })
            .ok()
            .filter(|port| *port != 0)
            .ok_or(SshError::RemoteForwardUncertain)?;
        pending.armed = false;
        Ok(bound)
    }

    /// Revoke a server listener. Unconfirmed revocation closes this transport.
    pub async fn cancel_remote_forward(
        &self,
        address: impl Into<String>,
        port: u32,
    ) -> Result<(), SshError> {
        let address = address.into();
        if address.trim().is_empty()
            || address.contains('\0')
            || port == 0
            || port > u32::from(u16::MAX)
        {
            return Err(SshError::InvalidOptions);
        }
        let mut pending = PendingRemoteForward {
            connection: self,
            armed: true,
        };
        match tokio::time::timeout(
            Duration::from_secs(12),
            self.handle.cancel_tcpip_forward(address, port),
        )
        .await
        {
            Ok(Ok(())) => {
                pending.armed = false;
                Ok(())
            }
            _ => Err(SshError::RemoteForwardUncertain),
        }
    }

    pub async fn next_forwarded_channel(&self) -> Option<SshForwardedChannel> {
        self.forwarded_channels.lock().await.recv().await
    }

    /// The next channel for one listening port of the server. Channels for the
    /// other listeners of this connection wait until those ask for them.
    /// Returns `None` when the connection ended.
    pub async fn next_forwarded_channel_on(&self, port: u16) -> Option<SshForwardedChannel> {
        loop {
            let mut parked = std::pin::pin!(self.parked_channel.notified());
            parked.as_mut().enable();
            {
                let mut channels = self.parked_channels.lock().ok()?;
                if let Some(index) = channels
                    .iter()
                    .position(|channel| channel.connected_port == u32::from(port))
                {
                    return channels.remove(index);
                }
            }
            let next = tokio::select! {
                () = &mut parked => continue,
                next = self.next_forwarded_channel() => next?,
            };
            if next.connected_port == u32::from(port) {
                return Some(next);
            }
            let mut channels = self.parked_channels.lock().ok()?;
            // Nobody asked for the oldest one. Its listener is gone.
            if channels.len() >= MAX_QUEUED_FORWARDED_CHANNELS {
                channels.pop_front();
            }
            channels.push_back(next);
            drop(channels);
            self.parked_channel.notify_waiters();
        }
    }

    pub fn is_closed(&self) -> bool {
        self.handle.is_closed()
    }

    /// Returns when this connection is gone. An idle one has no other sign of it.
    pub async fn closed(&self) {
        while !self.handle.is_closed() {
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
    }

    pub fn x11_display(&self) -> Option<X11Display> {
        self.x11.as_ref().map(|options| options.display.clone())
    }

    pub async fn next_x11_channel(&self) -> Option<SshX11Channel> {
        self.x11_channels.lock().await.recv().await
    }

    /// Bridges one accepted X11 channel to the explicitly configured local
    /// display. Dropping the future cancels both sides of the copy.
    pub async fn bridge_x11_channel(&self, channel: SshX11Channel) -> Result<(), SshError> {
        let Some(options) = &self.x11 else {
            return Err(SshError::X11Transport(
                "X11 forwarding is not enabled for this connection".into(),
            ));
        };
        let mut remote = channel.into_stream();
        let key = x11::decode_hex(&self.x11_cookie).unwrap_or_default();
        let (mut local, setup) = x11::let_in(options, &mut remote, &key).await?;
        tokio::io::AsyncWriteExt::write_all(&mut local, &setup)
            .await
            .map_err(map_x11_io_error)?;
        copy_bidirectional(&mut remote, &mut local)
            .await
            .map_err(map_x11_io_error)?;
        Ok(())
    }
}

struct ScpChannel {
    channel: Channel<client::Msg>,
    buffer: VecDeque<u8>,
    closed: bool,
}

impl ScpChannel {
    async fn fill(&mut self) -> Result<(), SshError> {
        if self.closed {
            return Ok(());
        }
        match self.channel.wait().await {
            Some(ChannelMsg::Data { data }) => self.buffer.extend(data),
            Some(ChannelMsg::ExtendedData { data, .. }) => {
                return Err(SshError::Scp(String::from_utf8_lossy(&data).trim().into()));
            }
            Some(ChannelMsg::Eof | ChannelMsg::Close) | None => self.closed = true,
            Some(ChannelMsg::ExitStatus { exit_status }) if exit_status != 0 => {
                return Err(SshError::Scp(format!(
                    "remote scp exited with status {exit_status}"
                )));
            }
            Some(_) => {}
        }
        Ok(())
    }

    async fn read_byte(&mut self) -> Result<u8, SshError> {
        loop {
            if let Some(byte) = self.buffer.pop_front() {
                return Ok(byte);
            }
            self.fill().await?;
            if self.closed && self.buffer.is_empty() {
                return Err(SshError::Scp(
                    "remote scp closed before the response".into(),
                ));
            }
        }
    }

    async fn read_line_with_cancel(
        &mut self,
        cancel: &mut oneshot::Receiver<()>,
    ) -> Result<Vec<u8>, SshError> {
        const MAX_LINE_BYTES: usize = 4096;
        let mut line = Vec::new();
        loop {
            let byte = tokio::select! {
                _ = &mut *cancel => return Err(SshError::Cancelled),
                result = tokio::time::timeout(FILE_OPERATION_TIMEOUT, self.read_byte()) => {
                    result.map_err(|_| SshError::Timeout)??
                },
            };
            if byte == b'\n' {
                return Ok(line);
            }
            line.push(byte);
            if line.len() >= MAX_LINE_BYTES {
                return Err(SshError::Scp("remote scp control line is too long".into()));
            }
        }
    }

    async fn read_ack_with_cancel(
        &mut self,
        cancel: &mut oneshot::Receiver<()>,
    ) -> Result<(), SshError> {
        loop {
            let byte = tokio::select! {
                _ = &mut *cancel => return Err(SshError::Cancelled),
                result = tokio::time::timeout(FILE_OPERATION_TIMEOUT, self.read_byte()) => {
                    result.map_err(|_| SshError::Timeout)??
                },
            };
            match byte {
                0 => return Ok(()),
                1 => {
                    let _warning = self.read_line_with_cancel(cancel).await?;
                }
                2 => {
                    let error = String::from_utf8_lossy(&self.read_line_with_cancel(cancel).await?)
                        .into_owned();
                    return Err(SshError::Scp(error));
                }
                code => return Err(SshError::Scp(format!("invalid scp acknowledgement {code}"))),
            }
        }
    }

    async fn read_bytes(
        &mut self,
        destination: &mut [u8],
        maximum: u64,
    ) -> Result<usize, SshError> {
        while self.buffer.is_empty() {
            self.fill().await?;
            if self.closed {
                return Ok(0);
            }
        }
        let count = destination
            .len()
            .min(maximum as usize)
            .min(self.buffer.len());
        for byte in &mut destination[..count] {
            *byte = self
                .buffer
                .pop_front()
                .expect("count comes from buffer length");
        }
        Ok(count)
    }

    async fn write_bytes_with_cancel(
        &self,
        bytes: Vec<u8>,
        cancel: &mut oneshot::Receiver<()>,
    ) -> Result<(), SshError> {
        tokio::select! {
            _ = &mut *cancel => Err(SshError::Cancelled),
            result = tokio::time::timeout(FILE_OPERATION_TIMEOUT, self.channel.data_bytes(bytes)) => {
                result.map_err(|_| SshError::Timeout)?.map_err(SshError::Channel)
            },
        }
    }

    async fn close(&self) -> Result<(), SshError> {
        tokio::time::timeout(FILE_OPERATION_TIMEOUT, self.channel.eof())
            .await
            .map_err(|_| SshError::Timeout)?
            .map_err(SshError::Channel)
    }
}

fn scp_file_name(path: &str) -> Result<String, SshError> {
    let name = path
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .filter(|name| !name.is_empty())
        .ok_or_else(|| SshError::Scp("remote path has no file name".into()))?;
    if name.contains('\0') || name.contains('\n') {
        return Err(SshError::Scp(
            "remote file name contains a control character".into(),
        ));
    }
    Ok(name.to_owned())
}

fn shell_quote(path: &str) -> Result<String, SshError> {
    if path.trim().is_empty() || path.contains('\0') || path.contains('\n') || path.contains('\r') {
        return Err(SshError::Scp(
            "remote path contains an invalid control character".into(),
        ));
    }
    Ok(format!("'{}'", path.replace('\'', "'\\''")))
}

fn parse_scp_metadata(line: &[u8]) -> Result<u64, SshError> {
    let line = String::from_utf8_lossy(line);
    let mut fields = line.splitn(3, ' ');
    let mode = fields.next().unwrap_or_default();
    let size = fields.next().unwrap_or_default();
    let name = fields.next().unwrap_or_default();
    if !mode.starts_with('C') || name.is_empty() {
        return Err(SshError::Scp(format!("invalid scp metadata: {line}")));
    }
    size.parse::<u64>()
        .map_err(|_| SshError::Scp("invalid scp file size".into()))
}

fn validate_options(options: &SshConnectOptions) -> Result<(), SshError> {
    if validate_forward_host(&options.host).is_err()
        || options.port == 0
        || options.credentials.username().trim().is_empty()
        || options
            .keepalive_interval
            .is_some_and(|interval| interval.is_zero() || interval > Duration::from_secs(86_400))
        || mobarust_core::validate_session_environment(&options.environment).is_err()
        || mobarust_core::validate_session_startup(
            options.startup_directory.as_deref(),
            options.startup_command.as_deref(),
        )
        .is_err()
        || matches!(
            &options.credentials,
            SshCredentials::AgentSocket { path, .. }
                if mobarust_core::validate_agent_path(path).is_err()
        )
    {
        return Err(SshError::InvalidOptions);
    }
    Ok(())
}

/// As in OpenSSH, a TERM entry names the terminal. Servers rarely take it as a plain variable.
fn terminal_type(environment: &[(String, String)]) -> &str {
    environment
        .iter()
        .find(|(name, value)| name == "TERM" && !value.is_empty())
        .map_or("xterm-256color", |(_, value)| value)
}

/// What the server runs instead of the login shell. `$SHELL -l` after a line
/// break works in sh, bash, zsh, fish and csh.
fn startup_program(
    start: ShellStart,
    startup_directory: Option<&str>,
    startup_command: Option<&str>,
) -> Option<String> {
    let then_shell = |command: &str| format!("{command}\nexec $SHELL -l");
    match start {
        // Leaving the root shell goes back to the user's own one.
        ShellStart::Su => Some(then_shell("su -")),
        ShellStart::Sudo => Some(then_shell("sudo -i")),
        ShellStart::Shell => None,
        ShellStart::Command | ShellStart::CommandThenShell => {
            let input = build_startup_input(startup_directory, Some(startup_command?))?;
            let command = String::from_utf8(input).ok()?;
            let command = command.trim_end();
            Some(match start {
                ShellStart::Command => command.to_owned(),
                _ => then_shell(command),
            })
        }
    }
}

fn build_startup_input(
    startup_directory: Option<&str>,
    startup_command: Option<&str>,
) -> Option<Vec<u8>> {
    if startup_directory.is_none() && startup_command.is_none() {
        return None;
    }

    let mut input = Vec::new();
    if let Some(directory) = startup_directory {
        input.extend_from_slice(b"cd -- ");
        input.push(b'\'');
        for byte in directory.bytes() {
            if byte == b'\'' {
                input.extend_from_slice(b"'\"'\"'");
            } else {
                input.push(byte);
            }
        }
        input.push(b'\'');
        if startup_command.is_some() {
            input.extend_from_slice(b" && ");
        } else {
            input.push(b'\n');
        }
    }
    if let Some(command) = startup_command {
        input.extend_from_slice(command.as_bytes());
        if !command.ends_with('\n') && !command.ends_with('\r') {
            input.push(b'\n');
        }
    }
    Some(input)
}

fn validate_fingerprint_options(options: &SshFingerprintOptions) -> Result<(), SshError> {
    if options.host.trim().is_empty()
        || options.host.chars().any(char::is_control)
        || options.port == 0
        || options.timeout.is_zero()
        || options.timeout > Duration::from_secs(60)
    {
        return Err(SshError::InvalidOptions);
    }
    Ok(())
}

fn connection_parts(options: &SshConnectOptions) -> ConnectionParts {
    let mut parts = connection_parts_for(
        &options.host,
        options.port,
        options.host_key_policy.clone(),
        false,
        options.keepalive_interval,
        options.x11.is_some(),
        &options.extras,
    );
    parts.handler.forwarded_agent = options.extras.agent_forwarding.then(|| {
        ForwardedAgent::new(match &options.credentials {
            SshCredentials::AgentSocket {
                path,
                require_binding,
                ..
            } => Some((path.clone(), *require_binding)),
            _ => None,
        })
    });
    parts
}

fn inspection_connection_parts(options: &SshFingerprintOptions) -> ConnectionParts {
    connection_parts_for(
        &options.host,
        options.port,
        // The policy is unused in observation mode. Keeping a concrete value
        // here avoids adding an accept-any variant to the public connection
        // policy, where it could be misused for an authenticated session.
        HostKeyPolicy::PinnedFingerprint(String::new()),
        true,
        None,
        false,
        &SshExtras::default(),
    )
}

fn connection_parts_for(
    host: &str,
    port: u16,
    policy: HostKeyPolicy,
    inspection_only: bool,
    keepalive_interval: Option<Duration>,
    x11_enabled: bool,
    extras: &SshExtras,
) -> ConnectionParts {
    let observed_fingerprint = Arc::new(Mutex::new(None));
    let session_binding = SessionBinding::default();
    let (forwarded_sender, forwarded_receiver) = mpsc::channel(MAX_QUEUED_FORWARDED_CHANNELS);
    let (x11_sender, x11_receiver) = mpsc::channel(MAX_QUEUED_X11_CHANNELS);
    let handler = ClientHandler {
        host: host.to_owned(),
        port,
        policy,
        inspection_only,
        observed_fingerprint: Arc::clone(&observed_fingerprint),
        forwarded_channels: forwarded_sender,
        x11_channels: x11_sender,
        x11_enabled,
        forwarded_agent: None,
        session_binding: Arc::clone(&session_binding),
    };
    let config = Arc::new(client::Config {
        // Setup deadlines are enforced around connect/auth/channel operations;
        // quiet established sessions must survive those deadlines.
        keepalive_interval,
        preferred: algorithms::preferred(extras),
        gex: algorithms::group_exchange(extras),
        ..Default::default()
    });
    ConnectionParts {
        session_binding,
        observed_fingerprint,
        handler,
        config,
        forwarded_channels: forwarded_receiver,
        x11_channels: x11_receiver,
    }
}

async fn connect_to_host(
    config: Arc<client::Config>,
    host: &str,
    port: u16,
    handler: ClientHandler,
    peer: &std::sync::OnceLock<std::net::IpAddr>,
) -> anyhow::Result<client::Handle<ClientHandler>> {
    let addresses: Vec<_> = tokio::net::lookup_host((host, port))
        .await
        .map_err(|_| SshError::DnsFailure)?
        .collect();
    if addresses.is_empty() {
        return Err(SshError::DnsFailure.into());
    }
    let stream = TcpStream::connect(addresses.as_slice())
        .await
        .map_err(russh::Error::IO)?;
    if config.nodelay {
        let _ = stream.set_nodelay(true);
    }
    if let Ok(address) = stream.peer_addr() {
        let _ = peer.set(address.ip());
    }
    client::connect_stream(config, stream, handler).await
}

fn map_connect_result(
    connect: Result<
        Result<client::Handle<ClientHandler>, anyhow::Error>,
        tokio::time::error::Elapsed,
    >,
    observed_fingerprint: Arc<Mutex<Option<String>>>,
) -> Result<client::Handle<ClientHandler>, SshError> {
    match connect {
        Err(_) => Err(SshError::Timeout),
        Ok(Ok(handle)) => Ok(handle),
        Ok(Err(error)) => {
            if matches!(
                error.downcast_ref::<russh::Error>(),
                Some(russh::Error::UnknownKey)
            ) && let Some(fingerprint) = lock_observed_fingerprint(&observed_fingerprint).clone()
            {
                return Err(SshError::HostKeyRejected { fingerprint });
            }
            Err(map_connect_error(error))
        }
    }
}

fn lock_lifecycle(lifecycle: &Mutex<ConnectionLifecycle>) -> MutexGuard<'_, ConnectionLifecycle> {
    // Lifecycle stores only state and revision, so poison leaves a usable value.
    lifecycle
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn map_connect_error(error: anyhow::Error) -> SshError {
    let error = match error.downcast::<SshError>() {
        Ok(error) => return error,
        Err(error) => error,
    };
    if let Some(error) = error.downcast_ref::<std::io::Error>() {
        return map_io_connect_error(error);
    }
    if let Some(error) = error.downcast_ref::<russh::Error>() {
        return match error {
            russh::Error::IO(error) => map_io_connect_error(error),
            russh::Error::ConnectionTimeout => SshError::Timeout,
            russh::Error::NoCommonAlgo { kind, theirs, .. } => algorithms::no_common(kind, theirs),
            russh::Error::HUP | russh::Error::Disconnect => SshError::ConnectionFailed,
            _ => SshError::Handshake("SSH handshake failed".into()),
        };
    }
    SshError::Handshake("SSH handshake failed".into())
}

fn map_io_connect_error(error: &std::io::Error) -> SshError {
    match error.kind() {
        std::io::ErrorKind::NotFound => SshError::DnsFailure,
        std::io::ErrorKind::ConnectionRefused => SshError::ConnectionRefused,
        std::io::ErrorKind::NetworkUnreachable
        | std::io::ErrorKind::NetworkDown
        | std::io::ErrorKind::HostUnreachable => SshError::HostUnreachable,
        std::io::ErrorKind::TimedOut => SshError::Timeout,
        // The standard library has no kind for a failed name lookup.
        _ if error.to_string().starts_with("failed to lookup address") => SshError::DnsFailure,
        _ => SshError::ConnectionFailed,
    }
}

impl SshError {
    /// The server was not even reached, as after a lost Wi-Fi connection.
    pub fn is_network_missing(&self) -> bool {
        matches!(self, Self::HostUnreachable | Self::DnsFailure)
    }
}

fn map_sftp_error(error: russh_sftp::client::error::Error) -> SshError {
    use russh_sftp::protocol::StatusCode;

    match error {
        russh_sftp::client::error::Error::Status(status) => match status.status_code {
            StatusCode::NoSuchFile => SshError::SftpPathMissing,
            StatusCode::PermissionDenied => SshError::SftpPermissionDenied,
            StatusCode::NoConnection | StatusCode::ConnectionLost => SshError::SftpConnectionLost,
            StatusCode::BadMessage | StatusCode::OpUnsupported => SshError::SftpProtocol,
            StatusCode::Ok | StatusCode::Eof | StatusCode::Failure => {
                SshError::Sftp("SFTP server rejected the operation".into())
            }
        },
        russh_sftp::client::error::Error::IO(_) => SshError::SftpIo,
        russh_sftp::client::error::Error::Timeout => SshError::Timeout,
        russh_sftp::client::error::Error::Limited(_) => SshError::SftpLimit,
        russh_sftp::client::error::Error::UnexpectedPacket
        | russh_sftp::client::error::Error::UnexpectedBehavior(_) => SshError::SftpProtocol,
    }
}

fn map_sftp_io_error(error: io::Error) -> SshError {
    if let Some(source) = error
        .get_ref()
        .and_then(|source| source.downcast_ref::<russh_sftp::client::error::Error>())
    {
        return map_sftp_error(source.clone());
    }
    match error.kind() {
        io::ErrorKind::NotFound => SshError::SftpPathMissing,
        io::ErrorKind::PermissionDenied => SshError::SftpPermissionDenied,
        io::ErrorKind::TimedOut => SshError::Timeout,
        io::ErrorKind::BrokenPipe
        | io::ErrorKind::ConnectionAborted
        | io::ErrorKind::ConnectionReset
        | io::ErrorKind::NotConnected
        | io::ErrorKind::UnexpectedEof => SshError::SftpConnectionLost,
        _ => SshError::SftpIo,
    }
}

fn ensure_sftp_directory_capacity(
    entry_count: usize,
    received_entries: usize,
    text_bytes: usize,
) -> Result<(), SshError> {
    // Permit the normal dot entries, but count all server entries so filtering
    // cannot turn a bounded listing into an endless stream.
    if entry_count > MAX_SFTP_DIRECTORY_ENTRIES
        || received_entries > MAX_SFTP_DIRECTORY_ENTRIES + 2
        || text_bytes > MAX_SFTP_DIRECTORY_TEXT_BYTES
    {
        Err(SshError::SftpDirectoryTooLarge)
    } else {
        Ok(())
    }
}

fn sftp_entry_path(parent: &str, name: &str) -> Result<String, SshError> {
    if name.is_empty()
        || name == "."
        || name == ".."
        || name.contains('/')
        || name.contains('\\')
        || name.contains('\u{fffd}')
        || name.chars().any(char::is_control)
    {
        return Err(SshError::Sftp(
            "SFTP directory contained an invalid filename".into(),
        ));
    }

    Ok(if parent.is_empty() {
        name.to_owned()
    } else if parent.ends_with('/') {
        format!("{parent}{name}")
    } else {
        format!("{parent}/{name}")
    })
}

fn validate_sftp_directory_batch(entry_count: usize) -> Result<(), SshError> {
    if entry_count == 0 {
        Err(SshError::SftpProtocol)
    } else {
        Ok(())
    }
}

async fn authenticate(
    handle: &mut client::Handle<ClientHandler>,
    credentials: SshCredentials,
    session_binding: &SessionBinding,
) -> Result<client::AuthResult, SshError> {
    match credentials {
        SshCredentials::Password { username, password } => handle
            .authenticate_password(username, password.as_str())
            .await
            .map_err(SshError::Transport),
        SshCredentials::PrivateKey {
            username,
            path,
            passphrase,
            ..
        } => {
            let text = read_private_key(&path)?;
            let decoded =
                russh::keys::decode_secret_key(&text, passphrase.as_ref().map(Secret::as_str));
            let rsa = match &decoded {
                Ok(key) => key.key_data().rsa().and_then(rsa::RsaSigner::from_openssh),
                Err(_) => rsa::RsaSigner::from_pem(&text),
            };
            if let Some(mut signer) = rsa {
                let public = signer
                    .public_key()
                    .ok_or(SshError::PrivateKey(russh::keys::Error::CouldNotReadKey))?;
                let hash = rsa_hash(handle).await?;
                let certificate = certificates::for_key(&path, &public);
                if let Some(certificate) = &certificate {
                    let result = handle
                        .authenticate_certificate_with(
                            username.clone(),
                            certificate.clone(),
                            hash,
                            &mut signer,
                        )
                        .await
                        .map_err(|_| SshError::AuthenticationRejected)?;
                    if made_progress(&result) {
                        return Ok(result);
                    }
                }
                let result = handle
                    .authenticate_publickey_with(username, public, hash, &mut signer)
                    .await
                    .map_err(|_| SshError::AuthenticationRejected)?;
                return certificates::explain(result, certificate.as_ref());
            }
            let key = Arc::new(decoded.map_err(map_private_key_error)?);
            let certificate = certificates::for_key(&path, key.public_key());
            if let Some(certificate) = &certificate {
                let result = handle
                    .authenticate_openssh_cert(
                        username.clone(),
                        Arc::clone(&key),
                        certificate.clone(),
                    )
                    .await
                    .map_err(SshError::Transport)?;
                if made_progress(&result) {
                    return Ok(result);
                }
            }
            let result = handle
                .authenticate_publickey(username, PrivateKeyWithHashAlg::new(key, None))
                .await
                .map_err(SshError::Transport)?;
            certificates::explain(result, certificate.as_ref())
        }
        SshCredentials::Agent { username } => {
            authenticate_with_default_agent(handle, username).await
        }
        SshCredentials::AgentSocket {
            username,
            path,
            require_binding,
        } => {
            // A pipe that stays busy must not use up the approval deadline.
            let mut agent =
                tokio::time::timeout(AGENT_CONNECT_TIMEOUT, connect_agent_socket(&path))
                    .await
                    .map_err(|_| SshError::AgentUnavailable)?
                    .map_err(|_| SshError::AgentUnavailable)?;
            if require_binding {
                let contents = session_binding
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .clone()
                    .ok_or(SshError::AgentBinding)?;
                agent
                    .extension(b"session-bind@openssh.com", &contents)
                    .await
                    .map_err(|_| SshError::AgentBinding)?;
            }
            authenticate_with_agent(handle, username, agent).await
        }
        SshCredentials::KeyboardInteractive { username, response } => {
            authenticate_keyboard_interactive(handle, username, Some(response), None).await
        }
        SshCredentials::KeyboardInteractivePrompt {
            username,
            responder,
        } => authenticate_keyboard_interactive(handle, username, None, Some(responder)).await,
    }
}

async fn ask_responder(
    handle: &mut client::Handle<ClientHandler>,
    responder: &mut InteractiveResponder,
    challenge: KeyboardInteractiveChallenge,
) -> Result<Vec<Secret>, SshError> {
    let count = challenge.prompts.len();
    let response_future = responder(challenge);
    let responses = tokio::select! {
        biased;
        _ = &mut *handle => return Err(SshError::Transport(russh::Error::Disconnect)),
        result = response_future => result?,
    };
    if responses.len() != count
        || responses
            .iter()
            .any(|response| response.as_str().len() > MAX_KEYBOARD_INTERACTIVE_RESPONSE_BYTES)
    {
        return Err(SshError::KeyboardInteractiveInvalidResponses);
    }
    Ok(responses)
}

/// Fill in a missing passphrase by asking for it when the key file is encrypted.
async fn unlock_private_key(
    handle: &mut client::Handle<ClientHandler>,
    credentials: SshCredentials,
) -> Result<SshCredentials, SshError> {
    let SshCredentials::PrivateKey {
        username,
        path,
        passphrase: None,
        responder: Some(mut responder),
    } = credentials
    else {
        return Ok(credentials);
    };
    let passphrase = if private_key_is_encrypted(&read_private_key(&path)?) {
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        ask_responder(
            handle,
            &mut responder,
            KeyboardInteractiveChallenge {
                name: String::new(),
                instructions: String::new(),
                prompts: vec![format!("Passphrase for {name}")],
            },
        )
        .await?
        .pop()
    } else {
        None
    };
    Ok(SshCredentials::PrivateKey {
        username,
        path,
        passphrase,
        responder: None,
    })
}

fn private_key_is_encrypted(text: &str) -> bool {
    if text.starts_with("PuTTY-User-Key-File-") {
        return text
            .lines()
            .find_map(|line| line.strip_prefix("Encryption: "))
            .is_some_and(|cipher| cipher.trim() != "none");
    }
    text.contains("ENCRYPTED")
        || matches!(
            russh::keys::decode_secret_key(text, None),
            Err(russh::keys::Error::KeyIsEncrypted)
        )
}

/// The server took it, alone or as the first of several steps.
fn made_progress(result: &client::AuthResult) -> bool {
    matches!(
        result,
        client::AuthResult::Success
            | client::AuthResult::Failure {
                partial_success: true,
                ..
            }
    )
}

/// SHA-2 always: servers that do not announce support still accept it.
async fn rsa_hash(handle: &client::Handle<ClientHandler>) -> Result<Option<HashAlg>, SshError> {
    Ok(handle
        .best_supported_rsa_hash()
        .await
        .map_err(SshError::Transport)?
        .flatten()
        .or(Some(HashAlg::Sha256)))
}

fn read_private_key(path: &std::path::Path) -> Result<Zeroizing<String>, SshError> {
    let file = std::fs::File::open(path)
        .map_err(|error| SshError::PrivateKey(russh::keys::Error::IO(error)))?;
    let metadata = file
        .metadata()
        .map_err(|error| SshError::PrivateKey(russh::keys::Error::IO(error)))?;
    if !metadata.is_file() {
        return Err(SshError::PrivateKey(russh::keys::Error::CouldNotReadKey));
    }
    if metadata.len() > MAX_PRIVATE_KEY_FILE_BYTES as u64 {
        return Err(SshError::PrivateKeyTooLarge);
    }

    let mut key_bytes = Zeroizing::new(Vec::with_capacity(metadata.len() as usize));
    file.take((MAX_PRIVATE_KEY_FILE_BYTES as u64) + 1)
        .read_to_end(&mut key_bytes)
        .map_err(|error| SshError::PrivateKey(russh::keys::Error::IO(error)))?;
    if key_bytes.len() > MAX_PRIVATE_KEY_FILE_BYTES {
        return Err(SshError::PrivateKeyTooLarge);
    }

    let key_text = std::str::from_utf8(&key_bytes)
        .map_err(|_| SshError::PrivateKey(russh::keys::Error::CouldNotReadKey))?;
    Ok(Zeroizing::new(key_text.to_owned()))
}

fn map_private_key_error(error: russh::keys::Error) -> SshError {
    match error {
        russh::keys::Error::UnsupportedKeyType {
            key_type_string, ..
        } => SshError::UnsupportedKeyAlgorithm(key_type_string),
        russh::keys::Error::UnknownAlgorithm(algorithm) => {
            SshError::UnsupportedKeyAlgorithm(algorithm.to_string())
        }
        error => SshError::PrivateKey(error),
    }
}

async fn authenticate_keyboard_interactive(
    handle: &mut client::Handle<ClientHandler>,
    username: String,
    response: Option<Secret>,
    mut responder: Option<InteractiveResponder>,
) -> Result<client::AuthResult, SshError> {
    let mut next = handle
        .authenticate_keyboard_interactive_start(username.clone(), None::<String>)
        .await
        .map_err(SshError::Transport)?;

    let mut rounds = 0;
    loop {
        next = match next {
            client::KeyboardInteractiveAuthResponse::Success => {
                return Ok(client::AuthResult::Success);
            }
            client::KeyboardInteractiveAuthResponse::Failure {
                remaining_methods,
                partial_success,
            } => {
                // Servers that accept only the plain password method never
                // send a challenge, so ask for the password ourselves.
                if let Some(responder) = responder.as_mut()
                    && rounds == 0
                    && remaining_methods.contains(&russh::MethodKind::Password)
                {
                    let password = ask_responder(
                        handle,
                        responder,
                        KeyboardInteractiveChallenge {
                            name: String::new(),
                            instructions: String::new(),
                            prompts: vec!["Password".into()],
                        },
                    )
                    .await?
                    .pop()
                    .ok_or(SshError::KeyboardInteractiveInvalidResponses)?;
                    return handle
                        .authenticate_password(username, password.as_str())
                        .await
                        .map_err(SshError::Transport);
                }
                return Ok(client::AuthResult::Failure {
                    remaining_methods,
                    partial_success,
                });
            }
            client::KeyboardInteractiveAuthResponse::InfoRequest {
                name,
                instructions,
                prompts,
            } => {
                rounds += 1;
                validate_keyboard_interactive_challenge(&name, &instructions, &prompts, rounds)?;
                let responses = if let Some(response) = &response {
                    keyboard_interactive_responses(response, &prompts)?
                } else {
                    ask_responder(
                        handle,
                        responder
                            .as_mut()
                            .ok_or(SshError::AuthenticationCancelled)?,
                        KeyboardInteractiveChallenge {
                            name,
                            instructions,
                            prompts: prompts.into_iter().map(|prompt| prompt.prompt).collect(),
                        },
                    )
                    .await?
                    .into_iter()
                    .map(|response| response.as_str().to_owned())
                    .collect()
                };
                handle
                    .authenticate_keyboard_interactive_respond(responses)
                    .await
                    .map_err(SshError::Transport)?
            }
        };
    }
}

fn validate_keyboard_interactive_challenge(
    name: &str,
    instructions: &str,
    prompts: &[client::Prompt],
    rounds: usize,
) -> Result<(), SshError> {
    if prompts.len() > MAX_KEYBOARD_INTERACTIVE_PROMPTS {
        return Err(SshError::KeyboardInteractiveTooManyPrompts);
    }
    if prompts.iter().any(|prompt| prompt.echo) {
        return Err(SshError::KeyboardInteractiveEchoPrompt);
    }
    if rounds > MAX_KEYBOARD_INTERACTIVE_ROUNDS
        || [name, instructions]
            .into_iter()
            .chain(prompts.iter().map(|prompt| prompt.prompt.as_str()))
            .any(|text| text.len() > MAX_KEYBOARD_INTERACTIVE_TEXT_BYTES)
    {
        return Err(SshError::KeyboardInteractiveChallengeLimit);
    }
    Ok(())
}

fn keyboard_interactive_responses(
    response: &Secret,
    prompts: &[client::Prompt],
) -> Result<Vec<String>, SshError> {
    if prompts.len() > MAX_KEYBOARD_INTERACTIVE_PROMPTS {
        return Err(SshError::KeyboardInteractiveTooManyPrompts);
    }
    if prompts.iter().any(|prompt| prompt.echo) {
        return Err(SshError::KeyboardInteractiveEchoPrompt);
    }
    Ok(prompts
        .iter()
        .map(|_| response.as_str().to_owned())
        .collect())
}

type DynAgent = russh::keys::agent::client::AgentClient<
    Box<dyn russh::keys::agent::client::AgentStream + Send + Unpin>,
>;

#[cfg(any(windows, test))]
const WINDOWS_OPENSSH_AGENT_PIPE: &str = r"\\.\pipe\openssh-ssh-agent";

#[cfg(any(windows, test))]
fn windows_default_agent_pipes(env_sock: Option<&str>) -> Vec<String> {
    let mut pipes = Vec::new();
    if let Some(path) = env_sock.map(str::trim).filter(|value| !value.is_empty()) {
        pipes.push(path.to_owned());
    }
    if !pipes
        .iter()
        .any(|pipe| pipe.eq_ignore_ascii_case(WINDOWS_OPENSSH_AGENT_PIPE))
    {
        pipes.push(WINDOWS_OPENSSH_AGENT_PIPE.to_owned());
    }
    pipes
}

/// The agents of Windows in the order they are asked: the pipe in `SSH_AUTH_SOCK`, the
/// OpenSSH service, then Pageant.
#[cfg(windows)]
async fn windows_default_agents() -> Result<Vec<DynAgent>, russh::keys::Error> {
    use russh::keys::agent::client::AgentClient;
    let env_sock = std::env::var("SSH_AUTH_SOCK").ok();
    let mut agents = Vec::new();
    for pipe in windows_default_agent_pipes(env_sock.as_deref()) {
        let connecting = AgentClient::connect_named_pipe(&pipe);
        if let Ok(Ok(agent)) = tokio::time::timeout(AGENT_CONNECT_TIMEOUT, connecting).await {
            agents.push(agent.dynamic());
        }
    }
    match AgentClient::connect_pageant().await {
        Ok(agent) => agents.push(agent.dynamic()),
        Err(error) if agents.is_empty() => return Err(error),
        Err(_) => {}
    }
    Ok(agents)
}

/// The first agent that holds a key, so that an empty one does not hide the next.
#[cfg(any(windows, test))]
async fn first_agent_with_keys(mut agents: Vec<DynAgent>) -> Option<DynAgent> {
    for index in 0..agents.len() {
        let keys = agents[index].request_identities().await;
        if keys.is_ok_and(|keys| !keys.is_empty()) {
            return Some(agents.swap_remove(index));
        }
    }
    (!agents.is_empty()).then(|| agents.swap_remove(0))
}

#[cfg(windows)]
async fn connect_default_agent() -> Result<DynAgent, russh::keys::Error> {
    first_agent_with_keys(windows_default_agents().await?)
        .await
        .ok_or(russh::keys::Error::AgentFailure)
}

#[cfg(unix)]
async fn connect_default_agent() -> Result<DynAgent, russh::keys::Error> {
    use russh::keys::agent::client::AgentClient;
    let agent = AgentClient::connect_env().await?;
    Ok(agent.dynamic())
}

fn should_replace_agent_error(current: Option<&SshError>, next: &SshError) -> bool {
    matches!(
        (current, next),
        (None, _) | (Some(SshError::AgentEmpty), _) | (Some(_), SshError::AuthenticationRejected)
    )
}

async fn authenticate_with_default_agent(
    handle: &mut client::Handle<ClientHandler>,
    username: String,
) -> Result<client::AuthResult, SshError> {
    #[cfg(unix)]
    let agents = connect_default_agent().await.map(|agent| vec![agent]);
    #[cfg(windows)]
    let agents = windows_default_agents().await;

    let mut failure = None;
    for agent in agents.map_err(|error| SshError::Agent(error.to_string()))? {
        match authenticate_with_agent(handle, username.clone(), agent).await {
            Ok(result) => return Ok(result),
            // A broken or empty agent must not hide the next one, and an empty
            // fallback agent must not mask a broken agent or a real key rejection.
            Err(error) if should_replace_agent_error(failure.as_ref(), &error) => {
                failure = Some(error);
            }
            Err(_) => {}
        }
    }
    Err(failure.unwrap_or(SshError::AgentUnavailable))
}

async fn connect_agent_socket(path: &str) -> Result<DynAgent, russh::keys::Error> {
    use russh::keys::agent::client::AgentClient;
    #[cfg(unix)]
    let agent = AgentClient::connect_uds(path).await?;
    #[cfg(windows)]
    let agent = AgentClient::connect_named_pipe(path).await?;
    Ok(agent.dynamic())
}

async fn authenticate_with_agent(
    handle: &mut client::Handle<ClientHandler>,
    username: String,
    mut agent: DynAgent,
) -> Result<client::AuthResult, SshError> {
    use russh::keys::agent::AgentIdentity;

    let identities = agent
        .request_identities()
        .await
        .map_err(|error| SshError::Agent(error.to_string()))?;

    if identities.is_empty() {
        return Err(SshError::AgentEmpty);
    }

    for identity in identities {
        let hash = match &identity {
            AgentIdentity::PublicKey { key, .. } if key.algorithm().is_rsa() => {
                rsa_hash(handle).await?
            }
            _ => None,
        };
        let authentication = match identity {
            AgentIdentity::PublicKey { key, .. } => handle
                .authenticate_publickey_with(username.clone(), key, hash, &mut agent)
                .await
                .map_err(|error| SshError::Agent(error.to_string()))?,
            AgentIdentity::Certificate { certificate, .. } => handle
                .authenticate_certificate_with(username.clone(), certificate, None, &mut agent)
                .await
                .map_err(|error| SshError::Agent(error.to_string()))?,
        };
        if authentication.success() {
            return Ok(authentication);
        }
    }

    Err(SshError::AuthenticationRejected)
}

pub struct SshShell {
    reader: SshShellReader,
    writer: SshShellWriter,
}

/// Read-only half of an interactive SSH shell. It can run concurrently with
/// [`SshShellWriter`] so terminal input never blocks remote output.
/// Exit status is delivered after output EOF/close, including buffered data
/// sent after the remote process exited.
pub struct SshShellReader {
    channel: ChannelReadHalf,
    pending_output: VecDeque<SshOutput>,
    exit_status: Option<u32>,
    output_eof: bool,
    finished: bool,
}

/// Write/control half of an interactive SSH shell.
pub struct SshShellWriter {
    channel: ChannelWriteHalf<client::Msg>,
}

/// Streaming SFTP surface. The methods copy between async readers/writers so
/// a multi-gigabyte file is never accumulated in application memory.
pub struct SftpConnection {
    session: russh_sftp::client::SftpSession,
    handle: Arc<client::Handle<ClientHandler>>,
    listing_session: AsyncMutex<Option<russh_sftp::client::RawSftpSession>>,
}

pub const MAX_REMOTE_EDITOR_BYTES: usize = 4 * 1024 * 1024;
const SFTP_FILE_TYPE_MASK: u32 = 0o170000;
const SFTP_DIRECTORY_TYPE: u32 = 0o040000;
const SFTP_REGULAR_TYPE: u32 = 0o100000;
const SFTP_SYMLINK_TYPE: u32 = 0o120000;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum RemoteTextEncoding {
    #[default]
    #[serde(rename = "utf-8", alias = "utf8")]
    Utf8,
    #[serde(rename = "windows-1252", alias = "windows1252")]
    Windows1252,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteTextDocument {
    pub path: String,
    pub content: String,
    pub revision: String,
    pub size: u64,
    pub modified_unix_seconds: Option<u64>,
    pub permissions: Option<u32>,
    pub encoding: RemoteTextEncoding,
    /// The save was acknowledged, but removing its rollback copy failed or
    /// could not be confirmed. The saved revision remains usable.
    pub backup_cleanup_failed: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RemoteKind {
    File,
    Directory,
    Symlink,
    Other,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct RemoteFacts {
    pub kind: RemoteKind,
    pub size: Option<u64>,
    pub modified: Option<u32>,
    pub permissions: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteEntry {
    pub name: String,
    pub path: String,
    pub size: Option<u64>,
    pub is_directory: bool,
    pub is_regular: bool,
    pub is_symlink: bool,
    pub modified_unix_seconds: Option<u64>,
    pub uid: Option<u32>,
    pub owner: Option<String>,
    pub gid: Option<u32>,
    pub group: Option<String>,
    pub permissions: Option<u32>,
}

impl SftpConnection {
    async fn file_io<T>(
        &self,
        operation: impl Future<Output = io::Result<T>>,
    ) -> Result<T, SshError> {
        // russh-sftp's pipelined write acknowledgements have no request
        // deadline. Bound each file operation, rather than the whole transfer.
        match tokio::time::timeout(FILE_OPERATION_TIMEOUT, operation).await {
            Ok(Ok(value)) => Ok(value),
            _ if self.handle.is_closed() => Err(SshError::SftpConnectionLost),
            Ok(Err(error)) => Err(map_sftp_io_error(error)),
            Err(_) => Err(SshError::Timeout),
        }
    }

    pub async fn canonicalize(&self, path: impl Into<String>) -> Result<String, SshError> {
        self.session
            .canonicalize(path)
            .await
            .map_err(map_sftp_error)
    }

    pub async fn read_dir(&self, path: impl Into<String>) -> Result<Vec<RemoteEntry>, SshError> {
        use russh_sftp::{client::error::Error, protocol::StatusCode};

        let path = path.into();
        let mut listing_session = self.listing_session.lock().await;
        if listing_session.is_none() {
            let deadline = tokio::time::Instant::now() + FILE_OPERATION_TIMEOUT;
            let stream = open_sftp_stream(self.handle.clone(), deadline).await?;
            let raw_session = russh_sftp::client::RawSftpSession::new(stream);
            raw_session.set_timeout(12);
            tokio::time::timeout_at(deadline, raw_session.init())
                .await
                .map_err(|_| SshError::Timeout)?
                .map_err(map_sftp_error)?;
            *listing_session = Some(raw_session);
        }

        let session = listing_session
            .as_ref()
            .expect("listing session initialized");
        let directory = session
            .opendir(path.clone())
            .await
            .map_err(map_sftp_error)?;
        let mut entries = Vec::new();
        let mut received_entries = 0_usize;
        let mut text_bytes = 0_usize;
        let deadline = tokio::time::Instant::now() + FILE_OPERATION_TIMEOUT;
        let mut result = Ok(());
        loop {
            let reply =
                match tokio::time::timeout_at(deadline, session.readdir(directory.handle.as_str()))
                    .await
                {
                    Ok(reply) => reply,
                    Err(_) => {
                        result = Err(SshError::Timeout);
                        break;
                    }
                };
            match reply {
                Ok(batch) => {
                    if let Err(error) = validate_sftp_directory_batch(batch.files.len()) {
                        result = Err(error);
                        break;
                    }
                    for file in batch.files {
                        let dot_entry = file.filename == "." || file.filename == "..";
                        received_entries = received_entries.saturating_add(1);
                        text_bytes = text_bytes
                            .saturating_add(file.filename.len())
                            .saturating_add(file.longname.len())
                            .saturating_add(file.attrs.user.as_deref().map_or(0, str::len))
                            .saturating_add(file.attrs.group.as_deref().map_or(0, str::len));
                        if !dot_entry {
                            // Charge the derived action path before allocating it.
                            text_bytes = text_bytes
                                .saturating_add(path.len())
                                .saturating_add(file.filename.len())
                                .saturating_add(usize::from(
                                    !path.is_empty() && !path.ends_with('/'),
                                ));
                        }
                        if let Err(error) = ensure_sftp_directory_capacity(
                            entries.len().saturating_add(usize::from(!dot_entry)),
                            received_entries,
                            text_bytes,
                        ) {
                            result = Err(error);
                            break;
                        }
                        if dot_entry {
                            continue;
                        }
                        let metadata = file.attrs;
                        let file_type = metadata.permissions.map(|mode| mode & SFTP_FILE_TYPE_MASK);
                        let entry_path = match sftp_entry_path(&path, &file.filename) {
                            Ok(path) => path,
                            Err(error) => {
                                result = Err(error);
                                break;
                            }
                        };
                        entries.push(RemoteEntry {
                            name: file.filename,
                            path: entry_path,
                            size: metadata.size,
                            is_directory: file_type == Some(SFTP_DIRECTORY_TYPE),
                            is_regular: file_type == Some(SFTP_REGULAR_TYPE),
                            is_symlink: file_type == Some(SFTP_SYMLINK_TYPE),
                            modified_unix_seconds: metadata.mtime.map(u64::from),
                            uid: metadata.uid,
                            owner: metadata.user,
                            gid: metadata.gid,
                            group: metadata.group,
                            permissions: metadata.permissions,
                        });
                    }
                    if result.is_err() {
                        break;
                    }
                }
                Err(Error::Status(status)) if status.status_code == StatusCode::Eof => break,
                Err(error) => {
                    result = Err(map_sftp_error(error));
                    break;
                }
            }
        }
        let close_result = session
            .close(directory.handle)
            .await
            .map_err(map_sftp_error);
        match result {
            Err(error) => {
                let _ = close_result;
                return Err(error);
            }
            Ok(()) => {
                close_result?;
            }
        }
        Ok(entries)
    }

    /// Inspect a download source, following a file/directory symlink as STAT
    /// normally does. Special files and missing type metadata fail closed.
    pub async fn file_info(
        &self,
        path: impl Into<String>,
    ) -> Result<(Option<u64>, bool), SshError> {
        let metadata = self.session.metadata(path).await.map_err(map_sftp_error)?;
        match metadata.file_type() {
            russh_sftp::protocol::FileType::File => Ok((metadata.size, false)),
            russh_sftp::protocol::FileType::Dir => Ok((metadata.size, true)),
            _ => Err(SshError::RemoteDownloadSourceUnsupported),
        }
    }

    /// What is at `path`, without following a final link. `None`: nothing.
    pub async fn facts(
        &self,
        path: impl Into<String>,
        follow_link: bool,
    ) -> Result<Option<RemoteFacts>, SshError> {
        use russh_sftp::protocol::FileType;
        let path = path.into();
        let found = if follow_link {
            self.session.metadata(path).await
        } else {
            self.session.symlink_metadata(path).await
        };
        match found.map_err(map_sftp_error) {
            Ok(found) => Ok(Some(RemoteFacts {
                kind: match found.file_type() {
                    FileType::File => RemoteKind::File,
                    FileType::Dir => RemoteKind::Directory,
                    FileType::Symlink => RemoteKind::Symlink,
                    FileType::Other => RemoteKind::Other,
                },
                size: found.size,
                modified: found.mtime,
                permissions: found.permissions.map(|mode| mode & 0o7777),
            })),
            Err(SshError::SftpPathMissing) => Ok(None),
            Err(error) => Err(error),
        }
    }

    /// Gives a finished copy the date and permissions of its source.
    pub async fn set_attributes(
        &self,
        path: impl Into<String>,
        modified: Option<u32>,
        permissions: Option<u32>,
    ) -> Result<(), SshError> {
        let mut metadata = russh_sftp::client::fs::Metadata::empty();
        // The protocol knows both times only together.
        metadata.atime = modified;
        metadata.mtime = modified;
        metadata.permissions = permissions;
        self.session
            .set_metadata(path, metadata)
            .await
            .map_err(map_sftp_error)
    }

    pub async fn is_real_directory(&self, path: impl Into<String>) -> Result<bool, SshError> {
        let metadata = self
            .session
            .symlink_metadata(path)
            .await
            .map_err(map_sftp_error)?;
        Ok(metadata.is_dir() && !metadata.is_symlink())
    }

    /// Inspect an occupied upload path without following its final symlink.
    /// A regular file supplies permission bits to preserve; replacing a link
    /// keeps the upload's own mode. Directories and unknown/special types refuse.
    pub async fn check_upload_destination(
        &self,
        path: impl Into<String>,
    ) -> Result<Option<u32>, SshError> {
        let metadata = self
            .session
            .symlink_metadata(path)
            .await
            .map_err(map_sftp_error)?;
        match metadata.file_type() {
            russh_sftp::protocol::FileType::File => {
                Ok(metadata.permissions.map(|permissions| permissions & 0o7777))
            }
            russh_sftp::protocol::FileType::Symlink => Ok(None),
            russh_sftp::protocol::FileType::Dir => Err(SshError::RemoteUploadDestinationDirectory),
            russh_sftp::protocol::FileType::Other => {
                Err(SshError::RemoteUploadDestinationUnsupported)
            }
        }
    }

    /// Change permission bits only for a named entry with a known non-link type.
    /// LSTAT precedes SETSTAT without opening the entry, so mode-000 files and
    /// special entries remain repairable. Separate requests cannot prevent swaps.
    pub async fn set_permissions(
        &self,
        path: impl Into<String>,
        permissions: u32,
    ) -> Result<(), SshError> {
        if permissions > 0o7777 {
            return Err(SshError::Sftp(
                "remote permissions must be an octal mode between 0000 and 7777".into(),
            ));
        }
        let path = validate_remote_mutation_path(&path.into())?;
        let existing = self
            .session
            .symlink_metadata(&path)
            .await
            .map_err(map_sftp_error)?;
        match existing.permissions.map(|mode| mode & SFTP_FILE_TYPE_MASK) {
            Some(SFTP_SYMLINK_TYPE) => return Err(SshError::RemotePermissionsTargetSymlink),
            Some(
                0o010000 | 0o020000 | SFTP_DIRECTORY_TYPE | 0o060000 | SFTP_REGULAR_TYPE | 0o140000,
            ) => {}
            _ => return Err(SshError::RemotePermissionsTargetUnsupported),
        }
        let mut metadata = russh_sftp::client::fs::Metadata::empty();
        metadata.permissions = Some(permissions);
        self.session
            .set_metadata(path, metadata)
            .await
            .map_err(map_sftp_error)
    }

    /// Read a bounded UTF-8 document together with a byte revision. The bound
    /// keeps the editor path from becoming an accidental large-file transfer
    /// mechanism.
    pub async fn read_text_document(
        &self,
        path: impl Into<String>,
    ) -> Result<RemoteTextDocument, SshError> {
        self.read_text_document_with_encoding(path, RemoteTextEncoding::Utf8)
            .await
    }

    pub async fn read_text_document_with_encoding(
        &self,
        path: impl Into<String>,
        encoding: RemoteTextEncoding,
    ) -> Result<RemoteTextDocument, SshError> {
        let path = path.into();
        let (bytes, metadata) = self.read_editor_bytes(&path).await?;
        let revision = text_revision(&bytes);
        let content = decode_remote_text(&bytes, encoding)?;
        Ok(RemoteTextDocument {
            path,
            revision,
            size: bytes.len() as u64,
            modified_unix_seconds: metadata.mtime.map(u64::from),
            permissions: metadata.permissions,
            content,
            encoding,
            backup_cleanup_failed: false,
        })
    }

    // Revisions describe original bytes, independently of the encoding chosen
    // for new content. Decoding here would prevent encoding conversions and
    // hide conflicts when a concurrent writer introduces non-text bytes.
    async fn read_editor_bytes(
        &self,
        path: &str,
    ) -> Result<(Vec<u8>, russh_sftp::client::fs::Metadata), SshError> {
        let metadata = self
            .session
            .symlink_metadata(path)
            .await
            .map_err(map_sftp_error)?;
        match metadata.permissions.map(|mode| mode & SFTP_FILE_TYPE_MASK) {
            Some(SFTP_SYMLINK_TYPE) => return Err(SshError::RemoteFileSymlink),
            Some(SFTP_DIRECTORY_TYPE) => {
                return Err(SshError::Sftp("remote path is a directory".into()));
            }
            Some(SFTP_REGULAR_TYPE) => {}
            _ => return Err(SshError::RemoteFileNotRegular),
        }
        if metadata.len() > MAX_REMOTE_EDITOR_BYTES as u64 {
            return Err(SshError::RemoteFileTooLarge);
        }
        let mut file = self.session.open(path).await.map_err(map_sftp_error)?;
        let mut bytes = Vec::with_capacity(metadata.len() as usize);
        let mut limited = (&mut file).take((MAX_REMOTE_EDITOR_BYTES + 1) as u64);
        let result = limited
            .read_to_end(&mut bytes)
            .await
            .map_err(map_sftp_io_error);
        let close_result = self.file_io(file.close()).await;
        result?;
        close_result?;
        if bytes.len() > MAX_REMOTE_EDITOR_BYTES {
            return Err(SshError::RemoteFileTooLarge);
        }
        Ok((bytes, metadata))
    }

    /// Replace a document through a remote temporary file after rechecking
    /// the content revision. The original mode is reapplied before a
    /// rollback-safe promotion. SFTP servers without POSIX rename semantics
    /// cannot guarantee a zero-gap replacement, so that limitation is kept
    /// explicit instead of being hidden behind an atomicity claim.
    pub async fn save_text_document(
        &self,
        path: impl Into<String>,
        expected_revision: &str,
        content: &str,
    ) -> Result<RemoteTextDocument, SshError> {
        self.save_text_document_with_encoding(
            path,
            expected_revision,
            content,
            RemoteTextEncoding::Utf8,
        )
        .await
    }

    pub async fn save_text_document_with_encoding(
        &self,
        path: impl Into<String>,
        expected_revision: &str,
        content: &str,
        encoding: RemoteTextEncoding,
    ) -> Result<RemoteTextDocument, SshError> {
        let encoded = encode_remote_text(content, encoding)?;
        if encoded.len() > MAX_REMOTE_EDITOR_BYTES {
            return Err(SshError::RemoteFileTooLarge);
        }
        let path = path.into();
        let (bytes, current_metadata) = self.read_editor_bytes(&path).await?;
        let current_revision = text_revision(&bytes);
        if current_revision != expected_revision {
            return Err(SshError::RemoteConflict);
        }
        let temporary = format!(
            "{path}.mobarust-edit-{}-{}",
            std::process::id(),
            next_editor_temp_id()
        );
        self.upload_editor_temporary(&temporary, &encoded).await?;
        if let Some(permissions) = current_metadata.permissions {
            let mut metadata = russh_sftp::client::fs::Metadata::empty();
            metadata.permissions = Some(permissions);
            let file = match self.session.open(&temporary).await {
                Ok(file) => file,
                Err(error) => {
                    self.cleanup_temporary_file(&temporary).await?;
                    return Err(map_sftp_error(error));
                }
            };
            let set_result = file.set_metadata(metadata).await.map_err(map_sftp_error);
            let close_result = self.file_io(file.close()).await;
            if let Err(error) = set_result {
                self.cleanup_temporary_file(&temporary).await?;
                return Err(error);
            }
            if let Err(error) = close_result {
                self.cleanup_temporary_file(&temporary).await?;
                return Err(error);
            }
        }

        // The file may have changed while the complete temporary copy was
        // being written. Recheck immediately before moving the original so a
        // slow editor save cannot overwrite a concurrent remote update.
        let (latest_bytes, _) = match self.read_editor_bytes(&path).await {
            Ok(snapshot) => snapshot,
            Err(error) => {
                self.cleanup_temporary_file(&temporary).await?;
                return Err(error);
            }
        };
        if text_revision(&latest_bytes) != current_revision {
            self.cleanup_temporary_file(&temporary).await?;
            return Err(SshError::RemoteConflict);
        }

        // Some SFTP servers reject rename-over-existing. Move the original to
        // a unique rollback name first, then promote the complete temporary
        // file. If promotion fails, restore the original before returning.
        let backup = format!(
            "{path}.mobarust-edit-backup-{}-{}",
            std::process::id(),
            next_editor_temp_id()
        );
        if let Err(error) = self.session.rename(&path, &backup).await {
            self.cleanup_temporary_file(&temporary).await?;
            return Err(map_sftp_error(error));
        }
        if let Err(error) = self.session.rename(&temporary, &path).await {
            if self.session.rename(&backup, &path).await.is_err() {
                return Err(SshError::RemoteSaveRestoreUncertain);
            }
            self.cleanup_temporary_file(&temporary).await?;
            return Err(map_sftp_error(error));
        }
        let backup_cleanup_failed = self.session.remove_file(&backup).await.is_err();
        Ok(saved_text_document(
            path,
            content,
            &encoded,
            encoding,
            current_metadata.permissions,
            backup_cleanup_failed,
        ))
    }

    /// Create a second remote document through a temporary file. Existing
    /// targets are refused unless the caller explicitly opts into replacing
    /// them; replacement uses the same rollback-safe promotion as normal
    /// editing and never exposes a partially written target.
    pub async fn save_text_document_as(
        &self,
        path: impl Into<String>,
        content: &str,
        encoding: RemoteTextEncoding,
        overwrite: bool,
    ) -> Result<RemoteTextDocument, SshError> {
        let encoded = encode_remote_text(content, encoding)?;
        if encoded.len() > MAX_REMOTE_EDITOR_BYTES {
            return Err(SshError::RemoteFileTooLarge);
        }
        let path = path.into();
        let mut existing = if self.try_exists(path.clone()).await? {
            if !overwrite {
                return Err(SshError::RemoteTargetExists);
            }
            Some(self.read_editor_bytes(&path).await?)
        } else {
            None
        };

        let temporary = format!(
            "{path}.mobarust-edit-{}-{}",
            std::process::id(),
            next_editor_temp_id()
        );
        self.upload_editor_temporary(&temporary, &encoded).await?;

        // A target can appear after the initial existence check while the
        // temporary upload is in progress. Re-evaluate that state before
        // choosing the no-backup promotion path.
        if existing.is_none() {
            let appeared = match self.try_exists(path.clone()).await {
                Ok(appeared) => appeared,
                Err(error) => {
                    self.cleanup_temporary_file(&temporary).await?;
                    return Err(error);
                }
            };
            if appeared {
                if !overwrite {
                    self.cleanup_temporary_file(&temporary).await?;
                    return Err(SshError::RemoteTargetExists);
                }
                existing = match self.read_editor_bytes(&path).await {
                    Ok(snapshot) => Some(snapshot),
                    Err(error) => {
                        self.cleanup_temporary_file(&temporary).await?;
                        return Err(error);
                    }
                };
            }
        }

        let mut backup_cleanup_failed = false;
        if let Some((original_bytes, metadata)) = &existing {
            if let Some(permissions) = metadata.permissions {
                let mut metadata = russh_sftp::client::fs::Metadata::empty();
                metadata.permissions = Some(permissions);
                let file = match self.session.open(&temporary).await {
                    Ok(file) => file,
                    Err(error) => {
                        self.cleanup_temporary_file(&temporary).await?;
                        return Err(map_sftp_error(error));
                    }
                };
                let set_result = file.set_metadata(metadata).await.map_err(map_sftp_error);
                let close_result = self.file_io(file.close()).await;
                if let Err(error) = set_result {
                    self.cleanup_temporary_file(&temporary).await?;
                    return Err(error);
                }
                if let Err(error) = close_result {
                    self.cleanup_temporary_file(&temporary).await?;
                    return Err(error);
                }
            }

            let (latest_bytes, _) = match self.read_editor_bytes(&path).await {
                Ok(snapshot) => snapshot,
                Err(error) => {
                    self.cleanup_temporary_file(&temporary).await?;
                    return Err(error);
                }
            };
            if text_revision(&latest_bytes) != text_revision(original_bytes) {
                self.cleanup_temporary_file(&temporary).await?;
                return Err(SshError::RemoteConflict);
            }

            let backup = format!(
                "{path}.mobarust-edit-backup-{}-{}",
                std::process::id(),
                next_editor_temp_id()
            );
            if let Err(error) = self.session.rename(&path, &backup).await {
                self.cleanup_temporary_file(&temporary).await?;
                return Err(map_sftp_error(error));
            }
            if let Err(error) = self.session.rename(&temporary, &path).await {
                if self.session.rename(&backup, &path).await.is_err() {
                    return Err(SshError::RemoteSaveRestoreUncertain);
                }
                self.cleanup_temporary_file(&temporary).await?;
                return Err(map_sftp_error(error));
            }
            backup_cleanup_failed = self.session.remove_file(&backup).await.is_err();
        } else if let Err(error) = self.session.rename(&temporary, &path).await {
            self.cleanup_temporary_file(&temporary).await?;
            return Err(map_sftp_error(error));
        }

        let permissions = existing
            .as_ref()
            .and_then(|(_, metadata)| metadata.permissions)
            .or(Some(SFTP_REGULAR_TYPE | 0o600));
        Ok(saved_text_document(
            path,
            content,
            &encoded,
            encoding,
            permissions,
            backup_cleanup_failed,
        ))
    }

    async fn upload_editor_temporary(&self, path: &str, bytes: &[u8]) -> Result<(), SshError> {
        let mut source = bytes;
        let (_cancel_sender, mut cancel) = oneshot::channel();
        self.upload_temporary_from_with_cancel(&mut source, path, &mut cancel, |_| {})
            .await
            .map(|_| ())
    }

    pub async fn try_exists(&self, path: impl Into<String>) -> Result<bool, SshError> {
        match self.session.symlink_metadata(path).await {
            Ok(_) => Ok(true),
            Err(russh_sftp::client::error::Error::Status(status))
                if status.status_code == russh_sftp::protocol::StatusCode::NoSuchFile =>
            {
                Ok(false)
            }
            Err(error) => Err(map_sftp_error(error)),
        }
    }

    pub async fn create_dir(&self, path: impl Into<String>) -> Result<(), SshError> {
        self.session.create_dir(path).await.map_err(map_sftp_error)
    }

    pub async fn remove_dir(&self, path: impl Into<String>) -> Result<(), SshError> {
        self.session.remove_dir(path).await.map_err(map_sftp_error)
    }

    /// Remove one entry or an empty directory, never recursively. Final-path
    /// symlinks, including dangling/directory links, are unlinked themselves.
    pub async fn remove_path(&self, path: impl Into<String>) -> Result<(), SshError> {
        let path = validate_remote_mutation_path(&path.into())?;
        if self.is_real_directory(&path).await? {
            self.remove_dir(path).await
        } else {
            self.remove_file(path).await
        }
    }

    pub async fn rename(
        &self,
        old_path: impl Into<String>,
        new_path: impl Into<String>,
    ) -> Result<(), SshError> {
        self.session
            .rename(old_path, new_path)
            .await
            .map_err(map_sftp_error)
    }

    /// Promote a complete transfer. Standard SFTP v3 rename refuses an
    /// existing destination, so explicit overwrite falls back to a rollback
    /// copy when the server does not support replacement rename semantics.
    pub async fn promote_uploaded_file(
        &self,
        temporary: &str,
        destination: &str,
        overwrite: bool,
    ) -> Result<(), SshError> {
        self.promote_uploaded_file_inner(temporary, destination, overwrite, None)
            .await
    }

    /// Honor cancellation before promotion starts, including while fetching
    /// metadata. Once the first rename starts, finish promotion or rollback.
    pub async fn promote_uploaded_file_with_cancel(
        &self,
        temporary: &str,
        destination: &str,
        overwrite: bool,
        cancel: &mut oneshot::Receiver<()>,
    ) -> Result<(), SshError> {
        self.promote_uploaded_file_inner(temporary, destination, overwrite, Some(cancel))
            .await
    }

    async fn promote_uploaded_file_inner(
        &self,
        temporary: &str,
        destination: &str,
        overwrite: bool,
        mut cancel: Option<&mut oneshot::Receiver<()>>,
    ) -> Result<(), SshError> {
        if temporary == destination {
            return Err(SshError::Sftp(
                "upload temporary path must differ from its destination".into(),
            ));
        }
        let result = async {
            if let Some(cancel) = cancel.as_deref_mut() {
                check_transfer_cancelled(cancel)?;
            }
            if !overwrite && self.try_exists(destination).await? {
                return Err(SshError::Sftp(
                    "upload destination already exists; enable overwrite explicitly".into(),
                ));
            }
            if overwrite
                && self.try_exists(destination).await?
                && let Some(permissions) = self.check_upload_destination(destination).await?
            {
                self.set_permissions(temporary, permissions).await?;
            }
            if let Some(cancel) = cancel.as_deref_mut() {
                check_transfer_cancelled(cancel)?;
            }
            let initial_error = match self.rename(temporary, destination).await {
                Ok(()) => return Ok(()),
                Err(error) if !overwrite => return Err(error),
                Err(error) => error,
            };
            if !self.try_exists(temporary).await? || !self.try_exists(destination).await? {
                return Err(initial_error);
            }
            self.check_upload_destination(destination).await?;

            let backup = format!(
                "{destination}.mobarust-upload-backup-{}",
                uuid::Uuid::new_v4()
            );
            self.rename(destination, &backup).await?;
            if let Err(error) = self.rename(temporary, destination).await {
                if self.rename(&backup, destination).await.is_err() {
                    return Err(SshError::RemoteUploadRestoreUncertain);
                }
                return Err(error);
            }
            self.remove_file(&backup)
                .await
                .map_err(|_| SshError::RemoteUploadBackupCleanupFailed)
        }
        .await;
        if result.is_err() && !matches!(&result, Err(SshError::RemoteUploadRestoreUncertain)) {
            self.cleanup_temporary_file(temporary).await?;
        }
        result
    }

    /// Stream a regular source into a caller-owned writer. An error can follow
    /// partial or complete writes; the caller decides commit and cleanup.
    pub async fn download_to<R>(
        &self,
        remote_path: impl Into<String>,
        mut destination: R,
    ) -> Result<u64, SshError>
    where
        R: AsyncWrite + Unpin,
    {
        let (_cancel_sender, mut cancel) = oneshot::channel();
        self.download_to_with_cancel(remote_path, &mut destination, &mut cancel, |_| {})
            .await
    }

    pub async fn download_to_with_cancel<W, F>(
        &self,
        remote_path: impl Into<String>,
        destination: &mut W,
        cancel: &mut oneshot::Receiver<()>,
        on_progress: F,
    ) -> Result<u64, SshError>
    where
        W: AsyncWrite + Unpin,
        F: FnMut(u64),
    {
        check_transfer_cancelled(cancel)?;
        let remote_path = remote_path.into();
        if self.file_info(&remote_path).await?.1 {
            return Err(SshError::RemoteDownloadSourceDirectory);
        }
        check_transfer_cancelled(cancel)?;
        let mut file = self
            .session
            .open(&remote_path)
            .await
            .map_err(map_sftp_error)?;
        // Recheck the opened handle before READ, independently of the path
        // preflight. Await CLOSE on every result, including metadata/copy errors.
        let copied = async {
            let metadata = file.metadata().await.map_err(map_sftp_error)?;
            if metadata.file_type() != russh_sftp::protocol::FileType::File {
                return Err(SshError::RemoteDownloadSourceUnsupported);
            }
            copy_with_cancel(&mut file, destination, cancel, on_progress, self, true).await
        }
        .await;
        let closed = self.file_io(file.close()).await;
        copied
            .and_then(|bytes| closed.map(|_| bytes))
            .and_then(|bytes| check_transfer_cancelled(cancel).map(|()| bytes))
    }

    /// Write directly using CREATE/TRUNCATE, without rollback on failure.
    /// Native transfers use the private temporary-upload API instead.
    pub async fn upload_from<R>(
        &self,
        mut source: R,
        remote_path: impl Into<String>,
    ) -> Result<u64, SshError>
    where
        R: AsyncRead + Unpin,
    {
        let (_cancel_sender, mut cancel) = oneshot::channel();
        self.upload_from_with_cancel(&mut source, remote_path, &mut cancel, |_| {})
            .await
    }

    pub async fn upload_from_with_cancel<R, F>(
        &self,
        source: &mut R,
        remote_path: impl Into<String>,
        cancel: &mut oneshot::Receiver<()>,
        on_progress: F,
    ) -> Result<u64, SshError>
    where
        R: AsyncRead + Unpin,
        F: FnMut(u64),
    {
        check_transfer_cancelled(cancel)?;
        let mut file = self
            .session
            .create(remote_path)
            .await
            .map_err(map_sftp_error)?;
        let copied = copy_with_cancel(source, &mut file, cancel, on_progress, self, false).await;
        let closed = self.file_io(file.close()).await;
        copied
            .and_then(|bytes| closed.map(|_| bytes))
            .and_then(|bytes| check_transfer_cancelled(cancel).map(|()| bytes))
    }

    async fn open_upload_temporary(
        &self,
        path: &str,
        cancel: &mut oneshot::Receiver<()>,
    ) -> Result<russh_sftp::client::fs::File, SshError> {
        use russh_sftp::protocol::OpenFlags;
        check_transfer_cancelled(cancel)?;
        let mut attributes = russh_sftp::client::fs::Metadata::empty();
        attributes.permissions = Some(0o600);
        // Only an acknowledged exclusive create establishes ownership. Never
        // truncate or clean up an occupied path or a creation with no reply.
        self.session
            .open_with_flags_and_attributes(
                path,
                OpenFlags::CREATE | OpenFlags::EXCLUDE | OpenFlags::WRITE,
                attributes,
            )
            .await
            .map_err(map_sftp_error)
    }

    /// Reserve a private, exclusive temporary path before legacy SCP writes.
    /// On success the caller owns cleanup; on creation failure it owns nothing.
    pub async fn prepare_upload_temporary(
        &self,
        path: &str,
        cancel: &mut oneshot::Receiver<()>,
    ) -> Result<(), SshError> {
        let file = self.open_upload_temporary(path, cancel).await?;
        let result = self
            .file_io(file.close())
            .await
            .and_then(|()| check_transfer_cancelled(cancel));
        if result.is_err() {
            self.cleanup_temporary_file(path).await?;
        }
        result
    }

    /// Stream into a private, exclusive temporary path and await its close.
    /// This method cleans owned parts on failure; callers must not clean paths
    /// whose creation failed. A successful result transfers cleanup ownership.
    pub async fn upload_temporary_from_with_cancel<R, F>(
        &self,
        source: &mut R,
        path: &str,
        cancel: &mut oneshot::Receiver<()>,
        on_progress: F,
    ) -> Result<u64, SshError>
    where
        R: AsyncRead + Unpin,
        F: FnMut(u64),
    {
        let mut file = self.open_upload_temporary(path, cancel).await?;
        let copied = copy_with_cancel(source, &mut file, cancel, on_progress, self, false).await;
        let closed = self.file_io(file.close()).await;
        let result = copied
            .and_then(|bytes| closed.map(|_| bytes))
            .and_then(|bytes| check_transfer_cancelled(cancel).map(|()| bytes));
        if result.is_err() {
            self.cleanup_temporary_file(path).await?;
        }
        result
    }

    pub async fn remove_file(&self, path: impl Into<String>) -> Result<(), SshError> {
        self.session.remove_file(path).await.map_err(map_sftp_error)
    }

    /// Remove a temporary remote file, reporting cleanup failures while
    /// treating an already-missing file as clean.
    pub async fn cleanup_temporary_file(&self, path: &str) -> Result<(), SshError> {
        match self.remove_file(path).await {
            Ok(()) | Err(SshError::SftpPathMissing) => Ok(()),
            Err(_) => Err(SshError::RemoteTemporaryCleanupFailed),
        }
    }

    /// Gives back the channel that `read_dir` keeps open. Servers allow few.
    pub async fn finish_listing(&self) {
        if let Some(session) = self.listing_session.lock().await.take() {
            let _ = session.close_session();
        }
    }

    pub async fn close(&self) -> Result<(), SshError> {
        if let Some(session) = self.listing_session.lock().await.take() {
            session.close_session().map_err(map_sftp_error)?;
        }
        self.session.close().await.map_err(map_sftp_error)
    }
}

fn saved_text_document(
    path: String,
    content: &str,
    encoded: &[u8],
    encoding: RemoteTextEncoding,
    permissions: Option<u32>,
    backup_cleanup_failed: bool,
) -> RemoteTextDocument {
    // A successful promotion acknowledges these bytes, not a later writer's
    // content. No follow-up request may turn a committed save into a failure
    // or replace the editor buffer. The server's current mtime is unknown.
    RemoteTextDocument {
        path,
        content: content.into(),
        revision: text_revision(encoded),
        size: encoded.len() as u64,
        modified_unix_seconds: None,
        permissions,
        encoding,
        backup_cleanup_failed,
    }
}

pub fn text_revision(content: &[u8]) -> String {
    format!("sha256:{}", hex_digest(&Sha256::digest(content)))
}

fn hex_digest(digest: &[u8]) -> String {
    use std::fmt::Write as _;
    let mut text = String::with_capacity(digest.len() * 2);
    for byte in digest {
        let _ = write!(text, "{byte:02x}");
    }
    text
}

pub fn decode_remote_text(bytes: &[u8], encoding: RemoteTextEncoding) -> Result<String, SshError> {
    match encoding {
        RemoteTextEncoding::Utf8 => {
            String::from_utf8(bytes.to_vec()).map_err(|_| SshError::RemoteFileNotUtf8)
        }
        RemoteTextEncoding::Windows1252 => {
            let (content, _, had_errors) = WINDOWS_1252.decode(bytes);
            if had_errors {
                Err(SshError::RemoteTextEncodingUnsupported)
            } else {
                Ok(content.into_owned())
            }
        }
    }
}

pub fn encode_remote_text(
    content: &str,
    encoding: RemoteTextEncoding,
) -> Result<Vec<u8>, SshError> {
    match encoding {
        RemoteTextEncoding::Utf8 => Ok(content.as_bytes().to_vec()),
        RemoteTextEncoding::Windows1252 => {
            let (bytes, _, had_errors) = WINDOWS_1252.encode(content);
            if had_errors {
                Err(SshError::RemoteTextEncodingUnsupported)
            } else {
                Ok(bytes.into_owned())
            }
        }
    }
}

fn next_editor_temp_id() -> u64 {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT_ID: AtomicU64 = AtomicU64::new(1);
    NEXT_ID.fetch_add(1, Ordering::Relaxed)
}

fn check_transfer_cancelled(cancel: &mut oneshot::Receiver<()>) -> Result<(), SshError> {
    match cancel.try_recv() {
        Err(oneshot::error::TryRecvError::Empty) => Ok(()),
        _ => Err(SshError::Cancelled),
    }
}

async fn copy_with_cancel<R, W, F>(
    source: &mut R,
    destination: &mut W,
    cancel: &mut oneshot::Receiver<()>,
    mut on_progress: F,
    sftp: &SftpConnection,
    remote_source: bool,
) -> Result<u64, SshError>
where
    R: AsyncRead + Unpin,
    W: AsyncWrite + Unpin,
    F: FnMut(u64),
{
    const BUFFER_SIZE: usize = 64 * 1024;
    let mut buffer = vec![0_u8; BUFFER_SIZE];
    let mut copied = 0_u64;

    loop {
        let read = tokio::select! {
            _ = &mut *cancel => return Err(SshError::Cancelled),
            result = async {
                if remote_source {
                    sftp.file_io(source.read(&mut buffer)).await
                } else {
                    source.read(&mut buffer).await.map_err(SshError::LocalIo)
                }
            } => result?,
        };
        if read == 0 {
            break;
        }

        tokio::select! {
            _ = &mut *cancel => return Err(SshError::Cancelled),
            result = async {
                if remote_source {
                    destination.write_all(&buffer[..read]).await.map_err(SshError::LocalIo)
                } else {
                    sftp.file_io(destination.write_all(&buffer[..read])).await
                }
            } => result?,
        }
        copied += read as u64;
        on_progress(copied);
        if cancel.try_recv().is_ok() {
            return Err(SshError::Cancelled);
        }
    }

    tokio::select! {
        _ = &mut *cancel => Err(SshError::Cancelled),
        result = async {
            if remote_source {
                destination.flush().await.map_err(SshError::LocalIo)
            } else {
                sftp.file_io(destination.flush()).await
            }
        } => result.map(|_| copied),
    }
}

impl SshShell {
    pub fn split(self) -> (SshShellReader, SshShellWriter) {
        (self.reader, self.writer)
    }

    pub async fn write(&self, data: &[u8]) -> Result<(), SshError> {
        self.writer
            .channel
            .data(data)
            .await
            .map_err(SshError::Channel)
    }

    pub async fn resize(&self, cols: u32, rows: u32) -> Result<(), SshError> {
        self.writer.resize(cols, rows).await
    }

    pub async fn next_output(&mut self) -> Option<Result<SshOutput, SshError>> {
        self.reader.next_output().await
    }

    pub async fn close(&self) -> Result<(), SshError> {
        self.writer.close().await
    }
}

impl SshShellReader {
    pub async fn next_output(&mut self) -> Option<Result<SshOutput, SshError>> {
        if self.finished {
            return None;
        }
        if let Some(output) = self.pending_output.pop_front() {
            return Some(Ok(output));
        }
        loop {
            match self.channel.wait().await {
                Some(ChannelMsg::ExitStatus { exit_status }) => {
                    // A process can exit before its queued output reaches EOF.
                    self.exit_status = Some(exit_status);
                }
                Some(ChannelMsg::Eof) => self.output_eof = true,
                Some(ChannelMsg::Close) | None => {
                    self.finished = true;
                    return self
                        .exit_status
                        .take()
                        .map(|status| Ok(SshOutput::ExitStatus(status)));
                }
                Some(message) => return shell_message_output(message).map(Ok),
            }
            if self.output_eof
                && let Some(status) = self.exit_status.take()
            {
                self.finished = true;
                return Some(Ok(SshOutput::ExitStatus(status)));
            }
        }
    }
}

struct PendingSftpChannel(Option<Channel<client::Msg>>);

impl Drop for PendingSftpChannel {
    fn drop(&mut self) {
        if let Some(channel) = self.0.take() {
            // Use russh's stream cleanup even when a caller drops the setup
            // future. Stream Drop retires the reader and schedules Close.
            drop(channel.into_stream());
        }
    }
}

async fn open_sftp_stream(
    handle: Arc<client::Handle<ClientHandler>>,
    deadline: tokio::time::Instant,
) -> Result<impl AsyncRead + AsyncWrite + Unpin + Send + 'static, SshError> {
    let channel = tokio::time::timeout_at(deadline, handle.channel_open_session())
        .await
        .map_err(|_| SshError::Timeout)?
        .map_err(SshError::Channel)?;
    let mut pending_channel = PendingSftpChannel(Some(channel));
    let mut pending_output = VecDeque::new();
    let mut buffered_bytes = 0;
    let setup = tokio::time::timeout_at(deadline, async {
        let channel = pending_channel.0.as_mut().expect("pending SFTP channel");
        channel
            .request_subsystem(true, "sftp")
            .await
            .map_err(SshError::Channel)?;
        wait_for_channel_request(
            channel,
            "SFTP subsystem",
            &mut pending_output,
            &mut buffered_bytes,
        )
        .await
    })
    .await
    .map_err(|_| SshError::Timeout)
    .and_then(|result| result);
    if let Err(error) = setup {
        return Err(match error {
            SshError::ShellSetupOutputTooLarge => SshError::SftpSetupOutputTooLarge,
            error => error,
        });
    }
    let channel = pending_channel.0.take().expect("accepted SFTP channel");
    // Keep early protocol bytes in order. Extended data remains separate from
    // SFTP, as it is in ChannelStream, and is never exposed in error messages.
    let mut prefix = Vec::new();
    for output in pending_output {
        if let SshOutput::Stdout(bytes) = output {
            prefix.extend_from_slice(&bytes);
        }
    }
    let (reader, writer) = tokio::io::split(channel.into_stream());
    Ok(tokio::io::join(
        AsyncReadExt::chain(io::Cursor::new(prefix), reader),
        writer,
    ))
}

async fn wait_for_channel_request(
    channel: &mut Channel<client::Msg>,
    request: &'static str,
    pending_output: &mut VecDeque<SshOutput>,
    buffered_bytes: &mut usize,
) -> Result<(), SshError> {
    loop {
        match channel.wait().await {
            Some(ChannelMsg::Success) => return Ok(()),
            message => buffer_shell_setup_output(message, request, pending_output, buffered_bytes)?,
        }
    }
}

async fn write_shell_startup(
    reader: &mut SshShellReader,
    writer: &SshShellWriter,
    startup: Vec<u8>,
    buffered_bytes: &mut usize,
) -> Result<(), SshError> {
    let write = writer.channel.data_bytes(startup);
    tokio::pin!(write);
    loop {
        tokio::select! {
            biased;
            result = &mut write => return result.map_err(SshError::Channel),
            message = reader.channel.wait() => {
                buffer_shell_setup_output(message, "startup input",
                    &mut reader.pending_output, buffered_bytes)?;
            }
        }
    }
}

async fn close_failed_shell_setup(reader: ChannelReadHalf, writer: ChannelWriteHalf<client::Msg>) {
    // Stop unread output backpressure before enqueueing channel close.
    drop(reader);
    let _ = tokio::time::timeout(Duration::from_secs(1), writer.close()).await;
}

fn buffer_shell_setup_output(
    message: Option<ChannelMsg>,
    request: &'static str,
    pending_output: &mut VecDeque<SshOutput>,
    buffered_bytes: &mut usize,
) -> Result<(), SshError> {
    match message {
        Some(ChannelMsg::Failure) => return Err(SshError::ChannelRequestRejected { request }),
        None
        | Some(
            ChannelMsg::Close
            | ChannelMsg::Eof
            | ChannelMsg::ExitStatus { .. }
            | ChannelMsg::ExitSignal { .. },
        ) => return Err(SshError::ChannelRequestClosed { request }),
        Some(message) => {
            if let Some(output) = shell_message_output(message) {
                let bytes = match &output {
                    SshOutput::Stdout(bytes) | SshOutput::Stderr(bytes) => bytes.len(),
                    _ => return Ok(()),
                };
                // Count entries too: empty/tiny packets must consume budget.
                *buffered_bytes += bytes + std::mem::size_of::<SshOutput>();
                if *buffered_bytes > MAX_SHELL_SETUP_BUFFER_BYTES {
                    return Err(SshError::ShellSetupOutputTooLarge);
                }
                pending_output.push_back(output);
            }
        }
    }
    Ok(())
}

fn shell_message_output(message: ChannelMsg) -> Option<SshOutput> {
    match message {
        ChannelMsg::Data { data } => Some(SshOutput::Stdout(data.to_vec())),
        ChannelMsg::ExtendedData { data, .. } => Some(SshOutput::Stderr(data.to_vec())),
        ChannelMsg::ExitStatus { exit_status } => Some(SshOutput::ExitStatus(exit_status)),
        ChannelMsg::Close => None,
        // EOF ends output, but an exit-status request may still follow before
        // channel close. Keep reading so normal shell exits do not reconnect.
        _ => Some(SshOutput::Control),
    }
}

impl SshShellWriter {
    pub async fn write(&self, data: &[u8]) -> Result<(), SshError> {
        self.channel
            .data_bytes(data.to_vec())
            .await
            .map_err(SshError::Channel)
    }

    pub async fn resize(&self, cols: u32, rows: u32) -> Result<(), SshError> {
        self.channel
            .window_change(cols.max(1), rows.max(1), 0, 0)
            .await
            .map_err(SshError::Channel)
    }

    pub async fn close(&self) -> Result<(), SshError> {
        self.channel.eof().await.map_err(SshError::Channel)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SshOutput {
    Stdout(Vec<u8>),
    Stderr(Vec<u8>),
    ExitStatus(u32),
    Control,
}

fn parse_remote_monitor_snapshot(stdout: &[u8]) -> Result<RemoteMonitorSnapshot, SshError> {
    let text = String::from_utf8_lossy(stdout);
    let mut hostname = None;
    let mut kernel = None;
    let mut uptime_seconds = None;
    let mut load_average = None;
    let mut memory_total_bytes = None;
    let mut memory_available_bytes = None;
    let mut root_disk_used_percent = None;
    let mut process_count = None;
    let mut cpu_before = None;
    let mut cpu_after = None;
    let mut cpu_processes = None::<f64>;
    let mut cpu_cores = None::<f64>;
    let mut monitoring_tools = Vec::new();

    for line in text.lines() {
        let Some((key, raw_value)) = line
            .strip_prefix("__MOBARUST__")
            .and_then(|line| line.split_once('='))
        else {
            continue;
        };
        let value = raw_value.trim();
        if value.is_empty() {
            continue;
        }
        match key {
            "hostname" => hostname = bounded_monitor_text(value),
            "kernel" => kernel = bounded_monitor_text(value),
            // Linux reports hundredths of a second too.
            "uptime_seconds" => {
                uptime_seconds = value.split('.').next().and_then(|whole| whole.parse().ok());
            }
            "load" => {
                let values = value
                    .split(',')
                    .map(str::parse::<f64>)
                    .collect::<Result<Vec<_>, _>>()
                    .ok();
                if let Some(values) = values
                    && values.len() == 3
                    && values.iter().all(|number| number.is_finite())
                {
                    load_average = Some([values[0], values[1], values[2]]);
                }
            }
            "mem_total_kib" => {
                memory_total_bytes = value
                    .parse::<u64>()
                    .ok()
                    .and_then(|kib| kib.checked_mul(1024));
            }
            "mem_available_kib" => {
                memory_available_bytes = value
                    .parse::<u64>()
                    .ok()
                    .and_then(|kib| kib.checked_mul(1024));
            }
            "mem_total_bytes" => memory_total_bytes = value.parse().ok(),
            "disk_root_used_percent" => {
                root_disk_used_percent = value.parse::<u8>().ok().filter(|percent| *percent <= 100);
            }
            "process_count" => process_count = value.parse().ok(),
            "cpu_before" => cpu_before = parse_cpu_ticks(value),
            "cpu_after" => cpu_after = parse_cpu_ticks(value),
            "cpu_processes" => cpu_processes = value.parse().ok(),
            "cpu_cores" => cpu_cores = value.parse().ok(),
            "tool" => {
                if let Some(tool) = bounded_monitor_text(value)
                    && monitoring_tools.len() < 16
                    && !monitoring_tools.contains(&tool)
                {
                    monitoring_tools.push(tool);
                }
            }
            _ => {}
        }
    }

    let cpu_used_percent = match (cpu_before, cpu_after, cpu_processes, cpu_cores) {
        (Some((busy_before, total_before)), Some((busy_after, total_after)), ..)
            if total_after > total_before && busy_after >= busy_before =>
        {
            Some((busy_after - busy_before) as f64 * 100.0 / (total_after - total_before) as f64)
        }
        // Without /proc/stat, processes report a share of one core each.
        (_, _, Some(sum), Some(cores)) if cores >= 1.0 => Some(sum / cores),
        _ => None,
    }
    .filter(|percent| percent.is_finite())
    .map(|percent| percent.clamp(0.0, 100.0));

    let mut supported_metrics = Vec::new();
    if hostname.is_some() {
        supported_metrics.push("hostname".to_owned());
    }
    if kernel.is_some() {
        supported_metrics.push("kernel".to_owned());
    }
    if uptime_seconds.is_some() {
        supported_metrics.push("uptime".to_owned());
    }
    if load_average.is_some() {
        supported_metrics.push("load".to_owned());
    }
    if memory_total_bytes.is_some() {
        supported_metrics.push("memory".to_owned());
    }
    if memory_available_bytes.is_some() {
        supported_metrics.push("memory-available".to_owned());
    }
    if root_disk_used_percent.is_some() {
        supported_metrics.push("disk".to_owned());
    }
    if process_count.is_some() {
        supported_metrics.push("processes".to_owned());
    }
    if cpu_used_percent.is_some() {
        supported_metrics.push("cpu".to_owned());
    }
    if supported_metrics.is_empty() {
        return Err(SshError::RemoteMonitorUnsupported);
    }

    Ok(RemoteMonitorSnapshot {
        hostname,
        kernel,
        uptime_seconds,
        load_average,
        memory_total_bytes,
        memory_available_bytes,
        root_disk_used_percent,
        process_count,
        cpu_used_percent,
        monitoring_tools,
        supported_metrics,
        nested: None,
    })
}

fn parse_nested_monitor(stdout: &[u8]) -> Option<NestedMonitor> {
    let destination = String::from_utf8_lossy(stdout).lines().find_map(|line| {
        line.strip_prefix("__MOBARUST__nested=")
            .map(monitoring_text)
    })?;
    Some(NestedMonitor {
        destination,
        snapshot: parse_remote_monitor_snapshot(stdout).ok().map(Box::new),
    })
}

fn parse_monitoring_checks(stdout: &[u8]) -> Vec<MonitoringSource> {
    let text = String::from_utf8_lossy(stdout);
    let mut sources: Vec<MonitoringSource> = Vec::new();
    for line in text.lines() {
        // Plugin output is last, so tabs inside it stay part of it.
        let fields: Vec<&str> = line.splitn(5, '\t').collect();
        if let ["source", tool, age] = fields[..] {
            sources.push(MonitoringSource {
                tool: monitoring_text(tool),
                age_seconds: age.parse().ok(),
                ..MonitoringSource::default()
            });
            continue;
        }
        let Some(source) = sources.last_mut() else {
            continue; // Anything before the first source is a login banner.
        };
        match fields[..] {
            ["counts", ok, warning, critical, unknown] => {
                source.ok = ok.parse().ok();
                source.warning = warning.parse().unwrap_or_default();
                source.critical = critical.parse().unwrap_or_default();
                source.unknown = unknown.parse().unwrap_or_default();
            }
            [
                kind @ ("problem" | "problem-json" | "result"),
                state,
                host,
                name,
                output,
            ] => {
                let state = match state {
                    "0" => None,
                    "1" => Some(MonitoringState::Warning),
                    "2" => Some(MonitoringState::Critical),
                    _ => Some(MonitoringState::Unknown),
                };
                if kind == "result" {
                    let ok = source.ok.get_or_insert_default();
                    match state {
                        None => *ok += 1,
                        Some(state) => source.count(state),
                    }
                }
                if let Some(state) = state {
                    let decoded = serde_json::from_str::<String>(output)
                        .ok()
                        .filter(|_| kind == "problem-json");
                    source.problems.push(MonitoringProblem {
                        state,
                        host: monitoring_text(host),
                        name: monitoring_text(name),
                        output: monitoring_text(decoded.as_deref().unwrap_or(output)),
                    });
                }
            }
            ["netdata", ..] => {
                let Some(alarms) = line
                    .split_once('\t')
                    .and_then(|(_, json)| serde_json::from_str::<NetdataAlarms>(json).ok())
                else {
                    sources.pop();
                    continue;
                };
                for alarm in alarms.alarms.into_values() {
                    let state = match alarm.status.as_str() {
                        "CRITICAL" => MonitoringState::Critical,
                        "WARNING" => MonitoringState::Warning,
                        _ => continue,
                    };
                    source.count(state);
                    source.problems.push(MonitoringProblem {
                        state,
                        host: monitoring_text(&alarms.hostname),
                        name: monitoring_text(&format!("{} · {}", alarm.name, alarm.chart)),
                        output: monitoring_text(&format!("{} {}", alarm.value_string, alarm.info)),
                    });
                }
            }
            _ => {}
        }
    }
    for source in &mut sources {
        source.problems.sort_by_key(|problem| problem.state);
    }
    sources
}

impl MonitoringSource {
    pub fn count(&mut self, state: MonitoringState) {
        match state {
            MonitoringState::Critical => self.critical += 1,
            MonitoringState::Warning => self.warning += 1,
            MonitoringState::Unknown => self.unknown += 1,
        }
    }
}

#[derive(serde::Deserialize)]
struct NetdataAlarms {
    #[serde(default)]
    hostname: String,
    alarms: std::collections::BTreeMap<String, NetdataAlarm>,
}

#[derive(Default, serde::Deserialize)]
#[serde(default)]
struct NetdataAlarm {
    name: String,
    chart: String,
    status: String,
    value_string: String,
    info: String,
}

/// The first line of server-provided text, without control characters.
/// One bounded line of text that came from a monitoring tool.
pub fn monitoring_text(value: &str) -> String {
    value
        .lines()
        .next()
        .unwrap_or_default()
        .chars()
        .filter(|character| !character.is_control())
        .take(300)
        .collect::<String>()
        .trim()
        .to_owned()
}

/// Busy and total ticks from the first line of `/proc/stat`.
fn parse_cpu_ticks(value: &str) -> Option<(u64, u64)> {
    // Guest time, after the eighth column, is already counted in user time.
    let ticks = value
        .split_whitespace()
        .take(8)
        .map(|tick| tick.parse::<u64>().ok())
        .collect::<Option<Vec<_>>>()?;
    let total = ticks
        .iter()
        .try_fold(0_u64, |sum, tick| sum.checked_add(*tick))?;
    let idle = ticks.get(3)?.saturating_add(*ticks.get(4).unwrap_or(&0));
    Some((total.saturating_sub(idle), total))
}

fn bounded_monitor_text(value: &str) -> Option<String> {
    (value.len() <= REMOTE_MONITOR_TEXT_LIMIT).then(|| value.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use russh::keys::parse_public_key_base64;
    use std::fs;

    const TEST_KEY: &str = "AAAAC3NzaC1lZDI1NTE5AAAAILagOJFgwaMNhBWQINinKOXmqS4Gh5NgxgriXwdOoINJ";

    #[test]
    fn keyboard_interactive_metadata_is_bounded_before_the_responder() {
        let prompts = vec![client::Prompt {
            prompt: "Password".into(),
            echo: false,
        }];
        assert!(validate_keyboard_interactive_challenge("", "", &prompts, 16).is_ok());
        for (name, instructions, prompt) in [
            ("n".repeat(4097), String::new(), "Password".into()),
            (String::new(), "i".repeat(4097), "Password".into()),
            (String::new(), String::new(), "p".repeat(4097)),
        ] {
            assert!(matches!(
                validate_keyboard_interactive_challenge(
                    &name,
                    &instructions,
                    &[client::Prompt {
                        prompt,
                        echo: false
                    }],
                    1
                ),
                Err(SshError::KeyboardInteractiveChallengeLimit)
            ));
        }
    }

    #[test]
    fn shell_eof_preserves_a_later_exit_status_until_channel_close() {
        let messages = [
            ChannelMsg::Eof,
            ChannelMsg::ExitStatus { exit_status: 23 },
            ChannelMsg::Close,
        ];
        let output: Vec<_> = messages
            .into_iter()
            .map_while(shell_message_output)
            .collect();
        assert_eq!(output, [SshOutput::Control, SshOutput::ExitStatus(23)]);
    }

    #[test]
    fn observed_host_key_does_not_turn_a_transport_failure_into_a_trust_rejection() {
        let observation = Arc::new(Mutex::new(Some("SHA256:fixture".to_owned())));
        let result = map_connect_result(
            Ok(Err(anyhow::Error::new(russh::Error::Disconnect))),
            observation,
        );
        assert!(matches!(result, Err(SshError::ConnectionFailed)));
    }

    #[test]
    fn handshake_errors_distinguish_key_rejection_from_invalid_trust_files() {
        let observation = || Arc::new(Mutex::new(Some("SHA256:fixture".to_owned())));
        let rejected = map_connect_result(
            Ok(Err(anyhow::Error::new(russh::Error::UnknownKey))),
            observation(),
        );
        assert!(
            matches!(rejected, Err(SshError::HostKeyRejected { fingerprint }) if fingerprint == "SHA256:fixture")
        );

        let invalid_file = map_connect_result(
            Ok(Err(anyhow::Error::new(SshError::KnownHosts(
                russh::keys::Error::IO(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "fixture-trust-path-must-not-leak",
                )),
            )))),
            observation(),
        );
        let error = match invalid_file {
            Err(SshError::KnownHosts(error)) => SshError::KnownHosts(error),
            _ => panic!("invalid trust file must not become a host-key approval prompt"),
        };
        assert!(!error.to_string().contains("fixture-trust-path"));
        assert!(error.to_string().contains("verify the selected trust file"));
    }

    #[test]
    fn pinned_fingerprint_is_exact_and_not_a_tofu_accept() {
        let key = parse_public_key_base64(TEST_KEY).unwrap();
        let fingerprint = key.fingerprint(HashAlg::Sha256).to_string();
        let accepted = HostKeyPolicy::PinnedFingerprint(fingerprint.clone());
        let rejected = HostKeyPolicy::PinnedFingerprint("SHA256:not-this-key".into());

        assert_eq!(accepted_fingerprint(&accepted, &fingerprint), Some(true));
        assert_eq!(accepted_fingerprint(&rejected, &fingerprint), Some(false));
    }

    #[test]
    fn default_host_key_policy_never_discovers_a_personal_file() {
        assert_eq!(HostKeyPolicy::default(), HostKeyPolicy::RejectUnknown);
        assert_eq!(
            accepted_fingerprint(&HostKeyPolicy::RejectUnknown, "SHA256:any"),
            Some(false)
        );
    }

    #[test]
    fn poisoned_lifecycle_keeps_ssh_state_available() {
        let mut snapshot = ConnectionLifecycle::new();
        snapshot.apply(ConnectionEvent::BeginConnect).unwrap();
        snapshot
            .apply(ConnectionEvent::BeginAuthentication)
            .unwrap();
        snapshot
            .apply(ConnectionEvent::AuthenticationSucceeded)
            .unwrap();
        let lifecycle = Mutex::new(snapshot);

        let poison = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _lifecycle = lifecycle.lock().unwrap();
            std::panic::resume_unwind(Box::new("poison SSH lifecycle lock"));
        }));
        assert!(poison.is_err());
        assert_eq!(
            lock_lifecycle(&lifecycle).state(),
            ConnectionState::Connected
        );
    }

    #[test]
    fn poisoned_fingerprint_observation_keeps_the_recorded_key() {
        let observation = Mutex::new(Some("SHA256:fixture".to_owned()));

        let poison = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _observation = observation.lock().unwrap();
            std::panic::resume_unwind(Box::new("poison fingerprint lock"));
        }));
        assert!(poison.is_err());
        assert_eq!(
            lock_observed_fingerprint(&observation).as_deref(),
            Some("SHA256:fixture")
        );
    }

    #[test]
    fn forwarding_hosts_are_bounded_and_control_free() {
        assert!(validate_forward_host("db.internal").is_ok());
        assert!(validate_forward_host("[::1]").is_ok());
        assert!(validate_forward_host("").is_err());
        assert!(validate_forward_host(" db.internal ").is_err());
        assert!(validate_forward_host("db\ninternal").is_err());
        assert!(validate_forward_host(&"h".repeat(MAX_FORWARD_HOST_BYTES + 1)).is_err());
    }

    #[test]
    fn keepalive_interval_is_applied_to_the_native_russh_config() {
        let options = SshConnectOptions {
            host: "127.0.0.1".into(),
            port: 22,
            host_key_policy: HostKeyPolicy::RejectUnknown,
            timeout: Duration::from_secs(12),
            keepalive_interval: Some(Duration::from_secs(30)),
            credentials: SshCredentials::agent("fixture-user"),
            x11: None,
            environment: Vec::new(),
            startup_directory: None,
            startup_command: None,
            extras: Default::default(),
        };

        let parts = connection_parts(&options);
        assert_eq!(
            parts.config.keepalive_interval,
            Some(Duration::from_secs(30))
        );
        assert_eq!(parts.config.keepalive_max, 3);
        assert_eq!(parts.config.inactivity_timeout, None);
    }

    #[tokio::test]
    async fn oversized_jump_chain_fails_before_any_connection() {
        let options = || SshConnectOptions {
            host: "127.0.0.1".into(),
            port: 22,
            host_key_policy: HostKeyPolicy::RejectUnknown,
            timeout: Duration::from_secs(1),
            keepalive_interval: None,
            credentials: SshCredentials::agent("fixture-user"),
            x11: None,
            environment: Vec::new(),
            startup_directory: None,
            startup_command: None,
            extras: Default::default(),
        };
        let jumps = (0..=MAX_SSH_JUMP_HOSTS).map(|_| options()).collect();
        assert!(matches!(
            SshConnection::connect_with_jump_chain(options(), jumps).await,
            Err(SshError::TooManyJumpHosts)
        ));
    }

    #[test]
    fn known_hosts_policy_accepts_a_recorded_key_only() {
        let directory = tempfile::tempdir().unwrap();
        let known_hosts = directory.path().join("known_hosts");
        fs::write(
            &known_hosts,
            format!("[localhost]:2222 ssh-ed25519 {TEST_KEY}\n"),
        )
        .unwrap();
        let key = parse_public_key_base64(TEST_KEY).unwrap();

        let accepted =
            russh::keys::check_known_hosts_path("localhost", 2222, &key, &known_hosts).unwrap();
        let rejected =
            russh::keys::check_known_hosts_path("other-host", 2222, &key, &known_hosts).unwrap();
        assert!(accepted);
        assert!(!rejected);
    }

    #[test]
    fn credential_debug_is_redacted() {
        let credentials = SshCredentials::password("ops", "do-not-print-me");
        let debug = format!("{credentials:?}");
        assert!(debug.contains("ops"));
        assert!(!debug.contains("do-not-print-me"));
    }

    #[test]
    fn ssh_secret_adopts_a_zeroizing_buffer_and_stays_redacted() {
        let secret = Secret::from_zeroizing(Zeroizing::new("fixture-secret".to_owned()));

        assert_eq!(secret.as_str(), "fixture-secret");
        assert_eq!(format!("{secret:?}"), "<redacted>");
    }

    #[test]
    fn connect_options_debug_redacts_environment_values() {
        let options = SshConnectOptions {
            host: "127.0.0.1".into(),
            port: 22,
            host_key_policy: HostKeyPolicy::RejectUnknown,
            timeout: Duration::from_secs(12),
            keepalive_interval: None,
            credentials: SshCredentials::agent("fixture-user"),
            x11: None,
            environment: vec![("MOBARUST_FIXTURE".into(), "do-not-print-me".into())],
            startup_directory: Some("/srv/fixture-secret".into()),
            startup_command: Some("printf startup-secret".into()),
            extras: Default::default(),
        };
        let debug = format!("{options:?}");
        assert!(debug.contains("environment_count: 1"));
        assert!(!debug.contains("do-not-print-me"));
        assert!(debug.contains("startup_directory_configured: true"));
        assert!(!debug.contains("startup-secret"));
    }

    #[test]
    fn the_session_names_the_terminal_type() {
        let entry = |name: &str, value: &str| (name.to_owned(), value.to_owned());
        assert_eq!(terminal_type(&[]), "xterm-256color");
        assert_eq!(terminal_type(&[entry("TERM", "")]), "xterm-256color");
        let named = [entry("LANG", "C"), entry("TERM", "vt220")];
        assert_eq!(terminal_type(&named), "vt220");
    }

    #[test]
    fn startup_input_quotes_directory_and_requires_no_shell_discovery() {
        let input = build_startup_input(Some("/srv/O'Reilly"), Some("printf ready")).unwrap();
        assert_eq!(input, b"cd -- '/srv/O'\"'\"'Reilly' && printf ready\n");
        assert_eq!(build_startup_input(None, None), None);
    }

    #[test]
    fn unsupported_private_key_algorithm_is_actionable_without_raw_material() {
        let error = map_private_key_error(russh::keys::Error::UnsupportedKeyType {
            key_type_string: "RSA".into(),
            key_type_raw: b"private-key-bytes-must-not-escape".to_vec(),
        });

        assert!(matches!(error, SshError::UnsupportedKeyAlgorithm(ref value) if value == "RSA"));
        assert_eq!(
            error.to_string(),
            "MobaRust cannot read this RSA key file. Convert a copy with ssh-keygen -p, or select another key."
        );
        assert!(!error.to_string().contains("private-key-bytes"));
    }

    #[test]
    fn private_key_loader_rejects_oversized_files_before_parser() {
        let path = std::env::temp_dir().join(format!(
            "mobarust-ssh-oversized-key-{}-{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        std::fs::write(&path, vec![b'X'; MAX_PRIVATE_KEY_FILE_BYTES + 1])
            .expect("write disposable oversized key fixture");

        let error = read_private_key(&path).expect_err("oversized key must be rejected");
        assert!(matches!(error, SshError::PrivateKeyTooLarge));
        assert_eq!(
            error.to_string(),
            "SSH private key exceeds the 4 MiB safety limit"
        );
        std::fs::remove_file(path).expect("remove disposable key fixture");
    }

    #[test]
    fn private_key_loader_rejects_non_utf8_without_echoing_bytes() {
        let path = std::env::temp_dir().join(format!(
            "mobarust-ssh-invalid-key-{}-{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        std::fs::write(&path, [0xff, 0xfe, 0xfd]).expect("write disposable invalid key fixture");

        let error = read_private_key(&path).expect_err("invalid key must be rejected");
        assert!(matches!(error, SshError::PrivateKey(_)));
        assert_eq!(
            error.to_string(),
            "The SSH key could not be read. Check its format and passphrase."
        );
        std::fs::remove_file(path).expect("remove disposable key fixture");
    }

    fn putty_key(algorithm: &str, public_blob: &[u8], private_blob: &[u8]) -> String {
        use base64::{Engine as _, engine::general_purpose::STANDARD};
        use hmac::{Hmac, KeyInit, Mac};
        use russh::keys::ssh_key::encoding::Encode;

        let mut mac_input = zeroize::Zeroizing::new(Vec::new());
        for field in [
            algorithm.as_bytes(),
            b"none",
            b"fixture",
            public_blob,
            private_blob,
        ] {
            field.encode(&mut *mac_input).unwrap();
        }
        let mut mac = Hmac::<sha2::Sha256>::new_from_slice(&[]).unwrap();
        mac.update(&mac_input);
        let digest: String = mac
            .finalize()
            .into_bytes()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        let lines = |blob: &[u8]| {
            let encoded = STANDARD.encode(blob);
            let lines: Vec<_> = encoded.as_bytes().chunks(64).collect();
            let text: Vec<_> = lines
                .iter()
                .map(|line| std::str::from_utf8(line).unwrap())
                .collect();
            format!("{}\n{}", lines.len(), text.join("\n"))
        };
        format!(
            "PuTTY-User-Key-File-3: {algorithm}\nEncryption: none\nComment: fixture\nPublic-Lines: {}\nPrivate-Lines: {}\nPrivate-MAC: {digest}\n",
            lines(public_blob),
            lines(private_blob),
        )
    }

    #[test]
    fn putty_ed25519_keeps_a_fixed_width_seed_with_a_leading_zero() {
        use russh::keys::ssh_key::{
            PrivateKey,
            encoding::Encode,
            private::{Ed25519Keypair, Ed25519PrivateKey},
        };

        let mut seed = zeroize::Zeroizing::new([0u8; 32]);
        seed[..16].copy_from_slice(uuid::Uuid::new_v4().as_bytes());
        seed[16..].copy_from_slice(uuid::Uuid::new_v4().as_bytes());
        seed[0] = 0;
        seed[1] &= 0x7f;
        let pair = Ed25519Keypair::from(Ed25519PrivateKey::from_bytes(&seed));
        let key = PrivateKey::new(pair.into(), "MobaRust generated fixture").unwrap();
        let mut private_blob = zeroize::Zeroizing::new(Vec::new());
        seed.as_slice().encode(&mut *private_blob).unwrap();
        let text = putty_key(
            "ssh-ed25519",
            &key.public_key().to_bytes().unwrap(),
            &private_blob,
        );
        let loaded = russh::keys::decode_secret_key(&text, None).expect("read generated PuTTY key");
        let loaded_seed = &loaded.key_data().ed25519().unwrap().private;
        assert!(
            loaded_seed.as_ref() == seed.as_slice(),
            "decoded seed changed"
        );
        assert_eq!(loaded.public_key().key_data(), key.public_key().key_data());
    }

    #[test]
    fn putty_rsa_keys_load_for_signing() {
        use russh::keys::ssh_key::{PrivateKey, encoding::Encode};

        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("key");
        assert!(
            std::process::Command::new("ssh-keygen")
                .args(["-q", "-t", "rsa", "-b", "2048", "-N", "", "-f"])
                .arg(&path)
                .status()
                .expect("generate RSA fixture key")
                .success()
        );
        let key = PrivateKey::read_openssh_file(&path).unwrap();
        let private = key.key_data().rsa().unwrap().private();
        let mut private_blob = zeroize::Zeroizing::new(Vec::new());
        for number in [private.d(), private.p(), private.q(), private.iqmp()] {
            number.encode(&mut *private_blob).unwrap();
        }
        let public = key.public_key();
        let text = putty_key("ssh-rsa", &public.to_bytes().unwrap(), &private_blob);
        let loaded = russh::keys::decode_secret_key(&text, None).expect("read PuTTY RSA key");
        let signer = rsa::RsaSigner::from_openssh(loaded.key_data().rsa().unwrap()).unwrap();
        assert_eq!(signer.public_key().unwrap().key_data(), public.key_data());
    }

    #[test]
    fn local_storage_errors_give_the_next_step_without_raw_details() {
        let error = SshError::LocalIo(io::Error::new(
            io::ErrorKind::StorageFull,
            "private destination",
        ));
        assert_eq!(
            error.to_string(),
            "The local destination is out of space. Free some space or choose another folder."
        );
        assert!(!error.to_string().contains("private destination"));
    }

    #[tokio::test]
    async fn malformed_numeric_host_fails_in_resolution_before_connecting() {
        let result = inspect_host_key(SshFingerprintOptions {
            host: "2001:db8:::1".into(),
            port: 22,
            timeout: Duration::from_secs(2),
        })
        .await;
        assert!(matches!(result, Err(SshError::DnsFailure)));
    }

    #[test]
    fn connect_errors_are_typed_without_raw_details() {
        assert!(matches!(
            map_connect_error(anyhow::Error::new(std::io::Error::from(
                std::io::ErrorKind::ConnectionRefused
            ))),
            SshError::ConnectionRefused
        ));
        let lookup = std::io::Error::other("failed to lookup address information: fixture");
        for (error, missing) in [
            (lookup, true),
            (std::io::ErrorKind::NetworkDown.into(), true),
            (std::io::ErrorKind::ConnectionRefused.into(), false),
        ] {
            assert_eq!(
                map_connect_error(anyhow::Error::new(error)).is_network_missing(),
                missing
            );
        }
        assert_eq!(
            map_connect_error(anyhow::Error::new(russh::Error::ConnectionTimeout)).to_string(),
            "The SSH operation timed out. Check that the server is reachable and try again."
        );

        let error = map_connect_error(anyhow::Error::new(std::io::Error::other(
            "personal-host-detail",
        )));
        assert_eq!(
            error.to_string(),
            "The SSH network connection failed. Check the network and try again."
        );
        assert!(!error.to_string().contains("personal-host-detail"));
    }

    #[test]
    fn sftp_errors_are_typed_without_remote_paths_or_server_text() {
        let status = |status_code| russh_sftp::protocol::Status {
            id: 7,
            status_code,
            error_message: "sensitive remote path and server detail".into(),
            language_tag: "".into(),
        };

        let cases = [
            (
                map_sftp_error(russh_sftp::client::error::Error::Status(status(
                    russh_sftp::protocol::StatusCode::NoSuchFile,
                ))),
                "SFTP could not find the path. Refresh the directory and check the file or folder name.",
            ),
            (
                map_sftp_error(russh_sftp::client::error::Error::Status(status(
                    russh_sftp::protocol::StatusCode::PermissionDenied,
                ))),
                "The server denied file access. Check your account's permissions on the remote path.",
            ),
            (
                map_sftp_error(russh_sftp::client::error::Error::Status(status(
                    russh_sftp::protocol::StatusCode::ConnectionLost,
                ))),
                "The SFTP connection was lost. Reconnect SSH before trying again.",
            ),
            (
                map_sftp_error(russh_sftp::client::error::Error::Status(status(
                    russh_sftp::protocol::StatusCode::BadMessage,
                ))),
                "SFTP protocol operation failed",
            ),
        ];

        for (error, expected) in cases {
            assert_eq!(error.to_string(), expected);
            assert!(!error.to_string().contains("sensitive remote path"));
        }
        assert!(matches!(
            map_sftp_error(russh_sftp::client::error::Error::Timeout),
            SshError::Timeout
        ));
        assert!(matches!(
            map_sftp_io_error(std::io::Error::from(std::io::ErrorKind::BrokenPipe)),
            SshError::SftpConnectionLost
        ));
        for (status_code, expected) in [
            (
                russh_sftp::protocol::StatusCode::NoSuchFile,
                "SFTP could not find the path. Refresh the directory and check the file or folder name.",
            ),
            (
                russh_sftp::protocol::StatusCode::PermissionDenied,
                "The server denied file access. Check your account's permissions on the remote path.",
            ),
            (
                russh_sftp::protocol::StatusCode::ConnectionLost,
                "The SFTP connection was lost. Reconnect SSH before trying again.",
            ),
            (
                russh_sftp::protocol::StatusCode::BadMessage,
                "SFTP protocol operation failed",
            ),
        ] {
            let source = russh_sftp::client::error::Error::Status(status(status_code));
            let error = map_sftp_io_error(std::io::Error::other(source));
            assert_eq!(error.to_string(), expected);
            assert!(!error.to_string().contains("sensitive remote path"));
        }
        assert!(matches!(
            map_sftp_io_error(std::io::Error::other(
                russh_sftp::client::error::Error::Timeout
            )),
            SshError::Timeout
        ));
    }

    #[test]
    fn sftp_directory_limit_fails_before_adding_an_extra_entry() {
        assert!(
            ensure_sftp_directory_capacity(
                MAX_SFTP_DIRECTORY_ENTRIES,
                MAX_SFTP_DIRECTORY_ENTRIES + 2,
                MAX_SFTP_DIRECTORY_TEXT_BYTES,
            )
            .is_ok()
        );
        for (entries, received, bytes) in [
            (MAX_SFTP_DIRECTORY_ENTRIES + 1, 0, 0),
            (0, MAX_SFTP_DIRECTORY_ENTRIES + 3, 0),
            (0, 0, MAX_SFTP_DIRECTORY_TEXT_BYTES + 1),
            (usize::MAX, usize::MAX, usize::MAX),
        ] {
            assert!(matches!(
                ensure_sftp_directory_capacity(entries, received, bytes),
                Err(SshError::SftpDirectoryTooLarge)
            ));
        }
    }

    #[test]
    fn sftp_entry_paths_reject_unsafe_remote_names() {
        for name in [
            "",
            ".",
            "..",
            "../private",
            "nested/file",
            "nested\\file",
            "replacement\u{fffd}name",
            "line\nbreak",
            "nul\0byte",
        ] {
            assert!(sftp_entry_path("/srv", name).is_err(), "accepted {name:?}");
        }

        assert_eq!(
            sftp_entry_path("/srv", "file.txt").unwrap(),
            "/srv/file.txt"
        );
        assert_eq!(
            sftp_entry_path("/srv/", "café.txt").unwrap(),
            "/srv/café.txt"
        );
        assert_eq!(sftp_entry_path("", "file.txt").unwrap(), "file.txt");
    }

    #[test]
    fn empty_sftp_directory_batches_fail_instead_of_spinning() {
        assert!(matches!(
            validate_sftp_directory_batch(0),
            Err(SshError::SftpProtocol)
        ));
        assert!(validate_sftp_directory_batch(1).is_ok());
    }

    #[test]
    fn operation_errors_do_not_display_library_details() {
        let errors = [
            SshError::Agent("agent socket path and response".into()),
            SshError::Handshake("server response".into()),
            SshError::Sftp("fixture-remote-path and server message".into()),
            SshError::Scp("remote stderr and path".into()),
        ];
        let messages = errors.iter().map(ToString::to_string).collect::<Vec<_>>();
        assert_eq!(
            messages[0],
            "SSH agent authentication failed. Check that the agent is running and has the right key."
        );
        assert_eq!(messages[1], "SSH handshake failed");
        assert_eq!(
            messages[2],
            "The SFTP operation failed. Check the remote path, permissions and available space."
        );
        assert_eq!(messages[3], "SCP operation failed");
        assert!(messages.iter().all(|message| {
            !message.contains("agent socket")
                && !message.contains("server response")
                && !message.contains("fixture-remote-path")
        }));
    }

    #[test]
    fn remote_save_uncertain_restore_error_requires_inspection_before_retry() {
        let uncertain = SshError::RemoteSaveRestoreUncertain.to_string();
        assert!(uncertain.contains("could not be confirmed restored"));
        assert!(uncertain.contains("before retrying"));
    }

    #[test]
    fn agent_credentials_have_no_secret_bearing_debug_fields() {
        let debug = format!("{:?}", SshCredentials::agent("ops"));
        assert!(debug.contains("agent"));
        assert!(debug.contains("ops"));
    }

    #[test]
    fn keyboard_interactive_credentials_have_no_secret_bearing_debug_fields() {
        let debug = format!(
            "{:?}",
            SshCredentials::keyboard_interactive("ops", "one-time-secret")
        );
        assert!(debug.contains("keyboard-interactive"));
        assert!(debug.contains("ops"));
        assert!(!debug.contains("one-time-secret"));
    }

    #[test]
    fn keyboard_interactive_prompt_fanout_is_bounded_before_secret_copies() {
        let secret = Secret::new("fixture-response");
        let prompts = (0..=MAX_KEYBOARD_INTERACTIVE_PROMPTS)
            .map(|index| client::Prompt {
                prompt: format!("prompt-{index}"),
                echo: false,
            })
            .collect::<Vec<_>>();

        let error = keyboard_interactive_responses(&secret, &prompts).unwrap_err();
        assert!(matches!(error, SshError::KeyboardInteractiveTooManyPrompts));
        assert_eq!(
            error.to_string(),
            "SSH keyboard-interactive authentication requested too many prompts"
        );
    }

    #[test]
    fn keyboard_interactive_responses_reject_echo_and_repeat_one_secret() {
        let secret = Secret::new("fixture-response");
        let prompts = vec![
            client::Prompt {
                prompt: "password".into(),
                echo: false,
            },
            client::Prompt {
                prompt: "otp".into(),
                echo: false,
            },
        ];
        assert_eq!(
            keyboard_interactive_responses(&secret, &prompts).unwrap(),
            vec!["fixture-response", "fixture-response"]
        );

        let echo_prompt = vec![client::Prompt {
            prompt: "visible input".into(),
            echo: true,
        }];
        assert!(matches!(
            keyboard_interactive_responses(&secret, &echo_prompt),
            Err(SshError::KeyboardInteractiveEchoPrompt)
        ));
    }

    #[test]
    fn x11_display_requires_an_explicit_local_target() {
        let tcp = X11Display::parse("tcp://127.0.0.1:6000").unwrap();
        assert_eq!(
            tcp,
            X11Display::Tcp("127.0.0.1:6000".parse::<SocketAddr>().unwrap())
        );

        #[cfg(unix)]
        assert_eq!(
            X11Display::parse("unix:///tmp/mobarust-x11.sock").unwrap(),
            X11Display::Unix(PathBuf::from("/tmp/mobarust-x11.sock"))
        );
        #[cfg(not(unix))]
        assert_eq!(
            X11Display::parse("unix:///tmp/mobarust-x11.sock"),
            Err(X11DisplayError::UnixNotSupported)
        );

        let documentation_display = format!("{}:6000", std::net::Ipv4Addr::new(192, 0, 2, 1));
        for invalid in [
            "",
            ":0",
            "$DISPLAY",
            "localhost:6000",
            documentation_display.as_str(),
            "unix://relative.sock",
        ] {
            assert!(X11Display::parse(invalid).is_err(), "accepted {invalid}");
        }
    }

    #[test]
    fn x11_display_bridge_uses_only_the_configured_loopback_socket() {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        runtime.block_on(async {
            let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
                .await
                .unwrap();
            let address = listener.local_addr().unwrap();
            let target = X11Display::parse(&format!("tcp://{address}")).unwrap();
            let server = tokio::spawn(async move {
                let (mut stream, peer) = listener.accept().await.unwrap();
                assert_eq!(
                    peer.ip(),
                    std::net::IpAddr::V4(std::net::Ipv4Addr::LOCALHOST)
                );
                let mut payload = [0_u8; 15];
                stream.read_exact(&mut payload).await.unwrap();
                stream.write_all(&payload).await.unwrap();
            });

            let mut client = target.connect().await.unwrap();
            client.write_all(b"MOBARUST_X11_OK").await.unwrap();
            let mut response = [0_u8; 15];
            client.read_exact(&mut response).await.unwrap();
            assert_eq!(&response, b"MOBARUST_X11_OK");
            server.await.unwrap();
        });
    }

    #[test]
    fn x11_unavailable_display_guides_local_configuration() {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        runtime.block_on(async {
            let socket = tokio::net::TcpSocket::new_v4().unwrap();
            socket.bind("127.0.0.1:0".parse().unwrap()).unwrap();
            let address = socket.local_addr().unwrap();
            let error = X11Display::Tcp(address)
                .connect()
                .await
                .err()
                .expect("the bound fixture has no display listener");
            let message = error.to_string();
            assert!(message.contains("Start a local X server"), "{message}");
            assert!(message.contains("loopback address"), "{message}");
            assert!(!message.contains(&address.to_string()));

            #[cfg(unix)]
            {
                let directory = tempfile::tempdir().unwrap();
                let socket = directory.path().join("display.sock");
                let error = X11Display::Unix(socket.clone())
                    .connect()
                    .await
                    .err()
                    .expect("fixture display socket is absent");
                let message = error.to_string();
                assert!(message.contains("Start a local X server"), "{message}");
                assert!(message.contains("Unix socket"), "{message}");
                assert!(!message.contains(socket.to_str().unwrap()));
            }
        });
    }

    #[test]
    fn x11_transport_errors_are_categorized_without_raw_socket_details() {
        let error = map_x11_io_error(std::io::Error::other("private-display-path"));
        assert_eq!(
            error.to_string(),
            "X11 display connection failed: X11 display transport failed"
        );
        assert!(!error.to_string().contains("private-display-path"));
        assert_eq!(
            map_x11_io_error(std::io::Error::from(std::io::ErrorKind::ConnectionRefused))
                .to_string(),
            "X11 display connection failed: X11 display connection was refused"
        );
    }

    #[test]
    fn socks5_domain_connect_handshake_is_bounded_and_typed() {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        runtime.block_on(async {
            let (mut client, mut proxy) = tokio::io::duplex(4096);
            let proxy_task = tokio::spawn(async move { negotiate_socks5(&mut proxy).await });
            client.write_all(&[5, 1, 0]).await.unwrap();
            let mut method_reply = [0_u8; 2];
            client.read_exact(&mut method_reply).await.unwrap();
            assert_eq!(method_reply, [5, 0]);
            client.write_all(&[5, 1, 0, 3, 13]).await.unwrap();
            client.write_all(b"fixture.local").await.unwrap();
            client.write_all(&443_u16.to_be_bytes()).await.unwrap();
            let request = proxy_task.await.unwrap().unwrap();
            assert_eq!(
                request,
                Socks5Request {
                    target_host: "fixture.local".into(),
                    target_port: 443,
                }
            );
        });
    }

    #[test]
    fn socks5_rejects_control_characters_in_domain_targets() {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        runtime.block_on(async {
            let (mut client, mut proxy) = tokio::io::duplex(128);
            let proxy_task = tokio::spawn(async move { negotiate_socks5(&mut proxy).await });
            client.write_all(&[5, 1, 0]).await.unwrap();
            let mut method_reply = [0_u8; 2];
            client.read_exact(&mut method_reply).await.unwrap();
            assert_eq!(method_reply, [5, 0]);
            client.write_all(&[5, 1, 0, 3, 8]).await.unwrap();
            client.write_all(b"bad\nhost").await.unwrap();

            let mut reply = [0_u8; 10];
            client.read_exact(&mut reply).await.unwrap();
            assert_eq!(&reply[..2], &[5, Socks5ReplyCode::GeneralFailure as u8]);
            assert!(matches!(
                proxy_task.await.unwrap(),
                Err(Socks5Error::InvalidDomain)
            ));
        });
    }

    #[test]
    fn socks5_rejects_authentication_instead_of_falling_back() {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        runtime.block_on(async {
            let (mut client, mut proxy) = tokio::io::duplex(128);
            let proxy_task = tokio::spawn(async move { negotiate_socks5(&mut proxy).await });
            client.write_all(&[5, 1, 2]).await.unwrap();
            let mut method_reply = [0_u8; 2];
            client.read_exact(&mut method_reply).await.unwrap();
            assert_eq!(method_reply, [5, 0xff]);
            assert!(matches!(
                proxy_task.await.unwrap(),
                Err(Socks5Error::NoUnauthenticatedMethod)
            ));
        });
    }

    #[test]
    fn remote_text_revisions_are_stable_and_content_bound() {
        let first = text_revision(b"line one\n");
        let second = text_revision(b"line one\n");
        let changed = text_revision(b"line two\n");
        assert_eq!(first, second);
        assert_ne!(first, changed);
        assert!(first.starts_with("sha256:"));
    }

    #[test]
    fn remote_editor_encoding_json_matches_native_ui_values() {
        for (encoding, name, legacy) in [
            (RemoteTextEncoding::Utf8, "utf-8", "utf8"),
            (
                RemoteTextEncoding::Windows1252,
                "windows-1252",
                "windows1252",
            ),
        ] {
            assert_eq!(serde_json::to_value(encoding).unwrap(), name);
            for value in [name, legacy] {
                assert_eq!(
                    serde_json::from_value::<RemoteTextEncoding>(serde_json::Value::String(
                        value.into()
                    ))
                    .unwrap(),
                    encoding
                );
            }
        }
        assert!(serde_json::from_str::<RemoteTextEncoding>("\"utf-16\"").is_err());
    }

    #[test]
    fn remote_text_encoding_round_trips_utf8_and_windows_1252() {
        let utf8 = encode_remote_text("café", RemoteTextEncoding::Utf8).unwrap();
        assert_eq!(
            decode_remote_text(&utf8, RemoteTextEncoding::Utf8).unwrap(),
            "café"
        );

        let windows = encode_remote_text("price €", RemoteTextEncoding::Windows1252).unwrap();
        assert!(windows.contains(&0x80));
        assert_eq!(
            decode_remote_text(&windows, RemoteTextEncoding::Windows1252).unwrap(),
            "price €"
        );
    }

    #[test]
    fn remote_text_encoding_rejects_lossy_windows_1252_conversion() {
        assert!(matches!(
            encode_remote_text("emoji 😀", RemoteTextEncoding::Windows1252),
            Err(SshError::RemoteTextEncodingUnsupported)
        ));
    }

    #[test]
    fn remote_monitor_parser_keeps_optional_metrics_and_converts_memory() {
        let snapshot = parse_remote_monitor_snapshot(
            b"noise from a login banner\n__MOBARUST__hostname=fixture-sshd\n__MOBARUST__kernel=Linux 6.1\n__MOBARUST__uptime_seconds=42.17\n__MOBARUST__load=0.10,0.20,0.30\n__MOBARUST__mem_total_kib=2048\n__MOBARUST__mem_available_kib=1024\n__MOBARUST__disk_root_used_percent=37\n__MOBARUST__process_count=9\n",
        )
        .unwrap();

        assert_eq!(snapshot.hostname.as_deref(), Some("fixture-sshd"));
        assert_eq!(snapshot.uptime_seconds, Some(42));
        assert_eq!(snapshot.memory_total_bytes, Some(2 * 1024 * 1024));
        assert_eq!(snapshot.memory_available_bytes, Some(1024 * 1024));
        assert_eq!(snapshot.root_disk_used_percent, Some(37));
        assert_eq!(snapshot.process_count, Some(9));
        assert_eq!(snapshot.load_average, Some([0.10, 0.20, 0.30]));
        assert!(snapshot.supported_metrics.contains(&"memory".to_owned()));
    }

    #[test]
    fn remote_monitor_parser_measures_cpu_and_lists_monitoring_tools_once() {
        let linux = parse_remote_monitor_snapshot(
            b"__MOBARUST__cpu_before=100 0 100 700 100 0 0 0 50 0\n__MOBARUST__tool=Nagios\n__MOBARUST__tool=Nagios\n__MOBARUST__tool=Zabbix\n__MOBARUST__cpu_after=130 0 120 740 110 0 0 0 60 0\n",
        )
        .unwrap();
        assert_eq!(linux.cpu_used_percent, Some(50.0));
        assert_eq!(linux.monitoring_tools, ["Nagios", "Zabbix"]);

        let bsd = parse_remote_monitor_snapshot(
            b"__MOBARUST__cpu_processes=120.5\n__MOBARUST__cpu_cores=4\n",
        )
        .unwrap();
        assert_eq!(bsd.cpu_used_percent, Some(30.125));

        // A counter reset between the two readings is not a measurement.
        let reset = parse_remote_monitor_snapshot(
            b"__MOBARUST__hostname=fixture\n__MOBARUST__cpu_before=9 9 9 9\n__MOBARUST__cpu_after=1 1 1 1\n",
        )
        .unwrap();
        assert_eq!(reset.cpu_used_percent, None);
    }

    #[test]
    fn a_nested_server_is_named_even_when_it_cannot_be_read() {
        let read = parse_nested_monitor(
            b"motd\n__MOBARUST__nested=web@inner\n__MOBARUST__hostname=inner\n",
        )
        .unwrap();
        assert_eq!(read.destination, "web@inner");
        assert_eq!(read.snapshot.unwrap().hostname.as_deref(), Some("inner"));
        let refused = parse_nested_monitor(b"__MOBARUST__nested=web@inner\n").unwrap();
        assert_eq!(refused.snapshot, None);
        assert_eq!(parse_nested_monitor(b"motd\n"), None);
    }

    #[test]
    fn monitoring_checks_are_counted_and_sorted_by_severity() {
        let sources = parse_monitoring_checks(
            b"Welcome\tback\n\
              source\tNagios\t42\n\
              problem\t1\tweb\tLoad\tWARNING\twith a tab\n\
              problem\t2\tdb\t\tHost is down\n\
              counts\t7\t1\t1\t0\n\
              source\tIcinga 2\t\n\
              problem-json\t2\tweb\tdisk\t\"say \\\"hi\\\"\\nsecond line\"\n\
              counts\t0\t0\t1\t0\n\
              source\tNagios checks (NRPE)\t\n\
              result\t0\t\tcheck_users\tUSERS OK\n\
              result\t3\t\tcheck_disk\t\n\
              source\tNetdata\t\n\
              netdata\t{\"hostname\":\"web\",\"alarms\":{\"a\":{\"name\":\"ram\",\"chart\":\"system.ram\",\"status\":\"WARNING\",\"value_string\":\"91%\",\"info\":\"in use\",\"id\":1}}}\n\
              source\tNetdata\t\n\
              netdata\t{\"cut off\n",
        );
        let [nagios, icinga, nrpe, netdata] = &sources[..] else {
            panic!("unexpected sources: {sources:?}");
        };
        assert_eq!((nagios.age_seconds, nagios.ok), (Some(42), Some(7)));
        assert_eq!(nagios.problems[0].host, "db");
        assert_eq!(nagios.problems[1].output, "WARNINGwith a tab");
        assert_eq!(icinga.problems[0].output, "say \"hi\"");
        assert_eq!((nrpe.ok, nrpe.unknown), (Some(1), 1));
        assert_eq!((netdata.ok, netdata.warning), (None, 1));
        assert_eq!(netdata.problems[0].output, "91% in use");
    }

    #[test]
    fn remote_monitor_parser_rejects_an_empty_or_invalid_snapshot() {
        assert!(matches!(
            parse_remote_monitor_snapshot(b"login banner only\n"),
            Err(SshError::RemoteMonitorUnsupported)
        ));
        assert!(matches!(
            parse_remote_monitor_snapshot(b"__MOBARUST__load=not-a-number\n"),
            Err(SshError::RemoteMonitorUnsupported)
        ));
    }

    #[test]
    fn scripts_for_servers_are_built_in_with_unix_line_ends() {
        for script in [
            include_bytes!("install_key.sh").as_slice(),
            NESTED_MONITOR_SCRIPT.as_bytes(),
            MONITORING_CHECKS_SCRIPT,
        ] {
            assert!(!script.contains(&b'\r'));
        }
    }

    #[test]
    fn remote_monitor_parser_bounds_untrusted_identity_text() {
        let oversized_hostname = "h".repeat(REMOTE_MONITOR_TEXT_LIMIT + 1);
        let input =
            format!("__MOBARUST__hostname={oversized_hostname}\n__MOBARUST__kernel=fixture\n");
        let snapshot = parse_remote_monitor_snapshot(input.as_bytes()).unwrap();

        assert_eq!(snapshot.hostname, None);
        assert_eq!(snapshot.kernel.as_deref(), Some("fixture"));
        assert!(snapshot.supported_metrics.contains(&"kernel".to_owned()));
    }

    #[test]
    fn windows_default_agent_pipes_defaults_to_openssh_pipe() {
        assert_eq!(
            windows_default_agent_pipes(None),
            vec![WINDOWS_OPENSSH_AGENT_PIPE.to_owned()]
        );
        assert_eq!(
            windows_default_agent_pipes(Some("   ")),
            vec![WINDOWS_OPENSSH_AGENT_PIPE.to_owned()]
        );
    }

    #[test]
    fn windows_default_agent_pipes_prefers_env_and_deduplicates_case_insensitively() {
        assert_eq!(
            windows_default_agent_pipes(Some(r"\\.\pipe\custom-agent")),
            vec![
                r"\\.\pipe\custom-agent".to_owned(),
                WINDOWS_OPENSSH_AGENT_PIPE.to_owned(),
            ]
        );
        assert_eq!(
            windows_default_agent_pipes(Some(r"\\.\PIPE\OPENSSH-SSH-AGENT")),
            vec![r"\\.\PIPE\OPENSSH-SSH-AGENT".to_owned()]
        );
    }

    #[tokio::test]
    async fn an_empty_agent_does_not_hide_the_next_one() {
        use russh::keys::{
            PrivateKey, agent::client::AgentClient, ssh_key::private::Ed25519Keypair,
        };
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let key = PrivateKey::from(Ed25519Keypair::from_seed(&[7; 32]));
        let blob = key.public_key().to_bytes().unwrap();
        let field = |bytes: &[u8]| [&(bytes.len() as u32).to_be_bytes(), bytes].concat();
        // SSH_AGENT_IDENTITIES_ANSWER: the number of keys, then each key and its comment.
        let empty = [&[12][..], &0u32.to_be_bytes()].concat();
        let full = [
            &[12][..],
            &1u32.to_be_bytes(),
            &field(&blob),
            &field(b"lab"),
        ]
        .concat();

        let agent = |answer: Vec<u8>| {
            let (client, mut server) = tokio::io::duplex(4096);
            tokio::spawn(async move {
                let mut request = [0; 5];
                while server.read_exact(&mut request).await.is_ok() {
                    server.write_all(&field(&answer)).await.unwrap();
                }
            });
            AgentClient::connect(client).dynamic()
        };

        let agents = vec![agent(empty.clone()), agent(full)];
        let mut chosen = first_agent_with_keys(agents).await.unwrap();
        assert_eq!(chosen.request_identities().await.unwrap().len(), 1);

        let mut chosen = first_agent_with_keys(vec![agent(empty)]).await.unwrap();
        assert!(chosen.request_identities().await.unwrap().is_empty());
        assert!(first_agent_with_keys(Vec::new()).await.is_none());
    }

    #[test]
    fn agent_error_precedence_preserves_strongest_failure() {
        let broken = SshError::Agent("broken".into());
        assert!(should_replace_agent_error(None, &SshError::AgentEmpty));
        assert!(should_replace_agent_error(
            Some(&SshError::AgentEmpty),
            &broken
        ));
        assert!(!should_replace_agent_error(
            Some(&broken),
            &SshError::AgentEmpty
        ));
        assert!(should_replace_agent_error(
            Some(&broken),
            &SshError::AuthenticationRejected
        ));
        assert!(!should_replace_agent_error(
            Some(&SshError::AuthenticationRejected),
            &SshError::AgentEmpty
        ));
        assert!(!should_replace_agent_error(
            Some(&SshError::AuthenticationRejected),
            &broken
        ));
    }

    fn accepted_fingerprint(policy: &HostKeyPolicy, fingerprint: &str) -> Option<bool> {
        match policy {
            HostKeyPolicy::PinnedFingerprint(expected) => Some(expected == fingerprint),
            HostKeyPolicy::KnownHosts(_) => None,
            HostKeyPolicy::RejectUnknown => Some(false),
        }
    }
}
