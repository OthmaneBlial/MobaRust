//! Isolated IronRDP adapter for the native helper boundary.
//!
//! This binary is a separate Cargo workspace: the graphics and sign-in
//! libraries of the protocol stay out of the main application, and a crash
//! here cannot take the other sessions with it.
//!
//! The helper accepts only non-secret connection metadata in argv. The
//! password arrives as one zeroizing native-pipe frame after startup. No
//! frontend, shell command, SSH agent, personal key, or host configuration is
//! consulted here.

mod clipboard;

use std::env;
use std::error::Error;
use std::fmt;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use ironrdp_client::config::{ClipboardType, ConfigBuilder, Destination, TransportKind};
use ironrdp_client::output_channel::output_channel;
use ironrdp_client::rdp::{RdpClient, RdpInputEvent, RdpInputSender, RdpOutputEvent};
use ironrdp_connector::{ConnectorError, ConnectorErrorKind};
use ironrdp_pdu::gcc::KeyboardType;
use ironrdp_pdu::input::MousePdu;
use ironrdp_pdu::input::fast_path::{FastPathInputEvent, KeyboardFlags};
use ironrdp_pdu::input::mouse::PointerFlags;
use ironrdp_pdu::rdp::capability_sets::{InputFlags, MajorPlatformType};
use ironrdp_session::GracefulDisconnectReason;
use mobarust_remote_desktop::{
    Area, CursorShape, DEFAULT_REMOTE_DESKTOP_RECONNECT_ATTEMPTS,
    DEFAULT_REMOTE_DESKTOP_RECONNECT_ENABLED, DesktopProtocol, DisplaySize, HelperCapabilities,
    HelperCommand, HelperCredential, HelperCredentialKind, HelperEvent, HelperProtocolError,
    HelperState, MAX_DOMAIN_BYTES, MAX_FRAME_BYTES, MAX_GATEWAY_ENDPOINT_BYTES, MAX_HOST_BYTES,
    MAX_USERNAME_BYTES, ReconnectPolicy, Refusal, WIRE_VERSION, decode_command_frame,
    decode_credential_frame, fingerprint_is_valid, framebuffer_events, rdp_scancode_parts,
    validate_gateway_endpoint, validate_rdp_color_depth, write_event_frame,
};
use mobarust_tls::fingerprint;
use smallvec::SmallVec;
use tokio::io::AsyncWrite;
use tokio::sync::mpsc;
use tokio::sync::mpsc::error::TrySendError;
use tokio::task::LocalSet;
use tokio::time::timeout;

use clipboard::Clipboard;

const STOP_GRACE_PERIOD: Duration = Duration::from_secs(5);
// IronRDP's connector does not expose an operation-specific startup deadline
// at this boundary, so the helper owns one and aborts the task if graceful
// shutdown cannot complete within the separate grace period.
const RDP_STARTUP_TIMEOUT: Duration = Duration::from_secs(30);
/// Sent while nobody types, so routers and servers keep the connection.
const KEEP_ALIVE: Duration = Duration::from_secs(60);
/// How long to wait when the connection takes no more input for now.
const FULL_QUEUE: Duration = Duration::from_millis(5);
/// Without a chosen layout, for servers that take no typed characters.
const US_KEYBOARD: u32 = 0x409;
const RECONNECT_INITIAL_BACKOFF: Duration = Duration::from_millis(250);
const AUDIO_UNSUPPORTED: &str = "RDP audio redirection is not enabled in this helper";
const TLS_ENVIRONMENT_UNSUPPORTED: &str =
    "RDP helper refuses ambient TLS certificate override variables";

#[derive(Debug)]
struct Arguments {
    host: String,
    port: u16,
    username: String,
    domain: Option<String>,
    gateway_endpoint: Option<String>,
    gateway_username: Option<String>,
    display: DisplaySize,
    color_depth: u16,
    audio_requested: bool,
    clipboard_enabled: bool,
    reconnect_enabled: bool,
    reconnect_attempts: u8,
    trusted_certificate: Option<String>,
    tunnel_port: Option<u16>,
    keyboard_layout: Option<u32>,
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
struct RdpInputError(&'static str);

impl fmt::Display for RdpInputError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.0)
    }
}

impl Error for RdpInputError {}

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    LocalSet::new().run_until(run_main()).await
}

async fn run_main() -> Result<(), Box<dyn Error>> {
    if std::env::var_os("SSLKEYLOGFILE").is_some() {
        return Err(Box::new(ArgumentError(
            "TLS key logging is disabled for the RDP helper".into(),
        )));
    }
    if tls_certificate_override_present() {
        return Err(Box::new(ArgumentError(TLS_ENVIRONMENT_UNSUPPORTED.into())));
    }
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
    if let Some(error) = unsupported_option(&arguments) {
        send_error(&mut stdout, error).await?;
        write_state(&mut stdout, HelperState::Failed).await?;
        return Ok(());
    }

    let (incoming_tx, mut incoming_rx) = mpsc::channel(8);
    // Tokio's stdin adapter uses an uncancellable blocking read. A dedicated
    // native thread lets this helper return after a terminal failure even if
    // the parent keeps the pipe open while it consumes the final events.
    let _command_thread = std::thread::spawn(move || read_commands(incoming_tx));

    let mut start_display = None;
    let mut credential = None;
    let mut gateway_credential = None;
    loop {
        match incoming_rx.recv().await {
            Some(Incoming::Command(HelperCommand::Start { protocol, display })) => {
                if protocol != DesktopProtocol::Rdp {
                    send_error(&mut stdout, "unsupported helper protocol").await?;
                    return Ok(());
                }
                start_display = Some(display);
            }
            Some(Incoming::Credential(value)) => match value.kind() {
                HelperCredentialKind::Session => credential = Some(value),
                HelperCredentialKind::Gateway if arguments.gateway_endpoint.is_some() => {
                    gateway_credential = Some(value)
                }
                HelperCredentialKind::Gateway => {
                    send_error(&mut stdout, "unexpected RDP gateway credential").await?;
                    write_state(&mut stdout, HelperState::Failed).await?;
                    return Ok(());
                }
            },
            Some(Incoming::Command(HelperCommand::Stop)) | Some(Incoming::End) => {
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

        if let Some(display) = start_display {
            let gateway_ready =
                arguments.gateway_endpoint.is_none() || gateway_credential.is_some();
            if gateway_ready && let Some(secret) = credential.take() {
                return run_rdp_session(
                    &arguments,
                    display,
                    secret,
                    gateway_credential.take(),
                    &mut stdout,
                    &mut incoming_rx,
                )
                .await;
            }
        }
    }
}

fn read_commands(sender: mpsc::Sender<Incoming>) {
    let stdin = std::io::stdin();
    let mut reader = stdin.lock();
    loop {
        let frame = match read_frame_blocking(&mut reader) {
            Ok(Some(frame)) => frame,
            Ok(None) => {
                let _ = sender.blocking_send(Incoming::End);
                return;
            }
            Err(_) => {
                let _ = sender.blocking_send(Incoming::Invalid);
                return;
            }
        };

        if let Ok(command) = decode_command_frame(&frame) {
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

async fn run_rdp_session<W: AsyncWrite + Unpin>(
    arguments: &Arguments,
    display: DisplaySize,
    credential: HelperCredential,
    gateway_credential: Option<HelperCredential>,
    stdout: &mut W,
    incoming_rx: &mut mpsc::Receiver<Incoming>,
) -> Result<(), Box<dyn Error>> {
    run_rdp_session_with_policy(
        arguments,
        display,
        credential,
        gateway_credential.as_ref(),
        stdout,
        incoming_rx,
        RdpSessionPolicy {
            reconnect: ReconnectPolicy {
                enabled: arguments.reconnect_enabled,
                attempts: arguments.reconnect_attempts,
            },
            startup_timeout: RDP_STARTUP_TIMEOUT,
            startup_stop_grace: STOP_GRACE_PERIOD,
        },
    )
    .await
}

#[derive(Clone, Copy)]
struct RdpSessionPolicy {
    reconnect: ReconnectPolicy,
    startup_timeout: Duration,
    startup_stop_grace: Duration,
}

async fn run_rdp_session_with_policy<W: AsyncWrite + Unpin>(
    arguments: &Arguments,
    display: DisplaySize,
    credential: HelperCredential,
    gateway_credential: Option<&HelperCredential>,
    stdout: &mut W,
    incoming_rx: &mut mpsc::Receiver<Incoming>,
    session_policy: RdpSessionPolicy,
) -> Result<(), Box<dyn Error>> {
    let mut current_display = display;
    let mut reconnect_attempt = 0u8;

    loop {
        if reconnect_attempt > 0
            && !wait_rdp_reconnect_backoff(
                reconnect_delay(reconnect_attempt - 1),
                stdout,
                incoming_rx,
            )
            .await?
        {
            return Ok(());
        }

        let reconnecting = reconnect_attempt > 0;
        if reconnecting {
            write_state(stdout, HelperState::Starting).await?;
        }
        match run_rdp_attempt(
            arguments,
            &credential,
            gateway_credential,
            &mut current_display,
            stdout,
            incoming_rx,
            RdpAttemptPolicy {
                startup_timeout: session_policy.startup_timeout,
                startup_stop_grace: session_policy.startup_stop_grace,
                reconnecting,
            },
        )
        .await?
        {
            RdpAttemptOutcome::Stopped | RdpAttemptOutcome::Fatal => return Ok(()),
            RdpAttemptOutcome::Lost {
                reason,
                reconnect_established,
            } => {
                if let Some(next_attempt) = next_reconnect_attempt(
                    reconnect_attempt,
                    reconnect_established,
                    session_policy.reconnect,
                ) {
                    write_state(stdout, HelperState::Reconnecting).await?;
                    reconnect_attempt = next_attempt;
                } else {
                    send_error(stdout, reason).await?;
                    write_state(stdout, HelperState::Failed).await?;
                    return Ok(());
                }
            }
        }
    }
}

enum RdpAttemptOutcome {
    Lost {
        reason: &'static str,
        reconnect_established: bool,
    },
    Fatal,
    Stopped,
}

#[derive(Clone, Copy)]
struct RdpAttemptPolicy {
    startup_timeout: Duration,
    startup_stop_grace: Duration,
    reconnecting: bool,
}

async fn run_rdp_attempt<W: AsyncWrite + Unpin>(
    arguments: &Arguments,
    credential: &HelperCredential,
    gateway_credential: Option<&HelperCredential>,
    current_display: &mut DisplaySize,
    stdout: &mut W,
    incoming_rx: &mut mpsc::Receiver<Incoming>,
    policy: RdpAttemptPolicy,
) -> Result<RdpAttemptOutcome, Box<dyn Error>> {
    let refused = RefusedCertificate::default();
    let config = match build_config(
        arguments,
        *current_display,
        credential,
        gateway_credential,
        &refused,
    ) {
        Ok(config) => config,
        Err(_) => {
            send_error(stdout, "invalid RDP configuration").await?;
            write_state(stdout, HelperState::Failed).await?;
            return Ok(RdpAttemptOutcome::Fatal);
        }
    };

    // The third-party RDP config owns its password for the connection
    // lifetime. Rebuild it only inside this native helper for a retry; the
    // zeroizing source credential never crosses into the parent or React.
    let (output_tx, mut output_rx) = output_channel(8);
    let client = RdpClient::new(config, output_tx).with_desktop_updates();
    let input_tx = RdpInput::new(client.input_sender());
    let (notice_tx, mut notices) = mpsc::unbounded_channel();
    let clipboard = arguments
        .clipboard_enabled
        .then(|| Clipboard::new(client.input_sender(), notice_tx.clone()));
    let client = match &clipboard {
        Some(clipboard) => client.with_cliprdr_backend_factory(Box::new(clipboard.clone())),
        None => client,
    };
    let mut client_task = tokio::task::spawn_local(client.run());
    let mut last_buttons = 0u8;
    let mut active_sent = false;
    let startup_deadline = tokio::time::sleep(policy.startup_timeout);
    tokio::pin!(startup_deadline);
    let mut startup_pending = true;

    write_state(stdout, HelperState::Ready).await?;
    let mut reported = capabilities(arguments);
    let mut was_active = false;
    write_capabilities(stdout, &reported).await?;

    loop {
        tokio::select! {
            _ = &mut startup_deadline, if startup_pending => {
                stop_client_with_grace(&input_tx, &mut client_task, policy.startup_stop_grace).await;
                if policy.reconnecting {
                    return Ok(RdpAttemptOutcome::Lost {
                        reason: "RDP connection timed out",
                        reconnect_established: false,
                    });
                }
                send_error(stdout, "RDP connection timed out").await?;
                write_state(stdout, HelperState::Failed).await?;
                return Ok(RdpAttemptOutcome::Fatal);
            }
            Some(notice) = notices.recv() => write_event_frame(stdout, &notice).await?,
            incoming = incoming_rx.recv() => {
                match incoming {
                    Some(Incoming::Command(command)) => {
                        let command_result = handle_command(
                            command,
                            &input_tx,
                            clipboard.as_ref(),
                            current_display,
                            &mut last_buttons,
                            stdout,
                            &mut client_task,
                        )
                        .await;
                        match command_result {
                            Ok(true) => return Ok(RdpAttemptOutcome::Stopped),
                            Ok(false) => {}
                            Err(_) => {
                                stop_client(&input_tx, &mut client_task).await;
                                if active_sent || policy.reconnecting {
                                    return Ok(lost_outcome(
                                        "RDP input handling failed",
                                        active_sent,
                                        policy.reconnecting,
                                    ));
                                }
                                send_error(stdout, "RDP input handling failed").await?;
                                write_state(stdout, HelperState::Failed).await?;
                                return Ok(RdpAttemptOutcome::Fatal);
                            }
                        }
                    }
                    Some(Incoming::End) | None => {
                        stop_client(&input_tx, &mut client_task).await;
                        write_state(stdout, HelperState::Stopped).await?;
                        return Ok(RdpAttemptOutcome::Stopped);
                    }
                    Some(Incoming::Invalid) | Some(Incoming::Credential(_)) => {
                        send_error(stdout, "invalid helper input").await?;
                        stop_client(&input_tx, &mut client_task).await;
                        write_state(stdout, HelperState::Failed).await?;
                        return Ok(RdpAttemptOutcome::Fatal);
                    }
                }
            }
            output = output_rx.recv() => {
                match output {
                    Some(event @ (RdpOutputEvent::Connected
                        | RdpOutputEvent::Image { .. }
                        | RdpOutputEvent::DesktopUpdate(_))) => {
                        startup_pending = false;
                        if !active_sent {
                            active_sent = true;
                            write_state(stdout, HelperState::Active).await?;
                        }
                        let (buffer, width, height, area) = match event {
                            RdpOutputEvent::Image { buffer, width, height } => {
                                let (width, height) = (width.get(), height.get());
                                (buffer, width, height, Area::whole(width, height))
                            }
                            RdpOutputEvent::DesktopUpdate(update) => {
                                let (buffer, width, height, region) = update.into_parts();
                                let area = Area {
                                    x: region.left,
                                    y: region.top,
                                    width: region.right - region.left + 1,
                                    height: region.bottom - region.top + 1,
                                };
                                (buffer, width.get(), height.get(), area)
                            }
                            _ => continue,
                        };
                        let size = DisplaySize { width, height };
                        if size.validate().is_ok() {
                            *current_display = size;
                        }
                        match framebuffer_events(width, height, area, rgba(&buffer)) {
                            Ok(events) => {
                                for event in events {
                                    write_event_frame(stdout, &event).await?;
                                }
                            }
                            Err(_) => {
                                send_error(stdout, "RDP framebuffer exceeds the helper safety limit").await?;
                                stop_client(&input_tx, &mut client_task).await;
                                write_state(stdout, HelperState::Failed).await?;
                                return Ok(RdpAttemptOutcome::Fatal);
                            }
                        }
                    }
                    Some(RdpOutputEvent::ConnectionFailure(error)) => {
                        stop_client(&input_tx, &mut client_task).await;
                        match rdp_failure(&error, refused.take()) {
                            // Another try would only lock the account or meet the same certificate.
                            Failure::Refused(refusal) => {
                                write_event_frame(stdout, &HelperEvent::Refused { refusal }).await?;
                                write_state(stdout, HelperState::Failed).await?;
                                return Ok(RdpAttemptOutcome::Fatal);
                            }
                            Failure::Final(message) => {
                                send_error(stdout, message).await?;
                                write_state(stdout, HelperState::Failed).await?;
                                return Ok(RdpAttemptOutcome::Fatal);
                            }
                            Failure::Broken(message) if active_sent || was_active || policy.reconnecting => {
                                return Ok(lost_outcome(
                                    message,
                                    active_sent || was_active,
                                    policy.reconnecting,
                                ));
                            }
                            Failure::Broken(message) => {
                                send_error(stdout, message).await?;
                                write_state(stdout, HelperState::Failed).await?;
                                return Ok(RdpAttemptOutcome::Fatal);
                            }
                        }
                    }
                    Some(RdpOutputEvent::Terminated(Ok(reason))) => {
                        if !active_sent {
                            send_error(stdout, &format!("The server ended the connection: {reason}")).await?;
                            write_state(stdout, HelperState::Failed).await?;
                            return Ok(RdpAttemptOutcome::Fatal);
                        }
                        if let GracefulDisconnectReason::Other(reason) = reason {
                            send_error(stdout, &format!("The server ended the session: {reason}")).await?;
                        }
                        write_state(stdout, HelperState::Stopped).await?;
                        return Ok(RdpAttemptOutcome::Stopped);
                    }
                    Some(RdpOutputEvent::Terminated(Err(_))) => {
                        stop_client(&input_tx, &mut client_task).await;
                        if active_sent || was_active || policy.reconnecting {
                            return Ok(lost_outcome(
                                "RDP session ended unexpectedly",
                                active_sent || was_active,
                                policy.reconnecting,
                            ));
                        }
                        send_error(stdout, "RDP session ended unexpectedly").await?;
                        write_state(stdout, HelperState::Failed).await?;
                        return Ok(RdpAttemptOutcome::Fatal);
                    }
                    Some(RdpOutputEvent::PointerDefault) => {
                        write_cursor(stdout, CursorShape::Default).await?;
                    }
                    Some(RdpOutputEvent::PointerHidden) => {
                        write_cursor(stdout, CursorShape::Hidden).await?;
                    }
                    Some(RdpOutputEvent::PointerBitmap(pointer)) => {
                        let shape = CursorShape::picture(
                            pointer.width,
                            pointer.height,
                            pointer.hotspot_x,
                            pointer.hotspot_y,
                            &pointer.bitmap_data,
                        );
                        write_cursor(stdout, shape.unwrap_or(CursorShape::Default)).await?;
                    }
                    Some(RdpOutputEvent::ServerInputFlags(flags)) => {
                        reported.typed_text = flags.contains(InputFlags::UNICODE);
                        if !reported.typed_text {
                            write_capabilities(stdout, &reported).await?;
                        }
                    }
                    // This server takes a new size only with a new connection, which the
                    // library makes now. Once is enough: from here on the picture is scaled.
                    Some(RdpOutputEvent::DisplayResizeFallback(_)) => {
                        for state in [
                            HelperState::Reconnecting,
                            HelperState::Starting,
                            HelperState::Ready,
                        ] {
                            write_state(stdout, state).await?;
                        }
                        reported.server_resize = false;
                        write_capabilities(stdout, &reported).await?;
                        active_sent = false;
                        was_active = true;
                    }
                    Some(_) => {}
                    None => {
                        stop_client(&input_tx, &mut client_task).await;
                        if active_sent || was_active || policy.reconnecting {
                            return Ok(lost_outcome(
                                "RDP connection was lost",
                                active_sent || was_active,
                                policy.reconnecting,
                            ));
                        }
                        send_error(stdout, "RDP helper engine stopped unexpectedly").await?;
                        write_state(stdout, HelperState::Crashed).await?;
                        return Ok(RdpAttemptOutcome::Fatal);
                    }
                }
            }
        }
    }
}

fn capabilities(arguments: &Arguments) -> HelperCapabilities {
    HelperCapabilities {
        clipboard: arguments.clipboard_enabled,
        files: arguments.clipboard_enabled,
        typed_text: true,
        ..HelperCapabilities::rdp()
    }
}

async fn write_capabilities<W: AsyncWrite + Unpin>(
    writer: &mut W,
    capabilities: &HelperCapabilities,
) -> Result<(), HelperProtocolError> {
    let capabilities = capabilities.clone();
    write_event_frame(writer, &HelperEvent::Capabilities { capabilities }).await
}

async fn write_cursor<W: AsyncWrite + Unpin>(
    writer: &mut W,
    shape: CursorShape,
) -> Result<(), HelperProtocolError> {
    write_event_frame(writer, &HelperEvent::Cursor { shape }).await
}

/// Keeps the order of the input while the connection is busy.
struct RdpInput {
    queue: mpsc::UnboundedSender<RdpInputEvent>,
    rdp: RdpInputSender,
}

impl RdpInput {
    fn new(rdp: RdpInputSender) -> Self {
        let (queue, mut waiting) = mpsc::unbounded_channel();
        let sender = rdp.clone();
        tokio::task::spawn_local(async move {
            while let Some(event) = waiting.recv().await {
                let mut waiting = event;
                while let Err(TrySendError::Full(event)) = sender.try_send(waiting) {
                    tokio::time::sleep(FULL_QUEUE).await;
                    waiting = event;
                }
            }
        });
        Self { queue, rdp }
    }
}

fn reconnect_delay(attempt: u8) -> Duration {
    RECONNECT_INITIAL_BACKOFF.saturating_mul(1_u32 << u32::from(attempt.min(10)))
}

fn next_reconnect_attempt(
    current: u8,
    reconnect_established: bool,
    policy: ReconnectPolicy,
) -> Option<u8> {
    if !policy.enabled || policy.attempts == 0 {
        return None;
    }
    let completed_attempts = if reconnect_established { 0 } else { current };
    (completed_attempts < policy.attempts).then_some(completed_attempts + 1)
}

fn lost_outcome(reason: &'static str, active_sent: bool, reconnecting: bool) -> RdpAttemptOutcome {
    RdpAttemptOutcome::Lost {
        reason,
        reconnect_established: active_sent && reconnecting,
    }
}

async fn wait_rdp_reconnect_backoff<W: AsyncWrite + Unpin>(
    duration: Duration,
    stdout: &mut W,
    incoming_rx: &mut mpsc::Receiver<Incoming>,
) -> Result<bool, Box<dyn Error>> {
    let delay = tokio::time::sleep(duration);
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

async fn handle_command<W: AsyncWrite + Unpin>(
    command: HelperCommand,
    input_tx: &RdpInput,
    clipboard: Option<&Clipboard>,
    current_display: &mut DisplaySize,
    last_buttons: &mut u8,
    stdout: &mut W,
    client_task: &mut tokio::task::JoinHandle<()>,
) -> Result<bool, Box<dyn Error>> {
    match command {
        HelperCommand::Stop => {
            write_state(stdout, HelperState::Stopping).await?;
            stop_client(input_tx, client_task).await;
            write_state(stdout, HelperState::Stopped).await?;
            Ok(true)
        }
        HelperCommand::Resize { display, scale } => {
            display.validate()?;
            send_rdp_input(
                input_tx,
                RdpInputEvent::Resize {
                    // The protocol allows only even widths.
                    width: display.width & !1,
                    height: display.height,
                    scale_factor: u32::from(scale),
                    physical_size: None,
                },
            )?;
            *current_display = display;
            Ok(false)
        }
        HelperCommand::Key { scancode, pressed } => {
            let Some((scancode, extended)) = rdp_keyboard_scancode(scancode) else {
                send_error(stdout, "keyboard scancode is outside the RDP range").await?;
                return Ok(false);
            };
            let mut flags = if pressed {
                KeyboardFlags::empty()
            } else {
                KeyboardFlags::RELEASE
            };
            if extended {
                flags |= KeyboardFlags::EXTENDED;
            }
            let mut events = SmallVec::<[FastPathInputEvent; 2]>::new();
            events.push(FastPathInputEvent::KeyboardEvent(flags, scancode));
            send_rdp_input(input_tx, RdpInputEvent::FastPath(events))?;
            Ok(false)
        }
        HelperCommand::Pointer { x, y, buttons } => {
            let (x, y) = bounded_rdp_point(x, y, *current_display);
            let events = pointer_events(x, y, buttons, *last_buttons);
            send_rdp_input(input_tx, RdpInputEvent::FastPath(events))?;
            *last_buttons = buttons;
            Ok(false)
        }
        HelperCommand::Wheel { x, y, delta } => {
            let (x, y) = bounded_rdp_point(x, y, *current_display);
            send_rdp_input(
                input_tx,
                RdpInputEvent::FastPath(smallvec::smallvec![wheel_event(x, y, delta),]),
            )?;
            Ok(false)
        }
        HelperCommand::Text { text } => {
            for unit in text.encode_utf16() {
                send_rdp_input(
                    input_tx,
                    RdpInputEvent::FastPath(smallvec::smallvec![
                        FastPathInputEvent::UnicodeKeyboardEvent(KeyboardFlags::empty(), unit),
                        FastPathInputEvent::UnicodeKeyboardEvent(KeyboardFlags::RELEASE, unit),
                    ]),
                )?;
            }
            Ok(false)
        }
        command @ (HelperCommand::Clipboard { .. }
        | HelperCommand::OfferFiles { .. }
        | HelperCommand::SaveFiles { .. }
        | HelperCommand::CancelFiles) => {
            let Some(clipboard) = clipboard else {
                send_error(stdout, "The clipboard is off for this session").await?;
                return Ok(false);
            };
            match command {
                HelperCommand::Clipboard { text } => clipboard.offer_text(&text),
                HelperCommand::OfferFiles { paths } => clipboard.offer_files(paths),
                HelperCommand::SaveFiles { folder } => clipboard.save_files(PathBuf::from(folder)),
                _ => clipboard.cancel(),
            }
            Ok(false)
        }
        HelperCommand::Start { .. } => Ok(false),
    }
}

fn rdp_keyboard_scancode(scancode: u32) -> Option<(u8, bool)> {
    rdp_scancode_parts(scancode)
}

/// Keep pointer coordinates inside the currently negotiated desktop surface.
///
/// The Tauri boundary uses u16 values, but that type alone still permits a
/// coordinate beyond a smaller remote framebuffer after a resize race. Clamp
/// rather than drop the event so a release can always reach the last pixel.
fn bounded_rdp_point(x: u16, y: u16, display: DisplaySize) -> (u16, u16) {
    (
        x.min(display.width.saturating_sub(1)),
        y.min(display.height.saturating_sub(1)),
    )
}

fn send_rdp_input(input_tx: &RdpInput, event: RdpInputEvent) -> Result<(), RdpInputError> {
    input_tx
        .queue
        .send(event)
        .map_err(|_| RdpInputError("RDP input channel is unavailable"))
}

async fn stop_client(input_tx: &RdpInput, client_task: &mut tokio::task::JoinHandle<()>) {
    stop_client_with_grace(input_tx, client_task, STOP_GRACE_PERIOD).await;
}

async fn stop_client_with_grace(
    input_tx: &RdpInput,
    client_task: &mut tokio::task::JoinHandle<()>,
    grace_period: Duration,
) {
    input_tx.rdp.request_close();
    if timeout(grace_period, &mut *client_task).await.is_err() {
        client_task.abort();
        let _ = client_task.await;
    }
}

fn build_config(
    arguments: &Arguments,
    display: DisplaySize,
    credential: &HelperCredential,
    gateway_credential: Option<&HelperCredential>,
    refused: &RefusedCertificate,
) -> Result<ironrdp_client::config::Config, Box<dyn Error>> {
    let mut builder = ConfigBuilder::new()
        .with_destination(Destination::from_parts(
            arguments.host.clone(),
            arguments.port,
        ))
        .with_username(arguments.username.clone())
        .with_password(credential.password().to_owned())
        .with_client_build(1)
        .with_client_dir("MobaRust")
        .with_client_name("MobaRust")
        .with_platform(MajorPlatformType::UNSPECIFIED)
        .with_keyboard_type(KeyboardType::IBM_ENHANCED)
        .with_color_depth(u32::from(arguments.color_depth))
        .with_desktop_width(display.width & !1)
        .with_desktop_height(display.height)
        .with_tls(true)
        .with_credssp(true)
        // Servers without Network Level Authentication sign in with it. It travels inside of TLS.
        .with_autologon(true)
        .with_certificate_validation(ironrdp_tls::CertificateValidation::Strict)
        .with_certificate_validation_callback(refused.check(arguments))
        .with_server_pointer(true)
        .with_pointer_software_rendering(false)
        .with_graphics_pipeline(true)
        .with_local_time_zone(true)
        .with_input_keepalive_interval(KEEP_ALIVE)
        .with_keyboard_layout(arguments.keyboard_layout.unwrap_or(US_KEYBOARD))
        .with_clipboard(if arguments.clipboard_enabled {
            ClipboardType::Enable
        } else {
            ClipboardType::Disable
        });
    if let Some(port) = arguments.tunnel_port {
        builder = builder.with_initial_tcp_destination(Destination::from_parts("127.0.0.1", port));
    }
    if let Some(domain) = arguments.domain.as_deref() {
        builder = builder.with_domain(domain);
    }
    if let Some(endpoint) = arguments.gateway_endpoint.as_deref() {
        let gateway_username = arguments
            .gateway_username
            .as_deref()
            .ok_or("RDP gateway username is missing")?;
        let gateway_credential = gateway_credential.ok_or("RDP gateway credential is missing")?;
        builder = builder
            .with_gateway_username(gateway_username)
            .with_gateway_password(gateway_credential.password())
            .with_transport(TransportKind::Gateway {
                endpoint: endpoint.to_owned(),
                prefer_direct: false,
            });
    }
    Ok(builder.build()?)
}

fn unsupported_option(arguments: &Arguments) -> Option<&'static str> {
    if arguments.audio_requested {
        return Some(AUDIO_UNSUPPORTED);
    }

    if arguments.tunnel_port.is_some() && arguments.gateway_endpoint.is_some() {
        return Some("A gateway cannot be used inside of an SSH tunnel");
    }
    None
}

fn tls_certificate_override_present() -> bool {
    std::env::vars_os().any(|(name, _)| is_tls_certificate_override(&name))
}

fn is_tls_certificate_override(name: &std::ffi::OsStr) -> bool {
    matches!(
        name.to_string_lossy().to_ascii_uppercase().as_str(),
        "SSL_CERT_FILE" | "SSL_CERT_DIR"
    )
}

/// Remembers the certificate that stopped the connection, so the user can judge it.
#[derive(Clone, Default)]
struct RefusedCertificate(Arc<Mutex<Option<CertificateProblem>>>);

#[derive(Debug, PartialEq, Eq)]
enum CertificateProblem {
    Server(Refusal),
    /// A gateway, or a server that the first one sends to. Only the system can trust these.
    Other,
}

impl RefusedCertificate {
    fn take(&self) -> Option<CertificateProblem> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner).take()
    }

    /// Runs only for a certificate that the system does not trust.
    fn check(&self, arguments: &Arguments) -> ironrdp_tls::CertificateValidationCallback {
        let own = [
            arguments.host.clone(),
            format!("{}:{}", arguments.host, arguments.port),
            format!("[{}]:{}", arguments.host, arguments.port),
        ];
        let trusted = arguments.trusted_certificate.clone();
        let problem = Arc::clone(&self.0);
        Arc::new(move |certificate, endpoint, reason| {
            let fingerprint = fingerprint(certificate);
            let is_own = own.iter().any(|name| name == endpoint);
            if is_own
                && trusted
                    .as_ref()
                    .is_some_and(|known| known.eq_ignore_ascii_case(&fingerprint))
            {
                return true;
            }
            *problem.lock().unwrap_or_else(PoisonError::into_inner) = Some(if is_own {
                CertificateProblem::Server(Refusal::Certificate {
                    fingerprint,
                    reason: certificate_reason(reason).into(),
                    changed: trusted.is_some(),
                })
            } else {
                CertificateProblem::Other
            });
            false
        })
    }
}

fn certificate_reason(error: &str) -> &'static str {
    if error.contains("NotValidYet") || error.contains("not valid yet") {
        "it is not valid yet"
    } else if error.contains("Expired") || error.contains("expired") {
        "it has expired"
    } else if error.contains("NotValidForName") || error.contains("not valid for name") {
        "it belongs to another server name"
    } else if error.contains("Revoked") {
        "it was withdrawn"
    } else {
        "nobody this computer trusts has signed it"
    }
}

#[derive(Debug, PartialEq, Eq)]
enum Failure {
    Refused(Refusal),
    /// Another try gives the same answer.
    Final(&'static str),
    Broken(&'static str),
}

fn rdp_failure(error: &ConnectorError, certificate: Option<CertificateProblem>) -> Failure {
    match certificate {
        Some(CertificateProblem::Server(refusal)) => return Failure::Refused(refusal),
        Some(CertificateProblem::Other) => {
            return Failure::Final(
                "This computer does not trust the certificate of the gateway, or of the server that the connection was sent to",
            );
        }
        None => {}
    }
    let again = Failure::Refused(Refusal::SignIn {
        again: true,
        needs_name: false,
    });
    match error.kind() {
        ConnectorErrorKind::AccessDenied => again,
        ConnectorErrorKind::Credssp(error) => match error.nstatus.map(|status| status.0) {
            Some(0xC000_006E) => Failure::Final(
                "The server does not allow this account to sign in, for example because it has no password",
            ),
            Some(0xC000_006F) => Failure::Final("This account may not sign in at this time"),
            Some(0xC000_0071 | 0xC000_0224) => Failure::Final(
                "The password has expired. Change it on the server or with another program first",
            ),
            Some(0xC000_0072) => Failure::Final("This account is turned off"),
            Some(0xC000_0193) => Failure::Final("This account has expired"),
            Some(0xC000_0234) => Failure::Final(
                "This account is locked after too many wrong passwords. Wait, then try again",
            ),
            Some(0xC000_015B) => {
                Failure::Final("This account has no right to sign in through Remote Desktop")
            }
            Some(_) => again,
            None => match error.error_type {
                sspi::ErrorKind::TimeSkew => Failure::Final(
                    "The clocks of this computer and of the server are too far apart to sign in",
                ),
                _ => again,
            },
        },
        ConnectorErrorKind::Negotiation(_) => Failure::Final(
            "The server offers no kind of encryption that MobaRust accepts. It must allow TLS or Network Level Authentication",
        ),
        ConnectorErrorKind::Decode(_) | ConnectorErrorKind::Encode(_) => {
            Failure::Broken("RDP protocol data was invalid")
        }
        _ => Failure::Broken("RDP connection failed"),
    }
}

/// From `0x00RRGGBB` to the bytes of the wire.
fn rgba(buffer: &[u32]) -> Vec<u8> {
    let mut pixels = Vec::with_capacity(buffer.len() * 4);
    for pixel in buffer {
        let [_, red, green, blue] = pixel.to_be_bytes();
        pixels.extend_from_slice(&[red, green, blue, 0xff]);
    }
    pixels
}

fn pointer_events(
    x: u16,
    y: u16,
    buttons: u8,
    previous_buttons: u8,
) -> SmallVec<[FastPathInputEvent; 2]> {
    let mut events = SmallVec::new();
    events.push(FastPathInputEvent::MouseEvent(MousePdu {
        flags: PointerFlags::MOVE,
        number_of_wheel_rotation_units: 0,
        x_position: x,
        y_position: y,
    }));

    for (mask, button) in [
        (0b001u8, PointerFlags::LEFT_BUTTON),
        (0b010u8, PointerFlags::RIGHT_BUTTON),
        (0b100u8, PointerFlags::MIDDLE_BUTTON_OR_WHEEL),
    ] {
        if (buttons ^ previous_buttons) & mask != 0 {
            let mut flags = button;
            if buttons & mask != 0 {
                flags |= PointerFlags::DOWN;
            }
            events.push(FastPathInputEvent::MouseEvent(MousePdu {
                flags,
                number_of_wheel_rotation_units: 0,
                x_position: x,
                y_position: y,
            }));
        }
    }
    events
}

fn wheel_event(x: u16, y: u16, delta: i16) -> FastPathInputEvent {
    FastPathInputEvent::MouseEvent(MousePdu {
        flags: PointerFlags::VERTICAL_WHEEL,
        number_of_wheel_rotation_units: delta,
        x_position: x,
        y_position: y,
    })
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

fn parse_arguments<I>(arguments: I) -> Result<Arguments, ArgumentError>
where
    I: IntoIterator<Item = String>,
{
    let mut host = None;
    let mut port = None;
    let mut username = None;
    let mut domain = None;
    let mut gateway_endpoint = None;
    let mut gateway_username = None;
    let mut width = 1280u16;
    let mut height = 720u16;
    let mut color_depth = 32u16;
    let mut audio_requested = false;
    let mut clipboard_enabled = false;
    let mut reconnect_enabled = DEFAULT_REMOTE_DESKTOP_RECONNECT_ENABLED;
    let mut reconnect_attempts = DEFAULT_REMOTE_DESKTOP_RECONNECT_ATTEMPTS;
    let mut trusted_certificate = None;
    let mut tunnel_port = None;
    let mut keyboard_layout = None;
    let mut iterator = arguments.into_iter();

    while let Some(argument) = iterator.next() {
        match argument.as_str() {
            "--mobarust-protocol" => {
                if next_argument(&mut iterator, "--mobarust-protocol")? != "rdp" {
                    return Err(ArgumentError(
                        "only the rdp helper protocol is supported".into(),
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
                username = Some(validated_text(
                    "username",
                    &next_argument(&mut iterator, "--username")?,
                    MAX_USERNAME_BYTES,
                )?)
            }
            "--domain" => {
                domain = Some(validated_text(
                    "domain",
                    &next_argument(&mut iterator, "--domain")?,
                    MAX_DOMAIN_BYTES,
                )?)
            }
            "--gateway-endpoint" => {
                let endpoint = next_argument(&mut iterator, "--gateway-endpoint")?;
                if endpoint.len() > MAX_GATEWAY_ENDPOINT_BYTES {
                    return Err(ArgumentError("invalid gateway endpoint".into()));
                }
                validate_gateway_endpoint(&endpoint)
                    .map_err(|_| ArgumentError("invalid gateway endpoint".into()))?;
                gateway_endpoint = Some(endpoint);
            }
            "--gateway-username" => {
                gateway_username = Some(validated_text(
                    "gateway username",
                    &next_argument(&mut iterator, "--gateway-username")?,
                    MAX_USERNAME_BYTES,
                )?)
            }
            "--width" => width = parse_u16("width", &next_argument(&mut iterator, "--width")?)?,
            "--height" => height = parse_u16("height", &next_argument(&mut iterator, "--height")?)?,
            "--color-depth" => {
                color_depth = parse_u16(
                    "color depth",
                    &next_argument(&mut iterator, "--color-depth")?,
                )?
            }
            "--trusted-certificate" => {
                let text = next_argument(&mut iterator, "--trusted-certificate")?;
                if !fingerprint_is_valid(&text) {
                    return Err(ArgumentError("invalid trusted certificate".into()));
                }
                trusted_certificate = Some(text);
            }
            "--tunnel-port" => {
                tunnel_port = Some(parse_u16(
                    "tunnel port",
                    &next_argument(&mut iterator, "--tunnel-port")?,
                )?)
            }
            "--keyboard-layout" => {
                keyboard_layout = Some(
                    next_argument(&mut iterator, "--keyboard-layout")?
                        .parse::<u32>()
                        .map_err(|_| ArgumentError("invalid keyboard layout".into()))?,
                )
            }
            "--audio" => audio_requested = true,
            "--clipboard-enabled" => clipboard_enabled = true,
            "--reconnect-enabled" => reconnect_enabled = true,
            "--reconnect-disabled" => reconnect_enabled = false,
            "--reconnect-attempts" => {
                reconnect_attempts = parse_u8(
                    "reconnect attempts",
                    &next_argument(&mut iterator, "--reconnect-attempts")?,
                )?
            }
            // Do not echo the complete token: a caller must never be able to
            // turn a mistaken secret-bearing argument into a diagnostic leak.
            _ => return Err(ArgumentError("unknown helper argument".into())),
        }
    }

    let host = host.ok_or_else(|| ArgumentError("missing host".into()))?;
    rustls_pki_types::ServerName::try_from(host.as_str())
        .map_err(|_| ArgumentError("invalid host".into()))?;
    if gateway_endpoint.is_some() != gateway_username.is_some() {
        return Err(ArgumentError(
            "RDP gateway endpoint and username are both required".into(),
        ));
    }

    let arguments = Arguments {
        host,
        port: port.ok_or_else(|| ArgumentError("missing port".into()))?,
        username: username.ok_or_else(|| ArgumentError("missing username".into()))?,
        domain,
        gateway_endpoint,
        gateway_username,
        display: DisplaySize { width, height },
        color_depth,
        audio_requested,
        clipboard_enabled,
        reconnect_enabled,
        reconnect_attempts,
        trusted_certificate,
        tunnel_port,
        keyboard_layout,
    };
    arguments
        .display
        .validate()
        .map_err(|error| ArgumentError(error.to_string()))?;
    validate_rdp_color_depth(arguments.color_depth)
        .map_err(|error| ArgumentError(error.to_string()))?;
    ReconnectPolicy {
        enabled: arguments.reconnect_enabled,
        attempts: arguments.reconnect_attempts,
    }
    .validate()
    .map_err(|_| ArgumentError("invalid reconnect policy".into()))?;
    Ok(arguments)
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
    if value.trim().is_empty()
        || value != value.trim()
        || value.len() > max_bytes
        || value.chars().any(char::is_control)
    {
        return Err(ArgumentError(format!("invalid {name}")));
    }
    Ok(value.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parser_accepts_only_non_secret_metadata() {
        let arguments = parse_arguments(
            [
                "--mobarust-protocol",
                "rdp",
                "--host",
                "127.0.0.1",
                "--port",
                "3389",
                "--username",
                "fixture-user",
                "--domain",
                "FIXTURE",
                "--width",
                "1280",
                "--height",
                "720",
                "--color-depth",
                "32",
            ]
            .into_iter()
            .map(String::from),
        )
        .unwrap();

        assert_eq!(arguments.host, "127.0.0.1");
        assert_eq!(arguments.username, "fixture-user");
        assert_eq!(
            arguments.display,
            (DisplaySize {
                width: 1280,
                height: 720
            })
        );
        assert!(arguments.reconnect_enabled);
        assert_eq!(arguments.reconnect_attempts, 3);
    }

    #[test]
    fn parser_accepts_explicit_bounded_reconnect_policy() {
        let arguments = parse_arguments(
            [
                "--mobarust-protocol",
                "rdp",
                "--host",
                "127.0.0.1",
                "--port",
                "3389",
                "--username",
                "fixture-user",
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
                "rdp",
                "--host",
                "127.0.0.1",
                "--port",
                "3389",
                "--username",
                "fixture-user",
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
            "rdp".into(),
            "--host".into(),
            oversized_host.clone(),
            "--port".into(),
            "3389".into(),
            "--username".into(),
            "fixture-user".into(),
        ])
        .unwrap_err();
        assert_eq!(error.to_string(), "invalid host");
        assert!(!error.to_string().contains(&oversized_host));
    }

    #[test]
    fn parser_accepts_hostname_and_ip_targets_without_resolving_them() {
        let documentation_address = std::net::Ipv4Addr::new(192, 0, 2, 10).to_string();
        for host in ["example.invalid", documentation_address.as_str(), "::1"] {
            let arguments = parse_arguments(
                [
                    "--mobarust-protocol",
                    "rdp",
                    "--host",
                    host,
                    "--port",
                    "3389",
                    "--username",
                    "fixture-user",
                ]
                .into_iter()
                .map(String::from),
            )
            .unwrap();
            assert_eq!(arguments.host, host);
        }
    }

    #[test]
    fn parser_accepts_an_explicit_gateway_endpoint_without_credentials_in_argv() {
        let arguments = parse_arguments(
            [
                "--mobarust-protocol",
                "rdp",
                "--host",
                "example.invalid",
                "--port",
                "3389",
                "--username",
                "fixture-user",
                "--gateway-endpoint",
                "gateway.invalid:443",
                "--gateway-username",
                "gateway-user",
            ]
            .into_iter()
            .map(String::from),
        )
        .unwrap();
        assert_eq!(
            arguments.gateway_endpoint.as_deref(),
            Some("gateway.invalid:443")
        );
        assert_eq!(arguments.gateway_username.as_deref(), Some("gateway-user"));
    }

    #[test]
    fn parser_rejects_an_incomplete_gateway_endpoint_pair() {
        let error = parse_arguments(
            [
                "--mobarust-protocol",
                "rdp",
                "--host",
                "example.invalid",
                "--port",
                "3389",
                "--username",
                "fixture-user",
                "--gateway-endpoint",
                "gateway.invalid:443",
            ]
            .into_iter()
            .map(String::from),
        )
        .unwrap_err();
        assert_eq!(
            error.to_string(),
            "RDP gateway endpoint and username are both required"
        );
    }

    #[test]
    fn parser_rejects_invalid_server_names_before_connecting_without_echoing_them() {
        let invalid_host = "not a valid/server name";
        let error = parse_arguments(
            [
                "--mobarust-protocol",
                "rdp",
                "--host",
                invalid_host,
                "--port",
                "3389",
                "--username",
                "fixture-user",
            ]
            .into_iter()
            .map(String::from),
        )
        .unwrap_err();
        assert_eq!(error.to_string(), "invalid host");
        assert!(!error.to_string().contains(invalid_host));
    }

    #[test]
    fn parser_rejects_outer_whitespace_in_connection_metadata() {
        let error = parse_arguments(
            [
                "--mobarust-protocol",
                "rdp",
                "--host",
                "127.0.0.1",
                "--port",
                "3389",
                "--username",
                "fixture-user ",
            ]
            .into_iter()
            .map(String::from),
        )
        .unwrap_err();
        assert_eq!(error.to_string(), "invalid username");
    }

    #[test]
    fn parser_rejects_unsupported_color_depth() {
        let error = parse_arguments(
            [
                "--mobarust-protocol",
                "rdp",
                "--host",
                "127.0.0.1",
                "--port",
                "3389",
                "--username",
                "fixture-user",
                "--color-depth",
                "24",
            ]
            .into_iter()
            .map(String::from),
        )
        .unwrap_err();
        assert!(error.to_string().contains("16 or 32"));
    }

    #[test]
    fn audio_option_is_reported_as_unsupported_instead_of_ignored() {
        let arguments = parse_arguments(
            [
                "--mobarust-protocol",
                "rdp",
                "--host",
                "127.0.0.1",
                "--port",
                "3389",
                "--username",
                "fixture-user",
                "--audio",
            ]
            .into_iter()
            .map(String::from),
        )
        .unwrap();
        assert_eq!(unsupported_option(&arguments), Some(AUDIO_UNSUPPORTED));
    }

    #[test]
    fn validated_tls_candidate_accepts_hostname_and_ip_metadata_without_network_io() {
        let mut arguments = Arguments {
            host: "example.invalid".into(),
            port: 3389,
            username: "fixture-user".into(),
            domain: None,
            gateway_endpoint: None,
            gateway_username: None,
            display: DisplaySize {
                width: 320,
                height: 200,
            },
            color_depth: 32,
            audio_requested: false,
            clipboard_enabled: false,
            reconnect_enabled: true,
            reconnect_attempts: 3,
            trusted_certificate: None,
            tunnel_port: None,
            keyboard_layout: None,
        };
        assert_eq!(unsupported_option(&arguments), None);

        arguments.host = std::net::Ipv4Addr::new(192, 0, 2, 10).to_string();
        assert_eq!(unsupported_option(&arguments), None);
        arguments.host = "localhost".into();
        assert_eq!(unsupported_option(&arguments), None);
    }

    #[test]
    fn rdp_config_preserves_hostname_metadata_without_connecting() {
        let arguments = Arguments {
            host: "example.invalid".into(),
            port: 3389,
            username: "fixture-user".into(),
            domain: None,
            gateway_endpoint: None,
            gateway_username: None,
            display: DisplaySize {
                width: 320,
                height: 200,
            },
            color_depth: 32,
            audio_requested: false,
            clipboard_enabled: false,
            reconnect_enabled: true,
            reconnect_attempts: 3,
            trusted_certificate: None,
            tunnel_port: None,
            keyboard_layout: None,
        };

        assert!(
            build_config(
                &arguments,
                arguments.display,
                &HelperCredential::new("fixture-secret"),
                None,
                &RefusedCertificate::default(),
            )
            .is_ok()
        );
    }

    #[test]
    fn rdp_config_selects_gateway_transport_and_keeps_password_native() {
        let arguments = Arguments {
            host: "example.invalid".into(),
            port: 3389,
            username: "fixture-user".into(),
            domain: None,
            gateway_endpoint: Some("gateway.invalid:443".into()),
            gateway_username: Some("gateway-user".into()),
            display: DisplaySize {
                width: 320,
                height: 200,
            },
            color_depth: 32,
            audio_requested: false,
            clipboard_enabled: false,
            reconnect_enabled: true,
            reconnect_attempts: 3,
            trusted_certificate: None,
            tunnel_port: None,
            keyboard_layout: None,
        };

        let gateway = HelperCredential::gateway("fixture-gateway-secret");
        let config = build_config(
            &arguments,
            arguments.display,
            &HelperCredential::new("fixture-session-secret"),
            Some(&gateway),
            &RefusedCertificate::default(),
        )
        .unwrap();
        let _ = config;
        assert_eq!(gateway.kind(), HelperCredentialKind::Gateway);
    }

    #[test]
    fn ambient_certificate_overrides_are_not_allowed() {
        for name in ["SSL_CERT_FILE", "ssl_cert_dir"] {
            assert!(is_tls_certificate_override(std::ffi::OsStr::new(name)));
        }
        assert!(!is_tls_certificate_override(std::ffi::OsStr::new("PATH")));
    }

    #[test]
    fn framebuffer_conversion_is_explicit_rgba() {
        assert_eq!(
            rgba(&[0x0011_2233, 0xff00_00ff]),
            [0x11, 0x22, 0x33, 0xff, 0, 0, 0xff, 0xff]
        );
    }

    #[test]
    fn pointer_events_send_move_and_only_changed_buttons() {
        let events = pointer_events(10, 20, 0b001, 0);
        assert_eq!(events.len(), 2);
        assert!(
            matches!(events[0], FastPathInputEvent::MouseEvent(MousePdu { flags, .. }) if flags == PointerFlags::MOVE)
        );
        assert!(
            matches!(events[1], FastPathInputEvent::MouseEvent(MousePdu { flags, .. }) if flags.contains(PointerFlags::LEFT_BUTTON) && flags.contains(PointerFlags::DOWN))
        );
    }

    #[test]
    fn pointer_coordinates_are_clamped_to_the_current_display() {
        let display = DisplaySize {
            width: 1280,
            height: 720,
        };
        assert_eq!(bounded_rdp_point(0, 0, display), (0, 0));
        assert_eq!(bounded_rdp_point(65_535, 65_535, display), (1279, 719));

        let events = pointer_events(1279, 719, 0, 0);
        assert!(matches!(
            events[0],
            FastPathInputEvent::MouseEvent(MousePdu {
                x_position: 1279,
                y_position: 719,
                ..
            })
        ));
    }

    #[test]
    fn extended_keyboard_scancodes_set_the_rdp_extended_flag() {
        assert_eq!(rdp_keyboard_scancode(0x148), Some((0x48, true)));
        assert_eq!(rdp_keyboard_scancode(0x4b), Some((0x4b, false)));
        assert!(rdp_keyboard_scancode(0x1ff).is_none());
    }

    #[test]
    fn wheel_events_use_bounded_vertical_rotation_units() {
        assert!(matches!(
            wheel_event(10, 20, 120),
            FastPathInputEvent::MouseEvent(MousePdu {
                flags,
                number_of_wheel_rotation_units: 120,
                x_position: 10,
                y_position: 20,
            }) if flags == PointerFlags::VERTICAL_WHEEL
        ));
        assert!(matches!(
            wheel_event(10, 20, -120),
            FastPathInputEvent::MouseEvent(MousePdu {
                flags,
                number_of_wheel_rotation_units: -120,
                ..
            }) if flags == PointerFlags::VERTICAL_WHEEL
        ));
    }

    #[test]
    fn failures_ask_for_a_password_only_when_another_one_can_help() {
        let failure = |kind| rdp_failure(&ConnectorError::new("fixture", kind), None);
        let again = Failure::Refused(Refusal::SignIn {
            again: true,
            needs_name: false,
        });
        assert_eq!(failure(ConnectorErrorKind::AccessDenied), again);
        let status = |code| {
            failure(ConnectorErrorKind::Credssp(sspi::Error::new_with_nstatus(
                sspi::ErrorKind::InvalidToken,
                "secret detail",
                sspi::credssp::NStatusCode(code),
            )))
        };
        assert_eq!(status(0xC000_006D), again);
        for code in [0xC000_006E, 0xC000_0071, 0xC000_0072, 0xC000_0234] {
            assert!(matches!(status(code), Failure::Final(_)), "{code:x}");
        }
        assert_eq!(
            failure(ConnectorErrorKind::Reason("secret detail".into())),
            Failure::Broken("RDP connection failed")
        );
    }

    #[test]
    fn only_the_trusted_certificate_of_the_server_itself_is_accepted() {
        let mut arguments = parse_arguments(
            "--mobarust-protocol rdp --host rdp.example --port 3389 --username user"
                .split(' ')
                .map(String::from),
        )
        .unwrap();
        let refused = RefusedCertificate::default();
        let print = fingerprint(b"certificate");
        assert!(!refused.check(&arguments)(
            b"certificate",
            "rdp.example:3389",
            "invalid peer certificate: UnknownIssuer"
        ));
        assert_eq!(
            refused.take(),
            Some(CertificateProblem::Server(Refusal::Certificate {
                fingerprint: print.clone(),
                reason: "nobody this computer trusts has signed it".into(),
                changed: false,
            }))
        );
        arguments.trusted_certificate = Some(print);
        assert!(refused.check(&arguments)(
            b"certificate",
            "rdp.example:3389",
            ""
        ));
        assert_eq!(refused.take(), None);
        assert!(!refused.check(&arguments)(
            b"certificate",
            "gateway.example:443",
            ""
        ));
        assert_eq!(refused.take(), Some(CertificateProblem::Other));
        assert!(!refused.check(&arguments)(
            b"another",
            "rdp.example:3389",
            "Expired"
        ));
        assert!(matches!(
            refused.take(),
            Some(CertificateProblem::Server(Refusal::Certificate {
                changed: true,
                ..
            }))
        ));
    }

    #[test]
    fn reconnect_backoff_is_exponential_and_saturating() {
        assert_eq!(reconnect_delay(0), Duration::from_millis(250));
        assert_eq!(reconnect_delay(1), Duration::from_millis(500));
        assert_eq!(reconnect_delay(2), Duration::from_secs(1));
        assert!(reconnect_delay(10) >= reconnect_delay(2));
    }

    #[test]
    fn reconnect_budget_is_bounded_until_a_retry_reaches_active() {
        let policy = ReconnectPolicy::default();
        assert_eq!(next_reconnect_attempt(0, false, policy), Some(1));
        assert_eq!(next_reconnect_attempt(1, false, policy), Some(2));
        assert_eq!(next_reconnect_attempt(2, false, policy), Some(3));
        assert_eq!(next_reconnect_attempt(3, false, policy), None);
        assert_eq!(next_reconnect_attempt(3, true, policy), Some(1));
        assert_eq!(
            next_reconnect_attempt(
                0,
                false,
                ReconnectPolicy {
                    enabled: false,
                    attempts: 10,
                },
            ),
            None
        );
        assert_eq!(
            next_reconnect_attempt(
                0,
                false,
                ReconnectPolicy {
                    enabled: true,
                    attempts: 0,
                },
            ),
            None
        );
    }

    #[tokio::test]
    async fn reconnect_backoff_honors_stop_without_waiting_for_the_delay() {
        let (sender, mut receiver) = mpsc::channel(1);
        sender
            .send(Incoming::Command(HelperCommand::Stop))
            .await
            .unwrap();
        let mut stdout = tokio::io::sink();
        let started = std::time::Instant::now();

        assert!(
            !wait_rdp_reconnect_backoff(Duration::from_secs(30), &mut stdout, &mut receiver,)
                .await
                .unwrap()
        );
        assert!(started.elapsed() < Duration::from_secs(2));
    }

    /// Runs one command against a queue that the test reads.
    async fn input_of(
        command: HelperCommand,
    ) -> (Result<bool, String>, Vec<RdpInputEvent>, Vec<u8>) {
        LocalSet::new()
            .run_until(async {
                let (rdp, mut events) = RdpInputSender::channel(8);
                let input = RdpInput::new(rdp);
                let mut display = DisplaySize {
                    width: 640,
                    height: 480,
                };
                let mut task = tokio::spawn(async {});
                let mut output = Vec::new();
                let result = handle_command(
                    command,
                    &input,
                    None,
                    &mut display,
                    &mut 0,
                    &mut output,
                    &mut task,
                )
                .await
                .map_err(|error| error.to_string());
                tokio::time::sleep(Duration::from_millis(20)).await;
                let mut received = Vec::new();
                while let Ok(event) = events.try_recv() {
                    received.push(event);
                }
                (result, received, output)
            })
            .await
    }

    #[tokio::test]
    async fn typed_characters_keep_their_order_and_need_no_layout() {
        let (result, events, _) = input_of(HelperCommand::Text {
            text: "é😀".to_owned().into(),
        })
        .await;
        assert_eq!(result, Ok(false));
        let units: Vec<u16> = events
            .iter()
            .map(|event| match event {
                RdpInputEvent::FastPath(events) => match events[..] {
                    [
                        FastPathInputEvent::UnicodeKeyboardEvent(down, unit),
                        FastPathInputEvent::UnicodeKeyboardEvent(up, _),
                    ] if down.is_empty() && up == KeyboardFlags::RELEASE => unit,
                    _ => panic!("a pressed and released character"),
                },
                _ => panic!("keyboard input"),
            })
            .collect();
        assert_eq!(units, "é😀".encode_utf16().collect::<Vec<_>>());
    }

    #[tokio::test]
    async fn the_clipboard_stays_shut_without_the_option() {
        let (result, events, output) = input_of(HelperCommand::Clipboard {
            text: "secret-text".to_owned().into(),
        })
        .await;
        assert_eq!(result, Ok(false));
        assert!(events.is_empty());
        let event = mobarust_remote_desktop::decode_event_frame(&output).unwrap();
        assert!(
            matches!(event, HelperEvent::Diagnostic { message, .. } if !message.contains("secret"))
        );
    }

    #[tokio::test]
    async fn an_invalid_size_never_reaches_the_server() {
        let resize = |width| HelperCommand::Resize {
            display: DisplaySize { width, height: 600 },
            scale: 150,
        };
        let (result, events, _) = input_of(resize(100)).await;
        assert!(result.is_err());
        assert!(events.is_empty());
        let (_, events, _) = input_of(resize(801)).await;
        assert!(matches!(
            events[..],
            [RdpInputEvent::Resize {
                width: 800,
                scale_factor: 150,
                ..
            }]
        ));
    }

    #[tokio::test]
    async fn stalled_loopback_handshake_is_aborted_by_the_startup_timeout() {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .unwrap();
        let port = listener.local_addr().unwrap().port();
        let arguments = Arguments {
            host: "127.0.0.1".into(),
            port,
            username: "fixture-user".into(),
            domain: None,
            gateway_endpoint: None,
            gateway_username: None,
            display: DisplaySize {
                width: 320,
                height: 200,
            },
            color_depth: 32,
            audio_requested: false,
            clipboard_enabled: false,
            reconnect_enabled: true,
            reconnect_attempts: 3,
            trusted_certificate: None,
            tunnel_port: None,
            keyboard_layout: None,
        };
        let (_incoming_tx, mut incoming_rx) = mpsc::channel(1);
        let mut stdout = tokio::io::sink();
        let started = std::time::Instant::now();

        LocalSet::new()
            .run_until(run_rdp_session_with_policy(
                &arguments,
                arguments.display,
                HelperCredential::new("fixture-secret"),
                None,
                &mut stdout,
                &mut incoming_rx,
                RdpSessionPolicy {
                    reconnect: ReconnectPolicy::default(),
                    startup_timeout: Duration::from_millis(40),
                    startup_stop_grace: Duration::from_millis(40),
                },
            ))
            .await
            .unwrap();

        assert!(started.elapsed() < Duration::from_secs(2));
        drop(listener);
    }
}
