//! Bounded, administration-focused network diagnostics.
//!
//! This crate deliberately does not provide an unrestricted scanner. Every
//! scan has an explicit host, an explicit bounded port range, a timeout, and a
//! cancellation receiver. Tests use loopback listeners only.

mod dns;
mod wake;

use std::io;
use std::net::IpAddr;
use std::process::{Output, Stdio};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use thiserror::Error;
use tokio::io::AsyncReadExt;
use tokio::net::{TcpStream, lookup_host};
use tokio::process::Command;
use tokio::sync::watch;
use tokio::task::JoinSet;
use tokio::time::Instant;

pub use dns::{DnsRecord, lookup_records};
pub use wake::wake;

const MAX_PORTS_PER_SCAN: u16 = 4096;
const MAX_CONCURRENCY: usize = 128;
const MAX_TRACE_HOPS: u8 = 32;
const MAX_TRACE_LINES: usize = 64;
const MAX_TRACE_LINE_BYTES: usize = 256;
const MAX_DIAGNOSTIC_OUTPUT_BYTES: usize = 64 * 1024;

#[derive(Debug, Error)]
pub enum NetworkDiagnosticError {
    #[error("network diagnostic target is invalid")]
    InvalidTarget,
    #[error("port range is invalid or exceeds the bounded diagnostic limit")]
    InvalidPortRange,
    #[error("network diagnostic timed out")]
    Timeout,
    #[error("DNS lookup failed")]
    Resolution,
    #[error("network diagnostic was cancelled")]
    Cancelled,
    #[error("network diagnostic worker failed")]
    Worker,
    #[error("network diagnostic process failed")]
    Process,
    #[error("network diagnostic output exceeded the safety limit")]
    OutputTooLarge,
    #[error("the hardware address has six pairs of digits, for example 00:1A:2B:3C:4D:5E")]
    InvalidMac,
    #[error("the packet could not be sent: {0}")]
    Send(io::Error),
    #[error("the DNS server did not answer the question: {0}")]
    Lookup(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TcpCheckOptions {
    pub host: String,
    pub port: u16,
    pub timeout: Duration,
}

impl TcpCheckOptions {
    pub fn validate(&self) -> Result<(), NetworkDiagnosticError> {
        validate_host(&self.host)?;
        if self.port == 0 || self.timeout.is_zero() {
            return Err(NetworkDiagnosticError::InvalidTarget);
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TcpPortStatus {
    Open,
    Closed,
    TimedOut,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TcpCheckResult {
    pub host: String,
    pub port: u16,
    pub status: TcpPortStatus,
}

pub async fn check_tcp(options: TcpCheckOptions) -> Result<TcpCheckResult, NetworkDiagnosticError> {
    options.validate()?;
    let host = options.host.clone();
    let status = match tokio::time::timeout(
        options.timeout,
        TcpStream::connect((options.host.as_str(), options.port)),
    )
    .await
    {
        Ok(Ok(stream)) => {
            drop(stream);
            TcpPortStatus::Open
        }
        Ok(Err(error)) => tcp_error_status(error.kind()),
        Err(_) => TcpPortStatus::TimedOut,
    };
    Ok(TcpCheckResult {
        host,
        port: options.port,
        status,
    })
}

fn tcp_error_status(kind: io::ErrorKind) -> TcpPortStatus {
    match kind {
        io::ErrorKind::ConnectionRefused => TcpPortStatus::Closed,
        io::ErrorKind::TimedOut | io::ErrorKind::WouldBlock => TcpPortStatus::TimedOut,
        _ => TcpPortStatus::Failed,
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PortScanOptions {
    pub host: String,
    pub start_port: u16,
    pub end_port: u16,
    pub concurrency: usize,
    pub timeout: Duration,
}

impl PortScanOptions {
    pub fn validate(&self) -> Result<(), NetworkDiagnosticError> {
        validate_host(&self.host)?;
        if self.start_port == 0
            || self.end_port < self.start_port
            || self
                .end_port
                .saturating_sub(self.start_port)
                .saturating_add(1)
                > MAX_PORTS_PER_SCAN
            || self.concurrency == 0
            || self.concurrency > MAX_CONCURRENCY
            || self.timeout.is_zero()
        {
            return Err(NetworkDiagnosticError::InvalidPortRange);
        }
        Ok(())
    }
}

/// Scans one explicit bounded TCP range. The caller owns cancellation and may
/// flip the watch value to `true`; all outstanding tasks are then aborted and
/// joined before returning.
pub async fn scan_tcp(
    options: PortScanOptions,
    cancellation: &mut watch::Receiver<bool>,
) -> Result<Vec<TcpCheckResult>, NetworkDiagnosticError> {
    scan_tcp_with_progress(options, cancellation, |_, _, _| {}).await
}

/// Scans one explicit bounded TCP range and calls `on_progress` after each
/// completed port. The callback is synchronous and must remain lightweight;
/// it is intended for a native event bridge rather than arbitrary work.
pub async fn scan_tcp_with_progress<F>(
    options: PortScanOptions,
    cancellation: &mut watch::Receiver<bool>,
    mut on_progress: F,
) -> Result<Vec<TcpCheckResult>, NetworkDiagnosticError>
where
    F: FnMut(&TcpCheckResult, usize, usize),
{
    options.validate()?;
    if *cancellation.borrow() {
        return Err(NetworkDiagnosticError::Cancelled);
    }

    let mut tasks = JoinSet::new();
    let mut next_port = Some(options.start_port);
    let mut results = Vec::new();
    let mut cancellation_closed = false;
    let total = usize::from(options.end_port - options.start_port) + 1;

    schedule_ports(&mut tasks, &options, &mut next_port);
    while !tasks.is_empty() {
        if cancellation_closed {
            if let Some(result) = tasks.join_next().await {
                let result = result.map_err(|_| NetworkDiagnosticError::Worker)??;
                on_progress(&result, results.len() + 1, total);
                results.push(result);
                schedule_ports(&mut tasks, &options, &mut next_port);
            }
            continue;
        }

        tokio::select! {
            changed = cancellation.changed() => {
                match changed {
                    Ok(()) if *cancellation.borrow() => {
                        tasks.abort_all();
                        while tasks.join_next().await.is_some() {}
                        return Err(NetworkDiagnosticError::Cancelled);
                    }
                    Ok(()) => {}
                    Err(_) => cancellation_closed = true,
                }
            }
            result = tasks.join_next() => {
                if let Some(result) = result {
                    let result = result.map_err(|_| NetworkDiagnosticError::Worker)??;
                    on_progress(&result, results.len() + 1, total);
                    results.push(result);
                    schedule_ports(&mut tasks, &options, &mut next_port);
                }
            }
        }
    }
    results.sort_by_key(|result| result.port);
    Ok(results)
}

fn schedule_ports(
    tasks: &mut JoinSet<Result<TcpCheckResult, NetworkDiagnosticError>>,
    options: &PortScanOptions,
    next_port: &mut Option<u16>,
) {
    while tasks.len() < options.concurrency {
        let Some(port) = *next_port else {
            break;
        };
        if port > options.end_port {
            break;
        }
        let check = TcpCheckOptions {
            host: options.host.clone(),
            port,
            timeout: options.timeout,
        };
        tasks.spawn(async move { check_tcp(check).await });
        *next_port = port.checked_add(1);
    }
}

pub async fn resolve_host(
    host: impl Into<String>,
    timeout: Duration,
) -> Result<Vec<IpAddr>, NetworkDiagnosticError> {
    let host = host.into();
    validate_host(&host)?;
    if timeout.is_zero() {
        return Err(NetworkDiagnosticError::InvalidTarget);
    }
    let addresses = tokio::time::timeout(timeout, lookup_host((host.as_str(), 0)))
        .await
        .map_err(|_| NetworkDiagnosticError::Timeout)?
        .map_err(|_| NetworkDiagnosticError::Resolution)?
        .map(|address| address.ip())
        .collect::<Vec<_>>();
    if addresses.is_empty() {
        return Err(NetworkDiagnosticError::Resolution);
    }
    Ok(addresses)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PingOptions {
    pub host: String,
    pub timeout: Duration,
}

impl PingOptions {
    pub fn validate(&self) -> Result<(), NetworkDiagnosticError> {
        validate_host(&self.host)?;
        if self.timeout.is_zero() {
            return Err(NetworkDiagnosticError::InvalidTarget);
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PingResult {
    pub host: String,
    pub reachable: bool,
    pub elapsed_ms: u64,
}

/// Runs one platform-native ping with one explicit echo request. The command
/// receives an argument array, never a shell string, and is killed when the
/// operation times out or is cancelled.
pub async fn ping(
    options: PingOptions,
    cancellation: &mut watch::Receiver<bool>,
) -> Result<PingResult, NetworkDiagnosticError> {
    options.validate()?;
    if *cancellation.borrow() {
        return Err(NetworkDiagnosticError::Cancelled);
    }
    let host = options.host.clone();
    let started = Instant::now();
    let output = run_diagnostic_command(
        ping_program(),
        ping_arguments(&options.host),
        options.timeout,
        cancellation,
    )
    .await?;
    Ok(PingResult {
        host,
        reachable: output.status.success(),
        elapsed_ms: started.elapsed().as_millis().min(u128::from(u64::MAX)) as u64,
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TracerouteOptions {
    pub host: String,
    pub timeout: Duration,
    pub max_hops: u8,
}

impl TracerouteOptions {
    pub fn validate(&self) -> Result<(), NetworkDiagnosticError> {
        validate_host(&self.host)?;
        if self.timeout.is_zero() || !(1..=MAX_TRACE_HOPS).contains(&self.max_hops) {
            return Err(NetworkDiagnosticError::InvalidTarget);
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TracerouteResult {
    pub host: String,
    pub reached: bool,
    pub hops: Vec<String>,
    pub elapsed_ms: u64,
}

/// Runs one bounded platform-native traceroute. Hop text is treated as
/// untrusted diagnostic output and is truncated before crossing the IPC
/// boundary.
pub async fn traceroute(
    options: TracerouteOptions,
    cancellation: &mut watch::Receiver<bool>,
) -> Result<TracerouteResult, NetworkDiagnosticError> {
    options.validate()?;
    if *cancellation.borrow() {
        return Err(NetworkDiagnosticError::Cancelled);
    }
    let started = Instant::now();
    let output = run_diagnostic_command(
        traceroute_program(),
        traceroute_arguments(&options.host, options.timeout, options.max_hops),
        options.timeout,
        cancellation,
    )
    .await?;
    let hops = bounded_trace_lines(&output.stdout);
    Ok(TracerouteResult {
        host: options.host,
        reached: output.status.success(),
        hops,
        elapsed_ms: started.elapsed().as_millis().min(u128::from(u64::MAX)) as u64,
    })
}

async fn run_diagnostic_command(
    program: &'static str,
    arguments: Vec<String>,
    timeout: Duration,
    cancellation: &mut watch::Receiver<bool>,
) -> Result<Output, NetworkDiagnosticError> {
    let child = Command::new(program)
        .args(arguments)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|_| NetworkDiagnosticError::Process)?;
    let mut output = Box::pin(read_bounded_command_output(child));
    let mut deadline = Box::pin(tokio::time::sleep(timeout));
    let mut cancellation_closed = false;

    loop {
        tokio::select! {
            result = &mut output => {
                return result;
            }
            changed = cancellation.changed(), if !cancellation_closed => {
                match changed {
                    Ok(()) if *cancellation.borrow() => return Err(NetworkDiagnosticError::Cancelled),
                    Ok(()) => {},
                    Err(_) => cancellation_closed = true,
                }
            }
            _ = &mut deadline => return Err(NetworkDiagnosticError::Timeout),
        }
    }
}

/// Read command output through a bounded pipe. Truncating after
/// `wait_with_output` is too late: a broken or unexpectedly verbose system
/// utility could already have forced an unbounded allocation in the native
/// process. Reading one byte beyond the limit lets this function distinguish a
/// complete result from an overflow, then kills and reaps the child.
async fn read_bounded_command_output(
    mut child: tokio::process::Child,
) -> Result<Output, NetworkDiagnosticError> {
    let stdout = child.stdout.take().ok_or(NetworkDiagnosticError::Process)?;
    let mut bytes = Vec::with_capacity(MAX_DIAGNOSTIC_OUTPUT_BYTES.min(8192));
    let limit = u64::try_from(MAX_DIAGNOSTIC_OUTPUT_BYTES)
        .expect("diagnostic output limit fits in u64")
        .saturating_add(1);
    let mut limited_stdout = stdout.take(limit);
    let read_result = limited_stdout.read_to_end(&mut bytes).await;

    // Some platform pipes report a read error when a producer is terminated
    // while the bounded reader is at its limit. The byte count is the
    // authoritative signal in that case; do not turn a controlled overflow
    // into an opaque process error.
    if bytes.len() > MAX_DIAGNOSTIC_OUTPUT_BYTES {
        let _ = child.kill().await;
        return Err(NetworkDiagnosticError::OutputTooLarge);
    }
    read_result.map_err(|_| NetworkDiagnosticError::Process)?;

    let status = child
        .wait()
        .await
        .map_err(|_| NetworkDiagnosticError::Process)?;
    Ok(Output {
        status,
        stdout: bytes,
        stderr: Vec::new(),
    })
}

#[cfg(unix)]
fn ping_program() -> &'static str {
    "ping"
}

#[cfg(windows)]
fn ping_program() -> &'static str {
    "ping.exe"
}

#[cfg(unix)]
fn ping_arguments(host: &str) -> Vec<String> {
    vec!["-n".into(), "-c".into(), "1".into(), host.into()]
}

#[cfg(windows)]
fn ping_arguments(host: &str) -> Vec<String> {
    vec!["-n".into(), "1".into(), host.into()]
}

#[cfg(unix)]
fn traceroute_program() -> &'static str {
    "traceroute"
}

#[cfg(windows)]
fn traceroute_program() -> &'static str {
    "tracert.exe"
}

#[cfg(unix)]
fn traceroute_arguments(host: &str, timeout: Duration, max_hops: u8) -> Vec<String> {
    let per_hop_seconds = timeout.as_secs().clamp(1, 60);
    vec![
        "-n".into(),
        "-m".into(),
        max_hops.to_string(),
        "-w".into(),
        per_hop_seconds.to_string(),
        host.into(),
    ]
}

#[cfg(windows)]
fn traceroute_arguments(host: &str, timeout: Duration, max_hops: u8) -> Vec<String> {
    vec![
        "-d".into(),
        "-h".into(),
        max_hops.to_string(),
        "-w".into(),
        timeout.as_millis().clamp(1, 60_000).to_string(),
        host.into(),
    ]
}

fn bounded_trace_lines(bytes: &[u8]) -> Vec<String> {
    String::from_utf8_lossy(bytes)
        .lines()
        .take(MAX_TRACE_LINES)
        .map(|line| {
            line.char_indices()
                .take_while(|(index, character)| {
                    index + character.len_utf8() <= MAX_TRACE_LINE_BYTES
                })
                .map(|(_, character)| character)
                .collect()
        })
        .collect()
}

fn validate_host(host: &str) -> Result<(), NetworkDiagnosticError> {
    if host.trim().is_empty()
        || host.trim() != host
        || host.starts_with('-')
        || host.len() > 253
        || host.contains('\0')
        || host.chars().any(char::is_control)
    {
        return Err(NetworkDiagnosticError::InvalidTarget);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpListener;

    #[test]
    fn diagnostic_host_validation_rejects_process_options_and_edge_whitespace() {
        for host in ["-f", " localhost", "localhost "] {
            assert!(
                matches!(
                    validate_host(host),
                    Err(NetworkDiagnosticError::InvalidTarget)
                ),
                "accepted invalid diagnostic host {host:?}"
            );
        }
    }

    #[test]
    fn options_require_explicit_bounded_targets() {
        let options = PortScanOptions {
            host: "127.0.0.1".into(),
            start_port: 1,
            end_port: MAX_PORTS_PER_SCAN,
            concurrency: MAX_CONCURRENCY,
            timeout: Duration::from_millis(25),
        };
        assert!(options.validate().is_ok());

        let mut invalid = options.clone();
        invalid.end_port = MAX_PORTS_PER_SCAN + 1;
        assert!(matches!(
            invalid.validate(),
            Err(NetworkDiagnosticError::InvalidPortRange)
        ));
        invalid.end_port = MAX_PORTS_PER_SCAN;
        invalid.host = "".into();
        assert!(matches!(
            invalid.validate(),
            Err(NetworkDiagnosticError::InvalidTarget)
        ));
    }

    #[test]
    fn tcp_checks_keep_immediate_failures_distinct_from_timeouts() {
        assert_eq!(
            tcp_error_status(io::ErrorKind::ConnectionRefused),
            TcpPortStatus::Closed
        );
        assert_eq!(
            tcp_error_status(io::ErrorKind::TimedOut),
            TcpPortStatus::TimedOut
        );
        assert_eq!(
            tcp_error_status(io::ErrorKind::PermissionDenied),
            TcpPortStatus::Failed
        );
    }

    #[test]
    fn diagnostic_errors_are_actionable_without_raw_system_details() {
        let errors = [
            NetworkDiagnosticError::Resolution,
            NetworkDiagnosticError::Worker,
            NetworkDiagnosticError::Process,
            NetworkDiagnosticError::OutputTooLarge,
        ];
        let messages = errors.iter().map(ToString::to_string).collect::<Vec<_>>();
        assert_eq!(messages[0], "DNS lookup failed");
        assert_eq!(messages[1], "network diagnostic worker failed");
        assert_eq!(messages[2], "network diagnostic process failed");
        assert_eq!(
            messages[3],
            "network diagnostic output exceeded the safety limit"
        );
        assert!(messages.iter().all(|message| {
            !message.contains("/Users/") && !message.contains("private-host-detail")
        }));
    }

    #[cfg(unix)]
    #[test]
    fn diagnostic_process_output_is_bounded_before_buffering() {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        runtime.block_on(async {
            let (_sender, mut cancellation) = watch::channel(false);
            let result = run_diagnostic_command(
                "/bin/sh",
                vec!["-c".into(), "while :; do printf x; done".into()],
                Duration::from_secs(5),
                &mut cancellation,
            )
            .await;
            assert!(
                matches!(result, Err(NetworkDiagnosticError::OutputTooLarge)),
                "unexpected diagnostic result: {result:?}"
            );
        });
    }

    #[test]
    fn cancellation_is_observed_before_any_socket_is_opened() {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        runtime.block_on(async {
            let options = PortScanOptions {
                host: "127.0.0.1".into(),
                start_port: 1,
                end_port: 32,
                concurrency: 4,
                timeout: Duration::from_millis(25),
            };
            let (_sender, mut cancellation) = watch::channel(true);
            assert!(matches!(
                scan_tcp(options, &mut cancellation).await,
                Err(NetworkDiagnosticError::Cancelled)
            ));
        });
    }

    #[test]
    fn loopback_scan_reports_an_explicit_open_port() {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        runtime.block_on(async {
            let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
            let port = listener.local_addr().unwrap().port();
            let options = PortScanOptions {
                host: "127.0.0.1".into(),
                start_port: port,
                end_port: port,
                concurrency: 1,
                timeout: Duration::from_millis(250),
            };
            let (_sender, mut cancellation) = watch::channel(false);
            let results = scan_tcp(options, &mut cancellation).await.unwrap();
            assert_eq!(results.len(), 1);
            assert_eq!(results[0].port, port);
            assert_eq!(results[0].status, TcpPortStatus::Open);
        });
    }

    #[test]
    fn progress_reports_each_completed_port_with_a_bounded_total() {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        runtime.block_on(async {
            let options = PortScanOptions {
                host: "127.0.0.1".into(),
                start_port: 31_000,
                end_port: 31_002,
                concurrency: 2,
                timeout: Duration::from_millis(25),
            };
            let (_sender, mut cancellation) = watch::channel(false);
            let mut progress = Vec::new();
            let results =
                scan_tcp_with_progress(options, &mut cancellation, |result, scanned, total| {
                    progress.push((result.port, scanned, total));
                })
                .await
                .unwrap();
            assert_eq!(results.len(), 3);
            assert_eq!(progress.len(), 3);
            assert!(progress.iter().all(|(_, _, total)| *total == 3));
            assert_eq!(progress.last().map(|(_, scanned, _)| *scanned), Some(3));
        });
    }

    #[test]
    fn highest_port_is_scanned_once_without_wraparound() {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        runtime.block_on(async {
            let options = PortScanOptions {
                host: "127.0.0.1".into(),
                start_port: u16::MAX,
                end_port: u16::MAX,
                concurrency: 4,
                timeout: Duration::from_millis(25),
            };
            let (_sender, mut cancellation) = watch::channel(false);
            let results = scan_tcp(options, &mut cancellation).await.unwrap();
            assert_eq!(results.len(), 1);
            assert_eq!(results[0].port, u16::MAX);
        });
    }

    #[test]
    fn ping_uses_one_explicit_loopback_probe() {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        runtime.block_on(async {
            let options = PingOptions {
                host: "127.0.0.1".into(),
                timeout: Duration::from_secs(5),
            };
            let (_sender, mut cancellation) = watch::channel(false);
            let result = ping(options, &mut cancellation).await.unwrap();
            assert_eq!(result.host, "127.0.0.1");
            assert!(result.reachable);
        });
    }

    #[test]
    fn diagnostics_cancel_before_process_start() {
        let runtime = tokio::runtime::Runtime::new().unwrap();
        runtime.block_on(async {
            let (_sender, mut cancellation) = watch::channel(true);
            let ping_result = ping(
                PingOptions {
                    host: "127.0.0.1".into(),
                    timeout: Duration::from_secs(5),
                },
                &mut cancellation,
            )
            .await;
            assert!(matches!(
                ping_result,
                Err(NetworkDiagnosticError::Cancelled)
            ));

            let trace_result = traceroute(
                TracerouteOptions {
                    host: "127.0.0.1".into(),
                    timeout: Duration::from_secs(5),
                    max_hops: 4,
                },
                &mut cancellation,
            )
            .await;
            assert!(matches!(
                trace_result,
                Err(NetworkDiagnosticError::Cancelled)
            ));
        });
    }

    #[test]
    fn traceroute_output_is_bounded_before_ipc() {
        let input = vec![b'x'; MAX_TRACE_LINE_BYTES + 20];
        let output = bounded_trace_lines(&[input, b"\nsecond".to_vec()].concat());
        assert_eq!(output.len(), 2);
        assert_eq!(output[0].len(), MAX_TRACE_LINE_BYTES);
        assert_eq!(output[1], "second");

        let unicode = "é".repeat(MAX_TRACE_LINE_BYTES);
        let output = bounded_trace_lines(unicode.as_bytes());
        assert_eq!(output[0].len(), MAX_TRACE_LINE_BYTES);
        assert_eq!(output[0].chars().count(), MAX_TRACE_LINE_BYTES / 2);

        let boundary = format!("{}é", "x".repeat(MAX_TRACE_LINE_BYTES - 1));
        let output = bounded_trace_lines(boundary.as_bytes());
        assert_eq!(output[0].len(), MAX_TRACE_LINE_BYTES - 1);
    }
}
