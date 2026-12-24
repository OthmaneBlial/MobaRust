//! AI tools on this computer may ask for a command on a server. The user sees
//! the server and the exact command and decides about each one. See ADR 0059.

pub mod bridge;
mod channel;
mod journal;
mod withhold;

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use mobarust_core::{
    AgentSettings, AgentTool, FolderMarks, SessionId, SessionRecord, environment_of,
};
use mobarust_store::{SessionStore, SettingsStore};
use mobarust_vault::{CredentialId, SecretMaterial};
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::sync::watch;
use uuid::Uuid;

use crate::ssh::run_command::{RunCommandRequest, RunCommandResult};
use crate::ssh::{SshAuthEvent, SshConnectRequest, SshManager, SshManagerError};
use crate::{CredentialResolver, PortableVaultState};
use channel::Listener;
use journal::{Entry, Journal, Reading};
use withhold::{Remembering, hides_something, withhold};

const MAX_CALL_BYTES: u64 = 256 * 1024;
const MAX_COMMAND_BYTES: usize = 16 * 1024;
/// How much of an output a tool gets.
const MAX_OUTPUT_BYTES: usize = 64 * 1024;
const MAX_GRANTS: usize = 64;
const MAX_OPEN_RUNS: usize = 4;
const KEPT_RUNS: usize = 20;
/// A tool gives up on a call after about a minute, so it gets an answer first.
const PATIENCE: Duration = Duration::from_secs(45);
const QUESTION_LIFE: Duration = Duration::from_secs(5 * 60);

/// What `mobarust mcp` sends for one call of a tool.
#[derive(Serialize, Deserialize)]
struct Call {
    client: Uuid,
    /// What the tool calls itself. Only shown, never believed.
    program: String,
    action: Action,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Action {
    Servers,
    Run {
        server: String,
        command: String,
        seconds: u64,
    },
    Status {
        run: Uuid,
    },
    Cancel {
        run: Uuid,
    },
}

#[derive(Serialize, Deserialize)]
struct Reply {
    text: String,
    error: bool,
}

impl Reply {
    fn good(text: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            error: false,
        }
    }

    fn bad(text: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            error: true,
        }
    }
}

struct Grant {
    id: Uuid,
    tool: Uuid,
    session: SessionId,
    /// The server, the user, the way there and every host key.
    target: String,
    until: SystemTime,
}

#[derive(Clone, PartialEq, Eq)]
enum RunState {
    Waiting,
    Running,
    /// The last one says whether the command ran to its end.
    Over(String, bool),
}

struct Run {
    id: Uuid,
    tool: AgentTool,
    session: SessionId,
    server: String,
    address: String,
    environment: String,
    command: String,
    seconds: u64,
    asked: SystemTime,
    state: RunState,
}

#[derive(Default)]
struct Desk {
    listening: bool,
    problem: Option<String>,
    /// Tools that called for the first time, with the name they gave.
    pairing: BTreeMap<Uuid, String>,
    grants: Vec<Grant>,
    runs: Vec<Run>,
}

struct Inner {
    app: AppHandle,
    data_dir: PathBuf,
    /// The folder was given with `-p`, so the setup of a tool names it too.
    named: bool,
    desk: Mutex<Desk>,
    journal: Mutex<Journal>,
    changed: watch::Sender<()>,
    on: watch::Sender<bool>,
}

#[derive(Clone)]
pub struct Agents(Arc<Inner>);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    listening: bool,
    problem: Option<String>,
    pairing: Vec<PairingView>,
    grants: Vec<GrantView>,
    runs: Vec<RunView>,
}

#[derive(Clone, Serialize)]
struct PairingView {
    tool: Uuid,
    program: String,
}

#[derive(Clone, Serialize)]
struct GrantView {
    id: Uuid,
    tool: Uuid,
    session: SessionId,
    until: u64,
}

#[derive(Clone, Serialize)]
struct RunView {
    id: Uuid,
    tool: String,
    session: SessionId,
    server: String,
    address: String,
    environment: String,
    command: String,
    seconds: u64,
    state: &'static str,
    outcome: Option<String>,
}

fn millis(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|age| u64::try_from(age.as_millis()).ok())
        .unwrap_or_default()
}

/// One line that cannot pretend to be more than a name.
fn plain_name(text: &str) -> String {
    text.chars()
        .filter(|character| !character.is_control() && !hides_something(&character.to_string()))
        .take(60)
        .collect()
}

/// Why this session can never be given to a tool.
fn refusal(session: &SessionRecord, marks: &BTreeMap<String, FolderMarks>) -> Option<&'static str> {
    if session.protocol != mobarust_core::Protocol::Ssh {
        return Some("Only SSH sessions can be allowed.");
    }
    let Some(environment) = environment_of(session, marks) else {
        return Some("It has no environment. Give it one, such as Staging or Lab.");
    };
    // A renamed or unguarded production mark still counts.
    (environment.guarded || environment.label.to_lowercase().contains("prod"))
        .then_some("Production and guarded servers can never be allowed.")
}

/// Everything that decides which computer answers. A grant is only good for the
/// same text.
fn target_of(request: &SshConnectRequest) -> Result<String, String> {
    let hop = |user: &str, host: &str, port: u16, key: &Option<String>, file: &Option<String>| {
        let key = match (key, file) {
            (Some(key), _) => key.clone(),
            // The keys in the file as it is now. Any change to it ends the grant.
            (None, Some(file)) => {
                let text = std::fs::read(file)
                    .map_err(|error| format!("{file} cannot be read: {error}"))?;
                format!("{:?}", <sha2::Sha256 as sha2::Digest>::digest(text))
            }
            (None, None) => {
                return Err(format!(
                    "The host key of {host} is not saved. Open the session once and save it."
                ));
            }
        };
        Ok(format!("{user}@{host}:{port} {key}"))
    };
    let mut parts = vec![format!("{:?}", request.ssh.proxy)];
    for jump in &request.jump_hosts {
        parts.push(format!("{:?}", jump.ssh.proxy));
        parts.push(hop(
            &jump.username,
            &jump.host,
            jump.port,
            &jump.pinned_fingerprint,
            &jump.known_hosts_path,
        )?);
    }
    parts.push(hop(
        &request.username,
        &request.host,
        request.port,
        &request.pinned_fingerprint,
        &request.known_hosts_path,
    )?);
    Ok(parts.join("\n"))
}

fn cut(text: String) -> String {
    if text.len() <= MAX_OUTPUT_BYTES {
        return text;
    }
    let end = (0..=MAX_OUTPUT_BYTES)
        .rev()
        .find(|index| text.is_char_boundary(*index))
        .unwrap_or_default();
    format!(
        "{}\n[cut by MobaRust after {} KB; ask for less output]",
        &text[..end],
        MAX_OUTPUT_BYTES / 1024
    )
}

fn describe(output: &RunCommandResult, server: &str, secrets: &[SecretMaterial]) -> String {
    let seconds = output.duration_ms / 1000;
    let end = match (&output.signal, output.exit_code) {
        _ if output.timed_out => "Stopped at the time limit".to_owned(),
        (Some(signal), _) => format!("Ended by {signal}"),
        (None, Some(code)) => format!("Exit code {code}"),
        (None, None) => "Ended without a status".to_owned(),
    };
    let mut text = format!("{end} on {server} after {seconds} s.");
    for (name, part) in [("stdout", &output.stdout), ("stderr", &output.stderr)] {
        if !part.is_empty() {
            text.push_str(&format!("\n\n{name}:\n{}", cut(withhold(part, secrets))));
        }
    }
    if output.truncated {
        text.push_str("\n\nThe server sent more than MobaRust keeps.");
    }
    text
}

impl Agents {
    pub fn new(app: &AppHandle, data_dir: PathBuf, named: bool) -> Self {
        let agents = Self(Arc::new(Inner {
            app: app.clone(),
            journal: Mutex::new(Journal::new(&data_dir)),
            data_dir,
            named,
            desk: Mutex::default(),
            changed: watch::channel(()).0,
            on: watch::channel(false).0,
        }));
        tauri::async_runtime::spawn(agents.clone().listen());
        agents
    }

    fn desk(&self) -> MutexGuard<'_, Desk> {
        self.0.desk.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn settings(&self) -> (AgentSettings, BTreeMap<String, FolderMarks>) {
        let store = self.0.app.state::<Mutex<SettingsStore>>();
        let store = store.lock().unwrap_or_else(PoisonError::into_inner);
        (store.get().agents.clone(), store.get().folder_marks.clone())
    }

    fn session(&self, id: SessionId) -> Option<SessionRecord> {
        let store = self.0.app.state::<Mutex<SessionStore>>();
        let store = store.lock().unwrap_or_else(PoisonError::into_inner);
        store
            .list()
            .iter()
            .find(|session| session.id == id)
            .cloned()
    }

    /// An action that cannot be written down does not happen.
    fn note(&self, tool: &str, action: &str, server: &str, detail: &str) -> Result<(), String> {
        self.0
            .journal
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .append(Entry {
                time: millis(SystemTime::now()),
                tool: tool.into(),
                action: action.into(),
                server: server.into(),
                detail: withhold(detail, &[]),
                previous: String::new(),
                hash: String::new(),
            })
            .map_err(|error| format!("The history of AI tools cannot be written: {error}"))
    }

    fn tell(&self) {
        self.0.changed.send_replace(());
        let _ = self.0.app.emit("agents-changed", self.overview());
    }

    fn attention(&self) {
        if let Some(window) = self.0.app.get_webview_window("main") {
            let _ = window.request_user_attention(Some(tauri::UserAttentionType::Informational));
        }
    }

    fn overview(&self) -> Overview {
        let desk = self.desk();
        Overview {
            listening: desk.listening,
            problem: desk.problem.clone(),
            pairing: desk
                .pairing
                .iter()
                .map(|(tool, program)| PairingView {
                    tool: *tool,
                    program: program.clone(),
                })
                .collect(),
            grants: desk
                .grants
                .iter()
                .map(|grant| GrantView {
                    id: grant.id,
                    tool: grant.tool,
                    session: grant.session,
                    until: millis(grant.until),
                })
                .collect(),
            runs: desk
                .runs
                .iter()
                .map(|run| RunView {
                    id: run.id,
                    tool: run.tool.name.clone(),
                    session: run.session,
                    server: run.server.clone(),
                    address: run.address.clone(),
                    environment: run.environment.clone(),
                    command: run.command.clone(),
                    seconds: run.seconds,
                    state: match run.state {
                        RunState::Waiting => "waiting",
                        RunState::Running => "running",
                        RunState::Over(..) => "over",
                    },
                    outcome: match &run.state {
                        RunState::Over(text, _) => text.lines().next().map(str::to_owned),
                        _ => None,
                    },
                })
                .collect(),
        }
    }

    async fn listen(self) {
        let mut on = self.0.on.subscribe();
        loop {
            if on.wait_for(|on| *on).await.is_err() {
                return;
            }
            let opened = Listener::open(&self.0.data_dir).await;
            {
                let mut desk = self.desk();
                desk.listening = opened.is_ok();
                desk.problem = opened.as_ref().err().map(|error| {
                    if error.kind() == std::io::ErrorKind::AddrInUse {
                        "Another window of MobaRust already answers AI tools.".into()
                    } else {
                        format!("AI tools cannot reach MobaRust: {error}")
                    }
                });
            }
            self.tell();
            let Ok(mut listener) = opened else {
                let _ = on.wait_for(|on| !*on).await;
                continue;
            };
            let mut tick = tokio::time::interval(Duration::from_secs(5));
            loop {
                tokio::select! {
                    _ = async { let _ = on.wait_for(|on| !*on).await; } => break,
                    _ = tick.tick() => self.tidy(),
                    accepted = listener.accept() => match accepted {
                        Ok(stream) => {
                            tauri::async_runtime::spawn(self.clone().serve(stream));
                        }
                        // Out of handles, for example. The next tick tries again.
                        Err(_) => { tick.tick().await; }
                    },
                }
            }
            drop(listener);
            self.desk().listening = false;
            self.tell();
        }
    }

    /// Ends old grants and questions that nobody answered.
    fn tidy(&self) {
        let now = SystemTime::now();
        let mut desk = self.desk();
        let grants = desk.grants.len();
        desk.grants.retain(|grant| grant.until > now);
        let mut changed = grants != desk.grants.len();
        for run in &mut desk.runs {
            // A clock that was set back must not keep a question alive.
            if run.state == RunState::Waiting
                && now
                    .duration_since(run.asked)
                    .is_ok_and(|age| age > QUESTION_LIFE)
            {
                run.state = RunState::Over("Nobody answered in MobaRust in time.".into(), false);
                changed = true;
            }
        }
        let extra = desk.runs.len().saturating_sub(KEPT_RUNS);
        for _ in 0..extra {
            if let Some(index) = desk
                .runs
                .iter()
                .position(|run| matches!(run.state, RunState::Over(..)))
            {
                desk.runs.remove(index);
            }
        }
        drop(desk);
        if changed {
            self.tell();
        }
    }

    async fn serve(self, stream: impl tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin) {
        let mut stream = BufReader::new(stream);
        let mut line = String::new();
        let mut limited = (&mut stream).take(MAX_CALL_BYTES);
        let Ok(Ok(_)) =
            tokio::time::timeout(Duration::from_secs(10), limited.read_line(&mut line)).await
        else {
            return;
        };
        let reply = match serde_json::from_str::<Call>(&line) {
            Err(_) => Reply::bad(
                "MobaRust does not understand this call. Both sides must have the same version.",
            ),
            Ok(call) => match self.start(call) {
                Err(reply) => reply,
                Ok((tool, run, fresh)) => tokio::select! {
                    reply = self.wait_for(tool, run) => reply,
                    // The tool gave up on the call or ended.
                    _ = stream.read_u8() => {
                        if fresh {
                            self.stop(run, "The tool stopped it.");
                        }
                        return;
                    }
                },
            },
        };
        let Ok(mut text) = serde_json::to_vec(&reply) else {
            return;
        };
        text.push(b'\n');
        let _ = stream.get_mut().write_all(&text).await;
        let _ = stream.get_mut().flush().await;
    }

    /// Answers at once, or names the run to wait for and whether it is new.
    fn start(&self, call: Call) -> Result<(Uuid, Uuid, bool), Reply> {
        let (settings, marks) = self.settings();
        let tool = settings
            .tools
            .iter()
            .find(|tool| settings.enabled && tool.id == call.client)
            .ok_or_else(|| {
                Reply::bad(
                    "MobaRust does not know this tool. The user can add it under Tools, AI tools.",
                )
            })?;
        self.tidy();
        if !tool.paired {
            let program = plain_name(&call.program);
            let first = self
                .desk()
                .pairing
                .insert(tool.id, program.clone())
                .is_none();
            if first {
                self.note(&tool.name, "called for the first time", "", &program)
                    .map_err(Reply::bad)?;
                self.tell();
                self.attention();
            }
            return Err(Reply::bad(
                "MobaRust is asking the user whether to accept this tool. Tell the user to look at MobaRust, then try again.",
            ));
        }
        match call.action {
            Action::Servers => Err(self.servers(tool, &marks)),
            Action::Run {
                server,
                command,
                seconds,
            } => self
                .ask(tool, &marks, &server, command, seconds)
                .map(|run| (tool.id, run, true))
                .map_err(Reply::bad),
            Action::Status { run } => Ok((tool.id, run, false)),
            Action::Cancel { run } => {
                if self
                    .desk()
                    .runs
                    .iter()
                    .any(|known| known.id == run && known.tool.id == tool.id)
                {
                    self.stop(run, "The tool stopped it.");
                }
                Ok((tool.id, run, false))
            }
        }
    }

    /// The sessions this tool may use now, with the end of each grant.
    fn granted(
        &self,
        tool: Uuid,
        marks: &BTreeMap<String, FolderMarks>,
    ) -> Vec<(SessionRecord, String, SystemTime)> {
        let grants: Vec<_> = self
            .desk()
            .grants
            .iter()
            .filter(|grant| grant.tool == tool && grant.until > SystemTime::now())
            .map(|grant| (grant.session, grant.target.clone(), grant.until))
            .collect();
        grants
            .into_iter()
            .filter_map(|(id, target, until)| Some((self.session(id)?, target, until)))
            .filter(|(session, ..)| refusal(session, marks).is_none())
            .collect()
    }

    fn servers(&self, tool: &AgentTool, marks: &BTreeMap<String, FolderMarks>) -> Reply {
        let granted = self.granted(tool.id, marks);
        if granted.is_empty() {
            return Reply::good(
                "No server is allowed now. Ask the user to allow one in MobaRust under Tools, AI tools.",
            );
        }
        let lines: Vec<String> = granted
            .iter()
            .map(|(session, _, until)| {
                let minutes = until
                    .duration_since(SystemTime::now())
                    .unwrap_or_default()
                    .as_secs()
                    .div_ceil(60);
                format!(
                    "- {} ({}), {minutes} minutes left",
                    plain_name(&session.name),
                    environment_of(session, marks).map_or("", |environment| &environment.label),
                )
            })
            .collect();
        Reply::good(format!(
            "Allowed servers. The user approves each command.\n{}",
            lines.join("\n")
        ))
    }

    fn ask(
        &self,
        tool: &AgentTool,
        marks: &BTreeMap<String, FolderMarks>,
        server: &str,
        command: String,
        seconds: u64,
    ) -> Result<Uuid, String> {
        let mut granted = self.granted(tool.id, marks);
        granted.retain(|(session, ..)| plain_name(&session.name) == server.trim());
        let (session, target, _) = match granted.len() {
            0 => {
                return Err(format!(
                    "{} is not allowed now. Ask the user to allow it in MobaRust under Tools, AI tools.",
                    plain_name(server)
                ));
            }
            1 => granted.remove(0),
            _ => {
                return Err(
                    "Several allowed servers have this name. Ask the user to rename one.".into(),
                );
            }
        };
        let command = command.trim().to_owned();
        if command.is_empty() || command.len() > MAX_COMMAND_BYTES {
            return Err("The command is empty or longer than 16 KB.".into());
        }
        if hides_something(&command) {
            return Err("The command holds invisible or control characters, so the user could not see what it does. Send it without them.".into());
        }
        let run = Run {
            id: Uuid::new_v4(),
            tool: tool.clone(),
            session: session.id,
            server: plain_name(&session.name),
            // The last line of the target is the server itself.
            address: target
                .lines()
                .last()
                .and_then(|line| line.split(' ').next())
                .unwrap_or_default()
                .to_owned(),
            environment: environment_of(&session, marks)
                .map(|environment| environment.label.clone())
                .unwrap_or_default(),
            command,
            seconds: seconds.clamp(1, 600),
            asked: SystemTime::now(),
            state: RunState::Waiting,
        };
        let id = run.id;
        {
            let mut desk = self.desk();
            let open = desk
                .runs
                .iter()
                .filter(|known| {
                    known.tool.id == tool.id && !matches!(known.state, RunState::Over(..))
                })
                .count();
            if open >= MAX_OPEN_RUNS {
                return Err("Wait for the other commands first.".into());
            }
            self.note(&tool.name, "asked for a command", &run.server, &run.command)?;
            desk.runs.push(run);
        }
        self.tell();
        self.attention();
        Ok(id)
    }

    async fn wait_for(&self, tool: Uuid, run: Uuid) -> Reply {
        let mut changed = self.0.changed.subscribe();
        let end = tokio::time::Instant::now() + PATIENCE;
        loop {
            changed.borrow_and_update();
            let state = self
                .desk()
                .runs
                .iter()
                .find(|known| known.id == run && known.tool.id == tool)
                .map(|known| known.state.clone());
            let waiting = match state {
                None => return Reply::bad("MobaRust does not know this command."),
                Some(RunState::Over(text, good)) => {
                    return Reply { text, error: !good };
                }
                Some(state) => state == RunState::Waiting,
            };
            if tokio::time::timeout_at(end, changed.changed())
                .await
                .is_err()
            {
                let what = if waiting {
                    "The user has not answered in MobaRust yet."
                } else {
                    "The command still runs."
                };
                return Reply::good(format!("{what} Ask again with command_status, run {run}."));
            }
        }
    }

    /// Ends a question or a running command.
    fn stop(&self, run: Uuid, why: &str) {
        let mut noted = None;
        {
            let mut desk = self.desk();
            if let Some(run) = desk.runs.iter_mut().find(|known| known.id == run) {
                match run.state {
                    RunState::Waiting => {
                        run.state = RunState::Over(why.into(), false);
                        noted = Some((run.tool.name.clone(), run.server.clone()));
                    }
                    RunState::Running => {
                        // `answer` writes the end down.
                        self.0
                            .app
                            .state::<SshManager>()
                            .cancel_command(&run.id.to_string());
                    }
                    RunState::Over(..) => {}
                }
            }
        }
        if let Some((tool, server)) = noted {
            let _ = self.note(&tool, "stopped", &server, why);
            self.tell();
        }
    }

    /// Follows the settings. A tool that is gone loses everything at once.
    fn sync(&self) {
        let (settings, _) = self.settings();
        let known = |id: Uuid, paired: bool| {
            settings.enabled
                && settings
                    .tools
                    .iter()
                    .any(|tool| tool.id == id && tool.paired == paired)
        };
        let gone: Vec<Uuid> = {
            let mut desk = self.desk();
            desk.grants.retain(|grant| known(grant.tool, true));
            desk.pairing.retain(|tool, _| known(*tool, false));
            desk.runs
                .iter()
                .filter(|run| !known(run.tool.id, true))
                .map(|run| run.id)
                .collect()
        };
        for run in gone {
            self.stop(run, "The user turned AI tools off.");
        }
        self.0
            .on
            .send_replace(settings.enabled && !settings.tools.is_empty());
        self.tell();
    }

    /// Checks once more before anything connects, and takes the question.
    fn approve(&self, run: Uuid, request: &SshConnectRequest) -> Result<(String, u64), String> {
        self.tidy();
        let (settings, marks) = self.settings();
        let target = target_of(request)?;
        let mut desk = self.desk();
        let Desk { runs, grants, .. } = &mut *desk;
        let run = runs
            .iter_mut()
            .find(|known| known.id == run && known.state == RunState::Waiting)
            .ok_or("This question is over.")?;
        let tool = run.tool.id;
        let allowed = settings.enabled
            && settings
                .tools
                .iter()
                .any(|known| known.id == tool && known.paired)
            && grants.iter().any(|grant| {
                grant.tool == tool && grant.session == run.session && grant.target == target
            })
            && self
                .session(run.session)
                .is_some_and(|session| refusal(&session, &marks).is_none());
        if !allowed {
            let why = "The session changed or the permission ended. Allow it again.";
            run.state = RunState::Over(why.into(), false);
            drop(desk);
            self.tell();
            return Err(why.into());
        }
        self.note(&run.tool.name, "approved", &run.server, &run.command)?;
        run.state = RunState::Running;
        Ok((run.command.clone(), run.seconds))
    }
}

#[tauri::command]
pub fn agents_overview(agents: State<'_, Agents>) -> Overview {
    agents.overview()
}

/// After the settings changed.
#[tauri::command]
pub fn agents_sync(agents: State<'_, Agents>) {
    agents.sync();
}

/// The words of the command a tool starts.
#[tauri::command]
pub fn agents_setup(agents: State<'_, Agents>, tool: Uuid) -> Result<Vec<String>, String> {
    let program = std::env::var_os("APPIMAGE")
        .map(PathBuf::from)
        .map_or_else(std::env::current_exe, Ok)
        .map_err(|error| error.to_string())?;
    let mut words = vec![
        program.to_string_lossy().into_owned(),
        "mcp".into(),
        "--client".into(),
        tool.to_string(),
    ];
    if agents.0.named {
        words.extend([
            "-p".into(),
            agents.0.data_dir.to_string_lossy().into_owned(),
        ]);
    }
    Ok(words)
}

#[tauri::command]
pub fn agents_grant(
    agents: State<'_, Agents>,
    tool: Uuid,
    session: SessionId,
    minutes: u64,
    request: SshConnectRequest,
) -> Result<(), String> {
    let (settings, marks) = agents.settings();
    let tool = settings
        .tools
        .iter()
        .find(|known| settings.enabled && known.id == tool && known.paired)
        .ok_or("This tool is not accepted yet.")?;
    let record = agents.session(session).ok_or("The session is gone.")?;
    if let Some(why) = refusal(&record, &marks) {
        return Err(why.into());
    }
    if !(1..=480).contains(&minutes) {
        return Err("A permission lasts between one minute and eight hours.".into());
    }
    if (&record.hostname, record.port, &record.pinned_fingerprint)
        != (&request.host, request.port, &request.pinned_fingerprint)
    {
        return Err("The session changed. Try again.".into());
    }
    let target = target_of(&request)?;
    {
        let mut desk = agents.desk();
        desk.grants
            .retain(|grant| grant.tool != tool.id || grant.session != session);
        if desk.grants.len() >= MAX_GRANTS {
            return Err("Too many permissions. End some first.".into());
        }
        agents.note(
            &tool.name,
            "allowed",
            &plain_name(&record.name),
            &format!("{minutes} minutes"),
        )?;
        desk.grants.push(Grant {
            id: Uuid::new_v4(),
            tool: tool.id,
            session,
            target,
            until: SystemTime::now() + Duration::from_secs(minutes * 60),
        });
    }
    agents.tell();
    Ok(())
}

#[tauri::command]
pub fn agents_revoke(agents: State<'_, Agents>, grant: Uuid) {
    let ended = {
        let mut desk = agents.desk();
        let index = desk.grants.iter().position(|known| known.id == grant);
        index.map(|index| desk.grants.remove(index))
    };
    let Some(ended) = ended else { return };
    let runs: Vec<Uuid> = agents
        .desk()
        .runs
        .iter()
        .filter(|run| run.tool.id == ended.tool && run.session == ended.session)
        .map(|run| run.id)
        .collect();
    for run in runs {
        agents.stop(run, "The user ended the permission.");
    }
    let (settings, _) = agents.settings();
    let tool = settings.tools.iter().find(|tool| tool.id == ended.tool);
    let server = agents.session(ended.session);
    let _ = agents.note(
        tool.map_or("", |tool| &tool.name),
        "permission ended",
        &server
            .map(|server| plain_name(&server.name))
            .unwrap_or_default(),
        "",
    );
    agents.tell();
}

#[tauri::command]
pub fn agents_stop(agents: State<'_, Agents>, run: Uuid) {
    agents.stop(run, "The user stopped it.");
}

#[tauri::command]
pub fn agents_history(agents: State<'_, Agents>) -> Result<Reading, String> {
    agents
        .0
        .journal
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .read()
        .map_err(|error| error.to_string())
}

/// The answer of the user. Without a request it is a no. With one, this ends
/// when the command ends.
#[tauri::command]
pub async fn agents_answer(
    agents: State<'_, Agents>,
    ssh: State<'_, SshManager>,
    vault: State<'_, CredentialResolver>,
    portable: State<'_, PortableVaultState>,
    run: Uuid,
    request: Option<SshConnectRequest>,
    auth_events: Channel<SshAuthEvent>,
) -> Result<(), String> {
    let Some(request) = request else {
        agents.stop(run, "The user said no.");
        return Ok(());
    };
    let (command, seconds) = agents.approve(run, &request)?;
    agents.tell();
    let remembering = Remembering {
        inner: vault.inner(),
        seen: Mutex::default(),
    };
    let result = ssh
        .run_command(
            &remembering,
            RunCommandRequest {
                id: run.to_string(),
                request,
                command,
                timeout_ms: seconds * 1000,
            },
            auth_events,
        )
        .await;
    let mut secrets = remembering
        .seen
        .into_inner()
        .unwrap_or_else(PoisonError::into_inner);
    if let Ok(vault) = portable.vault.lock()
        && let Some(vault) = vault.as_ref()
    {
        secrets.extend(
            vault
                .list_ids()
                .into_iter()
                .filter_map(|id| vault.get(&CredentialId::new(id).ok()?).ok()),
        );
    }
    let (tool, server) = {
        let mut desk = agents.desk();
        let Some(run) = desk.runs.iter_mut().find(|known| known.id == run) else {
            return Ok(());
        };
        run.state = match &result {
            Ok(output) => RunState::Over(describe(output, &run.server, &secrets), true),
            Err(SshManagerError::Cancelled) => RunState::Over("It was stopped.".into(), false),
            Err(error) => RunState::Over(
                format!("It did not run: {}", withhold(&error.to_string(), &secrets)),
                false,
            ),
        };
        (run.tool.name.clone(), run.server.clone())
    };
    let outcome = match &result {
        Ok(output) => match output.exit_code {
            Some(code) => format!("exit code {code}"),
            None => "no exit code".into(),
        },
        Err(error) => withhold(&error.to_string(), &secrets),
    };
    let noted = agents.note(&tool, "ended", &server, &outcome);
    agents.tell();
    noted
}

#[cfg(test)]
mod tests;
