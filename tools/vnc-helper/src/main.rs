//! Isolated VNC/RFB adapter for the native remote-desktop helper boundary.
//!
//! This process owns the VNC protocol engine. It accepts only non-secret
//! connection metadata in argv and receives the password through the
//! versioned native pipe after an explicit Start command. It never consults
//! the user's SSH files, SSH agent, clipboard, or host configuration.

mod security;

use std::env;
use std::error::Error;
use std::fmt;
use std::future::Future;
use std::io::Cursor;
use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use jpeg_decoder::{ColorTransform, Decoder, PixelFormat as JpegPixelFormat};
use mobarust_remote_desktop::{
    Area, CursorShape, DEFAULT_REMOTE_DESKTOP_RECONNECT_ATTEMPTS,
    DEFAULT_REMOTE_DESKTOP_RECONNECT_ENABLED, DesktopProtocol, DisplaySize, HelperCapabilities,
    HelperCommand, HelperCredential, HelperCredentialKind, HelperEvent, HelperProtocolError,
    HelperState, MAX_CLIPBOARD_BYTES, MAX_FRAME_BYTES, MAX_HOST_BYTES, MAX_SURFACE_BYTES,
    MAX_USERNAME_BYTES, ReconnectPolicy, WIRE_VERSION, decode_command_frame,
    decode_credential_frame, fingerprint_is_valid, framebuffer_events, vnc_keysym_is_supported,
    write_event_frame,
};
use security::{Problem, Ready, SignIn, settle};
use tokio::io::AsyncWrite;
use tokio::net::{TcpStream, lookup_host};
use tokio::sync::{Notify, mpsc};
use tokio::time::{sleep, timeout};
use vnc::{
    ClientMouseEvent, PixelFormat, Rect, VncClient, VncConnector, VncEncoding, VncError, VncEvent,
    X11Event,
};
use zeroize::Zeroizing;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(12);
const NOT_RESOLVED: &str = "VNC host could not be resolved";
const CLOSE_TIMEOUT: Duration = Duration::from_secs(1);
const VNC_INPUT_TIMEOUT: Duration = Duration::from_secs(2);
const VNC_EVENT_POLL_TIMEOUT: Duration = Duration::from_millis(250);
const RECONNECT_INITIAL_BACKOFF: Duration = Duration::from_millis(250);
const MAX_JPEG_BYTES: usize = 4 * 1024 * 1024;

#[derive(Debug)]
struct Arguments {
    host: String,
    port: u16,
    username: String,
    trusted_certificate: Option<String>,
    tunnel_port: Option<u16>,
    display: DisplaySize,
    quality: String,
    allow_insecure_vnc: bool,
    clipboard_enabled: bool,
    reconnect_enabled: bool,
    reconnect_attempts: u8,
}

#[derive(Debug)]
enum Incoming {
    Command(HelperCommand),
    Credential(HelperCredential),
    End,
    Invalid,
}

#[derive(Debug)]
struct ArgumentError(String);

impl fmt::Display for ArgumentError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.0)
    }
}

impl Error for ArgumentError {}

#[derive(Debug)]
struct VncInputError(&'static str);

impl fmt::Display for VncInputError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.0)
    }
}

impl Error for VncInputError {}

/// Out-of-band stop signal used to interrupt an in-flight protocol write.
///
/// The command reader is a blocking native thread, so a Stop frame may arrive
/// while the async task is waiting on `vnc-rs` input I/O. Keeping this signal
/// separate from the bounded command queue makes cancellation cooperative and
/// does not require draining or reordering ordinary input commands.
#[derive(Clone, Default)]
struct StopSignal {
    requested: Arc<AtomicBool>,
    notify: Arc<Notify>,
}

impl StopSignal {
    fn request(&self) {
        self.requested.store(true, Ordering::Release);
        self.notify.notify_one();
    }

    async fn wait(&self) {
        if self.requested.load(Ordering::Acquire) {
            return;
        }
        let notified = self.notify.notified();
        if self.requested.load(Ordering::Acquire) {
            return;
        }
        notified.await;
    }
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    run_main().await
}

async fn run_main() -> Result<(), Box<dyn Error>> {
    let arguments = parse_arguments(env::args().skip(1))?;
    let mut stdout = tokio::io::stdout();
    write_event_frame(
        &mut stdout,
        &HelperEvent::Hello {
            version: WIRE_VERSION,
        },
    )
    .await?;
    write_state(&mut stdout, HelperState::Starting).await?;
    let (incoming_tx, mut incoming_rx) = mpsc::channel(8);
    let stop_signal = StopSignal::default();
    let command_stop_signal = stop_signal.clone();
    // Tokio's stdin adapter uses an uncancellable blocking read. A dedicated
    // native thread lets this helper return after a terminal failure even if
    // the parent keeps the pipe open while it consumes the final events.
    let _command_thread =
        std::thread::spawn(move || read_commands(incoming_tx, command_stop_signal));
    let mut start_display = None;
    let mut credential = None;

    loop {
        match incoming_rx.recv().await {
            Some(Incoming::Command(HelperCommand::Start { protocol, display })) => {
                if protocol != DesktopProtocol::Vnc {
                    send_error(&mut stdout, "unsupported helper protocol").await?;
                    return Ok(());
                }
                start_display = Some(display);
            }
            Some(Incoming::Credential(value)) if value.kind() == HelperCredentialKind::Session => {
                credential = Some(value)
            }
            Some(Incoming::Credential(_)) => {
                send_error(&mut stdout, "unexpected VNC gateway credential").await?;
                write_state(&mut stdout, HelperState::Failed).await?;
                return Ok(());
            }
            Some(Incoming::Command(HelperCommand::Stop)) | Some(Incoming::End) => {
                stop_signal.request();
                write_state(&mut stdout, HelperState::Stopped).await?;
                return Ok(());
            }
            Some(Incoming::Invalid) | None => {
                send_error(&mut stdout, "invalid helper input").await?;
                write_state(&mut stdout, HelperState::Failed).await?;
                return Ok(());
            }
            Some(Incoming::Command(_)) => {}
        }

        if let (Some(display), Some(secret)) = (start_display, credential.take()) {
            return run_vnc_session(
                &arguments,
                display,
                secret,
                &mut stdout,
                &mut incoming_rx,
                &stop_signal,
            )
            .await;
        }
    }
}

fn read_commands(sender: mpsc::Sender<Incoming>, stop_signal: StopSignal) {
    let stdin = std::io::stdin();
    let mut reader = stdin.lock();
    loop {
        let frame = match read_frame_blocking(&mut reader) {
            Ok(Some(frame)) => frame,
            Ok(None) => {
                stop_signal.request();
                let _ = sender.blocking_send(Incoming::End);
                return;
            }
            Err(_) => {
                let _ = sender.blocking_send(Incoming::Invalid);
                return;
            }
        };

        if let Ok(command) = decode_command_frame(&frame) {
            if matches!(&command, HelperCommand::Stop) {
                stop_signal.request();
            }
            if sender.blocking_send(Incoming::Command(command)).is_err() {
                return;
            }
            continue;
        }
        if let Ok(credential) = decode_credential_frame(&frame) {
            if sender
                .blocking_send(Incoming::Credential(credential))
                .is_err()
            {
                return;
            }
            continue;
        }
        let _ = sender.blocking_send(Incoming::Invalid);
        return;
    }
}

fn read_frame_blocking<R: std::io::Read>(
    reader: &mut R,
) -> Result<Option<zeroize::Zeroizing<Vec<u8>>>, std::io::Error> {
    let mut length_bytes = [0u8; 4];
    match reader.read_exact(&mut length_bytes) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(error) => return Err(error),
    }

    let body_length = u32::from_be_bytes(length_bytes) as usize;
    if body_length > MAX_FRAME_BYTES {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "helper frame exceeds the safety limit",
        ));
    }
    let mut frame = zeroize::Zeroizing::new(vec![0u8; body_length.saturating_add(4)]);
    frame[..4].copy_from_slice(&length_bytes);
    reader.read_exact(&mut frame[4..])?;
    Ok(Some(frame))
}

async fn run_vnc_session<W: AsyncWrite + Unpin>(
    arguments: &Arguments,
    display: DisplaySize,
    credential: HelperCredential,
    stdout: &mut W,
    incoming_rx: &mut mpsc::Receiver<Incoming>,
    stop_signal: &StopSignal,
) -> Result<(), Box<dyn Error>> {
    display.validate()?;
    let reconnect_policy = ReconnectPolicy {
        enabled: arguments.reconnect_enabled,
        attempts: arguments.reconnect_attempts,
    };
    let client = match wait_for_vnc_connection(arguments, &credential, stdout, incoming_rx).await? {
        ConnectionOutcome::Connected(client) => client,
        ConnectionOutcome::Failed(problem) => {
            write_problem(stdout, problem).await?;
            return Ok(());
        }
        ConnectionOutcome::Fatal | ConnectionOutcome::Stopped => return Ok(()),
    };
    let (mut client, mut encrypted) = client;

    loop {
        let mut canvas = Canvas::new(display, arguments.clipboard_enabled)?;
        let mut capabilities = HelperCapabilities::vnc();
        capabilities.clipboard = arguments.clipboard_enabled;
        capabilities.transport_encrypted = encrypted;
        write_state(stdout, HelperState::Ready).await?;
        write_event_frame(
            stdout,
            &HelperEvent::Capabilities {
                capabilities: capabilities.clone(),
            },
        )
        .await?;

        match run_connected_vnc_session(
            &client,
            &mut canvas,
            stdout,
            incoming_rx,
            &arguments.quality,
            capabilities,
            stop_signal,
        )
        .await?
        {
            ConnectedOutcome::Stopped => return Ok(()),
            ConnectedOutcome::Fatal => return Ok(()),
            ConnectedOutcome::Lost(message) => {
                close_vnc_client(&client).await;
                if !reconnect_policy.enabled || reconnect_policy.attempts == 0 {
                    send_error(stdout, message).await?;
                    write_state(stdout, HelperState::Failed).await?;
                    return Ok(());
                }
                write_state(stdout, HelperState::Reconnecting).await?;
                (client, encrypted) = match reconnect_vnc_client(
                    arguments,
                    &credential,
                    message,
                    reconnect_policy,
                    stdout,
                    incoming_rx,
                )
                .await?
                {
                    Some(client) => client,
                    None => return Ok(()),
                };
            }
        }
    }
}

async fn close_vnc_client(client: &VncClient) {
    let _ = timeout(CLOSE_TIMEOUT, client.close()).await;
}

/// A signed-in client, and whether others can read the connection.
type Connected = (VncClient, bool);

enum ConnectionOutcome {
    Connected(Connected),
    Failed(Problem),
    Fatal,
    Stopped,
}

enum ConnectedOutcome {
    Lost(&'static str),
    Fatal,
    Stopped,
}

enum CommandExecution<T> {
    Finished(T),
    Stopped,
}

async fn finish_vnc_operation<F, T>(operation: F, stop_signal: &StopSignal) -> CommandExecution<T>
where
    F: Future<Output = T>,
{
    tokio::pin!(operation);
    tokio::select! {
        result = &mut operation => CommandExecution::Finished(result),
        _ = stop_signal.wait() => CommandExecution::Stopped,
    }
}

async fn wait_for_vnc_connection<W: AsyncWrite + Unpin>(
    arguments: &Arguments,
    credential: &HelperCredential,
    stdout: &mut W,
    incoming_rx: &mut mpsc::Receiver<Incoming>,
) -> Result<ConnectionOutcome, Box<dyn Error>> {
    let connect_future = connect_vnc_client(arguments, credential);
    tokio::pin!(connect_future);
    loop {
        tokio::select! {
            result = &mut connect_future => match result {
                Ok(client) => return Ok(ConnectionOutcome::Connected(client)),
                Err(problem) => return Ok(ConnectionOutcome::Failed(problem)),
            },
            incoming = incoming_rx.recv() => match incoming {
                Some(Incoming::Command(HelperCommand::Stop)) | Some(Incoming::End) | None => {
                    write_state(stdout, HelperState::Stopped).await?;
                    return Ok(ConnectionOutcome::Stopped);
                }
                Some(Incoming::Invalid) | Some(Incoming::Credential(_)) => {
                    send_error(stdout, "invalid helper input").await?;
                    write_state(stdout, HelperState::Failed).await?;
                    return Ok(ConnectionOutcome::Fatal);
                }
                Some(Incoming::Command(_)) => {}
            }
        }
    }
}

async fn reconnect_vnc_client<W: AsyncWrite + Unpin>(
    arguments: &Arguments,
    credential: &HelperCredential,
    initial_reason: &str,
    reconnect_policy: ReconnectPolicy,
    stdout: &mut W,
    incoming_rx: &mut mpsc::Receiver<Incoming>,
) -> Result<Option<Connected>, Box<dyn Error>> {
    let mut last_reason = initial_reason.to_owned();
    for attempt in 0..reconnect_policy.attempts {
        let backoff = RECONNECT_INITIAL_BACKOFF.saturating_mul(1_u32 << attempt);
        if !wait_reconnect_backoff(backoff, stdout, incoming_rx).await? {
            return Ok(None);
        }
        write_state(stdout, HelperState::Starting).await?;
        match wait_for_vnc_connection(arguments, credential, stdout, incoming_rx).await? {
            ConnectionOutcome::Connected(client) => return Ok(Some(client)),
            ConnectionOutcome::Failed(Problem::Broken(message)) => {
                last_reason = message;
                if attempt + 1 < reconnect_policy.attempts {
                    send_error(stdout, &last_reason).await?;
                }
            }
            ConnectionOutcome::Failed(problem) => {
                write_problem(stdout, problem).await?;
                return Ok(None);
            }
            ConnectionOutcome::Fatal | ConnectionOutcome::Stopped => return Ok(None),
        }
    }
    send_error(stdout, &last_reason).await?;
    write_state(stdout, HelperState::Failed).await?;
    Ok(None)
}

async fn connect_vnc_client(
    arguments: &Arguments,
    credential: &HelperCredential,
) -> Result<Connected, Problem> {
    let too_slow = |_| Problem::Broken("The VNC server does not answer.".into());
    let mut settled = timeout(CONNECT_TIMEOUT, sign_in(arguments, credential, false))
        .await
        .map_err(too_slow)?;
    if settled.as_ref().err() == Some(&Problem::OnlyAnonymous) {
        settled = timeout(CONNECT_TIMEOUT, sign_in(arguments, credential, true))
            .await
            .map_err(too_slow)?;
    }
    let (stream, tls) = settled?;

    let mut connector = VncConnector::new(stream)
        .set_auth_method(async { Err::<String, VncError>(VncError::NoPassword) })
        .allow_shared(true)
        .set_pixel_format(PixelFormat::rgba());
    for &encoding in quality_encodings(&arguments.quality)
        .ok_or_else(|| Problem::Final("VNC quality profile is invalid".into()))?
    {
        connector = connector.add_encoding(encoding);
    }
    let connector = connector
        .build()
        .map_err(|_| Problem::Final("VNC client configuration failed".into()))?;
    let state = timeout(CONNECT_TIMEOUT, connector.try_start())
        .await
        .map_err(too_slow)?
        .map_err(|error| engine_problem(&error))?;
    let client = state.finish().map_err(|error| engine_problem(&error))?;
    Ok((client, tls || arguments.tunnel_port.is_some()))
}

async fn sign_in(
    arguments: &Arguments,
    credential: &HelperCredential,
    skip_vencrypt: bool,
) -> Result<(Ready, bool), Problem> {
    let host = arguments.host.trim_matches(['[', ']']);
    let address = match arguments.tunnel_port {
        Some(port) => ("127.0.0.1", port),
        None => (host, arguments.port),
    };
    let addresses: Vec<_> = lookup_host(address)
        .await
        .map_err(|_| Problem::Broken(NOT_RESOLVED.into()))?
        .collect();
    let stream = TcpStream::connect(&addresses[..])
        .await
        .map_err(|error| Problem::Broken(connection_error_message(&error).into()))?;
    let _ = stream.set_nodelay(true);
    let this_computer = stream
        .peer_addr()
        .is_ok_and(|address| address.ip().is_loopback());
    let sign = SignIn {
        host,
        username: &arguments.username,
        password: credential.password(),
        trusted_certificate: arguments.trusted_certificate.as_deref(),
        private: this_computer,
        allow_insecure: arguments.allow_insecure_vnc,
    };
    settle(stream, &sign, skip_vencrypt).await
}

fn engine_problem(error: &VncError) -> Problem {
    match error {
        VncError::IoError(error) => Problem::Broken(connection_error_message(error).into()),
        VncError::WrongPixelFormat | VncError::InvalidImageData => {
            Problem::Final("The VNC server sent a picture that cannot be read.".into())
        }
        _ => Problem::Broken("The VNC session could not be started.".into()),
    }
}

async fn write_problem<W: AsyncWrite + Unpin>(
    stdout: &mut W,
    problem: Problem,
) -> Result<(), HelperProtocolError> {
    match problem {
        Problem::Refused(refusal) => {
            write_event_frame(stdout, &HelperEvent::Refused { refusal }).await?;
        }
        Problem::Final(message) | Problem::Broken(message) => send_error(stdout, &message).await?,
        Problem::OnlyAnonymous => send_error(stdout, security::ANONYMOUS).await?,
    }
    write_state(stdout, HelperState::Failed).await
}

async fn wait_reconnect_backoff<W: AsyncWrite + Unpin>(
    duration: Duration,
    stdout: &mut W,
    incoming_rx: &mut mpsc::Receiver<Incoming>,
) -> Result<bool, Box<dyn Error>> {
    let delay = sleep(duration);
    tokio::pin!(delay);
    loop {
        tokio::select! {
            _ = &mut delay => return Ok(true),
            incoming = incoming_rx.recv() => match incoming {
                Some(Incoming::Command(HelperCommand::Stop)) | Some(Incoming::End) | None => {
                    write_state(stdout, HelperState::Stopped).await?;
                    return Ok(false);
                }
                Some(Incoming::Invalid) | Some(Incoming::Credential(_)) => {
                    send_error(stdout, "invalid helper input").await?;
                    write_state(stdout, HelperState::Failed).await?;
                    return Ok(false);
                }
                Some(Incoming::Command(_)) => {}
            }
        }
    }
}

async fn run_connected_vnc_session<W: AsyncWrite + Unpin>(
    client: &VncClient,
    canvas: &mut Canvas,
    stdout: &mut W,
    incoming_rx: &mut mpsc::Receiver<Incoming>,
    quality: &str,
    mut capabilities: HelperCapabilities,
    stop_signal: &StopSignal,
) -> Result<ConnectedOutcome, Box<dyn Error>> {
    let clipboard_enabled = capabilities.clipboard;
    let refresh_interval = quality_refresh_interval(quality);
    let mut active_sent = false;
    let mut last_refresh = Instant::now();
    // The server confirms a new size while the picture goes on; the last wish wins.
    let mut resizing: Option<Pin<Box<dyn Future<Output = ()> + '_>>> = None;
    let mut wanted_size: Option<DisplaySize> = None;

    loop {
        tokio::select! {
            _ = stop_signal.wait() => {
                close_vnc_client(client).await;
                write_state(stdout, HelperState::Stopped).await?;
                return Ok(ConnectedOutcome::Stopped);
            }
            incoming = incoming_rx.recv() => {
                match incoming {
                    Some(Incoming::Command(HelperCommand::Resize { display, .. })) => {
                        if capabilities.server_resize {
                            wanted_size = Some(display);
                        }
                    }
                    Some(Incoming::Command(command)) => {
                        let command_execution = finish_vnc_operation(
                            handle_command(client, command, canvas.size, stdout, clipboard_enabled),
                            stop_signal,
                        )
                        .await;
                        match command_execution {
                            CommandExecution::Stopped => {
                                close_vnc_client(client).await;
                                write_state(stdout, HelperState::Stopped).await?;
                                return Ok(ConnectedOutcome::Stopped);
                            }
                            CommandExecution::Finished(Ok(true)) => {
                                close_vnc_client(client).await;
                                write_state(stdout, HelperState::Stopped).await?;
                                return Ok(ConnectedOutcome::Stopped);
                            }
                            CommandExecution::Finished(Ok(false)) => {}
                            CommandExecution::Finished(Err(_)) => {
                                send_error(stdout, "VNC input handling failed").await?;
                                return Ok(ConnectedOutcome::Lost("VNC input handling failed"));
                            }
                        }
                    }
                    Some(Incoming::End) | None => {
                        close_vnc_client(client).await;
                        write_state(stdout, HelperState::Stopped).await?;
                        return Ok(ConnectedOutcome::Stopped);
                    }
                    Some(Incoming::Invalid) | Some(Incoming::Credential(_)) => {
                        send_error(stdout, "invalid helper input").await?;
                        close_vnc_client(client).await;
                        write_state(stdout, HelperState::Failed).await?;
                        return Ok(ConnectedOutcome::Fatal);
                    }
                }
            }
            _ = async { resizing.as_mut().expect("checked before").await }, if resizing.is_some() => {
                resizing = None;
            }
            _ = sleep(Duration::from_millis(16)) => {
                if resizing.is_none()
                    && let Some(size) = wanted_size.take()
                {
                    resizing = Some(Box::pin(async move {
                        // A server that refuses keeps its size; the picture is scaled then.
                        let _ = client.resize_desktop(size.width, size.height).await;
                    }));
                }
                let mut changed = false;
                let connection_loss = loop {
                    match timeout(VNC_EVENT_POLL_TIMEOUT, client.poll_event()).await {
                        Ok(Ok(Some(event))) => {
                            if active_sent && Canvas::is_resolution_boundary(&event) {
                                write_changes(canvas, stdout).await?;
                            }
                            let update = match canvas.apply(event) {
                                Ok(update) => update,
                                Err(_) => {
                                    send_error(stdout, "VNC framebuffer update was invalid").await?;
                                    close_vnc_client(client).await;
                                    write_state(stdout, HelperState::Failed).await?;
                                    return Ok(ConnectedOutcome::Fatal);
                                }
                            };
                            if !active_sent && !matches!(update, CanvasUpdate::None) {
                                active_sent = true;
                                write_state(stdout, HelperState::Active).await?;
                            }
                            match update {
                                CanvasUpdate::None => {}
                                CanvasUpdate::FramebufferDirty => changed = true,
                                CanvasUpdate::Clipboard(text) => {
                                    write_event_frame(stdout, &HelperEvent::Clipboard { text })
                                        .await?;
                                }
                                CanvasUpdate::Cursor(shape) => {
                                    write_event_frame(stdout, &HelperEvent::Cursor { shape })
                                        .await?;
                                }
                                CanvasUpdate::Resizable => {
                                    if !capabilities.server_resize {
                                        capabilities.server_resize = true;
                                        write_event_frame(
                                            stdout,
                                            &HelperEvent::Capabilities {
                                                capabilities: capabilities.clone(),
                                            },
                                        )
                                        .await?;
                                    }
                                }
                            }
                        }
                        Ok(Ok(None)) => break None,
                        Ok(Err(_)) => break Some("VNC session ended unexpectedly"),
                        Err(_) => break None,
                    }
                };
                if let Some(reason) = connection_loss {
                    return Ok(ConnectedOutcome::Lost(reason));
                }
                // The first size arrives before the first picture.
                if active_sent {
                    write_changes(canvas, stdout).await?;
                }
                // Ask for the next picture at once, except where bytes are dear.
                if (changed && quality != "low-bandwidth")
                    || last_refresh.elapsed() >= refresh_interval
                {
                    match finish_vnc_operation(
                        send_vnc_input(
                            client.input(X11Event::Refresh),
                            "VNC refresh failed",
                            "VNC refresh timed out",
                        ),
                        stop_signal,
                    )
                    .await
                    {
                        CommandExecution::Stopped => {
                            close_vnc_client(client).await;
                            write_state(stdout, HelperState::Stopped).await?;
                            return Ok(ConnectedOutcome::Stopped);
                        }
                        CommandExecution::Finished(Err(_)) => {
                            return Ok(ConnectedOutcome::Lost("VNC refresh failed"));
                        }
                        CommandExecution::Finished(Ok(())) => {}
                    }
                    last_refresh = Instant::now();
                }
            }
        }
    }
}

async fn handle_command<W: AsyncWrite + Unpin>(
    client: &VncClient,
    command: HelperCommand,
    display: DisplaySize,
    stdout: &mut W,
    clipboard_enabled: bool,
) -> Result<bool, Box<dyn Error>> {
    match command {
        HelperCommand::Stop => Ok(true),
        HelperCommand::Text { text } => {
            for letter in text.chars() {
                for pressed in [true, false] {
                    send_vnc_input(
                        client.input(X11Event::KeyEvent((keysym_of(letter), pressed).into())),
                        "VNC keyboard input failed",
                        "VNC keyboard input timed out",
                    )
                    .await?;
                }
            }
            Ok(false)
        }
        HelperCommand::Key { scancode, pressed } => {
            if !vnc_keysym_is_supported(scancode) {
                send_error(stdout, "VNC keyboard keysym is outside the supported range").await?;
                return Ok(false);
            }
            send_vnc_input(
                client.input(X11Event::KeyEvent((scancode, pressed).into())),
                "VNC keyboard input failed",
                "VNC keyboard input timed out",
            )
            .await?;
            Ok(false)
        }
        HelperCommand::Pointer { x, y, buttons } => {
            let (x, y) = bounded_vnc_point(x, y, display);
            send_vnc_input(
                client.input(X11Event::PointerEvent(ClientMouseEvent::from((
                    x, y, buttons,
                )))),
                "VNC pointer input failed",
                "VNC pointer input timed out",
            )
            .await?;
            Ok(false)
        }
        HelperCommand::Wheel { x, y, delta } => {
            let (x, y) = bounded_vnc_point(x, y, display);
            let button = if delta.is_negative() {
                0b0000_1000
            } else {
                0b0001_0000
            };
            for _ in 0..wheel_steps(delta) {
                send_vnc_input(
                    client.input(X11Event::PointerEvent(ClientMouseEvent::from((
                        x, y, button,
                    )))),
                    "VNC wheel input failed",
                    "VNC wheel input timed out",
                )
                .await?;
                send_vnc_input(
                    client.input(X11Event::PointerEvent(ClientMouseEvent::from((x, y, 0)))),
                    "VNC wheel input failed",
                    "VNC wheel input timed out",
                )
                .await?;
            }
            Ok(false)
        }
        HelperCommand::Clipboard { text } => {
            if let Err(message) = validate_clipboard_input(&text, clipboard_enabled) {
                send_error(stdout, message).await?;
            } else {
                let mut text = text;
                let native_text = std::mem::take(&mut *text);
                send_vnc_input(
                    client.input(X11Event::CopyText(native_text)),
                    "VNC clipboard input failed",
                    "VNC clipboard input timed out",
                )
                .await?;
            }
            Ok(false)
        }
        HelperCommand::Start { .. }
        | HelperCommand::Resize { .. }
        | HelperCommand::OfferFiles { .. }
        | HelperCommand::SaveFiles { .. }
        | HelperCommand::CancelFiles => Ok(false),
    }
}

/// X11 names Latin letters by their number and all others by Unicode.
fn keysym_of(letter: char) -> u32 {
    match letter {
        '\n' | '\r' => 0xff0d,
        '\t' => 0xff09,
        '\u{8}' => 0xff08,
        '\u{1b}' => 0xff1b,
        ' '..='~' | '\u{a0}'..='\u{ff}' => letter.into(),
        _ => 0x0100_0000 | u32::from(letter),
    }
}

fn validate_clipboard_input(text: &str, clipboard_enabled: bool) -> Result<(), &'static str> {
    if !clipboard_enabled {
        return Err("VNC clipboard input is disabled without explicit opt-in");
    }
    if text.len() > MAX_CLIPBOARD_BYTES || !text.chars().all(|value| value as u32 <= 0xff) {
        return Err("VNC clipboard text is outside the Latin-1 safety limit");
    }
    Ok(())
}

async fn send_vnc_input<F>(
    operation: F,
    failure_message: &'static str,
    timeout_message: &'static str,
) -> Result<(), VncInputError>
where
    F: Future<Output = Result<(), VncError>>,
{
    bounded_vnc_input(
        VNC_INPUT_TIMEOUT,
        operation,
        failure_message,
        timeout_message,
    )
    .await
}

async fn bounded_vnc_input<F>(
    limit: Duration,
    operation: F,
    failure_message: &'static str,
    timeout_message: &'static str,
) -> Result<(), VncInputError>
where
    F: Future<Output = Result<(), VncError>>,
{
    match timeout(limit, operation).await {
        Ok(Ok(())) => Ok(()),
        Ok(Err(_)) => Err(VncInputError(failure_message)),
        Err(_) => Err(VncInputError(timeout_message)),
    }
}

fn wheel_steps(delta: i16) -> u32 {
    (i32::from(delta).unsigned_abs() + 59)
        .div_euclid(120)
        .clamp(1, 8)
}

/// Keep pointer coordinates inside the framebuffer currently owned by the
/// helper. The browser normally maps into this range, but a delayed event can
/// cross a server-announced resize boundary; clamping preserves releases.
fn bounded_vnc_point(x: u16, y: u16, display: DisplaySize) -> (u16, u16) {
    (
        x.min(display.width.saturating_sub(1)),
        y.min(display.height.saturating_sub(1)),
    )
}

enum CanvasUpdate {
    None,
    FramebufferDirty,
    Clipboard(Zeroizing<String>),
    Cursor(CursorShape),
    /// The server takes a new screen size from its viewer.
    Resizable,
}

async fn write_changes<W: AsyncWrite + Unpin>(
    canvas: &mut Canvas,
    stdout: &mut W,
) -> Result<(), HelperProtocolError> {
    for event in canvas.changes()? {
        write_event_frame(stdout, &event).await?;
    }
    Ok(())
}

struct Canvas {
    size: DisplaySize,
    pixels: Vec<u8>,
    /// What changed since the last events.
    dirty: Option<Area>,
    clipboard_enabled: bool,
}

impl Canvas {
    fn new(size: DisplaySize, clipboard_enabled: bool) -> Result<Self, HelperProtocolError> {
        size.validate()?;
        let bytes = framebuffer_bytes(size)?;
        Ok(Self {
            size,
            pixels: vec![0; bytes],
            dirty: None,
            clipboard_enabled,
        })
    }

    fn apply(&mut self, event: VncEvent) -> Result<CanvasUpdate, HelperProtocolError> {
        match event {
            VncEvent::SetResolution(screen) => {
                self.resize(screen.width, screen.height)?;
                Ok(CanvasUpdate::None)
            }
            VncEvent::RawImage(rect, data) => {
                self.copy_rect(rect, &data)?;
                Ok(CanvasUpdate::FramebufferDirty)
            }
            VncEvent::Copy(destination, source) => {
                self.copy_pixels(destination, source)?;
                Ok(CanvasUpdate::FramebufferDirty)
            }
            VncEvent::JpegImage(rect, data) => {
                let decoded = self.decode_jpeg(rect, &data)?;
                self.copy_rect(rect, &decoded)?;
                Ok(CanvasUpdate::FramebufferDirty)
            }
            VncEvent::SetCursor(rect, _) if rect.width == 0 || rect.height == 0 => {
                Ok(CanvasUpdate::Cursor(CursorShape::Hidden))
            }
            VncEvent::SetCursor(rect, data) => Ok(CanvasUpdate::Cursor(
                CursorShape::picture(rect.width, rect.height, rect.x, rect.y, &data)
                    .unwrap_or(CursorShape::Default),
            )),
            VncEvent::DesktopUpdate(update) => match update.layout {
                Some(layout) => {
                    self.resize(layout.width, layout.height)?;
                    Ok(CanvasUpdate::Resizable)
                }
                None => Ok(CanvasUpdate::None),
            },
            VncEvent::SetPixelFormat(_) | VncEvent::Bell => Ok(CanvasUpdate::None),
            VncEvent::Text(_) if !self.clipboard_enabled => Ok(CanvasUpdate::None),
            VncEvent::Text(text) => {
                if text.len() > MAX_CLIPBOARD_BYTES {
                    return Err(HelperProtocolError::ClipboardTooLarge { bytes: text.len() });
                }
                Ok(CanvasUpdate::Clipboard(text.into()))
            }
            VncEvent::Error(_) => Err(HelperProtocolError::Io("VNC decoder error".into())),
            _ => Err(HelperProtocolError::Io("unsupported VNC event".into())),
        }
    }

    /// A size that stays the same keeps the picture.
    fn resize(&mut self, width: u16, height: u16) -> Result<(), HelperProtocolError> {
        let size = DisplaySize { width, height };
        if size != self.size {
            size.validate()?;
            self.pixels = vec![0; framebuffer_bytes(size)?];
            self.size = size;
            self.dirty = Some(Area::whole(width, height));
        }
        Ok(())
    }

    fn is_resolution_boundary(event: &VncEvent) -> bool {
        matches!(
            event,
            VncEvent::SetResolution(_) | VncEvent::DesktopUpdate(_)
        )
    }

    fn decode_jpeg(&self, rect: Rect, data: &[u8]) -> Result<Vec<u8>, HelperProtocolError> {
        if data.len() > MAX_JPEG_BYTES {
            return Err(HelperProtocolError::FrameTooLarge { bytes: data.len() });
        }
        self.check_rect(rect)?;

        let expected_pixels = usize::from(rect.width)
            .checked_mul(usize::from(rect.height))
            .ok_or(HelperProtocolError::FrameTooLarge { bytes: usize::MAX })?;
        let expected_rgba_bytes = expected_pixels
            .checked_mul(4)
            .ok_or(HelperProtocolError::FrameTooLarge { bytes: usize::MAX })?;
        let mut decoder = Decoder::new(Cursor::new(data));
        decoder.set_max_decoding_buffer_size(expected_rgba_bytes);
        decoder.read_info().map_err(|_| invalid_jpeg_error())?;
        let info = decoder.info().ok_or_else(invalid_jpeg_error)?;
        if info.width != rect.width || info.height != rect.height {
            return Err(invalid_jpeg_error());
        }
        match info.pixel_format {
            JpegPixelFormat::RGB24 => decoder.set_color_transform(ColorTransform::RGB),
            JpegPixelFormat::L8 => decoder.set_color_transform(ColorTransform::Grayscale),
            JpegPixelFormat::L16 | JpegPixelFormat::CMYK32 => {
                return Err(invalid_jpeg_error());
            }
        }

        let decoded = decoder.decode().map_err(|_| invalid_jpeg_error())?;
        let expected_decoded_bytes = expected_pixels
            .checked_mul(info.pixel_format.pixel_bytes())
            .ok_or(HelperProtocolError::FrameTooLarge { bytes: usize::MAX })?;
        if decoded.len() != expected_decoded_bytes {
            return Err(HelperProtocolError::InvalidFramebuffer {
                expected: expected_decoded_bytes,
                actual: decoded.len(),
            });
        }

        let mut rgba = Vec::with_capacity(expected_rgba_bytes);
        match info.pixel_format {
            JpegPixelFormat::RGB24 => {
                for pixel in decoded.as_chunks::<3>().0 {
                    rgba.extend_from_slice(&[pixel[0], pixel[1], pixel[2], 0xff]);
                }
            }
            JpegPixelFormat::L8 => {
                for value in decoded {
                    rgba.extend_from_slice(&[value, value, value, 0xff]);
                }
            }
            JpegPixelFormat::L16 | JpegPixelFormat::CMYK32 => {
                return Err(invalid_jpeg_error());
            }
        }
        Ok(rgba)
    }

    fn copy_rect(&mut self, rect: Rect, data: &[u8]) -> Result<(), HelperProtocolError> {
        let width = usize::from(rect.width);
        let height = usize::from(rect.height);
        let expected = width
            .checked_mul(height)
            .and_then(|pixels| pixels.checked_mul(4))
            .ok_or(HelperProtocolError::FrameTooLarge { bytes: usize::MAX })?;
        if data.len() != expected {
            return Err(HelperProtocolError::InvalidFramebuffer {
                expected,
                actual: data.len(),
            });
        }
        self.check_rect(rect)?;
        for row in 0..height {
            let source_start = row * width * 4;
            let destination_start = ((usize::from(rect.y) + row) * usize::from(self.size.width)
                + usize::from(rect.x))
                * 4;
            self.pixels[destination_start..destination_start + width * 4]
                .copy_from_slice(&data[source_start..source_start + width * 4]);
        }
        let area = Area {
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
        };
        if area.pixels() > 0 {
            self.dirty = Some(self.dirty.map_or(area, |dirty| dirty.with(area)));
        }
        Ok(())
    }

    fn copy_pixels(&mut self, destination: Rect, source: Rect) -> Result<(), HelperProtocolError> {
        if destination.width != source.width || destination.height != source.height {
            return Err(HelperProtocolError::InvalidFramebuffer {
                expected: usize::from(destination.width)
                    .saturating_mul(usize::from(destination.height)),
                actual: usize::from(source.width).saturating_mul(usize::from(source.height)),
            });
        }
        self.check_rect(destination)?;
        self.check_rect(source)?;
        let width = usize::from(source.width);
        let height = usize::from(source.height);
        let mut copied = vec![0_u8; width * height * 4];
        for row in 0..height {
            let start = ((usize::from(source.y) + row) * usize::from(self.size.width)
                + usize::from(source.x))
                * 4;
            copied[row * width * 4..(row + 1) * width * 4]
                .copy_from_slice(&self.pixels[start..start + width * 4]);
        }
        self.copy_rect(destination, &copied)
    }

    fn check_rect(&self, rect: Rect) -> Result<(), HelperProtocolError> {
        let right = u32::from(rect.x) + u32::from(rect.width);
        let bottom = u32::from(rect.y) + u32::from(rect.height);
        if right > u32::from(self.size.width) || bottom > u32::from(self.size.height) {
            return Err(HelperProtocolError::InvalidFramebuffer {
                expected: usize::from(self.size.width)
                    .saturating_mul(usize::from(self.size.height))
                    .saturating_mul(4),
                actual: 0,
            });
        }
        Ok(())
    }

    /// The changed part of the picture, once.
    fn changes(&mut self) -> Result<Vec<HelperEvent>, HelperProtocolError> {
        let Some(area) = self.dirty.take() else {
            return Ok(Vec::new());
        };
        let line = usize::from(self.size.width) * 4;
        let start = usize::from(area.x) * 4;
        let pixels = self
            .pixels
            .chunks(line)
            .skip(area.y.into())
            .take(area.height.into())
            .flat_map(|row| &row[start..start + usize::from(area.width) * 4])
            .copied()
            .collect();
        framebuffer_events(self.size.width, self.size.height, area, pixels)
    }
}

fn invalid_jpeg_error() -> HelperProtocolError {
    HelperProtocolError::Io("VNC JPEG rectangle is invalid or unsupported".into())
}

fn framebuffer_bytes(size: DisplaySize) -> Result<usize, HelperProtocolError> {
    let bytes = usize::from(size.width)
        .checked_mul(usize::from(size.height))
        .and_then(|pixels| pixels.checked_mul(4))
        .ok_or(HelperProtocolError::FrameTooLarge { bytes: usize::MAX })?;
    if bytes > MAX_SURFACE_BYTES {
        return Err(HelperProtocolError::FrameTooLarge { bytes });
    }
    Ok(bytes)
}

async fn write_state<W: AsyncWrite + Unpin>(
    writer: &mut W,
    state: HelperState,
) -> Result<(), HelperProtocolError> {
    write_event_frame(writer, &HelperEvent::State { state }).await
}

async fn send_error<W: AsyncWrite + Unpin>(
    writer: &mut W,
    message: &str,
) -> Result<(), HelperProtocolError> {
    write_event_frame(
        writer,
        &HelperEvent::Diagnostic {
            level: mobarust_remote_desktop::DiagnosticLevel::Error,
            message: message.to_owned(),
        },
    )
    .await
}

fn connection_error_message(error: &std::io::Error) -> &'static str {
    match error.kind() {
        std::io::ErrorKind::ConnectionRefused => "VNC connection was refused",
        std::io::ErrorKind::TimedOut => "VNC connection timed out",
        std::io::ErrorKind::HostUnreachable | std::io::ErrorKind::NetworkUnreachable => {
            "The VNC host cannot be reached from this network"
        }
        std::io::ErrorKind::NotFound => NOT_RESOLVED,
        _ => "VNC connection failed",
    }
}

fn parse_arguments<I>(arguments: I) -> Result<Arguments, ArgumentError>
where
    I: IntoIterator<Item = String>,
{
    let mut host = None;
    let mut port = None;
    let mut username = String::new();
    let mut trusted_certificate = None;
    let mut tunnel_port = None;
    let mut width = 1280_u16;
    let mut height = 720_u16;
    let mut quality = "balanced".to_owned();
    let mut allow_insecure_vnc = false;
    let mut clipboard_enabled = false;
    let mut reconnect_enabled = DEFAULT_REMOTE_DESKTOP_RECONNECT_ENABLED;
    let mut reconnect_attempts = DEFAULT_REMOTE_DESKTOP_RECONNECT_ATTEMPTS;
    let mut iterator = arguments.into_iter();

    while let Some(argument) = iterator.next() {
        match argument.as_str() {
            "--mobarust-protocol" => {
                if next_argument(&mut iterator, "--mobarust-protocol")? != "vnc" {
                    return Err(ArgumentError(
                        "only the vnc helper protocol is supported".into(),
                    ));
                }
            }
            "--host" => {
                host = Some(validated_text(
                    "host",
                    &next_argument(&mut iterator, "--host")?,
                    MAX_HOST_BYTES,
                )?)
            }
            "--port" => port = Some(parse_u16("port", &next_argument(&mut iterator, "--port")?)?),
            "--username" => {
                username = validated_text(
                    "username",
                    &next_argument(&mut iterator, "--username")?,
                    MAX_USERNAME_BYTES,
                )?
            }
            "--trusted-certificate" => {
                trusted_certificate = Some(
                    next_argument(&mut iterator, "--trusted-certificate")
                        .ok()
                        .filter(|text| fingerprint_is_valid(text))
                        .ok_or_else(|| ArgumentError("invalid trusted certificate".into()))?,
                )
            }
            "--tunnel-port" => {
                tunnel_port = Some(parse_u16(
                    "tunnel port",
                    &next_argument(&mut iterator, "--tunnel-port")?,
                )?)
            }
            "--width" => width = parse_u16("width", &next_argument(&mut iterator, "--width")?)?,
            "--height" => height = parse_u16("height", &next_argument(&mut iterator, "--height")?)?,
            "--quality" => quality = parse_quality(&next_argument(&mut iterator, "--quality")?)?,
            "--allow-insecure-vnc" => allow_insecure_vnc = true,
            "--clipboard-enabled" => clipboard_enabled = true,
            "--reconnect-enabled" => reconnect_enabled = true,
            "--reconnect-disabled" => reconnect_enabled = false,
            "--reconnect-attempts" => {
                reconnect_attempts = parse_u8(
                    "reconnect attempts",
                    &next_argument(&mut iterator, "--reconnect-attempts")?,
                )?
            }
            _ => return Err(ArgumentError("unknown helper argument".into())),
        }
    }

    let arguments = Arguments {
        host: host.ok_or_else(|| ArgumentError("missing host".into()))?,
        port: port.ok_or_else(|| ArgumentError("missing port".into()))?,
        username,
        trusted_certificate,
        tunnel_port,
        display: DisplaySize { width, height },
        quality,
        allow_insecure_vnc,
        clipboard_enabled,
        reconnect_enabled,
        reconnect_attempts,
    };
    arguments
        .display
        .validate()
        .map_err(|error| ArgumentError(error.to_string()))?;
    ReconnectPolicy {
        enabled: arguments.reconnect_enabled,
        attempts: arguments.reconnect_attempts,
    }
    .validate()
    .map_err(|_| ArgumentError("invalid reconnect policy".into()))?;
    Ok(arguments)
}

fn parse_quality(value: &str) -> Result<String, ArgumentError> {
    match value {
        "balanced" | "low-latency" | "low-bandwidth" => Ok(value.to_owned()),
        _ => Err(ArgumentError("invalid VNC quality".into())),
    }
}

const LOW_LATENCY_ENCODINGS: &[VncEncoding] = &[
    VncEncoding::Raw,
    VncEncoding::CopyRect,
    VncEncoding::Zrle,
    VncEncoding::CursorPseudo,
    VncEncoding::DesktopSizePseudo,
    VncEncoding::ExtendedDesktopSizePseudo,
];

const BALANCED_ENCODINGS: &[VncEncoding] = &[
    VncEncoding::Zrle,
    VncEncoding::CopyRect,
    VncEncoding::Raw,
    VncEncoding::CursorPseudo,
    VncEncoding::DesktopSizePseudo,
    VncEncoding::ExtendedDesktopSizePseudo,
];

const LOW_BANDWIDTH_ENCODINGS: &[VncEncoding] = &[
    VncEncoding::Tight,
    VncEncoding::Zrle,
    VncEncoding::CopyRect,
    VncEncoding::Raw,
    VncEncoding::CursorPseudo,
    VncEncoding::DesktopSizePseudo,
    VncEncoding::ExtendedDesktopSizePseudo,
];

fn quality_encodings(value: &str) -> Option<&'static [VncEncoding]> {
    match value {
        "balanced" => Some(BALANCED_ENCODINGS),
        "low-latency" => Some(LOW_LATENCY_ENCODINGS),
        "low-bandwidth" => Some(LOW_BANDWIDTH_ENCODINGS),
        _ => None,
    }
}

fn quality_refresh_interval(value: &str) -> Duration {
    match value {
        "low-latency" => Duration::from_millis(50),
        "low-bandwidth" => Duration::from_millis(250),
        _ => Duration::from_millis(100),
    }
}

fn next_argument<I>(iterator: &mut I, name: &str) -> Result<String, ArgumentError>
where
    I: Iterator<Item = String>,
{
    iterator
        .next()
        .ok_or_else(|| ArgumentError(format!("missing value for {name}")))
}

fn parse_u16(name: &str, value: &str) -> Result<u16, ArgumentError> {
    value
        .parse::<u16>()
        .map_err(|_| ArgumentError(format!("invalid {name}")))
        .and_then(|value| {
            if value == 0 {
                Err(ArgumentError(format!("{name} must be non-zero")))
            } else {
                Ok(value)
            }
        })
}

fn parse_u8(name: &str, value: &str) -> Result<u8, ArgumentError> {
    value
        .parse::<u8>()
        .map_err(|_| ArgumentError(format!("invalid {name}")))
}

fn validated_text(name: &str, value: &str, max_bytes: usize) -> Result<String, ArgumentError> {
    if value.trim().is_empty() || value.len() > max_bytes || value.chars().any(char::is_control) {
        return Err(ArgumentError(format!("invalid {name}")));
    }
    Ok(value.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parser_accepts_loopback_metadata_without_secret_arguments() {
        let arguments = parse_arguments(
            [
                "--mobarust-protocol",
                "vnc",
                "--host",
                "127.0.0.1",
                "--port",
                "5900",
                "--username",
                "fixture-user",
            ]
            .into_iter()
            .map(String::from),
        )
        .unwrap();
        assert_eq!(arguments.host, "127.0.0.1");
        assert_eq!(arguments.port, 5900);
        assert_eq!(arguments.quality, "balanced");
        assert!(!arguments.allow_insecure_vnc);
        assert!(!arguments.clipboard_enabled);
        assert!(arguments.reconnect_enabled);
        assert_eq!(arguments.reconnect_attempts, 3);
    }

    #[test]
    fn parser_accepts_explicit_clipboard_opt_in() {
        let arguments = parse_arguments(
            [
                "--mobarust-protocol",
                "vnc",
                "--host",
                "127.0.0.1",
                "--port",
                "5900",
                "--clipboard-enabled",
            ]
            .into_iter()
            .map(String::from),
        )
        .unwrap();
        assert!(arguments.clipboard_enabled);
    }

    #[test]
    fn clipboard_input_requires_explicit_opt_in_before_native_forwarding() {
        assert_eq!(
            validate_clipboard_input("must stay native", false),
            Err("VNC clipboard input is disabled without explicit opt-in")
        );
        assert!(validate_clipboard_input("approved fixture text", true).is_ok());
        assert_eq!(
            validate_clipboard_input("\u{100}", true),
            Err("VNC clipboard text is outside the Latin-1 safety limit")
        );
    }

    #[test]
    fn parser_accepts_explicit_bounded_reconnect_policy() {
        let arguments = parse_arguments(
            [
                "--mobarust-protocol",
                "vnc",
                "--host",
                "127.0.0.1",
                "--port",
                "5900",
                "--reconnect-disabled",
                "--reconnect-attempts",
                "10",
            ]
            .into_iter()
            .map(String::from),
        )
        .unwrap();

        assert!(!arguments.reconnect_enabled);
        assert_eq!(arguments.reconnect_attempts, 10);
    }

    #[test]
    fn parser_rejects_unbounded_reconnect_policy_without_echoing_value() {
        let error = parse_arguments(
            [
                "--mobarust-protocol",
                "vnc",
                "--host",
                "127.0.0.1",
                "--port",
                "5900",
                "--reconnect-attempts",
                "11",
            ]
            .into_iter()
            .map(String::from),
        )
        .unwrap_err();
        assert_eq!(error.to_string(), "invalid reconnect policy");
        assert!(!error.to_string().contains("11"));
    }

    #[test]
    fn parser_accepts_bounded_quality_profiles() {
        let arguments = parse_arguments(
            [
                "--mobarust-protocol",
                "vnc",
                "--host",
                "127.0.0.1",
                "--port",
                "5900",
                "--quality",
                "low-bandwidth",
            ]
            .into_iter()
            .map(String::from),
        )
        .unwrap();
        assert_eq!(arguments.quality, "low-bandwidth");
        assert_eq!(
            quality_encodings(&arguments.quality).unwrap()[0],
            VncEncoding::Tight
        );
        assert_eq!(
            quality_refresh_interval(&arguments.quality),
            Duration::from_millis(250)
        );
    }

    #[test]
    fn parser_rejects_unknown_quality_without_echoing_input() {
        let error = parse_arguments(
            [
                "--mobarust-protocol",
                "vnc",
                "--host",
                "127.0.0.1",
                "--port",
                "5900",
                "--quality",
                "secret-quality-value",
            ]
            .into_iter()
            .map(String::from),
        )
        .unwrap_err();
        assert_eq!(error.to_string(), "invalid VNC quality");
        assert!(!error.to_string().contains("secret-quality-value"));
    }

    #[test]
    fn parser_does_not_echo_secret_bearing_unknown_arguments() {
        let error = parse_arguments(["--password=fixture-secret".to_owned()]).unwrap_err();
        assert_eq!(error.to_string(), "unknown helper argument");
        assert!(!error.to_string().contains("fixture-secret"));
    }

    #[test]
    fn parser_rejects_oversized_metadata_without_echoing_input() {
        let oversized_host = "h".repeat(MAX_HOST_BYTES + 1);
        let error = parse_arguments(vec![
            "--mobarust-protocol".into(),
            "vnc".into(),
            "--host".into(),
            oversized_host.clone(),
            "--port".into(),
            "5900".into(),
        ])
        .unwrap_err();
        assert_eq!(error.to_string(), "invalid host");
        assert!(!error.to_string().contains(&oversized_host));
    }

    #[test]
    fn parser_requires_the_explicit_insecure_vnc_flag_for_remote_metadata() {
        let arguments = parse_arguments(
            [
                "--mobarust-protocol",
                "vnc",
                "--host",
                "example.invalid",
                "--port",
                "5900",
                "--allow-insecure-vnc",
            ]
            .into_iter()
            .map(String::from),
        )
        .unwrap();
        assert!(arguments.allow_insecure_vnc);
    }

    #[test]
    fn connection_errors_are_actionable_without_raw_host_details() {
        assert_eq!(
            connection_error_message(&std::io::Error::from(std::io::ErrorKind::ConnectionRefused)),
            "VNC connection was refused"
        );
        assert_eq!(
            connection_error_message(&std::io::Error::from(std::io::ErrorKind::NotFound)),
            "VNC host could not be resolved"
        );
    }

    #[test]
    fn canvas_rejects_oversized_frames_and_out_of_bounds_rectangles() {
        let size = DisplaySize {
            width: 320,
            height: 200,
        };
        let mut canvas = Canvas::new(size, true).unwrap();
        let error = match canvas.apply(VncEvent::RawImage(
            Rect {
                x: 319,
                y: 0,
                width: 2,
                height: 1,
            },
            vec![0; 8],
        )) {
            Ok(_) => panic!("out-of-bounds framebuffer was accepted"),
            Err(error) => error,
        };
        assert!(matches!(
            error,
            HelperProtocolError::InvalidFramebuffer { .. }
        ));
    }

    #[test]
    fn canvas_copies_rgba_pixels_and_emits_full_bounded_frame() {
        let size = DisplaySize {
            width: 320,
            height: 200,
        };
        let mut canvas = Canvas::new(size, true).unwrap();
        let update = canvas
            .apply(VncEvent::RawImage(
                Rect {
                    x: 0,
                    y: 0,
                    width: 1,
                    height: 1,
                },
                vec![0x11, 0x22, 0x33, 0xff],
            ))
            .unwrap();
        assert!(matches!(update, CanvasUpdate::FramebufferDirty));
        let pixel = vec![0x11, 0x22, 0x33, 0xff];
        assert_eq!(
            canvas.changes().unwrap(),
            [HelperEvent::Framebuffer {
                width: 320,
                height: 200,
                area: Area::whole(1, 1),
                pixels: pixel.clone(),
            }]
        );
        assert!(canvas.changes().unwrap().is_empty());

        // Two changes travel as the rectangle around them.
        for (x, y) in [(5, 3), (7, 4)] {
            canvas
                .apply(VncEvent::RawImage(
                    Rect {
                        x,
                        y,
                        width: 1,
                        height: 1,
                    },
                    pixel.clone(),
                ))
                .unwrap();
        }
        let [HelperEvent::Framebuffer { area, pixels, .. }] = &canvas.changes().unwrap()[..] else {
            panic!("one event expected");
        };
        assert_eq!((area.x, area.y, area.width, area.height), (5, 3, 3, 2));
        assert_eq!(pixels[..4], pixel);
        assert_eq!(pixels[4..20], [0; 16]);
        assert_eq!(pixels[20..], pixel);
    }

    #[test]
    fn canvas_decodes_bounded_jpeg_rectangles_to_rgba() {
        const MALFORMED_JPEG: &[u8] = include_bytes!("../tests/fixtures/malformed.jpg");
        let jpeg_2x2 = include_bytes!("../tests/fixtures/pixels-2x2.jpg");
        let size = DisplaySize {
            width: 320,
            height: 200,
        };
        let canvas = Canvas::new(size, true).unwrap();
        let pixels = canvas
            .decode_jpeg(
                Rect {
                    x: 0,
                    y: 0,
                    width: 2,
                    height: 2,
                },
                jpeg_2x2,
            )
            .unwrap();
        assert_eq!(pixels.len(), 2 * 2 * 4);
        assert!(
            pixels
                .as_chunks::<4>()
                .0
                .iter()
                .all(|pixel| pixel[3] == 0xff)
        );

        let error = canvas
            .decode_jpeg(
                Rect {
                    x: 0,
                    y: 0,
                    width: 1,
                    height: 1,
                },
                MALFORMED_JPEG,
            )
            .unwrap_err();
        assert!(matches!(error, HelperProtocolError::Io(message) if message.contains("JPEG")));
    }

    #[test]
    fn canvas_rejects_oversized_jpeg_rectangles_before_decoding() {
        let size = DisplaySize {
            width: 320,
            height: 200,
        };
        let canvas = Canvas::new(size, true).unwrap();
        let error = canvas
            .decode_jpeg(
                Rect {
                    x: 0,
                    y: 0,
                    width: 1,
                    height: 1,
                },
                &vec![0; MAX_JPEG_BYTES + 1],
            )
            .unwrap_err();
        assert!(
            matches!(error, HelperProtocolError::FrameTooLarge { bytes } if bytes == MAX_JPEG_BYTES + 1)
        );
    }

    #[test]
    fn canvas_suppresses_server_clipboard_without_explicit_opt_in() {
        let size = DisplaySize {
            width: 320,
            height: 200,
        };
        let mut canvas = Canvas::new(size, false).unwrap();
        assert!(matches!(
            canvas
                .apply(VncEvent::Text("must stay native".into()))
                .unwrap(),
            CanvasUpdate::None
        ));
    }

    #[test]
    fn canvas_keeps_clipboard_updates_separate_from_framebuffer_flushes() {
        let size = DisplaySize {
            width: 320,
            height: 200,
        };
        let mut canvas = Canvas::new(size, true).unwrap();
        assert!(matches!(
            canvas.apply(VncEvent::Text("approved".into())).unwrap(),
            CanvasUpdate::Clipboard(text) if text.as_str() == "approved"
        ));
    }

    #[test]
    fn wheel_delta_is_quantized_to_bounded_vnc_button_pulses() {
        assert_eq!(wheel_steps(120), 1);
        assert_eq!(wheel_steps(-240), 2);
        assert_eq!(wheel_steps(16), 1);
        assert_eq!(wheel_steps(16 * 120), 8);
    }

    #[test]
    fn pointer_coordinates_are_clamped_to_the_current_framebuffer() {
        let display = DisplaySize {
            width: 1280,
            height: 720,
        };
        assert_eq!(bounded_vnc_point(0, 0, display), (0, 0));
        assert_eq!(bounded_vnc_point(65_535, 65_535, display), (1279, 719));
    }

    #[test]
    fn keyboard_keysyms_are_bounded_before_rfb_forwarding() {
        assert!(vnc_keysym_is_supported(0x61));
        assert!(vnc_keysym_is_supported(0x0101_f600));
        assert!(!vnc_keysym_is_supported(0));
        assert!(!vnc_keysym_is_supported(u32::MAX));
    }

    #[tokio::test]
    async fn vnc_input_operations_have_a_bounded_timeout() {
        let error = bounded_vnc_input(
            Duration::from_millis(10),
            std::future::pending::<Result<(), VncError>>(),
            "input failed",
            "input timed out",
        )
        .await
        .unwrap_err();
        assert_eq!(error.to_string(), "input timed out");
    }

    #[tokio::test]
    async fn stop_signal_wakes_a_pending_protocol_operation() {
        let signal = StopSignal::default();
        let operation = std::future::pending::<Result<bool, Box<dyn Error>>>();
        let task = finish_vnc_operation(operation, &signal);
        signal.request();
        assert!(matches!(
            timeout(Duration::from_millis(100), task)
                .await
                .expect("stop signal should wake promptly"),
            CommandExecution::Stopped
        ));
    }
}
