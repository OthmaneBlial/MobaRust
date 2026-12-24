//! Rust-owned serial terminal transport.
//!
//! Opening a serial device is an explicit native operation. The crate never
//! enumerates devices implicitly and its tests do not open `/dev`, USB serial
//! adapters, or any other real hardware.

use std::io;
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use mobarust_core::{ConnectionEvent, ConnectionLifecycle, ConnectionState};
use serde::{Deserialize, Serialize};
use thiserror::Error;
use tokio::task::JoinHandle;

const MAX_READ_BYTES: usize = 64 * 1024;
/// One blocked driver call holds at most this much, also at a very low speed.
const WRITE_PIECE_BYTES: usize = 64;
/// A device that takes nothing for this long will not go on by itself.
const WRITE_STALL: Duration = Duration::from_secs(10);
/// Consoles want between a quarter and half a second.
const BREAK_LENGTH: Duration = Duration::from_millis(350);
const BREAK_FAILED: SerialError = SerialError::Io { operation: "BREAK" };
const MAX_DEVICE_PATH_BYTES: usize = 4096;

#[derive(Debug, Error)]
pub enum SerialError {
    #[error("serial device and baud rate are required")]
    InvalidOptions,
    #[error(
        "There is no such serial device. Check the cable, then press Refresh to see the devices of this computer."
    )]
    DeviceNotFound,
    #[error("Another program uses this serial device. Close it there, then connect again.")]
    Busy,
    #[error(
        "You may not use this serial device. On Linux, add your user to the group that owns it, often dialout or uucp, and sign in again."
    )]
    PermissionDenied,
    #[error(
        "The serial device could not be opened. It may not support this speed or these settings."
    )]
    OpenFailed,
    #[error("The serial device is gone. Plug it in again, then reconnect.")]
    DeviceDisconnected { operation: &'static str },
    #[error("serial I/O failed during {operation}")]
    Io { operation: &'static str },
    #[error("serial operation timed out")]
    Timeout,
    #[error("serial connection is closed")]
    Closed,
    #[error("serial connection was cancelled")]
    Cancelled,
    #[error("serial devices could not be enumerated")]
    Enumeration,
    #[error("serial lifecycle error")]
    Lifecycle,
    #[error("serial worker failed")]
    Worker,
}

impl SerialError {
    fn is_device_loss(&self) -> bool {
        matches!(self, Self::DeviceDisconnected { .. })
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SerialDataBits {
    Five,
    Six,
    Seven,
    #[default]
    Eight,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SerialStopBits {
    #[default]
    One,
    Two,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SerialParity {
    #[default]
    None,
    Odd,
    Even,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SerialFlowControl {
    #[default]
    None,
    Software,
    Hardware,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum LineEnding {
    None,
    #[default]
    CrLf,
    Cr,
    Lf,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SerialDeviceInfo {
    pub device: String,
    pub kind: String,
}

/// Enumerates port metadata without opening a device. Callers should invoke
/// this explicitly from a user-visible refresh action; the transport never
/// performs enumeration implicitly.
pub fn enumerate_devices() -> Result<Vec<SerialDeviceInfo>, SerialError> {
    serialport::available_ports()
        .map(|ports| {
            ports
                .into_iter()
                .map(|port| SerialDeviceInfo {
                    device: port.port_name,
                    kind: match port.port_type {
                        serialport::SerialPortType::UsbPort(_) => "USB",
                        serialport::SerialPortType::PciPort => "PCI",
                        serialport::SerialPortType::BluetoothPort => "Bluetooth",
                        serialport::SerialPortType::Unknown => "Unknown",
                    }
                    .to_owned(),
                })
                .collect()
        })
        .map_err(|_| SerialError::Enumeration)
}

impl LineEnding {
    pub fn suffix(self) -> &'static [u8] {
        match self {
            Self::None => b"",
            Self::CrLf => b"\r\n",
            Self::Cr => b"\r",
            Self::Lf => b"\n",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SerialOptions {
    pub device: String,
    pub baud_rate: u32,
    #[serde(default)]
    pub data_bits: SerialDataBits,
    #[serde(default)]
    pub stop_bits: SerialStopBits,
    #[serde(default)]
    pub parity: SerialParity,
    #[serde(default)]
    pub flow_control: SerialFlowControl,
    #[serde(default)]
    pub line_ending: LineEnding,
    #[serde(default = "default_io_timeout")]
    pub io_timeout: Duration,
    #[serde(default = "default_open_timeout")]
    pub open_timeout: Duration,
}

impl SerialOptions {
    pub fn new(device: impl Into<String>, baud_rate: u32) -> Self {
        Self {
            device: device.into(),
            baud_rate,
            data_bits: SerialDataBits::default(),
            stop_bits: SerialStopBits::default(),
            parity: SerialParity::default(),
            flow_control: SerialFlowControl::default(),
            line_ending: LineEnding::default(),
            io_timeout: default_io_timeout(),
            open_timeout: default_open_timeout(),
        }
    }

    pub fn validate(&self) -> Result<(), SerialError> {
        if self.device.len() > MAX_DEVICE_PATH_BYTES
            || self.device.trim().is_empty()
            || self.device.contains('\0')
            || Path::new(&self.device)
                .to_str()
                .is_some_and(|path| path.chars().any(char::is_control))
            || self.baud_rate == 0
            || self.io_timeout.is_zero()
            || self.open_timeout.is_zero()
        {
            return Err(SerialError::InvalidOptions);
        }
        Ok(())
    }

    pub fn frame_text(&self, text: &str) -> Vec<u8> {
        let mut bytes = Vec::with_capacity(text.len() + self.line_ending.suffix().len());
        bytes.extend_from_slice(text.as_bytes());
        bytes.extend_from_slice(self.line_ending.suffix());
        bytes
    }

    /// The terminal sends a return for Enter and between pasted lines. The device
    /// gets its own line ending for each. Everything else stays as it is.
    pub fn frame_terminal_input(&self, input: &[u8]) -> Vec<u8> {
        if matches!(input, b"\r" | b"\n") {
            return self.line_ending.suffix().to_vec();
        }
        if self.line_ending == LineEnding::None {
            return input.to_vec();
        }
        let mut framed = Vec::with_capacity(input.len());
        let mut bytes = input.iter().peekable();
        while let Some(&byte) = bytes.next() {
            if byte == b'\r' {
                bytes.next_if(|next| **next == b'\n');
                framed.extend_from_slice(self.line_ending.suffix());
            } else {
                framed.push(byte);
            }
        }
        framed
    }
}

impl Default for SerialOptions {
    fn default() -> Self {
        Self::new("", 115_200)
    }
}

fn default_io_timeout() -> Duration {
    Duration::from_millis(250)
}

fn default_open_timeout() -> Duration {
    Duration::from_secs(5)
}

type PortHandle = Arc<Mutex<Box<dyn serialport::SerialPort>>>;

/// Two handles on one device, so a key does not wait for a read to end.
#[derive(Clone)]
struct Port {
    reader: PortHandle,
    writer: PortHandle,
}

impl Port {
    fn new(port: Box<dyn serialport::SerialPort>) -> Result<Self, SerialError> {
        let writer = port.try_clone().map_err(map_open_error)?;
        Ok(Self {
            reader: Arc::new(Mutex::new(port)),
            writer: Arc::new(Mutex::new(writer)),
        })
    }
}

type PendingRead = JoinHandle<Result<Vec<u8>, SerialError>>;

/// A native serial connection. All blocking driver calls run outside the
/// async executor and are bounded by the driver's configured I/O timeout.
pub struct SerialConnection {
    options: SerialOptions,
    port: Mutex<Option<Port>>,
    /// Outlives the caller that waits for it: what it read would be lost when
    /// the session turns to a key the user typed.
    reading: tokio::sync::Mutex<Option<PendingRead>>,
    lifecycle: Mutex<ConnectionLifecycle>,
}

impl std::fmt::Debug for SerialConnection {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("SerialConnection")
            .field("device", &self.options.device)
            .field("baud_rate", &self.options.baud_rate)
            .field("state", &self.state())
            .finish()
    }
}

impl SerialConnection {
    fn lock_lifecycle(&self) -> MutexGuard<'_, ConnectionLifecycle> {
        // Lifecycle stores only state and revision, so poison leaves a usable value.
        self.lifecycle
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub async fn connect(options: SerialOptions) -> Result<Self, SerialError> {
        options.validate()?;
        let open_options = options.clone();
        let worker = tokio::task::spawn_blocking(move || open_port(&open_options));
        let port = tokio::time::timeout(options.open_timeout, worker)
            .await
            .map_err(|_| SerialError::Timeout)?
            .map_err(|_| SerialError::Worker)??;

        Self::from_open_port(options, port)
    }

    /// Adopt an already-open native serial port.
    ///
    /// This keeps the lifecycle and I/O path testable with a caller-owned
    /// pseudo-terminal pair without weakening the normal device-explicit
    /// [`Self::connect`] path.
    pub fn from_open_port(
        options: SerialOptions,
        port: Box<dyn serialport::SerialPort>,
    ) -> Result<Self, SerialError> {
        options.validate()?;
        let mut lifecycle = ConnectionLifecycle::new();
        lifecycle
            .apply(ConnectionEvent::BeginConnect)
            .map_err(|_| SerialError::Lifecycle)?;
        lifecycle
            .apply(ConnectionEvent::BeginAuthentication)
            .map_err(|_| SerialError::Lifecycle)?;
        lifecycle
            .apply(ConnectionEvent::AuthenticationSucceeded)
            .map_err(|_| SerialError::Lifecycle)?;

        Ok(Self {
            options,
            port: Mutex::new(Some(Port::new(port)?)),
            reading: tokio::sync::Mutex::default(),
            lifecycle: Mutex::new(lifecycle),
        })
    }

    pub fn state(&self) -> ConnectionState {
        self.lock_lifecycle().state()
    }

    pub fn options(&self) -> &SerialOptions {
        &self.options
    }

    /// Waits for output and returns at most `maximum` bytes, or none when the
    /// device is silent. A read given up by its caller goes on: the next call
    /// returns what it got.
    pub async fn read(&self, maximum: usize) -> Result<Vec<u8>, SerialError> {
        let mut reading = self.reading.lock().await;
        let reader = self.connected_port()?.reader;
        let operation = reading.get_or_insert_with(|| {
            let maximum = maximum.clamp(1, MAX_READ_BYTES);
            tokio::task::spawn_blocking(move || {
                let mut port = reader.lock().map_err(|_| SerialError::Worker)?;
                let mut buffer = vec![0_u8; maximum];
                match std::io::Read::read(&mut **port, &mut buffer) {
                    Ok(read) => {
                        buffer.truncate(read);
                        Ok(buffer)
                    }
                    Err(error) => classify_read_error(error),
                }
            })
        });
        let result = tokio::time::timeout(self.options.io_timeout.saturating_mul(2), operation)
            .await
            .map_err(|_| SerialError::Timeout)?;
        *reading = None;
        self.noting_loss(result.map_err(|_| SerialError::Worker)?)
    }

    /// Writes everything, however slow the line is. Only a device that takes
    /// nothing at all for ten seconds is an error.
    pub async fn write(&self, bytes: &[u8]) -> Result<usize, SerialError> {
        for piece in bytes.chunks(WRITE_PIECE_BYTES) {
            let writer = self.connected_port()?.writer;
            let piece = piece.to_vec();
            let operation = tokio::task::spawn_blocking(move || {
                let mut port = writer.lock().map_err(|_| SerialError::Worker)?;
                write_piece(&mut **port, &piece)
            });
            let result = tokio::time::timeout(WRITE_STALL.saturating_mul(2), operation)
                .await
                .map_err(|_| SerialError::Timeout)?
                .map_err(|_| SerialError::Worker)?;
            self.noting_loss(result)?;
        }
        Ok(bytes.len())
    }

    /// Holds the line down, which stops a booting device or wakes its console.
    pub async fn send_break(&self) -> Result<(), SerialError> {
        let writer = self.connected_port()?.writer;
        let result = tokio::task::spawn_blocking(move || {
            let port = writer.lock().map_err(|_| SerialError::Worker)?;
            port.set_break().map_err(|_| BREAK_FAILED)?;
            std::thread::sleep(BREAK_LENGTH);
            port.clear_break().map_err(|_| BREAK_FAILED)
        })
        .await
        .map_err(|_| SerialError::Worker)?;
        self.noting_loss(result)
    }

    fn connected_port(&self) -> Result<Port, SerialError> {
        if self.state() != ConnectionState::Connected {
            return Err(SerialError::Closed);
        }
        self.port
            .lock()
            .map_err(|_| SerialError::Worker)?
            .clone()
            .ok_or(SerialError::Closed)
    }

    fn noting_loss<T>(&self, result: Result<T, SerialError>) -> Result<T, SerialError> {
        if result.as_ref().is_err_and(SerialError::is_device_loss) {
            self.mark_lost();
        }
        result
    }

    pub async fn write_text(&self, text: &str) -> Result<usize, SerialError> {
        self.write(&self.options.frame_text(text)).await
    }

    pub async fn reconnect(&self) -> Result<(), SerialError> {
        self.lock_lifecycle()
            .apply(ConnectionEvent::BeginReconnect)
            .map_err(|_| SerialError::Lifecycle)?;
        self.release_port().await?;
        let options = self.options.clone();
        let open_options = options.clone();
        let worker = tokio::task::spawn_blocking(move || open_port(&open_options));
        let new_port = match tokio::time::timeout(options.open_timeout, worker).await {
            Err(_) => {
                self.mark_failed();
                return Err(SerialError::Timeout);
            }
            Ok(Err(_error)) => {
                self.mark_failed();
                return Err(SerialError::Worker);
            }
            Ok(Ok(Err(error))) => {
                self.mark_failed();
                return Err(error);
            }
            Ok(Ok(Ok(port))) => port,
        };
        *self.port.lock().map_err(|_| SerialError::Worker)? = Some(Port::new(new_port)?);
        let mut lifecycle = self.lock_lifecycle();
        lifecycle
            .apply(ConnectionEvent::BeginAuthentication)
            .map_err(|_| SerialError::Lifecycle)?;
        lifecycle
            .apply(ConnectionEvent::AuthenticationSucceeded)
            .map_err(|_| SerialError::Lifecycle)?;
        Ok(())
    }

    pub fn mark_lost(&self) {
        let _ = self.lock_lifecycle().apply(ConnectionEvent::ConnectionLost);
    }

    fn mark_failed(&self) {
        let _ = self.lock_lifecycle().apply(ConnectionEvent::Fail);
    }

    pub async fn cancel(&self) -> Result<(), SerialError> {
        self.end(ConnectionEvent::Cancel)?;
        self.release_port().await
    }

    fn end(&self, event: ConnectionEvent) -> Result<(), SerialError> {
        let mut lifecycle = self.lock_lifecycle();
        if matches!(
            lifecycle.state(),
            ConnectionState::Connected
                | ConnectionState::Reconnecting
                | ConnectionState::Connecting
                | ConnectionState::Authenticating
        ) {
            lifecycle.apply(event).map_err(|_| SerialError::Lifecycle)?;
        }
        Ok(())
    }

    pub async fn close(&self) -> Result<(), SerialError> {
        self.end(ConnectionEvent::DisconnectRequested)?;
        self.release_port().await?;
        let mut lifecycle = self.lock_lifecycle();
        if lifecycle.state() == ConnectionState::Disconnecting {
            lifecycle
                .apply(ConnectionEvent::Disconnected)
                .map_err(|_| SerialError::Lifecycle)?;
        }
        Ok(())
    }

    /// Closes the device. It can only be opened again once the last read ended.
    async fn release_port(&self) -> Result<(), SerialError> {
        self.port.lock().map_err(|_| SerialError::Worker)?.take();
        if let Some(reading) = self.reading.lock().await.take() {
            let _ = tokio::time::timeout(self.options.io_timeout.saturating_mul(2), reading).await;
        }
        Ok(())
    }
}

fn open_port(options: &SerialOptions) -> Result<Box<dyn serialport::SerialPort>, SerialError> {
    let builder = serialport::new(&options.device, options.baud_rate)
        .data_bits(options.data_bits.into())
        .stop_bits(options.stop_bits.into())
        .parity(options.parity.into())
        .flow_control(options.flow_control.into())
        .timeout(options.io_timeout);
    builder.open().map_err(|error| {
        // The library calls a port that another program holds a missing device. On
        // Windows it says so of both, there the list of devices tells them apart.
        let held = error.kind() == serialport::ErrorKind::NoDevice
            && (cfg!(unix)
                || serialport::available_ports().is_ok_and(|ports| {
                    ports
                        .iter()
                        .any(|port| port.port_name.eq_ignore_ascii_case(&options.device))
                }));
        if held {
            SerialError::Busy
        } else {
            map_open_error(error)
        }
    })
}

fn write_piece(port: &mut dyn serialport::SerialPort, piece: &[u8]) -> Result<(), SerialError> {
    let started = Instant::now();
    let mut written = 0;
    while written < piece.len() {
        match port.write(&piece[written..]) {
            Ok(0) => return Err(classify_io_error("write", io::ErrorKind::WriteZero.into())),
            Ok(count) => written += count,
            Err(error) if is_not_ready(&error) => {
                if started.elapsed() > WRITE_STALL {
                    return Err(SerialError::Timeout);
                }
            }
            Err(error) => return Err(classify_io_error("write", error)),
        }
    }
    Ok(())
}

fn is_not_ready(error: &io::Error) -> bool {
    matches!(
        error.kind(),
        io::ErrorKind::TimedOut | io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
    )
}

fn map_open_error(error: serialport::Error) -> SerialError {
    match error.kind() {
        serialport::ErrorKind::Io(io::ErrorKind::ResourceBusy) => SerialError::Busy,
        serialport::ErrorKind::NoDevice | serialport::ErrorKind::Io(io::ErrorKind::NotFound) => {
            SerialError::DeviceNotFound
        }
        serialport::ErrorKind::Io(io::ErrorKind::PermissionDenied) => SerialError::PermissionDenied,
        serialport::ErrorKind::InvalidInput => SerialError::InvalidOptions,
        serialport::ErrorKind::Unknown | serialport::ErrorKind::Io(_) => SerialError::OpenFailed,
    }
}

fn classify_io_error(operation: &'static str, error: io::Error) -> SerialError {
    // What the systems say when the cable of an open port is pulled.
    #[cfg(unix)]
    const GONE: [i32; 3] = [libc::EIO, libc::ENXIO, libc::ENODEV];
    // Access denied, bad command, not functioning, no such device, not connected.
    #[cfg(windows)]
    const GONE: [i32; 5] = [5, 22, 31, 433, 1167];
    if error
        .raw_os_error()
        .is_some_and(|code| GONE.contains(&code))
    {
        return SerialError::DeviceDisconnected { operation };
    }
    if matches!(
        error.kind(),
        io::ErrorKind::NotConnected
            | io::ErrorKind::UnexpectedEof
            | io::ErrorKind::BrokenPipe
            | io::ErrorKind::NotFound
    ) {
        SerialError::DeviceDisconnected { operation }
    } else {
        SerialError::Io { operation }
    }
}

fn classify_read_error(error: io::Error) -> Result<Vec<u8>, SerialError> {
    if is_not_ready(&error) {
        Ok(Vec::new())
    } else {
        Err(classify_io_error("read", error))
    }
}

impl From<SerialDataBits> for serialport::DataBits {
    fn from(value: SerialDataBits) -> Self {
        match value {
            SerialDataBits::Five => Self::Five,
            SerialDataBits::Six => Self::Six,
            SerialDataBits::Seven => Self::Seven,
            SerialDataBits::Eight => Self::Eight,
        }
    }
}

impl From<SerialStopBits> for serialport::StopBits {
    fn from(value: SerialStopBits) -> Self {
        match value {
            SerialStopBits::One => Self::One,
            SerialStopBits::Two => Self::Two,
        }
    }
}

impl From<SerialParity> for serialport::Parity {
    fn from(value: SerialParity) -> Self {
        match value {
            SerialParity::None => Self::None,
            SerialParity::Odd => Self::Odd,
            SerialParity::Even => Self::Even,
        }
    }
}

impl From<SerialFlowControl> for serialport::FlowControl {
    fn from(value: SerialFlowControl) -> Self {
        match value {
            SerialFlowControl::None => Self::None,
            SerialFlowControl::Software => Self::Software,
            SerialFlowControl::Hardware => Self::Hardware,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn options_cover_serial_parameters_without_opening_a_device() {
        let mut options = SerialOptions::new("/temporary/fixture-device", 115_200);
        options.data_bits = SerialDataBits::Seven;
        options.stop_bits = SerialStopBits::Two;
        options.parity = SerialParity::Even;
        options.flow_control = SerialFlowControl::Hardware;
        options.line_ending = LineEnding::Lf;
        assert!(options.validate().is_ok());
        assert_eq!(options.frame_text("status"), b"status\n");
        assert_eq!(options.frame_terminal_input(b"\r"), b"\n");
        assert_eq!(options.frame_terminal_input(b"status"), b"status");
        assert_eq!(options.frame_terminal_input(b"a\rb\r\nc"), b"a\nb\nc");
        options.line_ending = LineEnding::CrLf;
        assert_eq!(options.frame_terminal_input(b"a\rb\r\n"), b"a\r\nb\r\n");
        options.line_ending = LineEnding::None;
        assert_eq!(options.frame_terminal_input(b"a\rb"), b"a\rb");
    }

    #[test]
    fn invalid_device_options_are_rejected_before_any_open_attempt() {
        let mut options = SerialOptions::new("/temporary/fixture-device", 115_200);
        options.device = "bad\npath".into();
        assert!(matches!(
            options.validate(),
            Err(SerialError::InvalidOptions)
        ));
        options.device = "/temporary/fixture-device".into();
        options.baud_rate = 0;
        assert!(matches!(
            options.validate(),
            Err(SerialError::InvalidOptions)
        ));
    }

    #[test]
    fn oversized_device_path_is_rejected_during_validation() {
        let options = SerialOptions::new("d".repeat(MAX_DEVICE_PATH_BYTES + 1), 115_200);
        assert!(matches!(
            options.validate(),
            Err(SerialError::InvalidOptions)
        ));
    }

    #[test]
    fn device_loss_is_a_distinct_recoverable_error() {
        let error = classify_io_error("read", io::Error::from(io::ErrorKind::NotConnected));
        assert!(matches!(
            error,
            SerialError::DeviceDisconnected {
                operation: "read",
                ..
            }
        ));
    }

    #[test]
    fn read_timeouts_are_idle_reads_not_session_failures() {
        for kind in [io::ErrorKind::TimedOut, io::ErrorKind::WouldBlock] {
            assert!(
                classify_read_error(io::Error::from(kind))
                    .unwrap()
                    .is_empty()
            );
        }
    }

    #[test]
    fn open_errors_are_typed_without_device_path_or_driver_text() {
        let missing = map_open_error(serialport::Error::new(
            serialport::ErrorKind::NoDevice,
            "/private/device/path disappeared",
        ));
        assert!(matches!(missing, SerialError::DeviceNotFound));
        assert!(!missing.to_string().contains("/private/device/path"));

        let denied = map_open_error(serialport::Error::new(
            serialport::ErrorKind::Io(io::ErrorKind::PermissionDenied),
            "permission details",
        ));
        assert!(matches!(denied, SerialError::PermissionDenied));
        let busy = map_open_error(serialport::Error::new(
            serialport::ErrorKind::Io(io::ErrorKind::ResourceBusy),
            "busy",
        ));
        assert!(matches!(busy, SerialError::Busy));
    }

    #[test]
    fn lifecycle_can_cancel_a_serial_connection_without_hardware() {
        let mut lifecycle = ConnectionLifecycle::new();
        lifecycle.apply(ConnectionEvent::BeginConnect).unwrap();
        lifecycle
            .apply(ConnectionEvent::BeginAuthentication)
            .unwrap();
        lifecycle
            .apply(ConnectionEvent::AuthenticationSucceeded)
            .unwrap();
        lifecycle.apply(ConnectionEvent::Cancel).unwrap();
        assert_eq!(lifecycle.state(), ConnectionState::Cancelled);
    }

    #[cfg(unix)]
    #[test]
    fn a_port_in_use_and_a_missing_one_are_told_apart() {
        use serialport::{SerialPort, TTYPort};

        let (_master, mut device) = TTYPort::pair().unwrap();
        device.set_exclusive(true).unwrap();
        let options = SerialOptions::new(device.name().unwrap(), 9_600);
        assert!(matches!(open_port(&options), Err(SerialError::Busy)));
        let options = SerialOptions::new("/dev/mobarust-no-such-device", 9_600);
        assert!(matches!(
            open_port(&options),
            Err(SerialError::DeviceNotFound)
        ));
    }

    #[cfg(unix)]
    #[test]
    fn poisoned_lifecycle_lock_keeps_state_and_close_available() {
        use serialport::{SerialPort, TTYPort};

        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let (_master, device) = TTYPort::pair().unwrap();
            let options = SerialOptions::new(device.name().unwrap(), 115_200);
            let connection = SerialConnection::from_open_port(options, Box::new(device)).unwrap();

            let poison = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                let _lifecycle = connection.lifecycle.lock().unwrap();
                std::panic::resume_unwind(Box::new("poison lifecycle lock"));
            }));
            assert!(poison.is_err());
            assert_eq!(connection.state(), ConnectionState::Connected);

            connection.close().await.unwrap();
            assert_eq!(connection.state(), ConnectionState::Disconnected);
        });
    }
}
