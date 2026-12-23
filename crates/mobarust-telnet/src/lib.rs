//! Rust-owned Telnet transport.
//!
//! Telnet is intentionally kept separate from SSH: it is a legacy, plaintext
//! protocol. The adapter negotiates only a small, explicit set of options,
//! bounds subnegotiation frames, and exposes raw terminal bytes to the native
//! caller for rendering. It never claims SSH-level confidentiality.

use std::collections::{HashSet, VecDeque};
use std::io;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use encoding_rs::WINDOWS_1252;
use mobarust_core::{ConnectionEvent, ConnectionLifecycle, ConnectionState, Utf8OutputDecoder};
use serde::{Deserialize, Serialize};
use thiserror::Error;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::net::tcp::{OwnedReadHalf, OwnedWriteHalf};
use tokio::sync::Mutex as AsyncMutex;

pub const DEFAULT_TELNET_PORT: u16 = 23;

const IAC: u8 = 255;
const DONT: u8 = 254;
const DO: u8 = 253;
const WONT: u8 = 252;
const WILL: u8 = 251;
const SB: u8 = 250;
const SE: u8 = 240;

const ECHO: u8 = 1;
const SUPPRESS_GO_AHEAD: u8 = 3;
const TERMINAL_TYPE: u8 = 24;
const NAWS: u8 = 31;
const TERMINAL_TYPE_IS: u8 = 0;
const TERMINAL_TYPE_SEND: u8 = 1;

const MAX_HOST_BYTES: usize = 255;
const MAX_SUBNEGOTIATION_BYTES: usize = 4096;
const MAX_READ_BYTES: usize = 16 * 1024;

#[derive(Debug, Error)]
pub enum TelnetError {
    #[error("Telnet host and port are required")]
    InvalidOptions,
    #[error("Telnet operation timed out")]
    Timeout,
    #[error("Telnet host could not be resolved")]
    DnsFailure,
    #[error("Telnet connection was refused")]
    ConnectionRefused,
    #[error("Telnet host is unreachable")]
    HostUnreachable,
    #[error("Telnet network connection failed")]
    ConnectionFailed,
    #[error("Telnet {operation} failed")]
    Io { operation: &'static str },
    #[error("Telnet protocol frame is invalid: {0}")]
    Protocol(String),
    #[error("Telnet connection is closed")]
    Closed,
    #[error("Telnet connection was cancelled")]
    Cancelled,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum TelnetEncoding {
    #[default]
    #[serde(rename = "utf-8", alias = "utf8")]
    Utf8,
    #[serde(rename = "windows-1252", alias = "windows1252")]
    Windows1252,
}

impl TelnetEncoding {
    pub fn decode(self, bytes: &[u8]) -> String {
        match self {
            Self::Utf8 => String::from_utf8_lossy(bytes).into_owned(),
            Self::Windows1252 => WINDOWS_1252.decode(bytes).0.into_owned(),
        }
    }

    pub fn encode(self, text: &str) -> Vec<u8> {
        match self {
            Self::Utf8 => text.as_bytes().to_vec(),
            Self::Windows1252 => WINDOWS_1252.encode(text).0.into_owned(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TelnetOptions {
    pub host: String,
    pub port: u16,
    #[serde(default)]
    pub terminal: String,
    #[serde(default)]
    pub encoding: TelnetEncoding,
    #[serde(default = "default_columns")]
    pub columns: u16,
    #[serde(default = "default_rows")]
    pub rows: u16,
    #[serde(default = "default_connect_timeout")]
    pub connect_timeout: Duration,
    #[serde(default = "default_operation_timeout")]
    pub operation_timeout: Duration,
}

impl TelnetOptions {
    pub fn new(host: impl Into<String>, port: u16) -> Self {
        Self {
            host: host.into(),
            port,
            terminal: "xterm-256color".into(),
            encoding: TelnetEncoding::default(),
            columns: default_columns(),
            rows: default_rows(),
            connect_timeout: default_connect_timeout(),
            operation_timeout: default_operation_timeout(),
        }
    }

    pub fn validate(&self) -> Result<(), TelnetError> {
        if self.host.trim().is_empty()
            || self.host != self.host.trim()
            || self.host.len() > MAX_HOST_BYTES
            || self.host.chars().any(char::is_control)
            || self.port == 0
            || self.terminal.trim().is_empty()
            || self.terminal.len() > 128
            || self
                .terminal
                .bytes()
                .any(|byte| byte.is_ascii_control() || byte == IAC)
            || self.columns == 0
            || self.rows == 0
            || self.connect_timeout.is_zero()
            || self.operation_timeout.is_zero()
        {
            return Err(TelnetError::InvalidOptions);
        }
        Ok(())
    }
}

impl Default for TelnetOptions {
    fn default() -> Self {
        Self::new("127.0.0.1", DEFAULT_TELNET_PORT)
    }
}

fn default_columns() -> u16 {
    120
}

fn default_rows() -> u16 {
    32
}

fn default_connect_timeout() -> Duration {
    Duration::from_secs(12)
}

fn default_operation_timeout() -> Duration {
    Duration::from_secs(5)
}

fn map_connect_error(error: io::Error) -> TelnetError {
    match error.kind() {
        io::ErrorKind::NotFound => TelnetError::DnsFailure,
        io::ErrorKind::ConnectionRefused => TelnetError::ConnectionRefused,
        io::ErrorKind::NetworkUnreachable | io::ErrorKind::HostUnreachable => {
            TelnetError::HostUnreachable
        }
        io::ErrorKind::TimedOut => TelnetError::Timeout,
        _ => TelnetError::ConnectionFailed,
    }
}

fn set_up(stream: &TcpStream) -> io::Result<()> {
    stream.set_nodelay(true)?;
    // Servers send half of a "data mark" command as urgent data. Out of its
    // place, the other half would look like output.
    socket2::SockRef::from(stream).set_out_of_band_inline(true)
}

fn io_error(operation: &'static str, _error: io::Error) -> TelnetError {
    // Keep OS/socket details out of the native error boundary. They can carry
    // device names, local paths, or other workstation-specific information.
    TelnetError::Io { operation }
}

/// A bounded retry policy for explicitly requested reconnect attempts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TelnetReconnectPolicy {
    pub max_attempts: u8,
    pub initial_backoff: Duration,
}

impl Default for TelnetReconnectPolicy {
    fn default() -> Self {
        Self {
            max_attempts: 3,
            initial_backoff: Duration::from_millis(250),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DecodeState {
    Data,
    Iac,
    Command(u8),
    Subnegotiation,
    SubnegotiationIac,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TelnetCodecOutput {
    pub data: Vec<u8>,
    pub responses: Vec<Vec<u8>>,
}

/// Incremental Telnet framing and option negotiation.
///
/// The codec is intentionally independently testable. It preserves partial
/// IAC sequences between reads and never lets a subnegotiation frame grow
/// beyond [`MAX_SUBNEGOTIATION_BYTES`].
#[derive(Debug, Clone)]
pub struct TelnetCodec {
    state: DecodeState,
    after_cr: bool,
    subnegotiation: Vec<u8>,
    remote_options: HashSet<u8>,
    local_options: HashSet<u8>,
}

impl Default for TelnetCodec {
    fn default() -> Self {
        Self {
            state: DecodeState::Data,
            after_cr: false,
            subnegotiation: Vec::new(),
            remote_options: HashSet::new(),
            local_options: HashSet::new(),
        }
    }
}

impl TelnetCodec {
    pub fn feed(
        &mut self,
        input: &[u8],
        options: &TelnetOptions,
    ) -> Result<TelnetCodecOutput, TelnetError> {
        let mut output = TelnetCodecOutput {
            data: Vec::new(),
            responses: Vec::new(),
        };

        for &byte in input {
            match self.state {
                DecodeState::Data => {
                    // A carriage return without a line feed travels as CR NUL.
                    let after_cr = std::mem::replace(&mut self.after_cr, byte == b'\r');
                    if byte == IAC {
                        self.state = DecodeState::Iac;
                    } else if byte != 0 || !after_cr {
                        output.data.push(byte);
                    }
                }
                DecodeState::Iac => match byte {
                    IAC => {
                        output.data.push(IAC);
                        self.state = DecodeState::Data;
                    }
                    WILL | WONT | DO | DONT => self.state = DecodeState::Command(byte),
                    SB => {
                        self.subnegotiation.clear();
                        self.state = DecodeState::Subnegotiation;
                    }
                    _ => self.state = DecodeState::Data,
                },
                DecodeState::Command(command) => {
                    self.negotiate(command, byte, options, &mut output.responses);
                    self.state = DecodeState::Data;
                }
                DecodeState::Subnegotiation => {
                    if byte == IAC {
                        self.state = DecodeState::SubnegotiationIac;
                    } else {
                        self.push_subnegotiation(byte)?;
                    }
                }
                DecodeState::SubnegotiationIac => match byte {
                    SE => {
                        if self.subnegotiation == [TERMINAL_TYPE, TERMINAL_TYPE_SEND]
                            && self.local_options.contains(&TERMINAL_TYPE)
                        {
                            output.responses.push(terminal_type_response(options));
                        }
                        self.state = DecodeState::Data;
                        self.subnegotiation.clear();
                    }
                    IAC => {
                        self.push_subnegotiation(IAC)?;
                        self.state = DecodeState::Subnegotiation;
                    }
                    _ => {
                        self.state = DecodeState::Data;
                    }
                },
            }
        }

        Ok(output)
    }

    fn push_subnegotiation(&mut self, byte: u8) -> Result<(), TelnetError> {
        if self.subnegotiation.len() >= MAX_SUBNEGOTIATION_BYTES {
            return Err(TelnetError::Protocol(
                "subnegotiation frame exceeds 4096 bytes".into(),
            ));
        }
        self.subnegotiation.push(byte);
        Ok(())
    }

    fn negotiate(
        &mut self,
        command: u8,
        option: u8,
        settings: &TelnetOptions,
        responses: &mut Vec<Vec<u8>>,
    ) {
        match command {
            WILL => {
                if accepts_remote_option(option) {
                    if self.remote_options.insert(option) {
                        responses.push(vec![IAC, DO, option]);
                    }
                } else {
                    responses.push(vec![IAC, DONT, option]);
                }
            }
            WONT if self.remote_options.remove(&option) => {
                responses.push(vec![IAC, DONT, option]);
            }
            DO => {
                if supports_local_option(option) {
                    if self.local_options.insert(option) {
                        responses.push(vec![IAC, WILL, option]);
                        if option == NAWS {
                            responses.push(naws_response(settings));
                        }
                    }
                } else {
                    responses.push(vec![IAC, WONT, option]);
                }
            }
            DONT if self.local_options.remove(&option) => {
                responses.push(vec![IAC, WONT, option]);
            }
            _ => {}
        }
    }
}

fn accepts_remote_option(option: u8) -> bool {
    matches!(option, ECHO | SUPPRESS_GO_AHEAD)
}

fn supports_local_option(option: u8) -> bool {
    matches!(option, SUPPRESS_GO_AHEAD | TERMINAL_TYPE | NAWS)
}

fn terminal_type_response(options: &TelnetOptions) -> Vec<u8> {
    let mut response = vec![IAC, SB, TERMINAL_TYPE, TERMINAL_TYPE_IS];
    response.extend_from_slice(options.terminal.as_bytes());
    response.extend_from_slice(&[IAC, SE]);
    response
}

fn naws_response(options: &TelnetOptions) -> Vec<u8> {
    let mut response = vec![IAC, SB, NAWS];
    for byte in options
        .columns
        .to_be_bytes()
        .into_iter()
        .chain(options.rows.to_be_bytes())
    {
        response.push(byte);
        if byte == IAC {
            response.push(IAC);
        }
    }
    response.extend_from_slice(&[IAC, SE]);
    response
}

/// A connected, plaintext Telnet stream.
pub struct TelnetConnection {
    options: TelnetOptions,
    reader: OwnedReadHalf,
    writer: Arc<AsyncMutex<OwnedWriteHalf>>,
    codec: TelnetCodec,
    pending: VecDeque<u8>,
    responses: VecDeque<(Vec<u8>, usize)>,
    text_decoder: Utf8OutputDecoder,
    lifecycle: Mutex<ConnectionLifecycle>,
}

impl std::fmt::Debug for TelnetConnection {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("TelnetConnection")
            .field("host", &self.options.host)
            .field("port", &self.options.port)
            .field("encoding", &self.options.encoding)
            .field("state", &self.state())
            .finish()
    }
}

impl TelnetConnection {
    fn lock_lifecycle(&self) -> MutexGuard<'_, ConnectionLifecycle> {
        // Lifecycle stores only state and revision, so poison leaves a usable value.
        self.lifecycle
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub async fn connect(options: TelnetOptions) -> Result<Self, TelnetError> {
        options.validate()?;
        let stream = tokio::time::timeout(
            options.connect_timeout,
            TcpStream::connect((options.host.as_str(), options.port)),
        )
        .await
        .map_err(|_| TelnetError::Timeout)?
        .map_err(map_connect_error)?;
        set_up(&stream).map_err(|error| io_error("connection setup", error))?;

        let (reader, writer) = stream.into_split();
        let mut lifecycle = ConnectionLifecycle::new();
        lifecycle
            .apply(ConnectionEvent::BeginConnect)
            .expect("Telnet must begin in Created");
        lifecycle
            .apply(ConnectionEvent::BeginAuthentication)
            .expect("Telnet negotiation follows connect");
        lifecycle
            .apply(ConnectionEvent::AuthenticationSucceeded)
            .expect("Telnet negotiation completes the connection setup");

        let connection = Self {
            options,
            reader,
            writer: Arc::new(AsyncMutex::new(writer)),
            codec: TelnetCodec::default(),
            pending: VecDeque::new(),
            responses: VecDeque::new(),
            text_decoder: Utf8OutputDecoder::default(),
            lifecycle: Mutex::new(lifecycle),
        };
        connection.send_initial_capabilities().await?;
        Ok(connection)
    }

    pub async fn connect_with_retries(
        options: TelnetOptions,
        policy: TelnetReconnectPolicy,
    ) -> Result<Self, TelnetError> {
        if policy.max_attempts == 0 || policy.initial_backoff.is_zero() {
            return Err(TelnetError::InvalidOptions);
        }
        let mut last_error = None;
        for attempt in 0..policy.max_attempts {
            match Self::connect(options.clone()).await {
                Ok(connection) => return Ok(connection),
                Err(error) => last_error = Some(error),
            }
            if attempt + 1 < policy.max_attempts {
                let multiplier = 1_u32 << attempt.min(7);
                tokio::time::sleep(policy.initial_backoff.saturating_mul(multiplier)).await;
            }
        }
        Err(last_error.unwrap_or(TelnetError::Cancelled))
    }

    pub fn state(&self) -> ConnectionState {
        self.lock_lifecycle().state()
    }

    /// Records a transport loss without closing the reusable session object.
    /// The native manager can then wait for an explicit reconnect command.
    pub fn mark_connection_lost(&self) -> Result<(), TelnetError> {
        let mut lifecycle = self.lock_lifecycle();
        if lifecycle.state() == ConnectionState::Connected {
            lifecycle
                .apply(ConnectionEvent::ConnectionLost)
                .map_err(|error| TelnetError::Protocol(error.to_string()))?;
        }
        Ok(())
    }

    fn mark_failed(&self) {
        let mut lifecycle = self.lock_lifecycle();
        if matches!(
            lifecycle.state(),
            ConnectionState::Connecting
                | ConnectionState::Authenticating
                | ConnectionState::Reconnecting
        ) {
            let _ = lifecycle.apply(ConnectionEvent::Fail);
        }
    }

    pub fn encoding(&self) -> TelnetEncoding {
        self.options.encoding
    }

    pub async fn read(&mut self, destination: &mut [u8]) -> Result<usize, TelnetError> {
        if destination.is_empty() {
            return Ok(0);
        }
        if self.state() != ConnectionState::Connected {
            return if self.state() == ConnectionState::Reconnecting {
                Ok(0)
            } else {
                Err(TelnetError::Closed)
            };
        }

        loop {
            self.flush_responses().await?;
            if !self.pending.is_empty() {
                return Ok(pop_pending(&mut self.pending, destination));
            }

            let mut raw = vec![0_u8; MAX_READ_BYTES];
            let read = self
                .reader
                .read(&mut raw)
                .await
                .map_err(|error| io_error("read", error))?;
            if read == 0 {
                self.mark_connection_lost()?;
                return Ok(0);
            }
            let decoded = self.codec.feed(&raw[..read], &self.options)?;
            self.pending.extend(decoded.data);
            self.responses
                .extend(decoded.responses.into_iter().map(|response| (response, 0)));
        }
    }

    async fn flush_responses(&mut self) -> Result<(), TelnetError> {
        if self.responses.is_empty() {
            return Ok(());
        }
        tokio::time::timeout(self.options.operation_timeout, async {
            let mut writer = self.writer.lock().await;
            while let Some((response, written)) = self.responses.front_mut() {
                // A cancelled single write leaves this offset ready for the next read.
                let count = writer
                    .write(&response[*written..])
                    .await
                    .map_err(|error| io_error("write", error))?;
                if count == 0 {
                    return Err(io_error("write", io::ErrorKind::WriteZero.into()));
                }
                *written += count;
                if *written == response.len() {
                    self.responses.pop_front();
                }
            }
            Ok(())
        })
        .await
        .map_err(|_| TelnetError::Timeout)?
    }

    pub async fn read_text(&mut self, destination: &mut String) -> Result<usize, TelnetError> {
        let mut bytes = vec![0_u8; MAX_READ_BYTES.min(8192)];
        let read = self.read(&mut bytes).await?;
        if self.options.encoding == TelnetEncoding::Utf8 {
            let text = if read == 0 {
                self.text_decoder.finish()
            } else {
                self.text_decoder.push(&bytes[..read])
            };
            destination.push_str(&text);
        } else if read > 0 {
            destination.push_str(&self.options.encoding.decode(&bytes[..read]));
        }
        Ok(read)
    }

    pub async fn write(&self, bytes: &[u8]) -> Result<usize, TelnetError> {
        if self.state() != ConnectionState::Connected {
            return Err(TelnetError::Closed);
        }
        let mut escaped = Vec::with_capacity(bytes.len());
        for &byte in bytes {
            escaped.push(byte);
            if byte == IAC {
                escaped.push(IAC);
            }
        }
        self.write_control(escaped).await?;
        Ok(bytes.len())
    }

    pub async fn write_text(&self, text: &str) -> Result<usize, TelnetError> {
        let bytes = self.options.encoding.encode(text);
        self.write(&bytes).await
    }

    pub async fn resize(&mut self, columns: u16, rows: u16) -> Result<(), TelnetError> {
        if columns == 0 || rows == 0 {
            return Err(TelnetError::InvalidOptions);
        }
        self.options.columns = columns;
        self.options.rows = rows;
        if self.codec.local_options.contains(&NAWS) {
            self.write_control(naws_response(&self.options)).await?;
        }
        Ok(())
    }

    pub async fn reconnect(&mut self) -> Result<(), TelnetError> {
        if self.state() == ConnectionState::Connected {
            self.lock_lifecycle()
                .apply(ConnectionEvent::ConnectionLost)
                .map_err(|error| TelnetError::Protocol(error.to_string()))?;
        }
        self.lock_lifecycle()
            .apply(ConnectionEvent::BeginReconnect)
            .map_err(|error| TelnetError::Protocol(error.to_string()))?;

        let result = tokio::time::timeout(
            self.options.connect_timeout,
            TcpStream::connect((self.options.host.as_str(), self.options.port)),
        )
        .await
        .map_err(|_| TelnetError::Timeout)
        .and_then(|result| result.map_err(map_connect_error));
        let stream = match result {
            Ok(stream) => stream,
            Err(error) => {
                let _ = self.lock_lifecycle().apply(ConnectionEvent::Fail);
                return Err(error);
            }
        };
        if let Err(error) = set_up(&stream) {
            self.mark_failed();
            return Err(io_error("connection setup", error));
        }
        let (reader, writer) = stream.into_split();
        self.reader = reader;
        self.writer = Arc::new(AsyncMutex::new(writer));
        self.codec = TelnetCodec::default();
        self.pending.clear();
        self.responses.clear();
        self.text_decoder = Utf8OutputDecoder::default();
        self.lock_lifecycle()
            .apply(ConnectionEvent::BeginAuthentication)
            .map_err(|error| TelnetError::Protocol(error.to_string()))?;
        self.lock_lifecycle()
            .apply(ConnectionEvent::AuthenticationSucceeded)
            .map_err(|error| TelnetError::Protocol(error.to_string()))?;
        match self.send_initial_capabilities().await {
            Ok(()) => Ok(()),
            Err(error) => {
                self.mark_failed();
                Err(error)
            }
        }
    }

    pub async fn cancel(&mut self) -> Result<(), TelnetError> {
        if matches!(
            self.state(),
            ConnectionState::Connected
                | ConnectionState::Reconnecting
                | ConnectionState::Connecting
                | ConnectionState::Authenticating
        ) {
            self.lock_lifecycle()
                .apply(ConnectionEvent::Cancel)
                .map_err(|error| TelnetError::Protocol(error.to_string()))?;
        }
        self.shutdown_writer().await
    }

    pub async fn close(&mut self) -> Result<(), TelnetError> {
        if matches!(
            self.state(),
            ConnectionState::Connected
                | ConnectionState::Reconnecting
                | ConnectionState::Connecting
                | ConnectionState::Authenticating
                | ConnectionState::Failed
        ) {
            self.lock_lifecycle()
                .apply(ConnectionEvent::DisconnectRequested)
                .map_err(|error| TelnetError::Protocol(error.to_string()))?;
        }
        let result = self.shutdown_writer().await;
        if self.state() == ConnectionState::Disconnecting {
            self.lock_lifecycle()
                .apply(ConnectionEvent::Disconnected)
                .map_err(|error| TelnetError::Protocol(error.to_string()))?;
        }
        result
    }

    async fn send_initial_capabilities(&self) -> Result<(), TelnetError> {
        self.write_control(vec![
            IAC,
            WILL,
            SUPPRESS_GO_AHEAD,
            IAC,
            WILL,
            TERMINAL_TYPE,
            IAC,
            WILL,
            NAWS,
        ])
        .await
    }

    async fn write_control(&self, bytes: Vec<u8>) -> Result<(), TelnetError> {
        tokio::time::timeout(self.options.operation_timeout, async {
            let mut writer = self.writer.lock().await;
            writer
                .write_all(&bytes)
                .await
                .map_err(|error| io_error("write", error))
        })
        .await
        .map_err(|_| TelnetError::Timeout)?
    }

    async fn shutdown_writer(&self) -> Result<(), TelnetError> {
        tokio::time::timeout(self.options.operation_timeout, async {
            let mut writer = self.writer.lock().await;
            writer
                .shutdown()
                .await
                .map_err(|error| io_error("close", error))
        })
        .await
        .map_err(|_| TelnetError::Timeout)?
    }
}

fn pop_pending(pending: &mut VecDeque<u8>, destination: &mut [u8]) -> usize {
    let count = pending.len().min(destination.len());
    for byte in &mut destination[..count] {
        *byte = pending
            .pop_front()
            .expect("count is bounded by the pending buffer length");
    }
    count
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::AsyncReadExt;
    use tokio::net::TcpListener;

    #[test]
    fn naws_escapes_iac_in_window_dimensions() {
        let mut options = TelnetOptions::new("fixture", 23);
        options.columns = 255;
        options.rows = 65535;
        assert_eq!(
            naws_response(&options),
            vec![IAC, SB, NAWS, 0, IAC, IAC, IAC, IAC, IAC, IAC, IAC, SE]
        );
    }

    #[test]
    fn codec_filters_iac_and_answers_supported_options() {
        let options = TelnetOptions::new("fixture", 23);
        let mut codec = TelnetCodec::default();
        let output = codec
            .feed(&[IAC, DO, TERMINAL_TYPE, b'o', IAC, IAC, b'k'], &options)
            .unwrap();

        assert_eq!(output.data, b"o\xffk");
        assert!(
            output
                .responses
                .iter()
                .any(|response| response.starts_with(&[IAC, WILL, TERMINAL_TYPE]))
        );
        assert_eq!(output.responses, vec![vec![IAC, WILL, TERMINAL_TYPE]]);

        let output = codec
            .feed(
                &[IAC, SB, TERMINAL_TYPE, TERMINAL_TYPE_SEND, IAC, SE],
                &options,
            )
            .unwrap();
        assert_eq!(output.responses, vec![terminal_type_response(&options)]);
    }

    #[test]
    fn a_carriage_return_loses_its_filler_wherever_the_input_is_cut() {
        let sent = b"rz\r\0**\r\n\0a\r\0\0b\r";
        for cut in 0..sent.len() {
            let mut codec = TelnetCodec::default();
            let options = TelnetOptions::new("127.0.0.1", 23);
            let mut data = codec.feed(&sent[..cut], &options).unwrap().data;
            data.extend(codec.feed(&sent[cut..], &options).unwrap().data);
            assert_eq!(data, b"rz\r**\r\n\0a\r\0b\r");
        }
    }

    #[test]
    fn codec_does_not_acknowledge_already_disabled_options() {
        let options = TelnetOptions::default();
        let mut codec = TelnetCodec::default();
        let disabled = [IAC, WONT, ECHO, IAC, DONT, NAWS];
        assert!(
            codec
                .feed(&disabled, &options)
                .unwrap()
                .responses
                .is_empty()
        );

        codec
            .feed(&[IAC, WILL, ECHO, IAC, DO, NAWS], &options)
            .unwrap();
        assert_eq!(
            codec.feed(&disabled, &options).unwrap().responses,
            vec![vec![IAC, DONT, ECHO], vec![IAC, WONT, NAWS]]
        );
        assert!(
            codec
                .feed(&disabled, &options)
                .unwrap()
                .responses
                .is_empty()
        );
    }

    #[test]
    fn codec_preserves_partial_control_frames_and_bounds_subnegotiation() {
        let options = TelnetOptions::default();
        let mut codec = TelnetCodec::default();
        assert!(codec.feed(&[IAC, DO], &options).unwrap().data.is_empty());
        let output = codec.feed(&[TERMINAL_TYPE, b'x'], &options).unwrap();
        assert_eq!(output.data, b"x");

        let oversized = vec![b'x'; MAX_SUBNEGOTIATION_BYTES + 1];
        let mut frame = vec![IAC, SB, TERMINAL_TYPE];
        frame.extend_from_slice(&oversized);
        assert!(matches!(
            codec.feed(&frame, &options),
            Err(TelnetError::Protocol(_))
        ));
    }

    #[test]
    fn options_reject_control_characters_and_invalid_dimensions() {
        let mut options = TelnetOptions::new("fixture", 23);
        options.host = "bad\nhost".into();
        assert!(matches!(
            options.validate(),
            Err(TelnetError::InvalidOptions)
        ));
        options.host = " fixture ".into();
        assert!(matches!(
            options.validate(),
            Err(TelnetError::InvalidOptions)
        ));
        options.host = "h".repeat(MAX_HOST_BYTES + 1);
        assert!(matches!(
            options.validate(),
            Err(TelnetError::InvalidOptions)
        ));
        options.host = "fixture".into();
        options.terminal = "xterm\n".into();
        assert!(matches!(
            options.validate(),
            Err(TelnetError::InvalidOptions)
        ));
        options.terminal = "xterm".into();
        options.columns = 0;
        assert!(matches!(
            options.validate(),
            Err(TelnetError::InvalidOptions)
        ));
    }

    #[test]
    fn connect_errors_are_typed_without_raw_host_details() {
        assert!(matches!(
            map_connect_error(io::Error::from(io::ErrorKind::ConnectionRefused)),
            TelnetError::ConnectionRefused
        ));
        assert_eq!(
            map_connect_error(io::Error::other("private-host-detail")).to_string(),
            "Telnet network connection failed"
        );
        assert!(
            !map_connect_error(io::Error::other("private-host-detail"))
                .to_string()
                .contains("private-host-detail")
        );
    }

    #[test]
    fn io_errors_are_operation_scoped_without_raw_system_details() {
        let error = io_error("read", io::Error::other("private-device-or-socket-detail"));
        assert_eq!(error.to_string(), "Telnet read failed");
        assert!(
            !error
                .to_string()
                .contains("private-device-or-socket-detail")
        );
    }

    #[test]
    fn poisoned_lifecycle_lock_keeps_state_and_close_available() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
            let address = listener.local_addr().unwrap();
            let server = tokio::spawn(async move {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut capabilities = [0_u8; 9];
                socket.read_exact(&mut capabilities).await.unwrap();
                let mut byte = [0_u8; 1];
                let _ = socket.read(&mut byte).await;
            });
            let mut connection = TelnetConnection::connect(TelnetOptions::new(
                address.ip().to_string(),
                address.port(),
            ))
            .await
            .unwrap();

            let poison = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                let _lifecycle = connection.lifecycle.lock().unwrap();
                std::panic::resume_unwind(Box::new("poison lifecycle lock"));
            }));
            assert!(poison.is_err());
            assert_eq!(connection.state(), ConnectionState::Connected);

            connection.close().await.unwrap();
            assert_eq!(connection.state(), ConnectionState::Disconnected);
            server.await.unwrap();
        });
    }

    #[test]
    fn local_fixture_negotiates_terminal_and_round_trips_plaintext() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
            let address = listener.local_addr().unwrap();
            let server = tokio::spawn(async move {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut initial = [0_u8; 64];
                let initial_len = socket.read(&mut initial).await.unwrap();
                assert!(
                    initial[..initial_len]
                        .windows(3)
                        .any(|window| { window == [IAC, WILL, TERMINAL_TYPE] })
                );
                socket
                    .write_all(&[
                        IAC,
                        DO,
                        TERMINAL_TYPE,
                        IAC,
                        SB,
                        TERMINAL_TYPE,
                        TERMINAL_TYPE_SEND,
                        IAC,
                        SE,
                        IAC,
                        DO,
                        NAWS,
                        b'w',
                        b'e',
                        b'l',
                        b'c',
                        b'o',
                        b'm',
                        b'e',
                        b' ',
                        IAC,
                        IAC,
                        b'!',
                    ])
                    .await
                    .unwrap();

                let mut negotiation = Vec::new();
                while !(negotiation
                    .windows(3)
                    .any(|window| window == [IAC, WILL, TERMINAL_TYPE])
                    && negotiation
                        .windows(4)
                        .any(|window| window == [IAC, SB, TERMINAL_TYPE, TERMINAL_TYPE_IS]))
                {
                    let mut chunk = [0_u8; 256];
                    let chunk_len = socket.read(&mut chunk).await.unwrap();
                    assert!(chunk_len > 0);
                    negotiation.extend_from_slice(&chunk[..chunk_len]);
                }

                socket.write_all(b"ready\n").await.unwrap();
                let mut input = Vec::new();
                while !input.windows(6).any(|window| window == b"ping\r\n") {
                    let mut chunk = [0_u8; 32];
                    let chunk_len = socket.read(&mut chunk).await.unwrap();
                    assert!(chunk_len > 0);
                    input.extend_from_slice(&chunk[..chunk_len]);
                }
                socket.write_all(b"pong\n").await.unwrap();
            });

            let mut options = TelnetOptions::new(address.ip().to_string(), address.port());
            options.terminal = "mobarust-test".into();
            let mut connection = TelnetConnection::connect(options).await.unwrap();

            let mut received = Vec::new();
            while !received.ends_with(b"ready\n") {
                let mut chunk = [0_u8; 64];
                let chunk_len = connection.read(&mut chunk).await.unwrap();
                assert!(chunk_len > 0);
                received.extend_from_slice(&chunk[..chunk_len]);
            }
            assert_eq!(received, b"welcome \xff!ready\n");
            assert_eq!(connection.write(b"ping\r\n").await.unwrap(), 6);

            let mut response = String::new();
            connection.read_text(&mut response).await.unwrap();
            assert_eq!(response, "pong\n");
            server.await.unwrap();
            connection.close().await.unwrap();
            assert_eq!(connection.state(), ConnectionState::Disconnected);
        });
    }

    #[test]
    fn a_data_mark_sent_as_urgent_data_is_no_output() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
            let port = listener.local_addr().unwrap().port();
            let mut connection = TelnetConnection::connect(TelnetOptions::new("127.0.0.1", port))
                .await
                .unwrap();
            let (mut server, _) = listener.accept().await.unwrap();
            let _ = server.read(&mut [0; 64]).await.unwrap();
            server.write_all(b"before ").await.unwrap();
            socket2::SockRef::from(&server)
                .send_out_of_band(&[IAC])
                .unwrap();
            const DATA_MARK: u8 = 242;
            server.write_all(&[DATA_MARK]).await.unwrap();
            server.write_all(b"after").await.unwrap();
            drop(server);

            let mut output = Vec::new();
            let mut buffer = [0; 64];
            while let Ok(read @ 1..) = connection.read(&mut buffer).await {
                output.extend_from_slice(&buffer[..read]);
            }
            assert_eq!(output, b"before after");
        });
    }

    #[test]
    fn read_text_preserves_split_utf8_and_flushes_incomplete_eof() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
            let address = listener.local_addr().unwrap();
            let (continue_tx, continue_rx) = tokio::sync::oneshot::channel();
            let server = tokio::spawn(async move {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut capabilities = [0_u8; 9];
                socket.read_exact(&mut capabilities).await.unwrap();
                socket.write_all(b"left \xf0\x9f").await.unwrap();
                continue_rx.await.unwrap();
                socket.write_all(b"\x8c\x8d right \xe2").await.unwrap();
            });

            let options = TelnetOptions::new(address.ip().to_string(), address.port());
            let mut connection = TelnetConnection::connect(options).await.unwrap();
            let mut text = String::new();
            assert_eq!(connection.read_text(&mut text).await.unwrap(), 7);
            assert_eq!(text, "left ");
            continue_tx.send(()).unwrap();
            while connection.read_text(&mut text).await.unwrap() > 0 {}
            assert_eq!(text, "left 🌍 right �");
            server.await.unwrap();
        });
    }

    #[test]
    fn cancelled_negotiation_write_preserves_data_and_response() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
            let address = listener.local_addr().unwrap();
            let options = TelnetOptions::new(address.ip().to_string(), address.port());
            let expected_naws = naws_response(&options);
            let (send_tx, send_rx) = tokio::sync::oneshot::channel();
            let (sent_tx, sent_rx) = tokio::sync::oneshot::channel();
            let server = tokio::spawn(async move {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut capabilities = [0_u8; 9];
                socket.read_exact(&mut capabilities).await.unwrap();
                send_rx.await.unwrap();
                socket
                    .write_all(&[IAC, DO, NAWS, b'p', b'a', b'y', b'l', b'o', b'a', b'd'])
                    .await
                    .unwrap();
                sent_tx.send(()).unwrap();
                let mut response = [0_u8; 12];
                socket.read_exact(&mut response).await.unwrap();
                assert_eq!(&response[..3], &[IAC, WILL, NAWS]);
                assert_eq!(&response[3..], expected_naws);
            });

            let mut connection = TelnetConnection::connect(options).await.unwrap();
            let writer = Arc::clone(&connection.writer);
            let lock = writer.lock().await;
            send_tx.send(()).unwrap();
            sent_rx.await.unwrap();
            let mut output = [0_u8; 32];
            assert!(
                tokio::time::timeout(Duration::from_millis(300), connection.read(&mut output))
                    .await
                    .is_err()
            );
            assert_eq!(
                connection.pending.iter().copied().collect::<Vec<_>>(),
                b"payload"
            );
            assert_eq!(connection.responses.len(), 2);
            drop(lock);
            let read = connection.read(&mut output).await.unwrap();
            assert_eq!(&output[..read], b"payload");
            server.await.unwrap();
        });
    }

    #[test]
    fn close_and_cancel_are_explicit_lifecycle_operations() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
            let address = listener.local_addr().unwrap();
            let server = tokio::spawn(async move {
                let (_socket, _) = listener.accept().await.unwrap();
                tokio::time::sleep(Duration::from_secs(1)).await;
            });
            let options = TelnetOptions::new(address.ip().to_string(), address.port());
            let mut connection = TelnetConnection::connect(options).await.unwrap();
            connection.cancel().await.unwrap();
            assert_eq!(connection.state(), ConnectionState::Cancelled);
            server.abort();
        });
    }

    #[test]
    fn reconnect_after_peer_disconnect_preserves_the_session_options() {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
            let address = listener.local_addr().unwrap();
            let server = tokio::spawn(async move {
                let (mut first, _) = listener.accept().await.unwrap();
                let mut initial = [0_u8; 256];
                let initial_len =
                    tokio::time::timeout(Duration::from_secs(1), first.read(&mut initial))
                        .await
                        .unwrap()
                        .unwrap();
                assert!(
                    initial[..initial_len]
                        .windows(3)
                        .any(|window| window == [IAC, WILL, TERMINAL_TYPE])
                );
                drop(first);

                let (mut second, _) = listener.accept().await.unwrap();
                let mut reconnect_initial = [0_u8; 256];
                let reconnect_len = tokio::time::timeout(
                    Duration::from_secs(1),
                    second.read(&mut reconnect_initial),
                )
                .await
                .unwrap()
                .unwrap();
                assert!(
                    reconnect_initial[..reconnect_len]
                        .windows(3)
                        .any(|window| window == [IAC, WILL, TERMINAL_TYPE])
                );
                second.write_all(b"restored\n").await.unwrap();
            });

            let mut options = TelnetOptions::new(address.ip().to_string(), address.port());
            options.terminal = "mobarust-reconnect-test".into();
            options.columns = 144;
            options.rows = 44;
            let mut connection = TelnetConnection::connect(options.clone()).await.unwrap();

            let mut buffer = [0_u8; 64];
            assert_eq!(connection.read(&mut buffer).await.unwrap(), 0);
            assert_eq!(connection.state(), ConnectionState::Reconnecting);
            connection.reconnect().await.unwrap();
            assert_eq!(connection.state(), ConnectionState::Connected);

            let bytes = connection.read(&mut buffer).await.unwrap();
            assert_eq!(&buffer[..bytes], b"restored\n");
            assert_eq!(connection.options, options);
            connection.close().await.unwrap();
            server.await.unwrap();
        });
    }
}
