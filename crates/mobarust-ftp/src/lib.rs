//! Files on FTP and FTPS servers.
//!
//! FTP answers one question at a time on one connection, so [`FtpServer`] keeps
//! a few connections and lends one out for each piece of work.

mod tls;

use std::borrow::Cow;
use std::future::Future;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicI64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant, SystemTime};

pub use mobarust_core::FtpSecurity;
use suppaftp::list::{ListParser, PosixPexQuery};
use suppaftp::tokio::AsyncRustlsFtpStream;
use suppaftp::types::FileType;
use suppaftp::{Mode, Status};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::{OwnedSemaphorePermit, Semaphore, oneshot};
use zeroize::Zeroizing;

pub use tls::RefusedCertificate;
use tls::Tls;

const REPLY_TIMEOUT: Duration = Duration::from_secs(45);
/// Only when no byte moves for this long.
const DATA_TIMEOUT: Duration = Duration::from_secs(60);
/// One for looking around while two copies run.
const MAX_CONNECTIONS: usize = 3;
const MAX_ENTRIES: usize = 100_000;
const BUFFER: usize = 64 * 1024;
/// A folder that was just read answers questions about many of its files.
const LISTING_AGE: Duration = Duration::from_secs(2);
const UNKNOWN_OFFSET: i64 = i64::MIN;

type Stream = AsyncRustlsFtpStream;
type RawError = suppaftp::FtpError;

#[derive(Clone)]
pub struct FtpServerOptions {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub password: Zeroizing<String>,
    pub security: FtpSecurity,
    /// SHA-256 of a certificate the user trusts although this computer does not.
    pub trusted_certificate: Option<String>,
    pub connect_timeout: Duration,
}

#[derive(Debug, thiserror::Error)]
pub enum FtpError {
    #[error("The FTP host, user name or path cannot be used.")]
    InvalidOptions,
    #[error("The FTP server was not found. Check the host name.")]
    NotFound,
    #[error("The FTP server could not be reached: {0}")]
    Unreachable(std::io::Error),
    #[error("The FTP server did not answer in time.")]
    Timeout,
    #[error("The connection to the FTP server was lost.")]
    Lost,
    #[error("{}", certificate_message(.0))]
    Certificate(RefusedCertificate),
    #[error(
        "The server does not offer encryption. MobaRust did not send your password. Choose \"FTP, not encrypted\" only when you accept that."
    )]
    NoEncryption,
    #[error("The encrypted connection failed: {0}")]
    Tls(String),
    #[error("The FTP server refused the user name or password.")]
    SignIn,
    #[error("There is no such file or folder on the FTP server.")]
    Missing,
    #[error("The FTP server refused: {0}")]
    Refused(String),
    #[error("The folder on the FTP server has too many entries.")]
    TooManyEntries,
    #[error("A file or folder with this name is already there.")]
    Exists,
    #[error("The file on this computer could not be read or written: {0}")]
    Local(std::io::Error),
    #[error("The copy was cancelled.")]
    Cancelled,
}

fn certificate_message(certificate: &RefusedCertificate) -> String {
    if certificate.changed {
        "The certificate of the server is not the one you trusted before. Someone may be intercepting the connection.".into()
    } else {
        format!(
            "The certificate of the server is not trusted: {}.",
            certificate.reason
        )
    }
}

impl FtpError {
    /// The connection can answer further questions.
    fn leaves_connection_usable(&self) -> bool {
        matches!(
            self,
            Self::Refused(_) | Self::Missing | Self::Exists | Self::TooManyEntries
        )
    }
}

fn answer_text(body: &[u8]) -> String {
    let text = String::from_utf8_lossy(body);
    // "550 No such file": the number says nothing to people.
    let text = text.trim();
    let text = text
        .get(..3)
        .filter(|code| code.bytes().all(|byte| byte.is_ascii_digit()))
        .map_or(text, |_| text[3..].trim_start_matches(['-', ' ']));
    text.chars()
        .filter(|character| !character.is_control())
        .take(200)
        .collect()
}

impl From<RawError> for FtpError {
    fn from(error: RawError) -> Self {
        match error {
            RawError::UnexpectedResponse(answer) => match answer.status {
                Status::NotAvailable => Self::Lost,
                _ => Self::Refused(answer_text(&answer.body)),
            },
            RawError::SecureError(message) => Self::Tls(message),
            RawError::InvalidAddress(_) => Self::InvalidOptions,
            _ => Self::Lost,
        }
    }
}

async fn reply<T>(answer: impl Future<Output = suppaftp::FtpResult<T>>) -> Result<T, FtpError> {
    match tokio::time::timeout(REPLY_TIMEOUT, answer).await {
        Ok(answer) => answer.map_err(FtpError::from),
        Err(_) => Err(FtpError::Timeout),
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FtpKind {
    File,
    Folder,
    Link,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FtpEntry {
    pub name: String,
    pub kind: FtpKind,
    pub size: Option<u64>,
    pub modified: Option<u64>,
    pub permissions: Option<u32>,
    pub uid: Option<u32>,
    pub gid: Option<u32>,
}

/// Servers name links in their own ways, such as `type=OS.unix=slink:/target;`.
fn plain_link(line: &str) -> Cow<'_, str> {
    let lower = line.to_ascii_lowercase();
    let Some(start) = lower.find("type=os.unix=s") else {
        return Cow::Borrowed(line);
    };
    let end = line[start..]
        .find(';')
        .map_or(line.len(), |end| start + end);
    Cow::Owned(format!("{}type=link{}", &line[..start], &line[end..]))
}

/// `None` for lines that are no entry: totals, the folder itself, unusable names.
fn read_entry(line: &str, facts: bool, offset: i64) -> Option<FtpEntry> {
    let posix = !facts && line.starts_with(['-', 'd', 'l']);
    let line = if facts {
        plain_link(line)
    } else {
        Cow::Borrowed(line)
    };
    let file = if facts {
        ListParser::parse_mlsd(&line)
    } else if posix {
        ListParser::parse_posix(&line)
    } else {
        ListParser::parse_dos(&line)
    }
    .ok()?;
    let name = file.name();
    if matches!(name, "" | "." | "..")
        || name.contains(['/', '\0', '\r', '\n'])
        || facts && {
            let kind = line.to_ascii_lowercase();
            kind.contains("type=cdir;") || kind.contains("type=pdir;")
        }
    {
        return None;
    }
    let kind = if file.is_symlink() {
        FtpKind::Link
    } else if file.is_directory() {
        FtpKind::Folder
    } else {
        FtpKind::File
    };
    let has_mode = posix || line.to_ascii_lowercase().contains("unix.mode=");
    let mode = [
        PosixPexQuery::Owner,
        PosixPexQuery::Group,
        PosixPexQuery::Others,
    ]
    .into_iter()
    .fold(0, |mode, who| {
        mode << 3
            | u32::from(file.can_read(who)) << 2
            | u32::from(file.can_write(who)) << 1
            | u32::from(file.can_execute(who))
    });
    Some(FtpEntry {
        name: name.to_owned(),
        kind,
        size: (kind == FtpKind::File).then_some(file.size() as u64),
        modified: file
            .modified()
            .duration_since(SystemTime::UNIX_EPOCH)
            .ok()
            .map(|time| time.as_secs())
            .filter(|&seconds| seconds > 0)
            .and_then(|seconds| seconds.checked_add_signed(-offset)),
        permissions: has_mode.then_some(mode),
        uid: file.uid(),
        gid: file.gid(),
    })
}

fn usable(path: &str) -> Result<&str, FtpError> {
    if path.is_empty() || path.contains(['\0', '\r', '\n']) {
        return Err(FtpError::InvalidOptions);
    }
    Ok(path)
}

fn split(path: &str) -> (&str, &str) {
    match path.trim_end_matches('/').rsplit_once('/') {
        Some(("", name)) => ("/", name),
        Some((folder, name)) => (folder, name),
        None => (".", path),
    }
}

/// One signed-in connection.
struct Client {
    stream: Stream,
    /// The server has `MLSD`: exact times, sizes and kinds.
    facts: bool,
    set_time: bool,
}

pub struct FtpServer {
    options: FtpServerOptions,
    tls: Option<Tls>,
    idle: Mutex<Vec<Client>>,
    permits: Arc<Semaphore>,
    limit: AtomicUsize,
    /// `LIST` shows the clock of the server, without saying which one.
    offset: AtomicI64,
}

impl FtpServer {
    /// Signs in once, so a wrong password or certificate shows at once.
    pub async fn connect(options: FtpServerOptions) -> Result<Arc<Self>, FtpError> {
        let server = Self::new(options)?;
        let client = server.sign_in().await?;
        server.give_back(client);
        Ok(server)
    }

    /// Checks the address and the certificate, so nobody types a password for the wrong server.
    pub async fn check(options: FtpServerOptions) -> Result<(), FtpError> {
        let mut stream = Self::new(options)?.greet().await?;
        let _ = tokio::time::timeout(Duration::from_secs(2), stream.quit()).await;
        Ok(())
    }

    fn new(options: FtpServerOptions) -> Result<Arc<Self>, FtpError> {
        usable(&options.host)?;
        usable(&options.username)?;
        if options.password.contains(['\r', '\n', '\0']) || options.port == 0 {
            return Err(FtpError::InvalidOptions);
        }
        let tls = match options.security {
            FtpSecurity::None => None,
            _ => Some(Tls::new(options.trusted_certificate.as_deref())?),
        };
        Ok(Arc::new(Self {
            options,
            tls,
            idle: Mutex::default(),
            permits: Arc::new(Semaphore::new(MAX_CONNECTIONS)),
            limit: AtomicUsize::new(MAX_CONNECTIONS),
            offset: AtomicI64::new(UNKNOWN_OFFSET),
        }))
    }

    fn give_back(&self, client: Client) {
        self.idle
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push(client);
    }

    fn take_idle(&self) -> Option<Client> {
        self.idle
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .pop()
    }

    async fn open(&self) -> Result<TcpStream, FtpError> {
        let addresses: Vec<SocketAddr> =
            tokio::net::lookup_host((self.options.host.as_str(), self.options.port))
                .await
                .map_err(|_| FtpError::NotFound)?
                .collect();
        let mut last = FtpError::NotFound;
        for address in addresses {
            match tokio::time::timeout(self.options.connect_timeout, TcpStream::connect(address))
                .await
            {
                Ok(Ok(stream)) => {
                    let _ = stream.set_nodelay(true);
                    return Ok(stream);
                }
                Ok(Err(error)) => last = FtpError::Unreachable(error),
                Err(_) => last = FtpError::Timeout,
            }
        }
        Err(last)
    }

    /// Greets the server and starts the encryption, without a name or a password.
    async fn greet(&self) -> Result<Stream, FtpError> {
        match (self.greet_once().await, &self.tls) {
            (Err(FtpError::Tls(_)), Some(tls)) if tls.try_newer() => {
                let result = self.greet_once().await;
                if matches!(result, Err(FtpError::Tls(_))) {
                    tls.try_older();
                }
                result
            }
            (result, _) => result,
        }
    }

    async fn greet_once(&self) -> Result<Stream, FtpError> {
        let socket = self.open().await?;
        let version6 = socket.peer_addr().is_ok_and(|address| address.is_ipv6());
        let secured = async {
            let Some(tls) = &self.tls else {
                return reply(Stream::connect_with_stream(socket)).await;
            };
            if self.options.security == FtpSecurity::Implicit {
                let mut stream = reply(Stream::connect_secure_implicit_with_stream(
                    socket,
                    tls.connector()?,
                    &self.options.host,
                ))
                .await?;
                // Some servers need to hear that file contents are encrypted too, some do not know the words.
                for command in ["PBSZ 0", "PROT P"] {
                    match reply(stream.custom_command(command, &[Status::CommandOk])).await {
                        Ok(_) | Err(FtpError::Refused(_)) => {}
                        Err(error) => return Err(error),
                    }
                }
                return Ok(stream);
            }
            let plain = reply(Stream::connect_with_stream(socket)).await?;
            reply(plain.into_secure(tls.connector()?, &self.options.host))
                .await
                .map_err(|error| match error {
                    FtpError::Refused(_) => FtpError::NoEncryption,
                    error => error,
                })
        }
        .await;
        let mut stream = secured.map_err(|error| {
            match (error, self.tls.as_ref().and_then(Tls::take_refused)) {
                (_, Some(certificate)) => FtpError::Certificate(certificate),
                (error, None) => error,
            }
        })?;
        // An answer may name a private address, or one of someone else.
        stream.set_passive_nat_workaround(true);
        stream.set_mode(if version6 {
            Mode::ExtendedPassive
        } else {
            Mode::Passive
        });
        Ok(stream)
    }

    async fn sign_in(&self) -> Result<Client, FtpError> {
        let mut stream = self.greet().await?;
        reply(stream.login(&self.options.username, &self.options.password))
            .await
            .map_err(|error| match error {
                FtpError::Refused(_) => FtpError::SignIn,
                error => error,
            })?;
        let features = reply(stream.feat()).await.unwrap_or_default();
        let has = |name: &str| {
            features
                .keys()
                .any(|feature| feature.trim().eq_ignore_ascii_case(name))
        };
        let (facts, set_time) = (has("MLST"), has("MFMT"));
        if has("UTF8") {
            let _ = reply(stream.opts("UTF8", Some("ON"))).await;
        }
        reply(stream.transfer_type(FileType::Binary)).await?;
        Ok(Client {
            stream,
            facts,
            set_time,
        })
    }

    /// Lends a connection. Waits when the server allows no more of them.
    pub async fn files(self: &Arc<Self>) -> Result<FtpFiles, FtpError> {
        loop {
            let permit = Arc::clone(&self.permits)
                .acquire_owned()
                .await
                .map_err(|_| FtpError::Lost)?;
            let mut client = None;
            while let Some(mut idle) = self.take_idle() {
                if reply(idle.stream.noop()).await.is_ok() {
                    client = Some(idle);
                    break;
                }
            }
            let client = match client {
                Some(client) => client,
                None => match self.sign_in().await {
                    Ok(client) => client,
                    Err(FtpError::SignIn | FtpError::Refused(_) | FtpError::Lost)
                        if self.limit.load(Ordering::Relaxed)
                            - self.permits.available_permits()
                            > 1 =>
                    {
                        self.limit.fetch_sub(1, Ordering::Relaxed);
                        permit.forget();
                        continue;
                    }
                    Err(error) => return Err(error),
                },
            };
            return Ok(FtpFiles {
                server: Arc::clone(self),
                client: tokio::sync::Mutex::new(Some(client)),
                listing: Mutex::default(),
                _permit: permit,
            });
        }
    }

    /// Ends the waiting connections politely.
    pub async fn close(&self) {
        self.permits.close();
        while let Some(mut client) = self.take_idle() {
            let _ = tokio::time::timeout(Duration::from_secs(2), client.stream.quit()).await;
        }
    }
}

type Listing = Option<(String, Instant, Vec<FtpEntry>)>;

/// A borrowed connection with the usual work on files.
pub struct FtpFiles {
    server: Arc<FtpServer>,
    /// Gone after an error in the middle of an answer; the next work signs in again.
    client: tokio::sync::Mutex<Option<Client>>,
    listing: Mutex<Listing>,
    _permit: OwnedSemaphorePermit,
}

impl FtpFiles {
    async fn with<T>(
        &self,
        work: impl AsyncFnOnce(&mut Client) -> Result<T, FtpError>,
    ) -> Result<T, FtpError> {
        let mut slot = self.client.lock().await;
        let mut client = match slot.take() {
            Some(client) => client,
            None => self.server.sign_in().await?,
        };
        let result = work(&mut client).await;
        if result
            .as_ref()
            .err()
            .is_none_or(FtpError::leaves_connection_usable)
        {
            *slot = Some(client);
        }
        result
    }

    fn forget_listing(&self) {
        *self.listing.lock().unwrap_or_else(PoisonError::into_inner) = None;
    }

    pub async fn close(&self) {
        if let Some(client) = self.client.lock().await.take() {
            self.server.give_back(client);
        }
    }

    pub async fn full_path(&self, path: &str) -> Result<String, FtpError> {
        let path = usable(path)?;
        self.with(async |client| {
            reply(client.stream.cwd(path)).await?;
            reply(client.stream.pwd()).await
        })
        .await
    }

    pub async fn read_dir(&self, path: &str) -> Result<Vec<FtpEntry>, FtpError> {
        let path = usable(path)?;
        let server = &self.server;
        let entries = self
            .with(async |client| read_folder(client, server, path).await)
            .await?;
        *self.listing.lock().unwrap_or_else(PoisonError::into_inner) =
            Some((path.to_owned(), Instant::now(), entries.clone()));
        Ok(entries)
    }

    /// What is at a path, or `None`.
    pub async fn facts(&self, path: &str, follow: bool) -> Result<Option<FtpEntry>, FtpError> {
        let path = usable(path)?;
        let (folder, name) = split(path);
        if name.is_empty() {
            return Ok(Some(folder_entry(path)));
        }
        if follow {
            return self
                .with(async |client| followed_facts(client, path, name).await)
                .await;
        }
        let recent = self
            .listing
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .as_ref()
            .filter(|(listed, time, _)| listed == folder && time.elapsed() < LISTING_AGE)
            .map(|(_, _, entries)| entries.clone());
        let entries = match recent {
            Some(entries) => entries,
            None => match self.read_dir(folder).await {
                Err(FtpError::Missing) => return Ok(None),
                entries => entries?,
            },
        };
        Ok(entries.into_iter().find(|entry| entry.name == name))
    }

    pub async fn create_dir(&self, path: &str) -> Result<(), FtpError> {
        self.forget_listing();
        let path = usable(path)?;
        self.with(async |client| reply(client.stream.mkdir(path)).await)
            .await
    }

    pub async fn rename(&self, from: &str, to: &str) -> Result<(), FtpError> {
        self.forget_listing();
        let (from, to) = (usable(from)?, usable(to)?);
        self.with(async |client| reply(client.stream.rename(from, to)).await)
            .await
    }

    /// Removes a file, a link itself or an empty folder.
    pub async fn remove(&self, path: &str) -> Result<(), FtpError> {
        self.forget_listing();
        let path = usable(path)?;
        self.with(async |client| {
            let refused = match reply(client.stream.rm(path)).await {
                Err(FtpError::Refused(reason)) => FtpError::Refused(reason),
                result => return result,
            };
            if reply(client.stream.cwd(path)).await.is_err() {
                return Err(refused);
            }
            reply(client.stream.cwd("/")).await?;
            reply(client.stream.rmdir(path)).await
        })
        .await
    }

    pub async fn set_permissions(&self, path: &str, permissions: u32) -> Result<(), FtpError> {
        self.forget_listing();
        let path = usable(path)?;
        self.with(async |client| {
            reply(
                client
                    .stream
                    .site(format!("CHMOD {:03o} {path}", permissions & 0o7777)),
            )
            .await
            .map(drop)
        })
        .await
    }

    pub async fn set_modified(&self, path: &str, modified: u32) -> Result<(), FtpError> {
        self.forget_listing();
        let path = usable(path)?;
        self.with(async |client| {
            if !client.set_time {
                return Err(FtpError::Refused("it cannot set the date of files".into()));
            }
            reply(client.stream.custom_command(
                format!("MFMT {} {path}", ftp_time(modified)),
                &[
                    Status::File,
                    Status::CommandOk,
                    Status::RequestedFileActionOk,
                ],
            ))
            .await
            .map(drop)
        })
        .await
    }

    pub async fn download<W: AsyncWrite + Unpin>(
        &self,
        path: &str,
        destination: &mut W,
        cancel: &mut oneshot::Receiver<()>,
        on_progress: impl FnMut(u64),
    ) -> Result<u64, FtpError> {
        let path = usable(path)?;
        self.with(async |client| {
            let mut data = reply(client.stream.retr_as_stream(path)).await?;
            let copied = pump(&mut data, destination, cancel, on_progress, true).await?;
            reply(data.finish()).await?;
            Ok(copied)
        })
        .await
    }

    /// Writes a file. The caller chooses a name that is not in use.
    pub async fn upload<R: AsyncRead + Unpin>(
        &self,
        source: &mut R,
        path: &str,
        cancel: &mut oneshot::Receiver<()>,
        on_progress: impl FnMut(u64),
    ) -> Result<u64, FtpError> {
        self.forget_listing();
        let path = usable(path)?;
        self.with(async |client| {
            let mut data = reply(client.stream.put_with_stream(path)).await?;
            let copied = pump(source, &mut data, cancel, on_progress, false).await?;
            reply(data.finish()).await?;
            Ok(copied)
        })
        .await
    }

    /// Puts a finished copy in place.
    pub async fn promote(
        &self,
        temporary: &str,
        destination: &str,
        overwrite: bool,
    ) -> Result<(), FtpError> {
        let there = self.facts(destination, true).await?.is_some();
        if there && !overwrite {
            return Err(FtpError::Exists);
        }
        match self.rename(temporary, destination).await {
            // Some servers do not rename onto a file: move the old one aside first.
            Err(FtpError::Refused(_)) if there => {
                let aside = format!("{temporary}.old");
                self.rename(destination, &aside).await?;
                if let Err(error) = self.rename(temporary, destination).await {
                    self.rename(&aside, destination).await?;
                    return Err(error);
                }
                self.remove(&aside).await
            }
            result => result,
        }
    }
}

fn folder_entry(name: &str) -> FtpEntry {
    FtpEntry {
        name: name.to_owned(),
        kind: FtpKind::Folder,
        size: None,
        modified: None,
        permissions: None,
        uid: None,
        gid: None,
    }
}

async fn followed_facts(
    client: &mut Client,
    path: &str,
    name: &str,
) -> Result<Option<FtpEntry>, FtpError> {
    match reply(client.stream.size(path)).await {
        Ok(size) => {
            let modified = exact_time(client, path).await?;
            Ok(Some(FtpEntry {
                kind: FtpKind::File,
                size: Some(size as u64),
                modified: modified.and_then(|time| u64::try_from(time).ok()),
                ..folder_entry(name)
            }))
        }
        Err(FtpError::Refused(_)) => match reply(client.stream.cwd(path)).await {
            Ok(()) => Ok(Some(folder_entry(name))),
            Err(FtpError::Refused(_)) => Ok(None),
            Err(error) => Err(error),
        },
        Err(error) => Err(error),
    }
}

async fn read_folder(
    client: &mut Client,
    server: &FtpServer,
    path: &str,
) -> Result<Vec<FtpEntry>, FtpError> {
    // Lists without a path work for names with spaces or a leading dash too.
    reply(client.stream.cwd(path)).await.map_err(|error| {
        if matches!(error, FtpError::Refused(_)) {
            FtpError::Missing
        } else {
            error
        }
    })?;
    if client.facts {
        let lines = reply(client.stream.mlsd(None)).await?;
        return entries(&lines, true, 0);
    }
    // Hidden files need "-a", and some servers take it for a name.
    let lines = match reply(client.stream.list(Some("-a"))).await {
        Ok(lines) if !lines.is_empty() => lines,
        Ok(_) | Err(FtpError::Refused(_)) => reply(client.stream.list(None)).await?,
        Err(error) => return Err(error),
    };
    if server.offset.load(Ordering::Relaxed) == UNKNOWN_OFFSET {
        let found = clock_offset(client, &entries(&lines, false, 0)?).await?;
        if let Some(offset) = found {
            server.offset.store(offset, Ordering::Relaxed);
        }
    }
    let offset = server.offset.load(Ordering::Relaxed);
    entries(
        &lines,
        false,
        if offset == UNKNOWN_OFFSET { 0 } else { offset },
    )
}

fn entries(lines: &[String], facts: bool, offset: i64) -> Result<Vec<FtpEntry>, FtpError> {
    if lines.len() > MAX_ENTRIES {
        return Err(FtpError::TooManyEntries);
    }
    Ok(lines
        .iter()
        .filter_map(|line| read_entry(line, facts, offset))
        .collect())
}

/// Compares one file of a list with its exact time.
async fn clock_offset(client: &mut Client, list: &[FtpEntry]) -> Result<Option<i64>, FtpError> {
    // Lists show hours and minutes only for files of the last months.
    let recent = |entry: &&FtpEntry| {
        entry.kind == FtpKind::File && entry.modified.is_some_and(|time| time % 86_400 != 0)
    };
    let Some((name, listed)) = list
        .iter()
        .find(recent)
        .and_then(|entry| Some((&entry.name, i64::try_from(entry.modified?).ok()?)))
    else {
        return Ok(None);
    };
    let exact = exact_time(client, name).await?;
    Ok(exact.map(|exact| quarter_hours(listed - exact)))
}

async fn exact_time(client: &mut Client, path: &str) -> Result<Option<i64>, FtpError> {
    let question = client
        .stream
        .custom_command(format!("MDTM {path}"), &[Status::File]);
    match reply(question).await {
        Ok(answer) => Ok(parse_time(&answer_text(&answer.body))),
        Err(error) if error.leaves_connection_usable() => Ok(None),
        Err(error) => Err(error),
    }
}

fn parse_time(text: &str) -> Option<i64> {
    let digits = text.trim().get(..14)?;
    chrono::NaiveDateTime::parse_from_str(digits, "%Y%m%d%H%M%S")
        .ok()
        .map(|time| time.and_utc().timestamp())
}

fn ftp_time(seconds: u32) -> String {
    chrono::DateTime::from_timestamp(i64::from(seconds), 0)
        .unwrap_or_default()
        .format("%Y%m%d%H%M%S")
        .to_string()
}

/// Clocks differ by quarters of an hour; the rest are the seconds a list leaves out.
fn quarter_hours(difference: i64) -> i64 {
    let offset = (difference + 450).div_euclid(900) * 900;
    if offset.abs() <= 14 * 3600 { offset } else { 0 }
}

async fn pump(
    from: &mut (impl AsyncRead + Unpin),
    to: &mut (impl AsyncWrite + Unpin),
    cancel: &mut oneshot::Receiver<()>,
    mut on_progress: impl FnMut(u64),
    from_server: bool,
) -> Result<u64, FtpError> {
    let side = |error, server: bool| {
        if server {
            FtpError::Lost
        } else {
            FtpError::Local(error)
        }
    };
    let mut buffer = vec![0; BUFFER];
    let mut copied = 0;
    loop {
        let step = async {
            let read = from
                .read(&mut buffer)
                .await
                .map_err(|error| side(error, from_server))?;
            to.write_all(&buffer[..read])
                .await
                .map_err(|error| side(error, !from_server))?;
            Ok::<_, FtpError>(read)
        };
        let read = tokio::select! {
            biased;
            _ = &mut *cancel => return Err(FtpError::Cancelled),
            step = tokio::time::timeout(DATA_TIMEOUT, step) => step.map_err(|_| FtpError::Timeout)??,
        };
        if read == 0 {
            break;
        }
        copied += read as u64;
        on_progress(copied);
    }
    to.flush()
        .await
        .map_err(|error| side(error, !from_server))?;
    Ok(copied)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn one(line: &str, facts: bool) -> Option<FtpEntry> {
        read_entry(line, facts, 0)
    }

    #[test]
    fn reads_the_lists_of_different_servers() {
        let exact = one(
            "type=file;size=12;modify=20260102030405;UNIX.mode=0640;UNIX.uid=3; a b;c.txt",
            true,
        )
        .unwrap();
        assert_eq!(exact.name, "a b;c.txt");
        assert_eq!(exact.size, Some(12));
        assert_eq!(exact.permissions, Some(0o640));
        assert_eq!(
            exact.modified,
            parse_time("20260102030405").map(|t| t as u64)
        );
        assert_eq!(one("type=cdir;modify=20260102030405; /home", true), None);
        assert_eq!(one("type=pdir;modify=20260102030405; ..", true), None);
        let link = one(
            "size=4;Type=OS.unix=slink:/etc;modify=20200102030405; short",
            true,
        )
        .unwrap();
        assert_eq!((link.kind, link.size), (FtpKind::Link, None));

        let link = one("lrwxrwxrwx    1 0  0   4 Jan 02  2020 now -> then", false).unwrap();
        assert_eq!((link.name.as_str(), link.kind), ("now", FtpKind::Link));
        let folder = one(
            "drwxr-x---    2 1001 1001 4096 Jan 02  2020 My Files",
            false,
        )
        .unwrap();
        assert_eq!(
            (folder.name.as_str(), folder.kind),
            ("My Files", FtpKind::Folder)
        );
        assert_eq!(folder.permissions, Some(0o750));
        let windows = one("10-19-20  03:19PM       403 readme.txt", false).unwrap();
        assert_eq!((windows.size, windows.permissions), (Some(403), None));
        for nothing in ["total 12", "", "drwxr-xr-x 2 0 0 4096 Jan 02 2020 .."] {
            assert_eq!(one(nothing, false), None);
        }
        assert_eq!(one("type=file;size=1; ../x", true), None);
    }

    #[test]
    fn the_clock_of_a_list_is_corrected() {
        // A list leaves out seconds, so it is up to a minute early.
        assert_eq!(quarter_hours(7200 - 59), 7200);
        assert_eq!(quarter_hours(-19_800 - 30), -19_800);
        assert_eq!(quarter_hours(-20), 0);
        assert_eq!(quarter_hours(40 * 86_400), 0);
        let late = read_entry("-rw-r--r-- 1 0 0 1 Jan 02  2020 a", false, 3600).unwrap();
        let plain = read_entry("-rw-r--r-- 1 0 0 1 Jan 02  2020 a", false, 0).unwrap();
        assert_eq!(late.modified.unwrap() + 3600, plain.modified.unwrap());
        assert_eq!(
            ftp_time(parse_time("20260102030405").unwrap() as u32),
            "20260102030405"
        );
    }

    #[test]
    fn answers_and_names_stay_one_line() {
        assert_eq!(answer_text(b"550 No such file.\r\n"), "No such file.");
        assert!(usable("a\r\nDELE b").is_err());
        assert_eq!(split("/a/b c"), ("/a", "b c"));
        assert_eq!(split("/a"), ("/", "a"));
        assert_eq!(split("/"), (".", "/"));
    }
}
