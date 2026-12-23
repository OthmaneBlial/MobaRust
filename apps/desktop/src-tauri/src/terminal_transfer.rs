//! Connects the ZMODEM transfers of `zmodem.rs` with the sessions that carry
//! them and with the interface, which always decides whether a transfer starts.

use std::borrow::Cow;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use mobarust_core::SignInStep;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::{RwLock, mpsc, watch};

use crate::sign_in::SignIn;
use crate::zmodem::{
    self, CANCEL, Direction, Line, Order, OutgoingFile, Report, Scanner, Stop, Wire,
};

/// The session stops reading long before this many pieces of output wait.
const WAITING_OUTPUT: usize = 1024;
const RELAXED_OUTPUT: usize = 32;
/// Few, so that little is still sent after a transfer was cancelled.
const WAITING_ORDERS: usize = 2;
const MAX_FILES: usize = 16;
const REPORT_INTERVAL: Duration = Duration::from_millis(100);
const CLEANUP_LIMIT: Duration = Duration::from_secs(2);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Stage {
    /// The program on the server waits for an answer of the user.
    Asked,
    Running,
    Completed,
    Cancelled,
    Failed,
}

/// What the interface shows about the transfer of a terminal.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Transfer {
    direction: Direction,
    stage: Stage,
    /// The current file, afterwards the last one.
    name: Option<String>,
    bytes: u64,
    size: Option<u64>,
    done: u32,
    /// Files saved under another name because theirs was taken.
    renamed: u32,
    /// Files the server did not want.
    skipped: u32,
    folder: Option<PathBuf>,
    error: Option<String>,
}

impl Transfer {
    fn asked(direction: Direction) -> Self {
        Self {
            direction,
            stage: Stage::Asked,
            name: None,
            bytes: 0,
            size: None,
            done: 0,
            renamed: 0,
            skipped: 0,
            folder: None,
            error: None,
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TransferEvent<'a> {
    terminal_id: &'a str,
    transfer: Option<&'a Transfer>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SignInEvent<'a> {
    terminal_id: &'a str,
    message: &'a str,
}

enum Phase {
    Idle,
    Asked {
        direction: Direction,
        greeting: Vec<u8>,
    },
    Running {
        incoming: mpsc::Sender<Vec<u8>>,
        cancel: watch::Sender<bool>,
    },
    /// Over. This output waits until the session shows it.
    Ending(Vec<u8>),
}

struct Status {
    sign_in: Option<SignIn>,
    phase: Phase,
    scanner: Scanner,
    orders: mpsc::Sender<Order>,
    shown: Option<Transfer>,
    reported: Instant,
}

type Notify = dyn Fn(Option<&Transfer>) + Send + Sync;

/// What a session and the transfer in its terminal share.
pub struct Link {
    line: Line,
    status: Mutex<Status>,
    notify: Box<Notify>,
}

impl Link {
    fn new(
        line: Line,
        notify: impl Fn(Option<&Transfer>) + Send + Sync + 'static,
    ) -> (Arc<Self>, mpsc::Receiver<Order>) {
        let (orders, receiver) = mpsc::channel(WAITING_ORDERS);
        let link = Self {
            line,
            status: Mutex::new(Status {
                sign_in: None,
                phase: Phase::Idle,
                scanner: Scanner::default(),
                orders,
                shown: None,
                reported: Instant::now(),
            }),
            notify: Box::new(notify),
        };
        (Arc::new(link), receiver)
    }

    fn lock(&self) -> MutexGuard<'_, Status> {
        self.status.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn show(&self, status: &mut Status, transfer: Option<Transfer>) {
        status.shown = transfer;
        status.reported = Instant::now();
        (self.notify)(status.shown.as_ref());
    }

    /// Takes output of the session and returns what the terminal shows of it.
    pub fn incoming<'a>(&self, bytes: &'a [u8]) -> Cow<'a, [u8]> {
        // A quiet serial line reads as nothing. That is no answer.
        if bytes.is_empty() {
            return Cow::Borrowed(bytes);
        }
        let mut status = self.lock();
        match &mut status.phase {
            Phase::Running { incoming, .. } => {
                // There is room, see `ready`. Otherwise the checksums find the gap.
                let _ = incoming.try_send(bytes.to_vec());
                return Cow::Borrowed(&[]);
            }
            Phase::Ending(waiting) => {
                waiting.extend_from_slice(bytes);
                return Cow::Borrowed(&[]);
            }
            Phase::Idle | Phase::Asked { .. } => {}
        }
        if let Some(sign_in) = &mut status.sign_in {
            let answer = sign_in.answer(bytes);
            if sign_in.is_done() {
                status.sign_in = None;
            }
            if let Some(answer) = answer {
                let _ = status.orders.try_send(Order::Write(answer));
            }
        }
        let mut scan = status.scanner.scan(bytes);
        if let Some((direction, greeting)) = scan.greeting {
            // Unanswered, a server repeats its greeting.
            let is_new = !matches!(&status.phase, Phase::Asked { direction: asked, .. } if *asked == direction);
            status.phase = Phase::Asked {
                direction,
                greeting,
            };
            if is_new {
                // The greeting ended a line. What comes later starts a new one.
                scan.text.to_mut().extend_from_slice(b"\r\n");
                self.show(&mut status, Some(Transfer::asked(direction)));
            }
        } else if !scan.text.is_empty() && matches!(status.phase, Phase::Asked { .. }) {
            // The server went on without an answer.
            status.phase = Phase::Idle;
            self.show(&mut status, None);
        }
        scan.text
    }

    /// Waits until a transfer has worked off most of the output it got.
    pub async fn ready(&self) {
        let incoming = match &self.lock().phase {
            Phase::Running { incoming, .. } => incoming.clone(),
            _ => return,
        };
        let _ = incoming.reserve_many(WAITING_OUTPUT - RELAXED_OUTPUT).await;
    }

    /// Ends a transfer for the session and returns the output that waited.
    pub fn release(&self) -> Vec<u8> {
        let waiting = match &mut self.lock().phase {
            phase @ Phase::Ending(_) => std::mem::replace(phase, Phase::Idle),
            _ => return Vec::new(),
        };
        let Phase::Ending(waiting) = waiting else {
            return Vec::new();
        };
        self.incoming(&waiting).into_owned()
    }

    /// Whether typed input goes to the session. A transfer needs the line for
    /// itself, and Ctrl+C ends it.
    fn admits(&self, data: &str) -> Result<bool, String> {
        if data == "\x03" {
            self.lock().sign_in = None;
        }
        let is_running = match self.lock().phase {
            Phase::Idle | Phase::Ending(_) => return Ok(true),
            Phase::Asked { .. } => false,
            Phase::Running { .. } => true,
        };
        if data == "\x03" {
            self.cancel();
            return Ok(false);
        }
        if is_running {
            return Err("A file transfer is running in this terminal. Ctrl+C cancels it.".into());
        }
        Ok(true)
    }

    /// Refuses, cancels or puts away the transfer, whatever it needs now.
    fn cancel(&self) {
        let mut status = self.lock();
        match &status.phase {
            Phase::Asked { .. } => {
                status.phase = Phase::Idle;
                status.scanner = Scanner::default();
                // Without a transfer nothing else waits there.
                let _ = status.orders.try_send(Order::Write(CANCEL.to_vec()));
                self.show(&mut status, None);
            }
            Phase::Running { cancel, .. } => {
                let _ = cancel.send(true);
            }
            Phase::Idle | Phase::Ending(_) if status.shown.is_some() => {
                self.show(&mut status, None);
            }
            Phase::Idle | Phase::Ending(_) => {}
        }
    }

    /// Starts the transfer the server asked for.
    fn start(self: &Arc<Self>, work: Work, running: Arc<RwLock<()>>) -> Result<(), String> {
        let mut status = self.lock();
        let input = match (&mut status.phase, &work) {
            (
                Phase::Asked {
                    direction: Direction::Receive,
                    ..
                },
                Work::Receive(_),
            ) => Vec::new(),
            (
                Phase::Asked {
                    direction: Direction::Send,
                    greeting,
                },
                Work::Send(_),
            ) => std::mem::take(greeting),
            _ => return Err("The server no longer waits for an answer.".into()),
        };
        let (incoming, receiver) = mpsc::channel(WAITING_OUTPUT);
        let (cancel, cancelled) = watch::channel(false);
        let mut wire = Wire::new(receiver, status.orders.clone(), cancelled, self.line, input);
        status.phase = Phase::Running { incoming, cancel };
        status.scanner = Scanner::default();
        let mut transfer = Transfer::asked(work.direction());
        transfer.stage = Stage::Running;
        if let Work::Receive(folder) = &work {
            transfer.folder = Some(folder.clone());
        }
        self.show(&mut status, Some(transfer));
        drop(status);

        let link = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            let _running = running.read_owned().await;
            let direction = work.direction();
            let orders = wire.orders();
            let report = |report| link.report(&orders, report);
            let result = match work {
                Work::Receive(folder) => zmodem::receive(&mut wire, &folder, report).await,
                Work::Send(files) => zmodem::send(&mut wire, files, report).await,
            };
            if let Err(stop) = &result {
                wire.give_up(direction, stop).await;
            }
            link.finish(&orders, wire, result);
            let _ = orders.send(Order::Release).await;
        });
        Ok(())
    }

    fn report(&self, orders: &mpsc::Sender<Order>, report: Report) {
        let mut status = self.lock();
        let due = status.reported.elapsed() >= REPORT_INTERVAL;
        // The session may have started over meanwhile.
        if !status.orders.same_channel(orders) {
            return;
        }
        let Some(transfer) = &mut status.shown else {
            return;
        };
        let is_progress = matches!(report, Report::Bytes(_));
        match report {
            Report::File(name, size) => {
                transfer.name = Some(name);
                transfer.size = size;
                transfer.bytes = 0;
            }
            Report::Bytes(bytes) => transfer.bytes = bytes,
            Report::Done(name) => {
                transfer.done += 1;
                transfer.renamed += u32::from(transfer.name.as_ref() != Some(&name));
                transfer.name = Some(name);
            }
            Report::Skipped(name) => {
                transfer.skipped += 1;
                transfer.name = Some(name);
            }
        }
        if due || !is_progress {
            let transfer = status.shown.take();
            self.show(&mut status, transfer);
        }
    }

    fn finish(&self, orders: &mpsc::Sender<Order>, wire: Wire, result: Result<(), Stop>) {
        let mut status = self.lock();
        if !status.orders.same_channel(orders) {
            return;
        }
        // Under the lock, so that nothing arrives between the two.
        status.phase = Phase::Ending(wire.into_rest());
        let transfer = status
            .shown
            .take()
            .and_then(|transfer| ended(transfer, result));
        self.show(&mut status, transfer);
    }

    /// The connection is gone. Whatever a transfer still wants to send must
    /// not reach the next shell.
    fn interrupt(&self) -> mpsc::Receiver<Order> {
        let (orders, receiver) = mpsc::channel(WAITING_ORDERS);
        let mut status = self.lock();
        status.orders = orders;
        status.scanner = Scanner::default();
        let phase = std::mem::replace(&mut status.phase, Phase::Idle);
        if !matches!(phase, Phase::Idle | Phase::Ending(_)) {
            let transfer = status
                .shown
                .take()
                .filter(|transfer| transfer.stage == Stage::Running)
                .and_then(|transfer| ended(transfer, Err(Stop::Lost)));
            self.show(&mut status, transfer);
        }
        receiver
    }
}

/// What remains to be told about a transfer. Nothing, if the user cancelled
/// it before any file was complete.
fn ended(mut transfer: Transfer, result: Result<(), Stop>) -> Option<Transfer> {
    (transfer.stage, transfer.error) = match result {
        Ok(()) => (Stage::Completed, None),
        Err(Stop::Cancelled) if transfer.done == 0 => return None,
        Err(Stop::Cancelled) => (Stage::Cancelled, None),
        Err(Stop::Refused) => (
            Stage::Failed,
            Some("The server cancelled the transfer.".into()),
        ),
        Err(Stop::Lost) => (Stage::Failed, Some("The connection was lost.".into())),
        Err(Stop::Failed(message)) => (Stage::Failed, Some(message)),
    };
    Some(transfer)
}

enum Work {
    Receive(PathBuf),
    Send(Vec<OutgoingFile>),
}

impl Work {
    fn direction(&self) -> Direction {
        match self {
            Self::Receive(_) => Direction::Receive,
            Self::Send(_) => Direction::Send,
        }
    }
}

/// The end of a link that a session holds. Its loop passes all output through
/// `link` and does what `orders` ask.
pub struct Tap {
    /// What the terminal has to say before the first output.
    pub notice: Option<String>,
    pub link: Arc<Link>,
    pub orders: mpsc::Receiver<Order>,
    transfers: Transfers,
    terminal_id: String,
}

impl Tap {
    /// `steps` answer the first questions of the server.
    pub fn open(app: &AppHandle, terminal_id: &str, line: Line, steps: &[SignInStep]) -> Self {
        let transfers = app.state::<Transfers>().inner().clone();
        let app_handle = app;
        let (app, id) = (app.clone(), terminal_id.to_owned());
        let (link, orders) = Link::new(line, move |transfer| {
            let _ = app.emit(
                "terminal://transfer",
                TransferEvent {
                    terminal_id: &id,
                    transfer,
                },
            );
        });
        transfers
            .links()
            .insert(terminal_id.to_owned(), Arc::clone(&link));
        let vault = app_handle.state::<crate::CredentialResolver>();
        let notice = match SignIn::new(steps, &*vault) {
            Ok(sign_in) => {
                if sign_in.is_some() {
                    link.lock().sign_in = sign_in;
                    watch_sign_in(app_handle, terminal_id, &link);
                }
                None
            }
            Err(error) => Some(format!("\r\nMobaRust: {error}\r\n")),
        };
        Self {
            notice,
            link,
            orders,
            transfers,
            terminal_id: terminal_id.to_owned(),
        }
    }

    pub fn interrupt(&mut self) {
        self.orders = self.link.interrupt();
    }
}

impl Drop for Tap {
    fn drop(&mut self) {
        self.interrupt();
        self.transfers.links().remove(&self.terminal_id);
        let mut status = self.link.lock();
        if status
            .shown
            .as_ref()
            .is_some_and(|transfer| transfer.stage != Stage::Failed)
        {
            self.link.show(&mut status, None);
        }
    }
}

/// Stops the steps when the server does not ask what they wait for.
fn watch_sign_in(app: &AppHandle, terminal_id: &str, link: &Arc<Link>) {
    let (app, terminal_id, link) = (app.clone(), terminal_id.to_owned(), Arc::downgrade(link));
    tauri::async_runtime::spawn(async move {
        loop {
            let deadline = {
                let Some(link) = link.upgrade() else { return };
                let mut status = link.lock();
                let Some(sign_in) = &status.sign_in else {
                    return;
                };
                if Instant::now() >= sign_in.deadline {
                    let event = SignInEvent {
                        terminal_id: &terminal_id,
                        message: &sign_in.stopped(),
                    };
                    let _ = app.emit("terminal://sign-in", event);
                    status.sign_in = None;
                    return;
                }
                sign_in.deadline
            };
            tokio::time::sleep_until(deadline.into()).await;
        }
    });
}

/// The links of all terminals.
#[derive(Clone, Default)]
pub struct Transfers {
    links: Arc<Mutex<HashMap<String, Arc<Link>>>>,
    /// Every running transfer reads it.
    running: Arc<RwLock<()>>,
}

impl Transfers {
    fn links(&self) -> MutexGuard<'_, HashMap<String, Arc<Link>>> {
        self.links.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn link(&self, terminal_id: &str) -> Result<Arc<Link>, String> {
        self.links()
            .get(terminal_id)
            .cloned()
            .ok_or_else(|| "This terminal is no longer connected.".into())
    }

    /// Whether what the user typed goes to the session, see `Link::admits`.
    pub fn admit_input(&self, terminal_id: &str, data: &str) -> Result<bool, String> {
        self.link(terminal_id)
            .map_or(Ok(true), |link| link.admits(data))
    }

    /// Ends all transfers and waits until they removed incomplete files.
    pub async fn shutdown(&self) {
        let links: Vec<_> = self.links().values().cloned().collect();
        for link in links {
            link.interrupt();
        }
        let _ = tokio::time::timeout(CLEANUP_LIMIT, self.running.write()).await;
    }
}

/// The transfer of a terminal, for a window that opens in the middle of it.
#[tauri::command]
pub fn terminal_transfer(transfers: State<'_, Transfers>, terminal_id: String) -> Option<Transfer> {
    transfers.link(&terminal_id).ok()?.lock().shown.clone()
}

/// Saves what the server offers in a folder, or in Downloads.
#[tauri::command]
pub async fn terminal_transfer_receive(
    app: AppHandle,
    transfers: State<'_, Transfers>,
    terminal_id: String,
    folder: Option<PathBuf>,
) -> Result<(), String> {
    let folder = folder
        .or_else(|| app.path().download_dir().ok())
        .ok_or("Choose a folder for the files.")?;
    let is_folder = tokio::fs::metadata(&folder)
        .await
        .is_ok_and(|metadata| metadata.is_dir());
    if !is_folder {
        return Err(format!(
            "The folder {} does not exist. Choose another one.",
            folder.display()
        ));
    }
    let running = Arc::clone(&transfers.running);
    transfers
        .link(&terminal_id)?
        .start(Work::Receive(folder), running)
}

/// Sends local files to the server that waits for them.
#[tauri::command]
pub async fn terminal_transfer_send(
    transfers: State<'_, Transfers>,
    terminal_id: String,
    paths: Vec<PathBuf>,
) -> Result<(), String> {
    if paths.is_empty() || paths.len() > MAX_FILES {
        return Err(format!("Choose between 1 and {MAX_FILES} files."));
    }
    let mut files = Vec::with_capacity(paths.len());
    for path in paths {
        files.push(OutgoingFile::check(path).await?);
    }
    let running = Arc::clone(&transfers.running);
    transfers
        .link(&terminal_id)?
        .start(Work::Send(files), running)
}

/// Refuses, cancels or puts away the transfer of a terminal.
#[tauri::command]
pub fn terminal_transfer_cancel(transfers: State<'_, Transfers>, terminal_id: String) {
    if let Ok(link) = transfers.link(&terminal_id) {
        link.cancel();
    }
}

/// Shows the folder the last transfer of a terminal saved its files in.
#[tauri::command]
pub fn terminal_transfer_open_folder(
    transfers: State<'_, Transfers>,
    terminal_id: String,
) -> Result<(), String> {
    let folder = transfers
        .link(&terminal_id)?
        .lock()
        .shown
        .as_ref()
        .and_then(|transfer| transfer.folder.clone())
        .ok_or("There is no folder to show.")?;
    crate::external::open_folder(&folder)
}

#[cfg(test)]
#[path = "terminal_transfer_test.rs"]
mod tests;
