//! Files that travel through a terminal with ZMODEM: `sz` and `rz` on the server.
//!
//! The `zmodem2` crate speaks the protocol and touches neither network nor disk.
//! This module finds the start of a transfer in the output of a terminal, moves
//! the bytes, and decides which files are written and under which name.

use std::borrow::Cow;
use std::collections::VecDeque;
use std::fmt::Write as _;
use std::io::{self, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};

use serde::Serialize;
use tempfile::NamedTempFile;
use tokio::fs::File;
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt, BufWriter};
use tokio::sync::{mpsc, watch};
use zmodem2::{Action, Error, Event, FileInfo, Position, Receiver, Sender};

/// Starts everything ZMODEM sends. Five in a row cancel a transfer.
const ZDLE: u8 = 0x18;
const CANCEL_RUN: usize = 5;
/// Ten cancel characters, then ten backspaces for a shell that echoed them.
pub const CANCEL: [u8; 20] = [
    ZDLE, ZDLE, ZDLE, ZDLE, ZDLE, ZDLE, ZDLE, ZDLE, ZDLE, ZDLE, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8,
];
/// From ZDLE on: `B`, two digits of type, eight of flags and four of checksum.
const GREETING_LENGTH: usize = 16;
const SILENCE: Duration = Duration::from_secs(10);
const MAX_SILENCES: u32 = 6;
const MAX_DAMAGE: u32 = 10;
/// How long a stopped server gets to send what was still under way.
const QUIET: Duration = Duration::from_secs(1);
const MAX_DRAIN: Duration = Duration::from_secs(30);
const MAX_WAITING_INPUT: usize = 256 * 1024;
const TAIL_BYTES: usize = 4096;
const FILE_BLOCK: usize = 64 * 1024;
const MAX_NAME_BYTES: usize = 200;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Direction {
    /// `sz` runs on the server.
    Receive,
    /// `rz` runs on the server.
    Send,
}

/// Finds the greeting of `sz` or `rz` in the output of a terminal.
#[derive(Default)]
pub struct Scanner {
    /// How many `*` the output ended with, two at most.
    stars: usize,
    /// What may become a greeting once more output arrives.
    held: Vec<u8>,
    /// What may still follow a greeting and belongs to it.
    line_end: &'static [u8],
}

pub struct Scan<'a> {
    /// What the terminal shows.
    pub text: Cow<'a, [u8]>,
    /// The greeting the output ends with.
    pub greeting: Option<(Direction, Vec<u8>)>,
}

impl Scanner {
    pub fn scan<'a>(&mut self, bytes: &'a [u8]) -> Scan<'a> {
        if self.held.is_empty() && self.line_end.is_empty() && !bytes.contains(&ZDLE) {
            let stars = bytes.iter().rev().take_while(|byte| **byte == b'*').count();
            let before = if stars == bytes.len() { self.stars } else { 0 };
            self.stars = (before + stars).min(2);
            return Scan {
                text: Cow::Borrowed(bytes),
                greeting: None,
            };
        }
        let mut text = Vec::with_capacity(bytes.len());
        let mut greeting = None;
        for &byte in bytes {
            if let Some((&expected, rest)) = self.line_end.split_first() {
                self.line_end = if byte & 0x7f == expected { rest } else { &[] };
                if byte & 0x7f == expected {
                    continue;
                }
            }
            if self.held.is_empty() && (byte != ZDLE || self.stars < 2) {
                self.stars = if byte == b'*' {
                    (self.stars + 1).min(2)
                } else {
                    0
                };
                text.push(byte);
                greeting = None;
                continue;
            }
            let expected = match self.held.len() {
                0 => byte == ZDLE,
                1 => byte == b'B',
                2 => byte == b'0',
                3 => matches!(byte, b'0' | b'1'),
                _ => byte.is_ascii_hexdigit(),
            };
            self.held.push(byte);
            if expected && self.held.len() < GREETING_LENGTH {
                continue;
            }
            self.stars = 0;
            let held = std::mem::take(&mut self.held);
            if let Some(direction) = expected.then(|| greeting_direction(&held)).flatten() {
                while text.last() == Some(&b'*') {
                    text.pop();
                }
                greeting = Some((direction, [b"**", held.as_slice(), b"\r\n"].concat()));
                self.line_end = b"\r\n\x11";
            } else {
                text.extend_from_slice(&held);
                greeting = None;
            }
        }
        Scan {
            text: Cow::Owned(text),
            greeting,
        }
    }
}

fn greeting_direction(greeting: &[u8]) -> Option<Direction> {
    let digits = std::str::from_utf8(greeting.get(2..)?).ok()?;
    let mut fields = [0_u8; 7];
    for (field, at) in fields.iter_mut().zip((0..).step_by(2)) {
        *field = u8::from_str_radix(digits.get(at..at + 2)?, 16).ok()?;
    }
    let [kind, .., high, low] = fields;
    (checksum(&fields[..5]) == u16::from_be_bytes([high, low])).then_some(if kind == 0 {
        Direction::Receive
    } else {
        Direction::Send
    })
}

fn checksum(bytes: &[u8]) -> u16 {
    bytes.iter().fold(0, |sum, &byte| {
        (0..8).fold(sum ^ (u16::from(byte) << 8), |sum, _| {
            (sum << 1) ^ if sum & 0x8000 == 0 { 0 } else { 0x1021 }
        })
    })
}

/// What a receiver says about itself. `zmodem2` offers full duplex, writing
/// while receiving and 32-bit checksums.
const ABILITIES: u8 = 0x23;
/// Asks the sender to escape every control character.
const ESCAPE_CONTROLS: u8 = 0x40;

fn receiver_greeting(abilities: u8) -> Vec<u8> {
    let fields = [1, 0, 0, 0, abilities];
    let mut greeting = String::from("**\x18B");
    for byte in fields.into_iter().chain(checksum(&fields).to_be_bytes()) {
        let _ = write!(greeting, "{byte:02x}");
    }
    greeting.push_str("\r\n\x11");
    greeting.into_bytes()
}

/// What a transfer asks of the session that carries it.
pub enum Order {
    /// Send these bytes unchanged.
    Write(Vec<u8>),
    /// The transfer is over, the terminal goes on.
    Release,
}

/// How the line under a terminal behaves.
#[derive(Clone, Copy)]
pub struct Line {
    /// Telnet servers add a byte after some control characters.
    pub changes_controls: bool,
    /// Bytes per write, so that a cancelled transfer stops soon.
    pub chunk: usize,
    /// Blocks of 1 KB sent before the server has to confirm them. If `rz` is
    /// killed, its shell gets at most this much of the file as input.
    pub window: usize,
}

/// Why a transfer ended early.
#[derive(Debug, PartialEq, Eq)]
pub enum Stop {
    /// By the user.
    Cancelled,
    /// By the program on the server.
    Refused,
    /// The session ended.
    Lost,
    Failed(String),
}

impl Stop {
    fn failed(message: &str) -> Self {
        Self::Failed(message.into())
    }
}

pub enum Report {
    /// A file starts: its name and, if known, its size.
    File(String, Option<u64>),
    /// How much of it is through.
    Bytes(u64),
    /// It is complete, under this name.
    Done(String),
    /// The server did not want it.
    Skipped(String),
}

/// The connection of one transfer to the session under it.
pub struct Wire {
    incoming: mpsc::Receiver<Vec<u8>>,
    outgoing: mpsc::Sender<Order>,
    cancelled: watch::Receiver<bool>,
    line: Line,
    input: VecDeque<u8>,
    cancel_run: usize,
    silences: u32,
    damage: u32,
}

/// The parts that `zmodem2::Sender` and `zmodem2::Receiver` have in common.
trait Machine {
    fn submit(&mut self, input: &[u8]) -> Result<usize, Error>;
    fn silence(&mut self) -> Result<(), Error>;
    fn has_output(&mut self) -> bool;
}

impl Machine for Sender {
    fn submit(&mut self, input: &[u8]) -> Result<usize, Error> {
        self.submit_wire(input)
    }
    fn silence(&mut self) -> Result<(), Error> {
        self.timeout()
    }
    fn has_output(&mut self) -> bool {
        matches!(self.poll(), Action::WriteWire(_))
    }
}

impl Machine for Receiver {
    fn submit(&mut self, input: &[u8]) -> Result<usize, Error> {
        self.submit_wire(input)
    }
    fn silence(&mut self) -> Result<(), Error> {
        self.timeout()
    }
    fn has_output(&mut self) -> bool {
        matches!(self.poll(), Action::WriteWire(_))
    }
}

impl Wire {
    /// `input` is what arrived before the user answered.
    pub fn new(
        incoming: mpsc::Receiver<Vec<u8>>,
        outgoing: mpsc::Sender<Order>,
        cancelled: watch::Receiver<bool>,
        line: Line,
        input: Vec<u8>,
    ) -> Self {
        Self {
            incoming,
            outgoing,
            cancelled,
            line,
            input: input.into(),
            cancel_run: 0,
            silences: 0,
            damage: 0,
        }
    }

    pub fn orders(&self) -> mpsc::Sender<Order> {
        self.outgoing.clone()
    }

    /// Sends as soon as there is room. Until then it takes in what arrives: if
    /// the program on the server gives up, more data would go to its shell.
    async fn write(&mut self, bytes: Vec<u8>) -> Result<(), Stop> {
        let outgoing = self.outgoing.clone();
        let room = outgoing.reserve();
        tokio::pin!(room);
        let permit = loop {
            tokio::select! {
                biased;
                stop = stopped(&mut self.cancelled) => return Err(stop),
                chunk = self.incoming.recv(), if self.input.len() < MAX_WAITING_INPUT => {
                    self.take_in(chunk.ok_or(Stop::Lost)?)?;
                }
                permit = &mut room => break permit.map_err(|_| Stop::Lost)?,
            }
        };
        permit.send(Order::Write(bytes));
        Ok(())
    }

    /// Waits for more input. `false` if the server stays silent.
    async fn read(&mut self, patience: Duration) -> Result<bool, Stop> {
        tokio::select! {
            biased;
            stop = stopped(&mut self.cancelled) => Err(stop),
            chunk = self.incoming.recv() => {
                self.take_in(chunk.ok_or(Stop::Lost)?)?;
                Ok(true)
            }
            () = tokio::time::sleep(patience) => Ok(false),
        }
    }

    fn take_in(&mut self, chunk: Vec<u8>) -> Result<(), Stop> {
        let mut refused = false;
        for &byte in &chunk {
            self.cancel_run = if byte == ZDLE { self.cancel_run + 1 } else { 0 };
            refused |= self.cancel_run == CANCEL_RUN;
        }
        self.input.extend(chunk);
        if refused { Err(Stop::Refused) } else { Ok(()) }
    }

    /// Drops the line end of the last header. The next output is for the terminal.
    async fn skip_line_end(&mut self) {
        for expected in *b"\r\n" {
            if self.input.is_empty() {
                let _ = self.read(QUIET).await;
            }
            if self
                .input
                .front()
                .is_some_and(|byte| byte & 0x7f == expected)
            {
                self.input.pop_front();
            }
        }
    }

    /// `sz` ends with two letters, and its shell may follow at once. They are
    /// not worth an error: all files are complete.
    async fn skip_farewell(&mut self) {
        self.skip_line_end().await;
        while self.input.len() < 2 && matches!(self.read(QUIET).await, Ok(true)) {}
        if self.input.iter().take(2).eq(b"OO") {
            self.input.drain(..2);
        }
    }

    /// Hands input to the protocol, after waiting for some if there is none.
    async fn feed(&mut self, machine: &mut impl Machine) -> Result<(), Stop> {
        if self.input.is_empty() && !self.read(SILENCE).await? {
            self.silences += 1;
            if self.silences == MAX_SILENCES {
                return Err(Stop::failed("The server stopped answering."));
            }
            return machine.silence().map_err(broken);
        }
        self.silences = 0;
        match machine.submit(self.input.as_slices().0) {
            Ok(0) => Err(broken(Error::InvalidState)),
            Ok(used) => {
                self.damage = 0;
                self.input.drain(..used);
                Ok(())
            }
            // The machine asks for a damaged header again. What followed it is lost.
            Err(_) if machine.has_output() && self.damage < MAX_DAMAGE => {
                self.damage += 1;
                self.input.clear();
                Ok(())
            }
            Err(error) => Err(broken(error)),
        }
    }

    /// Tells the server that a transfer ends early and waits for what is still
    /// under way, so that no part of a file appears in the terminal.
    pub async fn give_up(&mut self, direction: Direction, stop: &Stop) {
        if matches!(stop, Stop::Cancelled | Stop::Failed(_)) {
            let outgoing = self.outgoing.clone();
            let cancel = outgoing.send(Order::Write(CANCEL.to_vec()));
            tokio::pin!(cancel);
            let mut told = false;
            let end = tokio::time::Instant::now() + MAX_DRAIN;
            while tokio::time::Instant::now() < end {
                tokio::select! {
                    result = &mut cancel, if !told => {
                        told = true;
                        if result.is_err() || direction == Direction::Send {
                            break;
                        }
                    }
                    chunk = self.incoming.recv() => {
                        // The server confirms with a cancel of its own.
                        let confirmed = chunk.is_none_or(|chunk| self.take_in(chunk).is_err());
                        self.input.drain(..self.input.len().saturating_sub(TAIL_BYTES));
                        if confirmed && told {
                            break;
                        }
                    }
                    () = tokio::time::sleep(QUIET), if told => break,
                }
            }
        }
        let text = text_after_protocol(self.input.make_contiguous()).to_vec();
        self.input = text.into();
    }

    /// Everything that arrived and is not part of the transfer.
    pub fn into_rest(mut self) -> Vec<u8> {
        while let Ok(chunk) = self.incoming.try_recv() {
            self.input.extend(chunk);
        }
        self.input.into()
    }
}

async fn stopped(cancelled: &mut watch::Receiver<bool>) -> Stop {
    match cancelled.wait_for(|cancelled| *cancelled).await {
        Ok(_) => Stop::Cancelled,
        Err(_) => Stop::Lost,
    }
}

fn broken(error: Error) -> Stop {
    Stop::failed(match error {
        Error::OutOfMemory => {
            "The server sends blocks larger than 1 KB. Run sz there without the option -8."
        }
        Error::MalformedFileSize => {
            "ZMODEM cannot carry files of 4 GB or more. Use the remote files panel for them."
        }
        Error::UnexpectedCrc16 | Error::UnexpectedCrc32 => "Too much data arrived damaged.",
        _ => "The server sent something that is not part of ZMODEM.",
    })
}

/// The output after the last piece of protocol. Behind the contents of a file
/// only the last line is surely none of them. It is mostly a prompt.
fn text_after_protocol(bytes: &[u8]) -> &[u8] {
    let is_text = |bytes| {
        std::str::from_utf8(bytes).is_ok_and(|text| {
            text.chars().all(|character| {
                !character.is_control()
                    || matches!(character, '\r' | '\n' | '\t' | '\x07' | '\x08' | '\x1b')
            })
        })
    };
    let after = |last| {
        bytes
            .iter()
            .rposition(|&byte| byte == last)
            .map(|at| &bytes[at + 1..])
    };
    [
        after(ZDLE).unwrap_or(bytes),
        after(b'\n').unwrap_or_default(),
    ]
    .into_iter()
    .find(|text| is_text(text))
    .unwrap_or_default()
}

/// Saves every file the server sends in `folder`.
pub async fn receive(
    wire: &mut Wire,
    folder: &Path,
    mut report: impl FnMut(Report),
) -> Result<(), Stop> {
    let mut machine = Receiver::with_flow_control(0, true).map_err(broken)?;
    machine.set_manual_file_accept(true);
    let mut file: Option<NewFile> = None;
    loop {
        match machine.poll() {
            Action::WriteWire(frame) => {
                let length = frame.len();
                let goodbye = frame.starts_with(b"**\x18B08");
                // `zmodem2` cannot ask for this itself.
                let frame = if wire.line.changes_controls && frame == receiver_greeting(ABILITIES) {
                    receiver_greeting(ABILITIES | ESCAPE_CONTROLS)
                } else {
                    frame.to_vec()
                };
                wire.write(frame).await?;
                machine.wire_written(length);
                if goodbye {
                    wire.skip_farewell().await;
                    return Ok(());
                }
            }
            Action::Event(Event::FileStarted(info)) => {
                let name = safe_name(info.name);
                let size = info.size.map(|size| size.get().into());
                file = Some(
                    NewFile::create(folder, name.clone())
                        .await
                        .map_err(not_saved)?,
                );
                report(Report::File(name, size));
                machine.accept_file_at(0).map_err(broken)?;
            }
            Action::WriteFile(bytes) => {
                let length = bytes.len();
                let Some(file) = &mut file else {
                    return Err(broken(Error::InvalidState));
                };
                file.writer.write_all(bytes).await.map_err(not_saved)?;
                file.length += length as u64;
                report(Report::Bytes(file.length));
                machine.file_written(length).map_err(|_| {
                    // The only limit it can reach is the 32-bit position.
                    broken(Error::MalformedFileSize)
                })?;
            }
            Action::Event(Event::FileCompleted) => {
                if let Some(file) = file.take() {
                    report(Report::Done(file.finish(folder).await.map_err(not_saved)?));
                }
            }
            Action::Event(Event::Aborted) => return Err(Stop::Refused),
            Action::Idle => wire.feed(&mut machine).await?,
            _ => return Err(broken(Error::InvalidState)),
        }
    }
}

/// Codes the control characters of a frame, as ZMODEM allows for every byte.
/// If `rz` dies, its shell reads what is still under way, and no line of a file
/// may run there as a command.
fn push_without_keys(output: &mut Vec<u8>, frame: &[u8]) {
    // Headers in text form follow an answer of `rz`. Only the final one needs
    // its line end.
    if frame.starts_with(b"**\x18B") {
        let is_final = frame.starts_with(b"**\x18B08");
        output.extend(
            frame
                .iter()
                .filter(|byte| is_final || !matches!(byte, b'\r' | b'\n')),
        );
        return;
    }
    for &byte in frame {
        if (1..b' ').contains(&byte) && byte != ZDLE {
            output.extend([ZDLE, byte ^ 0x40]);
        } else {
            output.push(byte);
        }
    }
}

/// Sends `files` to `rz`, whose greeting is already in the input of `wire`.
pub async fn send(
    wire: &mut Wire,
    files: Vec<OutgoingFile>,
    mut report: impl FnMut(Report),
) -> Result<(), Stop> {
    let mut machine = Sender::new().map_err(broken)?;
    machine.set_streaming_window(wire.line.window);
    // The server spoke first, so it needs no greeting.
    if let Action::WriteWire(greeting) = machine.poll() {
        let length = greeting.len();
        machine.wire_written(length);
    }
    let mut files = files.into_iter();
    let mut current = next_file(&mut machine, &mut files, &mut report).await?;
    let mut output = Vec::with_capacity(wire.line.chunk);
    loop {
        match machine.poll() {
            Action::WriteWire(bytes) => {
                let length = bytes.len();
                push_without_keys(&mut output, bytes);
                machine.wire_written(length);
                if output.len() >= wire.line.chunk {
                    wire.write(std::mem::take(&mut output)).await?;
                }
            }
            Action::ReadFile { offset, max_len } => {
                let Some((name, file)) = &mut current else {
                    return Err(broken(Error::InvalidState));
                };
                let offset = u64::from(offset.get());
                let data = file
                    .read_at(offset, max_len)
                    .await
                    .map_err(|error| not_read(name, &error))?;
                machine
                    .submit_file(data)
                    .map_err(|_| Stop::Failed(format!("{name} changed while it was sent.")))?;
                report(Report::Bytes(offset + data.len() as u64));
            }
            Action::Event(Event::FileCompleted) => {
                if let Some((name, _)) = current.take() {
                    report(if machine.last_file_skipped() {
                        Report::Skipped(name)
                    } else {
                        Report::Done(name)
                    });
                }
                current = next_file(&mut machine, &mut files, &mut report).await?;
            }
            Action::Event(Event::SessionCompleted) => {
                // The last two letters. `rz` has all files, whatever happens now.
                let _ = wire.write(output).await;
                wire.skip_line_end().await;
                return Ok(());
            }
            Action::Event(Event::Aborted) => return Err(Stop::Refused),
            Action::Idle if !output.is_empty() => {
                wire.write(std::mem::take(&mut output)).await?;
            }
            Action::Idle => wire.feed(&mut machine).await?,
            _ => return Err(broken(Error::InvalidState)),
        }
    }
}

async fn next_file(
    machine: &mut Sender,
    files: &mut impl Iterator<Item = OutgoingFile>,
    report: &mut impl FnMut(Report),
) -> Result<Option<(String, OpenFile)>, Stop> {
    let Some(file) = files.next() else {
        machine.finish().map_err(broken)?;
        return Ok(None);
    };
    let open = File::open(&file.path)
        .await
        .map_err(|error| not_read(&file.name, &error))?;
    let mut info = FileInfo::new(file.name.as_bytes(), Some(Position::new(file.size)));
    if let Some(modified) = file.modified {
        info = info.with_modified(modified);
    }
    machine.start_file(info).map_err(broken)?;
    report(Report::File(file.name.clone(), Some(file.size.into())));
    Ok(Some((file.name, OpenFile::new(open))))
}

fn not_saved(error: io::Error) -> Stop {
    Stop::Failed(format!("The file could not be saved: {error}."))
}

fn not_read(name: &str, error: &io::Error) -> Stop {
    Stop::Failed(format!("{name} could not be read: {error}."))
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> io::Result<T> + Send + 'static,
) -> io::Result<T> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(io::Error::other)?
}

/// A file on its way. It is hidden and disappears with this value, until
/// `finish` gives it its name.
struct NewFile {
    name: String,
    temporary: NamedTempFile,
    writer: BufWriter<File>,
    length: u64,
}

impl NewFile {
    async fn create(folder: &Path, name: String) -> io::Result<Self> {
        let folder = folder.to_owned();
        let (temporary, file) = blocking(move || {
            let temporary = tempfile::Builder::new()
                .prefix(".mobarust-")
                .suffix(".part")
                .tempfile_in(folder)?;
            let file = temporary.as_file().try_clone()?;
            Ok((temporary, file))
        })
        .await?;
        Ok(Self {
            name,
            temporary,
            writer: BufWriter::with_capacity(FILE_BLOCK, File::from_std(file)),
            length: 0,
        })
    }

    async fn finish(mut self, folder: &Path) -> io::Result<String> {
        self.writer.flush().await?;
        self.writer.get_ref().sync_all().await?;
        let Self {
            name,
            temporary,
            writer,
            ..
        } = self;
        drop(writer);
        let folder = folder.to_owned();
        blocking(move || place(temporary, &folder, &name)).await
    }
}

/// Gives a complete file the name it was sent with, or `name (1)` and so on if
/// that is taken. Nothing is ever replaced.
fn place(temporary: NamedTempFile, folder: &Path, name: &str) -> io::Result<String> {
    let (stem, extension) = split_extension(name);
    for number in 0..10_000 {
        let candidate = match number {
            0 => name.to_owned(),
            _ => format!("{stem} ({number}){extension}"),
        };
        let path = folder.join(&candidate);
        // An empty file takes the name first: not every disk can rename without
        // replacing.
        match std::fs::File::create_new(&path) {
            Ok(placeholder) => {
                // Only its owner may read a temporary file. This one shall be
                // like any other new file.
                let moved = placeholder
                    .metadata()
                    .and_then(|new| temporary.as_file().set_permissions(new.permissions()))
                    .and_then(|()| {
                        drop(placeholder);
                        temporary.persist(&path).map_err(|error| error.error)
                    });
                if let Err(error) = moved {
                    let _ = std::fs::remove_file(&path);
                    return Err(error);
                }
                return Ok(candidate);
            }
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error),
        }
    }
    Err(io::ErrorKind::AlreadyExists.into())
}

pub(crate) fn split_extension(name: &str) -> (&str, &str) {
    match name.rfind('.') {
        Some(at) if at > 0 => name.split_at(at),
        _ => (name, ""),
    }
}

/// Turns the name the server sent into one that stays in the chosen folder,
/// is not hidden, shows what it is and is no Windows device.
pub(crate) fn safe_name(sent: &[u8]) -> String {
    let sent = String::from_utf8_lossy(sent);
    let last = sent.rsplit(['/', '\\']).next().unwrap_or_default();
    let mut name: String = last
        .chars()
        .map(|character| {
            let invisible = matches!(character, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}');
            let reserved = cfg!(windows) && "<>:\"|?*".contains(character);
            if character.is_control() || invisible || reserved {
                '_'
            } else {
                character
            }
        })
        .collect();
    if name.starts_with('.') {
        name.replace_range(..1, "_");
    }
    if cfg!(windows) {
        name.truncate(name.trim_end_matches(['.', ' ']).len());
    }
    if name.is_empty() {
        name.push_str("received file");
    }
    if crate::ssh::validate_download_component(&name, cfg!(windows)).is_err() {
        name.insert(0, '_');
    }
    let (stem, extension) = split_extension(&name);
    let extension = if extension.len() > 20 { "" } else { extension };
    let mut end = stem.len().min(MAX_NAME_BYTES - extension.len());
    while !stem.is_char_boundary(end) {
        end -= 1;
    }
    if end == stem.len() {
        return name;
    }
    format!("{}{extension}", &stem[..end])
}

/// A local file that passed the checks for sending.
pub struct OutgoingFile {
    path: PathBuf,
    name: String,
    size: u32,
    modified: Option<u32>,
}

impl OutgoingFile {
    pub async fn check(path: PathBuf) -> Result<Self, String> {
        let shown = path.display();
        let metadata = tokio::fs::metadata(&path)
            .await
            .map_err(|error| format!("{shown} could not be read: {error}."))?;
        if !metadata.is_file() {
            return Err(format!("{shown} is not a file. ZMODEM sends only files."));
        }
        let size = u32::try_from(metadata.len()).map_err(|_| {
            format!("{shown} has 4 GB or more, which ZMODEM cannot carry. Use the remote files panel for it.")
        })?;
        let name = path
            .file_name()
            .and_then(|name| name.to_str())
            .filter(|name| name.len() <= 255)
            .ok_or_else(|| format!("The name of {shown} cannot be sent."))?
            .to_owned();
        let modified = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .and_then(|time| u32::try_from(time.as_secs()).ok());
        Ok(Self {
            path,
            name,
            size,
            modified,
        })
    }
}

/// Reads ahead, as the protocol asks for one KB at a time.
struct OpenFile {
    file: File,
    block: Vec<u8>,
    start: u64,
}

impl OpenFile {
    fn new(file: File) -> Self {
        Self {
            file,
            block: Vec::new(),
            start: 0,
        }
    }

    /// Returns less than `length` bytes only at the end of the file.
    async fn read_at(&mut self, offset: u64, length: usize) -> io::Result<&[u8]> {
        let end = self.start + self.block.len() as u64;
        if offset < self.start || offset + length as u64 > end {
            self.file.seek(SeekFrom::Start(offset)).await?;
            self.start = offset;
            self.block.clear();
            let mut limited = (&mut self.file).take(FILE_BLOCK as u64);
            limited.read_to_end(&mut self.block).await?;
        }
        let from = usize::try_from(offset - self.start).map_err(io::Error::other)?;
        Ok(&self.block[from..self.block.len().min(from + length)])
    }
}

#[cfg(test)]
#[path = "zmodem_test.rs"]
mod tests;
