#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod bitwarden;
mod kube;
mod logging;
#[cfg(target_os = "macos")]
mod macos_quit;
mod network;
mod output;
mod password_managers;
mod programs;
mod remote_desktop;
mod serial;
mod ssh;
mod telnet;
mod terminal;
#[cfg(windows)]
mod windows_clipboard;

use bitwarden::{Bitwarden, BitwardenItem, BitwardenStatus};
use mobarust_core::{
    AppSettings, AuditEvent, AuditEventKind, AuthMethod, JumpHostRecord, Protocol,
    RdpGatewayProfile, RemoteDesktopProfile, SavedTunnel, SerialProfile, SessionId, SessionRecord,
    TelnetProfile,
};
use mobarust_network::{TcpCheckOptions, check_tcp, resolve_host};
use mobarust_remote_desktop::HelperCommand;
use mobarust_ssh::{SshError, SshFingerprintOptions, SshHostKeyInspection, inspect_host_key};
use mobarust_store::{
    AuditStore, ImportAction, ImportDecision, ImportFile, MacroStore, MobaXtermPreview,
    OpenSshImportReport, SessionImportReport, SessionStore, SettingsStore, SnippetStore,
    StoreError, read_import_path,
};
use mobarust_vault::{
    CredentialId, CredentialLookup, PlatformVault, PortableVault, SecretMaterial, VaultError,
};
use network::{NetworkManager, NetworkScanRequest};
use password_managers::{ManagedItem, ManagerStatus, PasswordManagers};
use remote_desktop::{
    RemoteDesktopConnectRequest, RemoteDesktopConnectResponse, RemoteDesktopManager, helper_program,
};
use serde::Serialize;
use serial::{SerialConnectRequest, SerialManager};
use ssh::{
    SshAuthRequest, SshConnectRequest, SshDynamicForwardRequest, SshLocalForwardRequest,
    SshManager, SshManagerError, SshRemoteForwardRequest, SshTransferRequest,
};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::State;
use tauri::{Emitter, Manager, RunEvent, WindowEvent};
use telnet::{TelnetConnectRequest, TelnetManager};
use terminal::TerminalManager;
use zeroize::Zeroizing;

const MAX_NATIVE_PICKER_PATHS: usize = 16;
const MAX_LOCAL_TEXT_EXPORT_BYTES: usize = 16 * 1024 * 1024;

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
enum LocalPickerKind {
    Files,
    Directory,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
enum LocalDownloadPickerKind {
    File,
    Directory,
}

fn native_picker_paths(paths: Vec<PathBuf>) -> Result<Vec<String>, String> {
    if paths.len() > MAX_NATIVE_PICKER_PATHS {
        return Err(format!(
            "Select up to {MAX_NATIVE_PICKER_PATHS} files at a time. Split this selection into smaller groups and try again."
        ));
    }
    paths
        .into_iter()
        .map(|path| {
            path.to_str()
                .map(str::to_owned)
                .ok_or_else(|| "selected path cannot be represented safely".to_owned())
        })
        .collect()
}

fn native_picker_file_name(suggested_name: &str) -> String {
    let candidate = suggested_name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or_default();
    let filtered: String = candidate
        .chars()
        .filter(|character| {
            !character.is_control()
                && !matches!(*character, ':' | '*' | '?' | '"' | '<' | '>' | '|')
        })
        .take(128)
        .collect();
    if filtered.is_empty() || filtered == "." || filtered == ".." {
        "download.bin".to_owned()
    } else {
        filtered
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct AppSnapshot {
    product: &'static str,
    version: &'static str,
    platform: &'static str,
    local_terminal_available: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DiagnosticExport {
    schema_version: u32,
    product: &'static str,
    version: &'static str,
    platform: &'static str,
    architecture: &'static str,
    build_profile: &'static str,
    native_boundary: bool,
    local_terminal_available: bool,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SaveSshSessionRequest {
    name: String,
    request: SshConnectRequest,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SaveSerialSessionRequest {
    name: String,
    request: SerialConnectRequest,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SaveFtpSessionRequest {
    name: String,
    request: ssh::ftp::FtpConnectRequest,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SaveTelnetSessionRequest {
    name: String,
    request: TelnetConnectRequest,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SaveRemoteDesktopSessionRequest {
    name: String,
    request: RemoteDesktopConnectRequest,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ImportOpenSshRequest {
    path: Option<String>,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ImportSessionRequest {
    json: String,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ImportSettingsRequest {
    json: String,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct AuditRecordRequest {
    kind: AuditEventKind,
    session_id: Option<SessionId>,
    protocol: Option<Protocol>,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ToolKeygenRequest {
    kind: mobarust_tools::KeyKind,
    comment: String,
    passphrase: Option<String>,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ToolWakeRequest {
    mac: String,
    broadcast: Option<String>,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ToolDiscoverRequest {
    cidr: String,
    timeout_ms: u64,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NetworkResolveRequest {
    host: String,
    timeout_ms: u64,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NetworkTcpCheckRequest {
    host: String,
    port: u16,
    timeout_ms: u64,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct NetworkTracerouteRequest {
    host: String,
    timeout_ms: u64,
    max_hops: u8,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SshFingerprintRequest {
    host: String,
    port: u16,
    timeout_ms: u64,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct VaultPutRequest {
    credential_id: String,
    secret: Zeroizing<String>,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct VaultCredentialRequest {
    credential_id: String,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PortableVaultPassphraseRequest {
    passphrase: Zeroizing<String>,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PortableVaultPutRequest {
    credential_id: String,
    secret: Zeroizing<String>,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RemoteDesktopClipboardRequest {
    session_id: String,
    text: Zeroizing<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct PortableVaultStatus {
    enabled: bool,
    unlocked: bool,
    exists: bool,
    path: String,
}

#[derive(Clone)]
struct PortableVaultState {
    enabled: bool,
    path: PathBuf,
    vault: Arc<Mutex<Option<PortableVault>>>,
}

#[derive(Clone)]
struct CredentialResolver {
    platform: PlatformVault,
    bitwarden: Bitwarden,
    managers: PasswordManagers,
    portable: Arc<Mutex<Option<PortableVault>>>,
}

impl CredentialLookup for CredentialResolver {
    fn get(&self, credential_id: &CredentialId) -> Result<SecretMaterial, VaultError> {
        tracing::trace!(
            target: "mobarust::security",
            operation = "credential_lookup",
            credential_ref = ?logging::REDACTED,
        );
        if let Some(item) = bitwarden::item_id(credential_id) {
            return tokio::task::block_in_place(|| {
                tauri::async_runtime::handle().block_on(self.bitwarden.password(item))
            })
            .map_err(VaultError::External);
        }
        if let Some(reference) = password_managers::reference(credential_id) {
            return tokio::task::block_in_place(|| {
                tauri::async_runtime::handle().block_on(self.managers.password(reference))
            })
            .map_err(VaultError::External);
        }
        let portable = self.portable.lock().map_err(|_| {
            VaultError::PortableStateUnavailable("credential lookup lock poisoned".into())
        })?;
        if let Some(vault) = portable.as_ref() {
            match vault.get(credential_id) {
                Ok(secret) => return Ok(secret),
                Err(VaultError::PortableCredentialMissing(_)) => {}
                Err(error) => return Err(error),
            }
        }
        self.platform.get(credential_id)
    }
}

fn diagnostic_timeout(timeout_ms: u64) -> Result<std::time::Duration, String> {
    if !(50..=60_000).contains(&timeout_ms) {
        return Err("diagnostic timeout must be between 50 and 60000 milliseconds".into());
    }
    Ok(std::time::Duration::from_millis(timeout_ms))
}

/// Reads the clipboard for an explicit paste. WebKitGTK denies the web
/// clipboard API, so Linux asks GTK; other systems keep using the webview.
#[cfg(target_os = "linux")]
#[tauri::command]
async fn clipboard_read_text(app: tauri::AppHandle) -> Result<String, String> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD).request_text(move |_, text| {
            let _ = sender.send(text.unwrap_or_default().to_owned());
        });
    })
    .map_err(|error| error.to_string())?;
    // The application that owns the clipboard may never answer.
    tokio::time::timeout(std::time::Duration::from_secs(5), receiver)
        .await
        .ok()
        .and_then(Result::ok)
        .ok_or_else(|| "The clipboard did not respond.".to_owned())
}

/// Copies text that arrived without a key press, such as from a remote desktop.
#[cfg(target_os = "linux")]
#[tauri::command]
fn clipboard_write_text(app: tauri::AppHandle, text: String) -> Result<(), String> {
    app.run_on_main_thread(move || {
        gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD).set_text(&text);
    })
    .map_err(|error| error.to_string())
}

#[cfg(windows)]
#[tauri::command(async)]
fn clipboard_read_text() -> Result<String, String> {
    windows_clipboard::read_text()
}

/// Runs macOS's own clipboard tools, which use the UTF-8 locale given here.
#[cfg(target_os = "macos")]
async fn pasteboard(program: &str, input: Option<String>) -> Result<String, String> {
    use tokio::io::AsyncWriteExt;
    let run = async {
        let mut child = tokio::process::Command::new(program)
            .env("LC_ALL", "en_US.UTF-8")
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .kill_on_drop(true)
            .spawn()?;
        // Dropping the pipe tells the tool that the text is complete.
        if let (Some(mut stdin), Some(text)) = (child.stdin.take(), input) {
            stdin.write_all(text.as_bytes()).await?;
        }
        child.wait_with_output().await
    };
    let output = tokio::time::timeout(std::time::Duration::from_secs(5), run)
        .await
        .map_err(|_| "The clipboard did not respond.".to_owned())?
        .map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err("The clipboard is unavailable.".into());
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

#[cfg(target_os = "macos")]
#[tauri::command]
async fn clipboard_read_text() -> Result<String, String> {
    pasteboard("/usr/bin/pbpaste", None).await
}

#[cfg(target_os = "macos")]
#[tauri::command]
async fn clipboard_write_text(text: String) -> Result<(), String> {
    pasteboard("/usr/bin/pbcopy", Some(text)).await.map(|_| ())
}

#[tauri::command]
async fn remote_desktop_start(
    app: tauri::AppHandle,
    manager: State<'_, RemoteDesktopManager>,
    resolver: State<'_, CredentialResolver>,
    request: RemoteDesktopConnectRequest,
    on_event: tauri::ipc::Channel,
) -> Result<RemoteDesktopConnectResponse, String> {
    let program = helper_program(&app, request.protocol)?;
    manager.start(on_event, program, &*resolver, request).await
}

#[tauri::command]
async fn remote_desktop_key(
    manager: State<'_, RemoteDesktopManager>,
    session_id: String,
    scancode: u32,
    pressed: bool,
) -> Result<(), String> {
    manager
        .send(&session_id, HelperCommand::Key { scancode, pressed })
        .await
}

#[tauri::command]
async fn remote_desktop_pointer(
    manager: State<'_, RemoteDesktopManager>,
    session_id: String,
    x: u16,
    y: u16,
    buttons: u8,
) -> Result<(), String> {
    manager
        .send(&session_id, HelperCommand::Pointer { x, y, buttons })
        .await
}

#[tauri::command]
async fn remote_desktop_wheel(
    manager: State<'_, RemoteDesktopManager>,
    session_id: String,
    x: u16,
    y: u16,
    delta: i16,
) -> Result<(), String> {
    manager
        .send(&session_id, HelperCommand::Wheel { x, y, delta })
        .await
}

#[tauri::command]
async fn remote_desktop_resize(
    manager: State<'_, RemoteDesktopManager>,
    session_id: String,
    width: u16,
    height: u16,
) -> Result<(), String> {
    manager
        .send(
            &session_id,
            HelperCommand::Resize {
                display: mobarust_remote_desktop::DisplaySize { width, height },
            },
        )
        .await
}

#[tauri::command]
async fn remote_desktop_clipboard(
    manager: State<'_, RemoteDesktopManager>,
    payload: RemoteDesktopClipboardRequest,
) -> Result<(), String> {
    manager
        .send(
            &payload.session_id,
            HelperCommand::Clipboard { text: payload.text },
        )
        .await
}

#[tauri::command]
async fn remote_desktop_framebuffer(
    manager: State<'_, RemoteDesktopManager>,
    session_id: String,
    generation: u64,
) -> Result<tauri::ipc::Response, String> {
    manager.take_framebuffer(&session_id, generation).await
}

#[tauri::command]
async fn remote_desktop_stop(
    manager: State<'_, RemoteDesktopManager>,
    session_id: String,
) -> Result<(), String> {
    manager.stop(&session_id).await
}

#[tauri::command]
fn app_snapshot() -> AppSnapshot {
    AppSnapshot {
        product: "MobaRust",
        version: env!("CARGO_PKG_VERSION"),
        platform: std::env::consts::OS,
        local_terminal_available: true,
    }
}

/// Return an explicit, sanitized diagnostic snapshot. This command has no
/// inputs and deliberately does not read sessions, environment variables,
/// logs, paths, terminal output, or credential stores.
#[tauri::command]
fn diagnostic_export() -> Result<String, String> {
    serde_json::to_string_pretty(&DiagnosticExport {
        schema_version: 1,
        product: "MobaRust",
        version: env!("CARGO_PKG_VERSION"),
        platform: std::env::consts::OS,
        architecture: std::env::consts::ARCH,
        build_profile: if cfg!(debug_assertions) {
            "debug"
        } else {
            "release"
        },
        native_boundary: true,
        local_terminal_available: true,
    })
    .map_err(|_| "could not create sanitized diagnostic export".to_owned())
}

#[tauri::command(async)]
fn session_list(store: State<'_, Mutex<SessionStore>>) -> Result<SessionListResponse, String> {
    let mut store = store
        .lock()
        .map_err(|_| "session store lock poisoned".to_owned())?;
    store.retry_load();
    let problem = store.load_error().map(|error| SessionListProblem {
        message: match error {
            StoreError::UnsupportedSchema { version, .. } => format!(
                "Saved sessions use catalog version {version}. Open them in a compatible version of MobaRust."
            ),
            error if error.allows_session_restore() => {
                "Saved sessions are damaged. Restore a MobaRust export to recover them. The original file will be kept as a backup.".to_owned()
            }
            _ => "MobaRust could not read saved sessions. Check the session data file and its permissions, then retry.".to_owned(),
        },
        can_restore: error.allows_session_restore(),
    });
    Ok(SessionListResponse {
        sessions: store.list().to_vec(),
        problem,
    })
}

#[derive(Serialize)]
struct SessionListResponse {
    sessions: Vec<SessionRecord>,
    problem: Option<SessionListProblem>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionListProblem {
    message: String,
    can_restore: bool,
}

fn validate_session_credential_references(session: &SessionRecord) -> Result<(), String> {
    fn validate_auth(auth: &AuthMethod) -> Result<(), String> {
        let references = match auth {
            AuthMethod::Password { credential_ref }
            | AuthMethod::KeyboardInteractive { credential_ref } => {
                vec![credential_ref.as_str()]
            }
            AuthMethod::PrivateKey {
                credential_ref: Some(credential_ref),
                ..
            } => vec![credential_ref.as_str()],
            AuthMethod::None
            | AuthMethod::Agent
            | AuthMethod::KeyboardInteractivePrompt
            | AuthMethod::PrivateKey { .. } => Vec::new(),
        };
        for reference in references {
            CredentialId::new(reference).map_err(|error| error.to_string())?;
        }
        Ok(())
    }

    validate_auth(&session.auth)?;
    for jump_host in &session.jump_host_profiles {
        validate_auth(&jump_host.auth)?;
    }
    Ok(())
}

#[tauri::command(async)]
fn session_save(
    store: State<'_, Mutex<SessionStore>>,
    session: SessionRecord,
    original: Option<SessionRecord>,
) -> Result<SessionRecord, String> {
    validate_session_credential_references(&session)?;
    let mut store = store.lock().map_err(|_| "session store lock poisoned")?;
    match original {
        Some(original) => store.save_edit(original, session),
        None => store.save(session),
    }
    .map_err(|error| error.to_string())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct EditSavedSessions {
    ids: Vec<SessionId>,
    folder: Option<String>,
    username: Option<String>,
    key: Option<AuthMethod>,
}

fn edit_saved_sessions(store: &mut SessionStore, edit: EditSavedSessions) -> Result<usize, String> {
    let mut ids: std::collections::HashSet<_> = edit.ids.into_iter().collect();
    if ids.is_empty() || (edit.folder.is_none() && edit.username.is_none() && edit.key.is_none()) {
        return Err("Choose saved sessions and at least one change.".into());
    }
    // Another window may have changed the sessions; start from what it saved.
    store.retry_load();

    let folder = edit.folder.map(|path| {
        path.split('/')
            .map(str::trim)
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join("/")
    });
    let username = edit.username.as_deref().map(str::trim);
    if folder
        .as_deref()
        .is_some_and(|path| path.chars().any(char::is_control))
        || username.is_some_and(|name| name.is_empty() || name.chars().any(char::is_control))
    {
        return Err("Enter a folder and SSH username without control characters.".into());
    }
    if edit
        .key
        .as_ref()
        .is_some_and(|auth| !matches!(auth, AuthMethod::PrivateKey { .. }))
    {
        return Err("Select a private key path for the SSH profiles.".into());
    }

    let mut ssh_count = 0;
    let mut decisions = Vec::new();
    for current in store
        .list()
        .iter()
        .filter(|session| ids.remove(&session.id))
    {
        let mut session = current.clone();
        if let Some(folder) = &folder {
            session.folder = (!folder.is_empty()).then(|| folder.clone());
        }
        if session.protocol == Protocol::Ssh {
            ssh_count += 1;
            if let Some(username) = username {
                session.username = Some(username.into());
            }
            if let Some(key) = &edit.key {
                session.auth = key.clone();
            }
        }
        if session != *current {
            validate_session_credential_references(&session)?;
            decisions.push(ImportDecision {
                session,
                action: ImportAction::Replace,
                replace_id: Some(current.id),
            });
        }
    }
    if !ids.is_empty() {
        return Err(
            "A selected session no longer exists. Reopen bulk editing before retrying.".into(),
        );
    }
    if ssh_count == 0 && (username.is_some() || edit.key.is_some()) {
        return Err("Select an SSH profile to change its username or key.".into());
    }
    store
        .apply_import(decisions)
        .map(|report| report.imported_count)
        .map_err(|error| error.to_string())
}

/// Switches one saved SSH, RDP or VNC profile to a vault-stored password. Only the
/// reference is written to the session file; the secret stays in the vault.
#[tauri::command(async)]
fn session_use_saved_password(
    store: State<'_, Mutex<SessionStore>>,
    id: SessionId,
    credential_ref: String,
) -> Result<(), String> {
    let credential_ref = credential_ref.trim();
    if credential_ref.is_empty() || credential_ref.chars().any(char::is_control) {
        return Err("Choose a credential reference without control characters.".into());
    }
    let mut store = store.lock().map_err(|_| "session store lock poisoned")?;
    // Another window may have changed the session; start from what it saved.
    store.retry_load();
    let mut session = store
        .list()
        .iter()
        .find(|session| session.id == id)
        .cloned()
        .ok_or("The saved session no longer exists.")?;
    if !matches!(
        session.protocol,
        Protocol::Ssh | Protocol::Rdp | Protocol::Vnc | Protocol::Ftp
    ) {
        return Err("Only SSH, FTP, RDP and VNC profiles can use a saved password.".into());
    }
    session.auth = AuthMethod::Password {
        credential_ref: credential_ref.into(),
    };
    validate_session_credential_references(&session)?;
    store
        .save(session)
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn session_edit_many(
    store: State<'_, Mutex<SessionStore>>,
    edit: EditSavedSessions,
) -> Result<usize, String> {
    let mut store = store.lock().map_err(|_| "session store lock poisoned")?;
    edit_saved_sessions(&mut store, edit)
}

#[cfg(test)]
#[test]
fn bulk_session_edits_preserve_current_metadata_and_commit_together() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("sessions.json");
    let mut store = SessionStore::open(&path).unwrap();
    let mut ssh = SessionRecord::local_terminal("Build host");
    ssh.protocol = Protocol::Ssh;
    ssh.port = 22631;
    ssh.username = Some("old".into());
    ssh.auth = AuthMethod::Agent;
    ssh.folder = Some("Lab/Build".into());
    ssh.last_used_at = Some(42);
    ssh.pinned_fingerprint = Some("SHA256:fixture".into());
    ssh.startup_directory = Some("/fixture/build".into());
    let local = SessionRecord::local_terminal("Local workspace");
    let untouched = SessionRecord::local_terminal("Other workspace");
    for session in [&ssh, &local, &untouched] {
        store.save(session.clone()).unwrap();
    }

    let before = std::fs::read(&path).unwrap();
    let key = AuthMethod::PrivateKey {
        key_ref: "/fixture/key.ppk".into(),
        credential_ref: Some("fixture-passphrase".into()),
    };
    let edit = |ids| EditSavedSessions {
        ids,
        folder: Some(" Work / / Current ".into()),
        username: Some(" ops ".into()),
        key: Some(key.clone()),
    };
    assert!(edit_saved_sessions(&mut store, edit(vec![ssh.id, SessionId::new()])).is_err());
    assert_eq!(std::fs::read(&path).unwrap(), before);
    let bad_key = EditSavedSessions {
        key: Some(AuthMethod::PrivateKey {
            key_ref: String::new(),
            credential_ref: None,
        }),
        ..edit(vec![ssh.id, local.id])
    };
    assert!(edit_saved_sessions(&mut store, bad_key).is_err());
    assert_eq!(std::fs::read(&path).unwrap(), before);

    assert_eq!(
        edit_saved_sessions(&mut store, edit(vec![ssh.id, local.id, ssh.id])).unwrap(),
        2
    );
    let folder = Some("Work/Current".into());
    let expected_ssh = SessionRecord {
        auth: key,
        username: Some("ops".into()),
        folder: folder.clone(),
        ..ssh
    };
    let expected_local = SessionRecord { folder, ..local };
    let mut store = SessionStore::open(&path).unwrap();
    assert_eq!(
        store.list(),
        &[
            expected_ssh.clone(),
            expected_local.clone(),
            untouched.clone()
        ]
    );
    assert_eq!(
        edit_saved_sessions(
            &mut store,
            EditSavedSessions {
                ids: vec![expected_local.id],
                folder: Some(String::new()),
                username: None,
                key: None,
            }
        )
        .unwrap(),
        1
    );
    let unfiled = SessionRecord {
        folder: None,
        ..expected_local
    };
    assert_eq!(
        SessionStore::open(&path).unwrap().list(),
        &[expected_ssh, unfiled, untouched]
    );
}

fn save_new_host_pin(
    store: &mut SessionStore,
    session_id: SessionId,
    host: &str,
    port: u16,
    fingerprint: String,
) -> Result<SessionRecord, String> {
    if !fingerprint.strip_prefix("SHA256:").is_some_and(|digest| {
        digest.len() == 43
            && digest
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'/'))
    }) {
        return Err("Invalid SSH host key fingerprint.".into());
    }
    // Another window may have changed the session; judge what it saved.
    store.retry_load();
    let mut session = store
        .list()
        .iter()
        .find(|session| session.id == session_id)
        .cloned()
        .ok_or("The saved SSH session was deleted.")?;
    let changed = "The saved SSH destination changed. Reopen the session before trusting its key.";
    if session.protocol != Protocol::Ssh {
        return Err(changed.into());
    }
    if session.hostname != host || session.port != port {
        let jump = session
            .jump_host_profiles
            .iter_mut()
            .find(|jump| jump.host == host && jump.port == port)
            .ok_or(changed)?;
        if jump.known_hosts_path.is_some()
            || jump
                .pinned_fingerprint
                .as_ref()
                .is_some_and(|current| current != &fingerprint)
        {
            return Err(
                "The jump host already has a trusted key. Verify it before retrying.".into(),
            );
        }
        jump.pinned_fingerprint = Some(fingerprint);
        return store.save(session).map_err(|error| error.to_string());
    }
    if session.known_hosts_path.is_some() {
        return Err(
            "The saved SSH session already has a trust file. Review it before retrying.".into(),
        );
    }
    if let Some(current) = &session.pinned_fingerprint {
        return if current == &fingerprint {
            Ok(session)
        } else {
            Err("The saved SSH session already has a different pinned key. Verify it before retrying.".into())
        };
    }
    session.pinned_fingerprint = Some(fingerprint);
    store.save(session).map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn session_pin_host_key(
    store: State<'_, Mutex<SessionStore>>,
    session_id: SessionId,
    host: String,
    port: u16,
    fingerprint: String,
) -> Result<SessionRecord, String> {
    let mut store = store.lock().map_err(|_| "session store lock poisoned")?;
    save_new_host_pin(&mut store, session_id, &host, port, fingerprint)
}

#[tauri::command(async)]
fn session_delete(
    store: State<'_, Mutex<SessionStore>>,
    session_id: SessionId,
) -> Result<bool, String> {
    store
        .lock()
        .map_err(|_| "session store lock poisoned".to_owned())?
        .delete(session_id)
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn session_import_openssh(
    store: State<'_, Mutex<SessionStore>>,
    payload: ImportOpenSshRequest,
) -> Result<OpenSshImportReport, String> {
    let path = payload
        .path
        .filter(|path| !path.trim().is_empty())
        .map(|path| ssh::expand_user_path(&path))
        .ok_or_else(|| {
            "an explicit OpenSSH config path is required; MobaRust never reads ~/.ssh/config automatically".to_owned()
        })?;
    store
        .lock()
        .map_err(|_| "session store lock poisoned".to_owned())?
        .import_openssh_config(path)
        .map_err(|error| error.to_string())
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MobaXtermPreviewRequest {
    bytes: Vec<u8>,
}

#[tauri::command(async)]
fn session_preview_mobaxterm(
    store: State<'_, Mutex<SessionStore>>,
    payload: MobaXtermPreviewRequest,
) -> Result<MobaXtermPreview, String> {
    store
        .lock()
        .map_err(|_| "session store lock poisoned".to_owned())?
        .preview_mobaxterm_bytes(&payload.bytes)
        .map_err(|error| error.to_string())
}

/// Reads the chosen files of PuTTY, SecureCRT, MobaXterm or a spreadsheet.
#[tauri::command(async)]
fn session_preview_import(
    store: State<'_, Mutex<SessionStore>>,
    files: Vec<ImportedFile>,
) -> Result<MobaXtermPreview, String> {
    if files.iter().map(|file| file.bytes.len()).sum::<usize>() > MAX_IMPORT_BYTES {
        return Err("These files have more than 16 MiB. Choose fewer files.".into());
    }
    let files: Vec<_> = files
        .into_iter()
        .map(|file| ImportFile {
            path: file.path,
            bytes: file.bytes,
        })
        .collect();
    preview_import(&store, &files)
}

const MAX_IMPORT_BYTES: usize = 16 * 1024 * 1024;

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct ImportedFile {
    path: String,
    bytes: Vec<u8>,
}

/// The same for a file or folder whose path the user typed.
#[tauri::command(async)]
fn session_preview_import_path(
    store: State<'_, Mutex<SessionStore>>,
    path: String,
) -> Result<MobaXtermPreview, String> {
    let files = read_import_path(&ssh::expand_user_path(path.trim()))
        .map_err(|error| format!("This path cannot be read: {error}"))?;
    preview_import(&store, &files)
}

fn preview_import(
    store: &State<'_, Mutex<SessionStore>>,
    files: &[ImportFile],
) -> Result<MobaXtermPreview, String> {
    store
        .lock()
        .map_err(|_| "session store lock poisoned".to_owned())?
        .preview_import(files)
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn session_apply_import(
    store: State<'_, Mutex<SessionStore>>,
    decisions: Vec<ImportDecision>,
) -> Result<SessionImportReport, String> {
    store
        .lock()
        .map_err(|_| "session store lock poisoned".to_owned())?
        .apply_import(decisions)
        .map_err(|error| error.to_string())
}

/// `mobarust --open-group "Folder/Path"` asks the UI to open every saved SSH
/// session in that group. Only a group name is accepted, never credentials.
#[tauri::command]
fn launch_open_group() -> Option<String> {
    open_group_argument(std::env::args().skip(1))
}

fn open_group_argument(args: impl Iterator<Item = String>) -> Option<String> {
    let mut args = args.peekable();
    while let Some(arg) = args.next() {
        let value = if let Some(value) = arg.strip_prefix("--open-group=") {
            Some(value.to_owned())
        } else if arg == "--open-group" {
            args.next()
        } else {
            None
        };
        if let Some(value) = value.map(|value| value.trim().to_owned())
            && !value.is_empty()
            && value.len() <= 512
            && !value.chars().any(char::is_control)
        {
            return Some(value);
        }
    }
    None
}

#[cfg(test)]
mod open_group_tests {
    use super::open_group_argument;

    fn parse(args: &[&str]) -> Option<String> {
        open_group_argument(args.iter().map(|arg| (*arg).to_owned()))
    }

    #[test]
    fn reads_open_group_forms_and_rejects_bad_values() {
        assert_eq!(
            parse(&["--open-group", "My Servers"]).as_deref(),
            Some("My Servers")
        );
        assert_eq!(
            parse(&["--open-group=Prod/Web"]).as_deref(),
            Some("Prod/Web")
        );
        assert_eq!(parse(&["--open-group"]), None);
        assert_eq!(parse(&["--open-group", "  "]), None);
        assert_eq!(parse(&["--open-group", "a\nb"]), None);
        assert_eq!(parse(&["--open-group", "bad\u{7}"]), None);
        assert_eq!(parse(&["-psn_0_123"]), None);
    }
}

#[tauri::command(async)]
fn session_export(store: State<'_, Mutex<SessionStore>>) -> Result<String, String> {
    store
        .lock()
        .map_err(|_| "session store lock poisoned".to_owned())?
        .export_json()
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn session_import(
    store: State<'_, Mutex<SessionStore>>,
    payload: ImportSessionRequest,
) -> Result<SessionImportReport, String> {
    store
        .lock()
        .map_err(|_| "session store lock poisoned".to_owned())?
        .import_json(&payload.json)
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn session_restore(
    app: tauri::AppHandle,
    payload: ImportSessionRequest,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<Mutex<SessionStore>>()
            .lock()
            .map_err(|_| "session store lock poisoned".to_owned())?
            .restore_session_export(&payload.json)
            .map(|path| path.to_string_lossy().into_owned())
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|_| "session recovery could not finish".to_owned())?
}

#[tauri::command(async)]
fn session_set_favorite(
    store: State<'_, Mutex<SessionStore>>,
    session_id: SessionId,
    favorite: bool,
) -> Result<bool, String> {
    store
        .lock()
        .map_err(|_| "session store lock poisoned".to_owned())?
        .set_favorite(session_id, favorite)
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn session_touch(
    store: State<'_, Mutex<SessionStore>>,
    session_id: SessionId,
) -> Result<bool, String> {
    store
        .lock()
        .map_err(|_| "session store lock poisoned".to_owned())?
        .touch(session_id)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn settings_get(store: State<'_, Mutex<SettingsStore>>) -> Result<AppSettings, String> {
    store
        .lock()
        .map_err(|_| "settings store lock poisoned".to_owned())
        .map(|store| store.get().clone())
}

#[tauri::command(async)]
fn settings_save(
    store: State<'_, Mutex<SettingsStore>>,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    let mut store = store
        .lock()
        .map_err(|_| "settings store lock poisoned".to_owned())?;
    // The window that sends the settings may have opened before a tunnel was added.
    let tunnels = store.get().tunnels.clone();
    store
        .save(AppSettings {
            tunnels,
            ..settings
        })
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn tunnels_save(
    store: State<'_, Mutex<SettingsStore>>,
    tunnels: Vec<SavedTunnel>,
) -> Result<AppSettings, String> {
    let mut store = store
        .lock()
        .map_err(|_| "settings store lock poisoned".to_owned())?;
    let settings = store.get().clone();
    store
        .save(AppSettings {
            tunnels,
            ..settings
        })
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn settings_reset(store: State<'_, Mutex<SettingsStore>>) -> Result<AppSettings, String> {
    store
        .lock()
        .map_err(|_| "settings store lock poisoned".to_owned())?
        .reset()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn settings_export(store: State<'_, Mutex<SettingsStore>>) -> Result<String, String> {
    store
        .lock()
        .map_err(|_| "settings store lock poisoned".to_owned())?
        .export_json()
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn settings_import(
    store: State<'_, Mutex<SettingsStore>>,
    payload: ImportSettingsRequest,
) -> Result<AppSettings, String> {
    store
        .lock()
        .map_err(|_| "settings store lock poisoned".to_owned())?
        .import_json(&payload.json)
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn audit_list(store: State<'_, Mutex<AuditStore>>) -> Result<Vec<AuditEvent>, String> {
    store
        .lock()
        .map_err(|_| "audit store lock poisoned".to_owned())
        .map(|store| store.list().to_vec())
}

/// Append only a typed, secret-free lifecycle fact. The request intentionally
/// has no hostname, path, command, credential, or error-detail field.
#[tauri::command(async)]
fn audit_record(
    store: State<'_, Mutex<AuditStore>>,
    payload: AuditRecordRequest,
) -> Result<AuditEvent, String> {
    store
        .lock()
        .map_err(|_| "audit store lock poisoned".to_owned())?
        .append(payload.kind, payload.session_id, payload.protocol)
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn audit_clear(store: State<'_, Mutex<AuditStore>>) -> Result<(), String> {
    store
        .lock()
        .map_err(|_| "audit store lock poisoned".to_owned())?
        .clear()
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn bitwarden_status(state: State<'_, Bitwarden>) -> Result<BitwardenStatus, String> {
    state.status().await
}

#[tauri::command]
async fn bitwarden_unlock(
    state: State<'_, Bitwarden>,
    payload: PortableVaultPassphraseRequest,
) -> Result<BitwardenStatus, String> {
    state.unlock(payload.passphrase).await
}

#[tauri::command]
async fn bitwarden_lock(state: State<'_, Bitwarden>) -> Result<BitwardenStatus, String> {
    state.lock().await
}

#[tauri::command]
async fn bitwarden_items(state: State<'_, Bitwarden>) -> Result<Vec<BitwardenItem>, String> {
    state.items().await
}

#[tauri::command]
fn password_manager_status(managers: State<'_, PasswordManagers>, manager: &str) -> ManagerStatus {
    managers.status(manager)
}

#[tauri::command]
async fn password_manager_items(
    managers: State<'_, PasswordManagers>,
    manager: String,
) -> Result<Vec<ManagedItem>, String> {
    managers.items(&manager).await
}

#[tauri::command]
async fn keepassxc_unlock(
    managers: State<'_, PasswordManagers>,
    path: String,
    key_file: Option<String>,
    payload: PortableVaultPassphraseRequest,
) -> Result<Vec<ManagedItem>, String> {
    managers.unlock(path, key_file, payload.passphrase).await
}

#[tauri::command]
fn keepassxc_lock(managers: State<'_, PasswordManagers>) {
    managers.lock();
}

/// Store a secret only after an explicit user action. The secret is never
/// returned to the renderer and is owned by a zeroizing native wrapper while
/// the platform keyring call is in progress.
#[tauri::command(async)]
fn vault_put(vault: State<'_, PlatformVault>, payload: VaultPutRequest) -> Result<String, String> {
    let credential_id =
        CredentialId::new(payload.credential_id).map_err(|error| error.to_string())?;
    if payload.secret.is_empty() {
        return Err("vault secret cannot be empty".into());
    }
    let secret = SecretMaterial::from_zeroizing(payload.secret);
    vault
        .put(&credential_id, &secret)
        .map_err(|error| error.to_string())?;
    Ok(credential_id.to_string())
}

/// Delete is idempotent in the native vault and returns only the validated
/// opaque reference, never credential material.
#[tauri::command(async)]
fn vault_delete(
    vault: State<'_, PlatformVault>,
    payload: VaultCredentialRequest,
) -> Result<String, String> {
    let credential_id =
        CredentialId::new(payload.credential_id).map_err(|error| error.to_string())?;
    vault
        .delete(&credential_id)
        .map_err(|error| error.to_string())?;
    Ok(credential_id.to_string())
}

fn portable_vault_status_for(state: &PortableVaultState) -> Result<PortableVaultStatus, String> {
    let vault = state
        .vault
        .lock()
        .map_err(|_| "portable vault state lock poisoned".to_owned())?;
    Ok(PortableVaultStatus {
        enabled: state.enabled,
        unlocked: vault.is_some(),
        exists: state.path.is_file(),
        path: state.path.display().to_string(),
    })
}

#[tauri::command]
fn portable_vault_status(
    state: State<'_, PortableVaultState>,
) -> Result<PortableVaultStatus, String> {
    portable_vault_status_for(state.inner())
}

#[tauri::command(async)]
fn portable_vault_create(
    state: State<'_, PortableVaultState>,
    payload: PortableVaultPassphraseRequest,
) -> Result<PortableVaultStatus, String> {
    if !state.enabled {
        return Err("portable mode is disabled; place portable.flag beside the executable".into());
    }
    let passphrase = SecretMaterial::from_zeroizing(payload.passphrase);
    let vault =
        PortableVault::create(&state.path, &passphrase).map_err(|error| error.to_string())?;
    let mut current = state
        .vault
        .lock()
        .map_err(|_| "portable vault state lock poisoned".to_owned())?;
    *current = Some(vault);
    drop(current);
    portable_vault_status_for(state.inner())
}

#[tauri::command(async)]
fn portable_vault_unlock(
    state: State<'_, PortableVaultState>,
    payload: PortableVaultPassphraseRequest,
) -> Result<PortableVaultStatus, String> {
    if !state.enabled {
        return Err("portable mode is disabled; place portable.flag beside the executable".into());
    }
    let passphrase = SecretMaterial::from_zeroizing(payload.passphrase);
    let vault = PortableVault::open(&state.path, &passphrase).map_err(|error| error.to_string())?;
    let mut current = state
        .vault
        .lock()
        .map_err(|_| "portable vault state lock poisoned".to_owned())?;
    *current = Some(vault);
    drop(current);
    portable_vault_status_for(state.inner())
}

#[tauri::command]
fn portable_vault_lock(
    state: State<'_, PortableVaultState>,
) -> Result<PortableVaultStatus, String> {
    let mut current = state
        .vault
        .lock()
        .map_err(|_| "portable vault state lock poisoned".to_owned())?;
    current.take();
    drop(current);
    portable_vault_status_for(state.inner())
}

#[tauri::command(async)]
fn portable_vault_list(state: State<'_, PortableVaultState>) -> Result<Vec<String>, String> {
    let current = state
        .vault
        .lock()
        .map_err(|_| "portable vault state lock poisoned".to_owned())?;
    current
        .as_ref()
        .map(PortableVault::list_ids)
        .ok_or_else(|| "portable vault is locked".to_owned())
}

#[tauri::command(async)]
fn portable_vault_put(
    state: State<'_, PortableVaultState>,
    payload: PortableVaultPutRequest,
) -> Result<String, String> {
    let credential_id =
        CredentialId::new(payload.credential_id).map_err(|error| error.to_string())?;
    let secret = SecretMaterial::from_zeroizing(payload.secret);
    let mut current = state
        .vault
        .lock()
        .map_err(|_| "portable vault state lock poisoned".to_owned())?;
    let vault = current
        .as_mut()
        .ok_or_else(|| "portable vault is locked".to_owned())?;
    vault
        .put(&credential_id, secret)
        .map_err(|error| error.to_string())?;
    Ok(credential_id.to_string())
}

#[tauri::command(async)]
fn portable_vault_delete(
    state: State<'_, PortableVaultState>,
    payload: VaultCredentialRequest,
) -> Result<String, String> {
    let credential_id =
        CredentialId::new(payload.credential_id).map_err(|error| error.to_string())?;
    let mut current = state
        .vault
        .lock()
        .map_err(|_| "portable vault state lock poisoned".to_owned())?;
    let vault = current
        .as_mut()
        .ok_or_else(|| "portable vault is locked".to_owned())?;
    vault
        .delete(&credential_id)
        .map_err(|error| error.to_string())?;
    Ok(credential_id.to_string())
}

#[tauri::command]
fn snippet_list(
    store: State<'_, Mutex<SnippetStore>>,
) -> Result<Vec<mobarust_core::SnippetRecord>, String> {
    store
        .lock()
        .map_err(|_| "snippet store lock poisoned".to_owned())
        .map(|store| store.list().to_vec())
}

#[tauri::command(async)]
fn snippet_save(
    store: State<'_, Mutex<SnippetStore>>,
    snippet: mobarust_core::SnippetRecord,
) -> Result<mobarust_core::SnippetRecord, String> {
    store
        .lock()
        .map_err(|_| "snippet store lock poisoned".to_owned())?
        .save(snippet)
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn snippet_delete(
    store: State<'_, Mutex<SnippetStore>>,
    snippet_id: uuid::Uuid,
) -> Result<bool, String> {
    store
        .lock()
        .map_err(|_| "snippet store lock poisoned".to_owned())?
        .delete(snippet_id)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn macro_list(
    store: State<'_, Mutex<MacroStore>>,
) -> Result<Vec<mobarust_core::MacroRecord>, String> {
    store
        .lock()
        .map_err(|_| "macro store lock poisoned".to_owned())
        .map(|store| store.list().to_vec())
}

#[tauri::command(async)]
fn macro_save(
    store: State<'_, Mutex<MacroStore>>,
    record: mobarust_core::MacroRecord,
) -> Result<mobarust_core::MacroRecord, String> {
    store
        .lock()
        .map_err(|_| "macro store lock poisoned".to_owned())?
        .save(record)
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn macro_delete(store: State<'_, Mutex<MacroStore>>, macro_id: uuid::Uuid) -> Result<bool, String> {
    store
        .lock()
        .map_err(|_| "macro store lock poisoned".to_owned())?
        .delete(macro_id)
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn session_save_ssh(
    store: State<'_, Mutex<SessionStore>>,
    payload: SaveSshSessionRequest,
) -> Result<SessionRecord, String> {
    let SaveSshSessionRequest { name, request } = payload;
    ssh::validate_ssh_connection_policy(&request).map_err(|error| error.to_string())?;
    if let Some(x11) = &request.x11 {
        mobarust_ssh::X11ForwardingOptions::parse(&x11.display, x11.single_connection)
            .map_err(|error| format!("invalid X11 configuration: {error}"))?;
    }
    let SshConnectRequest {
        host,
        port,
        username,
        auth: request_auth,
        known_hosts_path,
        pinned_fingerprint,
        jump_hosts,
        x11,
        server_alive_interval,
        environment,
        startup_directory,
        startup_command,
        ssh,
        ..
    } = request;
    let auth = match request_auth {
        SshAuthRequest::Agent => AuthMethod::Agent,
        SshAuthRequest::KeyboardInteractivePrompt => AuthMethod::KeyboardInteractivePrompt,
        SshAuthRequest::Password { credential_id } if !credential_id.trim().is_empty() => {
            AuthMethod::Password {
                credential_ref: credential_id,
            }
        }
        SshAuthRequest::PrivateKey {
            path,
            passphrase_credential_id,
        } if !path.trim().is_empty() => AuthMethod::PrivateKey {
            key_ref: path,
            credential_ref: passphrase_credential_id,
        },
        SshAuthRequest::KeyboardInteractive { credential_id }
            if !credential_id.trim().is_empty() =>
        {
            AuthMethod::KeyboardInteractive {
                credential_ref: credential_id,
            }
        }
        _ => return Err("cannot save an SSH session with incomplete authentication".into()),
    };
    let session = SessionRecord {
        id: SessionId::new(),
        name,
        protocol: Protocol::Ssh,
        hostname: host,
        port,
        username: Some(username),
        auth,
        last_used_at: None,
        known_hosts_path,
        pinned_fingerprint,
        x11_display: x11.as_ref().map(|value| value.display.clone()),
        x11_single_connection: x11.as_ref().is_some_and(|value| value.single_connection),
        server_alive_interval,
        folder: Some("Remote sessions".into()),
        tags: Vec::new(),
        favorite: false,
        startup_directory,
        startup_command,
        environment,
        jump_hosts: jump_hosts.iter().map(|jump| jump.host.clone()).collect(),
        jump_host_profiles: jump_hosts
            .into_iter()
            .map(|jump| {
                let auth = match jump.auth {
                    SshAuthRequest::Agent => Ok(AuthMethod::Agent),
                    SshAuthRequest::KeyboardInteractivePrompt => {
                        Ok(AuthMethod::KeyboardInteractivePrompt)
                    }
                    SshAuthRequest::Password { credential_id }
                        if !credential_id.trim().is_empty() =>
                    {
                        Ok(AuthMethod::Password {
                            credential_ref: credential_id,
                        })
                    }
                    SshAuthRequest::PrivateKey {
                        path,
                        passphrase_credential_id,
                    } if !path.trim().is_empty() => Ok(AuthMethod::PrivateKey {
                        key_ref: path,
                        credential_ref: passphrase_credential_id,
                    }),
                    SshAuthRequest::KeyboardInteractive { credential_id }
                        if !credential_id.trim().is_empty() =>
                    {
                        Ok(AuthMethod::KeyboardInteractive {
                            credential_ref: credential_id,
                        })
                    }
                    _ => Err("cannot save a jump host with incomplete authentication".to_owned()),
                }?;
                Ok(JumpHostRecord {
                    host: jump.host,
                    port: jump.port,
                    username: jump.username,
                    auth,
                    known_hosts_path: jump.known_hosts_path,
                    pinned_fingerprint: jump.pinned_fingerprint,
                    server_alive_interval: jump.server_alive_interval,
                })
            })
            .collect::<Result<Vec<_>, String>>()?,
        notes: None,
        serial_profile: None,
        telnet_profile: None,
        remote_desktop_profile: None,
        options: mobarust_core::SessionOptions {
            ssh,
            ..Default::default()
        },
    };
    store
        .lock()
        .map_err(|_| "session store lock poisoned".to_owned())?
        .save(session)
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn session_save_serial(
    store: State<'_, Mutex<SessionStore>>,
    payload: SaveSerialSessionRequest,
) -> Result<SessionRecord, String> {
    let SaveSerialSessionRequest { name, request } = payload;
    let session = SessionRecord {
        id: SessionId::new(),
        name,
        protocol: Protocol::Serial,
        hostname: request.device.clone(),
        port: 0,
        username: None,
        auth: AuthMethod::None,
        last_used_at: None,
        known_hosts_path: None,
        pinned_fingerprint: None,
        x11_display: None,
        x11_single_connection: false,
        server_alive_interval: None,
        folder: Some("Serial devices".into()),
        tags: vec!["serial".into()],
        favorite: false,
        startup_directory: None,
        startup_command: None,
        environment: Vec::new(),
        jump_hosts: Vec::new(),
        jump_host_profiles: Vec::new(),
        notes: None,
        serial_profile: Some(SerialProfile {
            device: request.device,
            baud_rate: request.baud_rate,
            data_bits: format!("{:?}", request.data_bits).to_lowercase(),
            stop_bits: format!("{:?}", request.stop_bits).to_lowercase(),
            parity: format!("{:?}", request.parity).to_lowercase(),
            flow_control: format!("{:?}", request.flow_control).to_lowercase(),
            line_ending: match request.line_ending {
                mobarust_serial::LineEnding::None => "none",
                mobarust_serial::LineEnding::CrLf => "cr-lf",
                mobarust_serial::LineEnding::Cr => "cr",
                mobarust_serial::LineEnding::Lf => "lf",
            }
            .into(),
        }),
        telnet_profile: None,
        remote_desktop_profile: None,
        options: Default::default(),
    };
    store
        .lock()
        .map_err(|_| "session store lock poisoned".to_owned())?
        .save(session)
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn session_save_ftp(
    store: State<'_, Mutex<SessionStore>>,
    payload: SaveFtpSessionRequest,
) -> Result<SessionRecord, String> {
    let SaveFtpSessionRequest { name, request } = payload;
    let session = SessionRecord {
        id: SessionId::new(),
        name,
        protocol: Protocol::Ftp,
        hostname: request.host,
        port: request.port,
        username: Some(request.username),
        auth: match request.credential_id {
            Some(id) => AuthMethod::Password {
                credential_ref: CredentialId::new(id)
                    .map_err(|error| error.to_string())?
                    .as_str()
                    .to_owned(),
            },
            None => AuthMethod::None,
        },
        last_used_at: None,
        known_hosts_path: None,
        pinned_fingerprint: None,
        x11_display: None,
        x11_single_connection: false,
        server_alive_interval: None,
        folder: Some("File servers".into()),
        tags: vec!["ftp".into()],
        favorite: false,
        startup_directory: None,
        startup_command: None,
        environment: Vec::new(),
        jump_hosts: Vec::new(),
        jump_host_profiles: Vec::new(),
        notes: None,
        serial_profile: None,
        telnet_profile: None,
        remote_desktop_profile: None,
        options: mobarust_core::SessionOptions {
            ftp: Some(mobarust_core::FtpOptions {
                security: request.security,
                trusted_certificate: request.trusted_certificate,
            }),
            ..Default::default()
        },
    };
    store
        .lock()
        .map_err(|_| "session store lock poisoned".to_owned())?
        .save(session)
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn session_save_telnet(
    store: State<'_, Mutex<SessionStore>>,
    payload: SaveTelnetSessionRequest,
) -> Result<SessionRecord, String> {
    let SaveTelnetSessionRequest { name, request } = payload;
    let TelnetConnectRequest {
        host,
        port,
        terminal,
        encoding,
        columns,
        rows,
    } = request;
    let encoding = match encoding {
        mobarust_telnet::TelnetEncoding::Utf8 => "utf-8",
        mobarust_telnet::TelnetEncoding::Windows1252 => "windows-1252",
    };
    let session = SessionRecord {
        id: SessionId::new(),
        name,
        protocol: Protocol::Telnet,
        hostname: host,
        port,
        username: None,
        auth: AuthMethod::None,
        last_used_at: None,
        known_hosts_path: None,
        pinned_fingerprint: None,
        x11_display: None,
        x11_single_connection: false,
        server_alive_interval: None,
        folder: Some("Telnet sessions".into()),
        tags: vec!["telnet".into(), "plaintext".into()],
        favorite: false,
        startup_directory: None,
        startup_command: None,
        environment: Vec::new(),
        jump_hosts: Vec::new(),
        jump_host_profiles: Vec::new(),
        notes: Some("Telnet is an unencrypted legacy protocol.".into()),
        serial_profile: None,
        telnet_profile: Some(TelnetProfile {
            terminal,
            encoding: encoding.into(),
            columns,
            rows,
        }),
        remote_desktop_profile: None,
        options: Default::default(),
    };
    store
        .lock()
        .map_err(|_| "session store lock poisoned".to_owned())?
        .save(session)
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn session_save_remote_desktop(
    store: State<'_, Mutex<SessionStore>>,
    payload: SaveRemoteDesktopSessionRequest,
) -> Result<SessionRecord, String> {
    remote_desktop::validate_request(&payload.request)?;
    let SaveRemoteDesktopSessionRequest { name, request } = payload;
    let protocol = match request.protocol {
        mobarust_remote_desktop::DesktopProtocol::Rdp => Protocol::Rdp,
        mobarust_remote_desktop::DesktopProtocol::Vnc => Protocol::Vnc,
    };
    let protocol_tag = match request.protocol {
        mobarust_remote_desktop::DesktopProtocol::Rdp => "rdp",
        mobarust_remote_desktop::DesktopProtocol::Vnc => "vnc",
    };
    let credential_ref = request.credential_id.unwrap_or_default().trim().to_owned();
    let auth = if credential_ref.is_empty() {
        if protocol == Protocol::Rdp {
            return Err("RDP requires a saved credential reference".into());
        }
        AuthMethod::None
    } else {
        CredentialId::new(&credential_ref).map_err(|error| error.to_string())?;
        AuthMethod::Password { credential_ref }
    };
    let session = SessionRecord {
        id: SessionId::new(),
        name,
        protocol,
        hostname: request.host,
        port: request.port,
        username: (!request.username.trim().is_empty()).then_some(request.username),
        auth,
        last_used_at: None,
        known_hosts_path: None,
        pinned_fingerprint: None,
        x11_display: None,
        x11_single_connection: false,
        server_alive_interval: None,
        folder: Some("Remote desktops".into()),
        tags: vec![protocol_tag.into()],
        favorite: false,
        startup_directory: None,
        startup_command: None,
        environment: Vec::new(),
        jump_hosts: Vec::new(),
        jump_host_profiles: Vec::new(),
        notes: None,
        serial_profile: None,
        telnet_profile: None,
        remote_desktop_profile: Some(RemoteDesktopProfile {
            domain: request.domain,
            gateway: match (
                request.gateway_endpoint,
                request.gateway_username,
                request.gateway_credential_id,
            ) {
                (Some(endpoint), Some(username), Some(credential_ref)) => Some(RdpGatewayProfile {
                    endpoint,
                    username,
                    credential_ref,
                }),
                (None, None, None) => None,
                _ => return Err("RDP gateway settings are incomplete".into()),
            },
            width: request.width,
            height: request.height,
            color_depth: request.color_depth,
            audio_enabled: request.audio_enabled,
            clipboard_enabled: request.clipboard_enabled,
            vnc_quality: request.vnc_quality,
            allow_insecure_vnc: request.allow_insecure_vnc,
            reconnect_enabled: request.reconnect_enabled,
            reconnect_attempts: request.reconnect_attempts,
        }),
        options: Default::default(),
    };
    store
        .lock()
        .map_err(|_| "session store lock poisoned".to_owned())?
        .save(session)
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn tools_generate_key(request: ToolKeygenRequest) -> Result<mobarust_tools::GeneratedKey, String> {
    let comment = request.comment.chars().take(120).collect::<String>();
    mobarust_tools::generate_key(request.kind, &comment, request.passphrase.as_deref())
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn tools_wake_on_lan(request: ToolWakeRequest) -> Result<(), String> {
    mobarust_tools::send_magic_packet(&request.mac, request.broadcast.as_deref())
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn tools_discover_hosts(
    request: ToolDiscoverRequest,
) -> Result<Vec<mobarust_tools::DiscoveredHost>, String> {
    let timeout = diagnostic_timeout(request.timeout_ms)?;
    mobarust_tools::discover_hosts(mobarust_tools::DiscoveryOptions {
        cidr: request.cidr,
        timeout,
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
async fn network_resolve_host(request: NetworkResolveRequest) -> Result<Vec<String>, String> {
    let timeout = diagnostic_timeout(request.timeout_ms)?;
    resolve_host(request.host, timeout)
        .await
        .map(|addresses| {
            addresses
                .into_iter()
                .map(|address| address.to_string())
                .collect()
        })
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn network_check_tcp(
    request: NetworkTcpCheckRequest,
) -> Result<mobarust_network::TcpCheckResult, String> {
    let timeout = diagnostic_timeout(request.timeout_ms)?;
    check_tcp(TcpCheckOptions {
        host: request.host,
        port: request.port,
        timeout,
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
async fn ssh_inspect_host_key(
    request: SshFingerprintRequest,
) -> Result<mobarust_ssh::SshHostKeyInspection, String> {
    let timeout = diagnostic_timeout(request.timeout_ms)?;
    inspect_host_key(SshFingerprintOptions {
        host: request.host,
        port: request.port,
        timeout,
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
async fn network_scan_start(
    app: tauri::AppHandle,
    manager: State<'_, NetworkManager>,
    request: NetworkScanRequest,
) -> Result<network::NetworkScanResponse, String> {
    manager
        .start_scan(app, request)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn network_ping_start(
    app: tauri::AppHandle,
    manager: State<'_, NetworkManager>,
    request: NetworkResolveRequest,
) -> Result<network::NetworkDiagnosticResponse, String> {
    manager
        .start_ping(app, request.host, request.timeout_ms)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn network_traceroute_start(
    app: tauri::AppHandle,
    manager: State<'_, NetworkManager>,
    request: NetworkTracerouteRequest,
) -> Result<network::NetworkDiagnosticResponse, String> {
    manager
        .start_traceroute(app, request.host, request.timeout_ms, request.max_hops)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn network_diagnostic_cancel(
    manager: State<'_, NetworkManager>,
    operation_id: String,
) -> Result<bool, String> {
    manager
        .cancel_diagnostic(&operation_id)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn network_scan_cancel(
    manager: State<'_, NetworkManager>,
    scan_id: String,
) -> Result<bool, String> {
    manager
        .cancel_scan(&scan_id)
        .map_err(|error| error.to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SshConnectFailure {
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    observed_host_key: Option<SshHostKeyInspection>,
}

impl SshConnectFailure {
    /// What to tell about a failed connection to these servers.
    fn explainer(request: &SshConnectRequest) -> impl FnOnce(SshManagerError) -> Self + use<> {
        let untrusted_target = (request.known_hosts_path.is_none()
            && request.pinned_fingerprint.is_none())
        .then(|| (request.host.clone(), request.port));
        let untrusted_jumps: Vec<_> = request
            .jump_hosts
            .iter()
            .filter(|jump| jump.known_hosts_path.is_none() && jump.pinned_fingerprint.is_none())
            .map(|jump| (jump.host.clone(), jump.port))
            .collect();
        move |error| Self::new(error, untrusted_target, &untrusted_jumps)
    }

    fn new(
        error: SshManagerError,
        untrusted_target: Option<(String, u16)>,
        untrusted_jumps: &[(String, u16)],
    ) -> Self {
        let observed_host_key = match (&error, untrusted_target) {
            (
                SshManagerError::Transport(SshError::JumpHostKeyRejected {
                    host,
                    port,
                    fingerprint,
                }),
                _,
            ) if untrusted_jumps
                .iter()
                .any(|jump| jump.0 == *host && jump.1 == *port) =>
            {
                Some(SshHostKeyInspection {
                    host: host.clone(),
                    port: *port,
                    fingerprint: fingerprint.clone(),
                })
            }
            (
                SshManagerError::Transport(SshError::HostKeyRejected { fingerprint }),
                Some((host, port)),
            ) => Some(SshHostKeyInspection {
                host,
                port,
                fingerprint: fingerprint.clone(),
            }),
            _ => None,
        };
        Self {
            message: error.to_string(),
            observed_host_key,
        }
    }
}

#[tauri::command]
async fn ssh_connect(
    app: tauri::AppHandle,
    manager: State<'_, SshManager>,
    vault: State<'_, CredentialResolver>,
    request: SshConnectRequest,
    auth_events: tauri::ipc::Channel<ssh::SshAuthEvent>,
) -> Result<ssh::SshConnectResponse, SshConnectFailure> {
    let vault: Arc<dyn CredentialLookup> = Arc::new(vault.inner().clone());
    let explain = SshConnectFailure::explainer(&request);
    manager
        .connect(app, vault, request, auth_events)
        .await
        .map_err(explain)
}

#[tauri::command]
async fn ftp_connect(
    app: tauri::AppHandle,
    manager: State<'_, SshManager>,
    vault: State<'_, CredentialResolver>,
    request: ssh::ftp::FtpConnectRequest,
    auth_events: tauri::ipc::Channel<ssh::SshAuthEvent>,
) -> Result<ssh::SshConnectResponse, ssh::ftp::FtpConnectFailure> {
    let vault: Arc<dyn CredentialLookup> = Arc::new(vault.inner().clone());
    manager.connect_ftp(app, vault, request, auth_events).await
}

#[tauri::command]
async fn ssh_open_shared(
    app: tauri::AppHandle,
    manager: State<'_, SshManager>,
    vault: State<'_, CredentialResolver>,
    source_terminal_id: String,
    request: SshConnectRequest,
    auth_events: tauri::ipc::Channel<ssh::SshAuthEvent>,
) -> Result<ssh::SshConnectResponse, String> {
    let vault: Arc<dyn CredentialLookup> = Arc::new(vault.inner().clone());
    manager
        .connect_shared(app, vault, &source_terminal_id, request, auth_events)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn ssh_authentication_answer(
    manager: State<'_, SshManager>,
    request_id: String,
    responses: Option<Vec<String>>,
) -> Result<(), String> {
    manager
        .answer_authentication(&request_id, responses)
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn ssh_write(
    manager: State<'_, SshManager>,
    terminal_id: String,
    data: String,
) -> Result<(), String> {
    manager
        .write(&terminal_id, data)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn ssh_resize(
    manager: State<'_, SshManager>,
    terminal_id: String,
    cols: u32,
    rows: u32,
) -> Result<(), String> {
    manager
        .resize(&terminal_id, cols, rows)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn ssh_close(manager: State<'_, SshManager>, terminal_id: String) -> Result<(), String> {
    manager
        .close(&terminal_id)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn ssh_attach(
    app: tauri::AppHandle,
    manager: State<'_, SshManager>,
    terminal_id: String,
) -> Result<(), String> {
    manager
        .attach(&terminal_id, |data| {
            let _ = app.emit(
                "ssh://output",
                ssh::SshOutputEvent {
                    terminal_id: terminal_id.clone(),
                    data,
                },
            );
        })
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn ssh_list_directory(
    manager: State<'_, SshManager>,
    terminal_id: String,
    path: String,
) -> Result<Vec<mobarust_ssh::RemoteEntry>, String> {
    manager
        .list_directory(&terminal_id, path)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn ssh_open_remote_text_file(
    manager: State<'_, SshManager>,
    terminal_id: String,
    path: String,
    encoding: Option<mobarust_ssh::RemoteTextEncoding>,
) -> Result<mobarust_ssh::RemoteTextDocument, String> {
    manager
        .open_remote_text_file(&terminal_id, path, encoding.unwrap_or_default())
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn ssh_collect_remote_monitor(
    manager: State<'_, SshManager>,
    terminal_id: String,
) -> Result<mobarust_ssh::RemoteMonitorSnapshot, String> {
    manager
        .collect_remote_monitor(&terminal_id)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn ssh_save_remote_text_file(
    manager: State<'_, SshManager>,
    terminal_id: String,
    path: String,
    expected_revision: String,
    content: String,
    encoding: mobarust_ssh::RemoteTextEncoding,
) -> Result<mobarust_ssh::RemoteTextDocument, String> {
    manager
        .save_remote_text_file(&terminal_id, path, expected_revision, content, encoding)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn ssh_save_remote_text_file_as(
    manager: State<'_, SshManager>,
    terminal_id: String,
    path: String,
    content: String,
    encoding: mobarust_ssh::RemoteTextEncoding,
    overwrite: bool,
) -> Result<mobarust_ssh::RemoteTextDocument, String> {
    manager
        .save_remote_text_file_as(&terminal_id, path, content, encoding, overwrite)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn ssh_rename_remote(
    manager: State<'_, SshManager>,
    terminal_id: String,
    from: String,
    to: String,
) -> Result<(), String> {
    manager
        .rename_remote(&terminal_id, from, to)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn ssh_delete_remote(
    manager: State<'_, SshManager>,
    terminal_id: String,
    path: String,
) -> Result<(), String> {
    manager
        .delete_remote(&terminal_id, path)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn ssh_create_remote_directory(
    manager: State<'_, SshManager>,
    terminal_id: String,
    path: String,
) -> Result<(), String> {
    manager
        .create_remote_directory(&terminal_id, path)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn ssh_set_remote_permissions(
    manager: State<'_, SshManager>,
    terminal_id: String,
    path: String,
    permissions: u32,
) -> Result<(), String> {
    manager
        .set_remote_permissions(&terminal_id, path, permissions)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn ssh_download(
    app: tauri::AppHandle,
    manager: State<'_, SshManager>,
    terminal_id: String,
    request: SshTransferRequest,
) -> Result<ssh::SshTransferResponse, String> {
    manager
        .start_download(app, terminal_id, request)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn ssh_upload(
    app: tauri::AppHandle,
    manager: State<'_, SshManager>,
    terminal_id: String,
    request: SshTransferRequest,
) -> Result<ssh::SshTransferResponse, String> {
    manager
        .start_upload(app, terminal_id, request)
        .await
        .map_err(|error| error.to_string())
}

/// Open an OS destination picker only after an explicit download action.
///
/// The selected path is returned as metadata only. The transfer manager owns
/// all local file creation, temporary files, overwrite policy, and cleanup.
#[tauri::command]
fn local_pick_download_path(
    kind: LocalDownloadPickerKind,
    suggested_name: String,
) -> Result<Option<String>, String> {
    let path = match kind {
        LocalDownloadPickerKind::File => rfd::FileDialog::new()
            .set_title("Choose a local download destination")
            .set_file_name(native_picker_file_name(&suggested_name))
            .save_file(),
        LocalDownloadPickerKind::Directory => rfd::FileDialog::new()
            .set_title("Choose a local folder for the download")
            .pick_folder(),
    };
    path.map(|path| {
        path.to_str()
            .map(str::to_owned)
            .ok_or_else(|| "selected path cannot be represented safely".to_owned())
    })
    .transpose()
}

/// Open an OS file picker only after an explicit upload action in the UI.
///
/// This command returns selected path metadata only. It does not read file
/// contents; the native transfer manager opens the selected source later and
/// streams it with its existing validation and cancellation rules.
#[tauri::command]
fn local_pick_upload_paths(kind: LocalPickerKind) -> Result<Vec<String>, String> {
    let paths = match kind {
        LocalPickerKind::Files => rfd::FileDialog::new()
            .set_title("Select local files to upload")
            .pick_files()
            .unwrap_or_default(),
        LocalPickerKind::Directory => rfd::FileDialog::new()
            .set_title("Select a local folder to upload")
            .pick_folder()
            .into_iter()
            .collect(),
    };
    native_picker_paths(paths)
}

fn write_new_text_file(path: &Path, text: &str) -> Result<(), String> {
    use std::io::Write;
    let parent = path.parent().ok_or("Choose a local destination folder.")?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent).map_err(
        |_| "Could not create a file in that folder. Check its permissions and free space.",
    )?;
    temporary
        .write_all(text.as_bytes())
        .and_then(|()| temporary.as_file().sync_all())
        .map_err(
            |_| "Could not finish saving the file. Check available disk space and try again.",
        )?;
    temporary.persist_noclobber(path).map_err(|error| {
        if error.error.kind() == std::io::ErrorKind::AlreadyExists {
            "The selected file already exists. Choose a new name to save a copy."
        } else {
            "Could not save the file at that location. Choose another destination."
        }
    })?;
    Ok(())
}

#[derive(serde::Serialize)]
struct PublicIpInfo {
    ip: String,
    country_code: String,
    country: String,
}

/// Looks up this machine's public IP and country for the title bar. Plain HTTP on
/// purpose (no TLS client is bundled); the reply is only an address and a country
/// name, parsed strictly and never executed or stored.
#[tauri::command]
async fn public_ip_info() -> Result<PublicIpInfo, String> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let work = async {
        let mut stream = tokio::net::TcpStream::connect(("ip-api.com", 80))
            .await
            .map_err(|e| e.to_string())?;
        let request = "GET /json/?fields=status,country,countryCode,query HTTP/1.1\r\nHost: ip-api.com\r\nUser-Agent: mobarust\r\nAccept: application/json\r\nConnection: close\r\n\r\n";
        stream
            .write_all(request.as_bytes())
            .await
            .map_err(|e| e.to_string())?;
        let mut raw = Vec::new();
        stream
            .take(16 * 1024)
            .read_to_end(&mut raw)
            .await
            .map_err(|e| e.to_string())?;
        let text = String::from_utf8_lossy(&raw);
        let body = text.split("\r\n\r\n").nth(1).ok_or("empty reply")?;
        let start = body.find('{').ok_or("no json")?;
        let end = body.rfind('}').ok_or("no json")?;
        let value: serde_json::Value =
            serde_json::from_str(&body[start..=end]).map_err(|e| e.to_string())?;
        let field = |name: &str| {
            value
                .get(name)
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string()
        };
        let ip = field("query");
        let country_code = field("countryCode");
        if value.get("status").and_then(|v| v.as_str()) != Some("success")
            || ip.parse::<std::net::IpAddr>().is_err()
            || country_code.len() != 2
            || !country_code.chars().all(|c| c.is_ascii_alphabetic())
        {
            return Err("lookup failed".to_string());
        }
        Ok(PublicIpInfo {
            ip,
            country_code: country_code.to_ascii_lowercase(),
            country: field("country"),
        })
    };
    tokio::time::timeout(std::time::Duration::from_secs(6), work)
        .await
        .map_err(|_| "timed out".to_string())?
}

/// Opens a saved web page in its own browser window. The window has no label
/// in any capability file, so the remote page gets no access to app commands.
#[tauri::command]
async fn browser_open(app: tauri::AppHandle, url: String, title: String) -> Result<(), String> {
    static NEXT_BROWSER_WINDOW: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let parsed = tauri::Url::parse(url.trim())
        .map_err(|_| "Enter a full web address such as https://example.com.".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err("Only http:// and https:// addresses can be opened.".into());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Remove the username and password from the address.".into());
    }
    let label = format!(
        "web-{}",
        NEXT_BROWSER_WINDOW.fetch_add(1, Ordering::Relaxed)
    );
    let window_title: String = title
        .chars()
        .filter(|ch| !ch.is_control())
        .take(80)
        .collect();
    tauri::WebviewWindowBuilder::new(&app, label, tauri::WebviewUrl::External(parsed))
        .title(if window_title.is_empty() {
            "MobaRust browser"
        } else {
            &window_title
        })
        .inner_size(1180.0, 780.0)
        .build()
        .map_err(|error| format!("The browser window could not be opened: {error}"))?;
    Ok(())
}

const WEB_TAB_PREFIX: &str = "webtab-";

fn web_tab_label(tab_id: &str) -> Result<String, String> {
    let clean: String = tab_id
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric() || *ch == '-' || *ch == '_')
        .collect();
    if clean.is_empty() || clean.len() > 96 {
        return Err("This browser tab has an invalid id.".into());
    }
    Ok(format!("{WEB_TAB_PREFIX}{clean}"))
}

fn checked_web_url(url: &str) -> Result<tauri::Url, String> {
    let parsed = tauri::Url::parse(url.trim())
        .map_err(|_| "Enter a full web address such as https://example.com.".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err("Only http:// and https:// addresses can be opened.".into());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Remove the username and password from the address.".into());
    }
    Ok(parsed)
}

/// Shows a web page inside the main window, on top of a tab's content area. The
/// webview is a child of the main window and has no capability, so the remote
/// page cannot call any app command.
#[tauri::command]
async fn web_tab_open(
    app: tauri::AppHandle,
    tab_id: String,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    let label = web_tab_label(&tab_id)?;
    let parsed = checked_web_url(&url)?;
    if app.get_webview(&label).is_some() {
        return Ok(());
    }
    let window = app
        .get_window("main")
        .ok_or_else(|| "The main window is not available.".to_string())?;
    window
        .add_child(
            tauri::webview::WebviewBuilder::new(label, tauri::WebviewUrl::External(parsed)),
            tauri::LogicalPosition::new(x, y),
            tauri::LogicalSize::new(width.max(1.0), height.max(1.0)),
        )
        .map_err(|error| format!("The browser tab could not be opened: {error}"))?;
    Ok(())
}

#[tauri::command]
async fn web_tab_bounds(
    app: tauri::AppHandle,
    tab_id: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    visible: bool,
) -> Result<(), String> {
    let label = web_tab_label(&tab_id)?;
    let Some(webview) = app.get_webview(&label) else {
        return Ok(());
    };
    if visible {
        webview
            .set_position(tauri::LogicalPosition::new(x, y))
            .map_err(|error| error.to_string())?;
        webview
            .set_size(tauri::LogicalSize::new(width.max(1.0), height.max(1.0)))
            .map_err(|error| error.to_string())?;
        webview.show().map_err(|error| error.to_string())?;
    } else {
        webview.hide().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn web_tab_close(app: tauri::AppHandle, tab_id: String) -> Result<(), String> {
    let label = web_tab_label(&tab_id)?;
    if let Some(webview) = app.get_webview(&label) {
        webview.close().map_err(|error| error.to_string())?;
    }
    Ok(())
}

const DETACHED_PREFIX: &str = "detached-";

fn detached_label(terminal_id: &str) -> Result<String, String> {
    let clean: String = terminal_id
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric() || *ch == '-' || *ch == '_')
        .collect();
    if clean.is_empty() || clean.len() > 96 {
        return Err("This tab cannot be moved to its own window.".into());
    }
    Ok(format!("{DETACHED_PREFIX}{clean}"))
}

/// Shows a running terminal in its own window. The session stays alive in the main
/// window; the new window mirrors its output and sends input back to the same session.
#[tauri::command]
async fn terminal_detach(
    app: tauri::AppHandle,
    terminal_id: String,
    title: String,
    x: Option<f64>,
    y: Option<f64>,
) -> Result<(), String> {
    let label = detached_label(&terminal_id)?;
    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return Ok(());
    }
    let window_title: String = title
        .chars()
        .filter(|ch| !ch.is_control())
        .take(80)
        .collect();
    let clean = label.trim_start_matches(DETACHED_PREFIX);
    let mut builder = tauri::WebviewWindowBuilder::new(
        &app,
        label.clone(),
        tauri::WebviewUrl::App(format!("index.html?detached={clean}").into()),
    )
    .title(if window_title.is_empty() {
        "MobaRust terminal"
    } else {
        &window_title
    })
    .inner_size(960.0, 620.0);
    if let (Some(x), Some(y)) = (x, y) {
        builder = builder.position((x - 480.0).max(-4000.0), (y - 20.0).max(-4000.0));
    }
    builder
        .build()
        .map_err(|error| format!("The terminal window could not be opened: {error}"))?;
    Ok(())
}

/// Closes a tab's own window so the tab shows in the main window again.
#[tauri::command]
fn terminal_reattach(app: tauri::AppHandle, terminal_id: String) -> Result<(), String> {
    let label = detached_label(&terminal_id)?;
    if let Some(window) = app.get_webview_window(&label) {
        window.destroy().map_err(|error| error.to_string())?;
    }
    Ok(())
}

/// Extensions that launch code on their own and are never opened from a remote download.
const BLOCKED_OPEN_EXTENSIONS: &[&str] = &[
    "exe", "bat", "cmd", "com", "msi", "scr", "ps1", "vbs", "vbe", "js", "jse", "wsf", "wsh",
    "lnk", "reg", "hta", "cpl", "dll", "msc", "pif", "appx", "msix",
];

fn open_cache_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let root = app
        .path()
        .app_cache_dir()
        .map_err(|error| format!("The cache folder is unavailable: {error}"))?
        .join("open");
    std::fs::create_dir_all(&root)
        .map_err(|error| format!("The cache folder could not be created: {error}"))?;
    Ok(root)
}

/// Creates a private, empty folder for one downloaded file and returns the
/// destination path inside it. Folders older than a day are removed first.
#[tauri::command]
fn local_open_prepare(app: tauri::AppHandle, name: String) -> Result<String, String> {
    let file_name = Path::new(&name)
        .file_name()
        .and_then(|value| value.to_str())
        .filter(|value| !value.is_empty() && !value.contains(['/', '\\', ':']))
        .ok_or_else(|| "This file name cannot be used locally.".to_string())?
        .to_string();
    let root = open_cache_root(&app)?;
    if let Ok(entries) = std::fs::read_dir(&root) {
        let day = std::time::Duration::from_secs(24 * 60 * 60);
        for entry in entries.flatten() {
            let old = entry
                .metadata()
                .and_then(|meta| meta.modified())
                .ok()
                .and_then(|time| time.elapsed().ok())
                .is_some_and(|age| age > day);
            if old {
                let _ = std::fs::remove_dir_all(entry.path());
            }
        }
    }
    let folder = root.join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir_all(&folder)
        .map_err(|error| format!("The cache folder could not be created: {error}"))?;
    Ok(folder.join(file_name).to_string_lossy().into_owned())
}

/// The part after the last dot, as Windows reads it: ".bat" is a batch file
/// too, and trailing dots and spaces do not count.
fn open_extension(file: &Path) -> String {
    let name = file
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let trimmed = name.trim_end_matches(['.', ' ']);
    trimmed
        .rsplit_once('.')
        .map(|(_, extension)| extension.to_ascii_lowercase())
        .unwrap_or_default()
}

/// Opens a file previously downloaded into the open-cache with the system's
/// default program, or with the "Open with" chooser on Windows.
#[tauri::command]
fn local_open_file(app: tauri::AppHandle, path: String, chooser: bool) -> Result<(), String> {
    let root = open_cache_root(&app)?
        .canonicalize()
        .map_err(|error| error.to_string())?;
    let file = PathBuf::from(&path)
        .canonicalize()
        .map_err(|_| "The downloaded file is missing.".to_string())?;
    if !file.starts_with(&root) || !file.is_file() {
        return Err("Only files downloaded for opening can be launched.".into());
    }
    let extension = open_extension(&file);
    if BLOCKED_OPEN_EXTENSIONS.contains(&extension.as_str()) {
        return Err(format!(
            "Files of type .{extension} are not opened automatically. Download it and run it yourself if you trust it."
        ));
    }
    let mut command = if cfg!(windows) {
        if chooser {
            let mut command = std::process::Command::new("rundll32.exe");
            command.arg("shell32.dll,OpenAs_RunDLL").arg(&file);
            command
        } else {
            let mut command = std::process::Command::new("explorer.exe");
            command.arg(&file);
            command
        }
    } else {
        let mut command = std::process::Command::new(if cfg!(target_os = "macos") {
            "open"
        } else {
            "xdg-open"
        });
        command.arg(&file);
        command
    };
    command
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("The file could not be opened: {error}"))
}

#[tauri::command]
async fn local_export_text(
    window: tauri::Window,
    suggested_name: String,
    text: String,
) -> Result<bool, String> {
    if text.len() > MAX_LOCAL_TEXT_EXPORT_BYTES {
        return Err("The text is larger than 16 MiB. Save a smaller amount of text.".into());
    }
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title("Save text to a new local file")
        .set_file_name(native_picker_file_name(&suggested_name))
        .save_file()
        .await
    else {
        return Ok(false);
    };
    let path = file.path().to_owned();
    tauri::async_runtime::spawn_blocking(move || write_new_text_file(&path, &text))
        .await
        .map_err(|_| "The text export could not finish.")??;
    Ok(true)
}

/// Lets the user pick a local text/JSON file and returns its contents, or None when the
/// picker is cancelled. Reads at most 16 MiB and refuses anything that is not UTF-8 text.
#[tauri::command]
async fn local_import_text(window: tauri::Window) -> Result<Option<String>, String> {
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title("Choose a MobaRust export file")
        .add_filter("JSON or text", &["json", "txt"])
        .pick_file()
        .await
    else {
        return Ok(None);
    };
    let path = file.path().to_owned();
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        use std::io::Read;
        let handle =
            std::fs::File::open(&path).map_err(|_| "The file could not be opened.".to_string())?;
        let mut bytes = Vec::new();
        handle
            .take(MAX_LOCAL_TEXT_EXPORT_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "The file could not be read.".to_string())?;
        if bytes.len() > MAX_LOCAL_TEXT_EXPORT_BYTES {
            return Err("The file is larger than 16 MiB.".into());
        }
        String::from_utf8(bytes).map_err(|_| "The file is not UTF-8 text.".to_string())
    })
    .await
    .map_err(|_| "The import could not finish.".to_string())?
    .map(Some)
}

#[cfg(test)]
#[test]
fn text_export_writes_unicode_and_refuses_to_replace_existing_files() {
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("terminal.txt");
    let text = "café 水 🦀\r\nnext\n";
    write_new_text_file(&path, text).unwrap();
    assert!(write_new_text_file(&path, "other text").is_err());
    assert_eq!(std::fs::read(&path).unwrap(), text.as_bytes());
    assert_eq!(std::fs::read_dir(folder.path()).unwrap().count(), 1);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            std::fs::metadata(&path).unwrap().permissions().mode() & 0o077,
            0
        );
    }
}

#[tauri::command]
fn ssh_cancel_transfer(
    manager: State<'_, SshManager>,
    transfer_id: String,
) -> Result<bool, String> {
    manager
        .cancel_transfer(&transfer_id)
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn ssh_start_local_forward(
    app: tauri::AppHandle,
    manager: State<'_, SshManager>,
    terminal_id: String,
    request: SshLocalForwardRequest,
) -> Result<ssh::SshTunnelResponse, String> {
    manager
        .start_local_forward(app, terminal_id, request)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn ssh_start_dynamic_forward(
    app: tauri::AppHandle,
    manager: State<'_, SshManager>,
    terminal_id: String,
    request: SshDynamicForwardRequest,
) -> Result<ssh::SshTunnelResponse, String> {
    manager
        .start_dynamic_forward(app, terminal_id, request)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn ssh_start_remote_forward(
    manager: State<'_, SshManager>,
    terminal_id: String,
    request: SshRemoteForwardRequest,
) -> Result<ssh::SshTunnelResponse, String> {
    manager
        .start_remote_forward(terminal_id, request)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn ssh_cancel_tunnel(manager: State<'_, SshManager>, tunnel_id: String) -> Result<bool, String> {
    manager
        .cancel_tunnel(&tunnel_id)
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn telnet_connect(
    app: tauri::AppHandle,
    manager: State<'_, TelnetManager>,
    request: TelnetConnectRequest,
) -> Result<telnet::TelnetConnectResponse, String> {
    manager
        .connect(app, request)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn telnet_write(
    manager: State<'_, TelnetManager>,
    terminal_id: String,
    data: String,
) -> Result<(), String> {
    manager
        .write(&terminal_id, data)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn telnet_resize(
    manager: State<'_, TelnetManager>,
    terminal_id: String,
    columns: u16,
    rows: u16,
) -> Result<(), String> {
    manager
        .resize(&terminal_id, columns, rows)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn telnet_attach(
    app: tauri::AppHandle,
    manager: State<'_, TelnetManager>,
    terminal_id: String,
) -> Result<(), String> {
    manager
        .attach(&terminal_id, |data| {
            let _ = app.emit(
                "telnet://output",
                telnet::TelnetOutputEvent {
                    terminal_id: terminal_id.clone(),
                    data,
                },
            );
        })
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn telnet_close(
    manager: State<'_, TelnetManager>,
    terminal_id: String,
) -> Result<(), String> {
    manager
        .close(&terminal_id)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn telnet_reconnect(
    manager: State<'_, TelnetManager>,
    terminal_id: String,
) -> Result<(), String> {
    manager
        .reconnect(&terminal_id)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn serial_connect(
    app: tauri::AppHandle,
    manager: State<'_, SerialManager>,
    request: SerialConnectRequest,
) -> Result<serial::SerialConnectResponse, String> {
    manager
        .connect(app, request)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn serial_list_devices(
    manager: State<'_, SerialManager>,
) -> Result<Vec<mobarust_serial::SerialDeviceInfo>, String> {
    manager
        .list_devices()
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn serial_write(
    manager: State<'_, SerialManager>,
    terminal_id: String,
    data: String,
) -> Result<(), String> {
    manager
        .write(&terminal_id, data)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn serial_attach(
    app: tauri::AppHandle,
    manager: State<'_, SerialManager>,
    terminal_id: String,
) -> Result<(), String> {
    manager
        .attach(&terminal_id, |data| {
            let _ = app.emit(
                "serial://output",
                serial::SerialOutputEvent {
                    terminal_id: terminal_id.clone(),
                    data,
                },
            );
        })
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn serial_close(
    manager: State<'_, SerialManager>,
    terminal_id: String,
) -> Result<(), String> {
    manager
        .close(&terminal_id)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn serial_reconnect(
    manager: State<'_, SerialManager>,
    terminal_id: String,
) -> Result<(), String> {
    manager
        .reconnect(&terminal_id)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
fn terminal_spawn(
    app: tauri::AppHandle,
    manager: State<'_, TerminalManager>,
    cols: u16,
    rows: u16,
    target: terminal::LocalTerminalTarget,
) -> Result<String, String> {
    let target_kind = match &target {
        terminal::LocalTerminalTarget::Default { .. } => "default",
        terminal::LocalTerminalTarget::Wsl { .. } => "wsl",
    };
    tracing::debug!(
        target: "mobarust::terminal",
        operation = "spawn",
        target_kind,
        cols,
        rows,
    );
    manager
        .spawn(app, cols, rows, target)
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn terminal_attach(
    manager: State<'_, TerminalManager>,
    terminal_id: String,
) -> Result<(), String> {
    manager
        .attach(&terminal_id)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn terminal_list_wsl() -> Result<Vec<String>, String> {
    tracing::debug!(
        target: "mobarust::terminal",
        operation = "wsl_discovery",
        platform = std::env::consts::OS,
    );
    terminal::list_wsl_distributions()
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn terminal_write(
    manager: State<'_, TerminalManager>,
    terminal_id: String,
    data: String,
) -> Result<(), String> {
    manager
        .write(&terminal_id, data.into_bytes())
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn terminal_resize(
    manager: State<'_, TerminalManager>,
    terminal_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    manager
        .resize(&terminal_id, cols, rows)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn terminal_close(manager: State<'_, TerminalManager>, terminal_id: String) -> Result<(), String> {
    manager
        .close(&terminal_id)
        .map_err(|error| error.to_string())
}

fn detect_portable_data_dir() -> Option<PathBuf> {
    let executable = std::env::current_exe().ok()?;
    portable_data_dir_for(&executable)
}

fn portable_data_dir_for(executable: &Path) -> Option<PathBuf> {
    let parent = executable.parent()?;
    let marker = parent.join("portable.flag");
    let metadata = std::fs::symlink_metadata(marker).ok()?;
    metadata
        .file_type()
        .is_file()
        .then(|| parent.join("portable-data"))
}

#[cfg(target_os = "macos")]
fn check_ui_lab_environment(executable: &Path) -> std::io::Result<()> {
    let refused = || std::io::Error::other("Start the isolated UI lab through its Launcher app.");
    match executable.with_file_name("ui-lab.flag").symlink_metadata() {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Ok(metadata) if metadata.is_file() => {}
        _ => return Err(refused()),
    }

    // The launcher and the copied .app share a private parent directory.
    let home = executable
        .ancestors()
        .nth(4)
        .ok_or_else(refused)?
        .join("home");
    let matches = |name, path: &Path| std::env::var_os(name).as_deref() == Some(path.as_os_str());
    if !matches("HOME", &home)
        || !matches("ZDOTDIR", &home)
        || !matches("XDG_CONFIG_HOME", &home.join("config"))
        || !matches("XDG_DATA_HOME", &home.join("data"))
        || !matches("XDG_CACHE_HOME", &home.join("cache"))
        || ["SSH_AUTH_SOCK", "SSH_AGENT_PID", "SSH_ASKPASS"]
            .into_iter()
            .any(|name| std::env::var_os(name).is_some_and(|value| !value.is_empty()))
    {
        return Err(refused());
    }
    Ok(())
}

fn cli_message(argument: Option<&str>) -> Option<String> {
    match argument {
        Some("--version") => Some(format!("MobaRust {}", env!("CARGO_PKG_VERSION"))),
        Some("--help") => {
            Some("MobaRust desktop application\n  --version  Print the version and exit".to_owned())
        }
        _ => None,
    }
}

async fn finish_native_shutdown(
    ssh: SshManager,
    local: impl std::future::Future<Output = Result<(), terminal::TerminalError>>,
) {
    ssh.shutdown().await;
    if local.await.is_err() {
        tracing::warn!(event = "local_terminal_shutdown_incomplete");
    }
}

#[derive(Clone, Copy, Default)]
enum RemoteEditorExitGate {
    #[default]
    Idle,
    Editing,
    Exiting,
}

impl RemoteEditorExitGate {
    fn set_open(&mut self, open: bool) -> Result<(), String> {
        *self = match (*self, open) {
            (Self::Idle, true) => Self::Editing,
            (Self::Idle | Self::Editing, false) => Self::Idle,
            (Self::Editing, true) => {
                return Err("Close the current remote file before opening another.".into());
            }
            (Self::Exiting, _) => return Err("MobaRust is closing.".into()),
        };
        Ok(())
    }

    fn begin_exit(&mut self) -> bool {
        if !matches!(self, Self::Idle) {
            return false;
        }
        *self = Self::Exiting;
        true
    }
}

fn begin_native_exit(app: &tauri::AppHandle) -> bool {
    let editor_open = {
        let state = app.state::<Mutex<RemoteEditorExitGate>>();
        let mut gate = state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if gate.begin_exit() {
            return true;
        }
        matches!(*gate, RemoteEditorExitGate::Editing)
    };
    if editor_open {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.set_focus();
        }
        let _ = app.emit("app://shutdown", "close-remote-editor");
    }
    false
}

/// Set until the exit that starts MobaRust again.
#[derive(Default)]
struct RestartAfterExit(AtomicBool);

/// Closes MobaRust the way its window does and then starts it again.
#[tauri::command]
fn app_restart(app: tauri::AppHandle, restart: State<'_, RestartAfterExit>) {
    restart.0.store(true, Ordering::Release);
    app.exit(0);
}

#[tauri::command]
fn remote_editor_set_open(
    editor: State<'_, Mutex<RemoteEditorExitGate>>,
    open: bool,
) -> Result<(), String> {
    editor
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .set_open(open)
}

fn main() {
    if let Some(message) = cli_message(std::env::args().nth(1).as_deref()) {
        println!("{message}");
        return;
    }
    #[cfg(target_os = "macos")]
    if let Err(error) = std::env::current_exe().and_then(|path| check_ui_lab_environment(&path)) {
        eprintln!("{error}");
        std::process::exit(1);
    }
    logging::init();
    tracing::info!(
        target: "mobarust::runtime",
        event = "runtime_start",
        platform = std::env::consts::OS,
    );
    let exit_ready = Arc::new(AtomicBool::new(false));
    #[cfg(target_os = "macos")]
    let cocoa_exit_ready = Arc::clone(&exit_ready);
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder
        .menu(|app| {
            let menu = tauri::menu::Menu::default(app)?;
            #[cfg(target_os = "macos")]
            {
                // Cocoa's predefined Quit calls terminate: directly and bypasses
                // ExitRequested. Keep the native menu, but route Quit through exit.
                let items = menu.items()?;
                let app_menu = items
                    .first()
                    .and_then(|item| item.as_submenu())
                    .ok_or_else(|| std::io::Error::other("application menu is missing"))?;
                let quit = app_menu
                    .items()?
                    .pop()
                    .ok_or_else(|| std::io::Error::other("application Quit item is missing"))?;
                let text = quit
                    .as_predefined_menuitem()
                    .ok_or_else(|| {
                        std::io::Error::other("application Quit item is not predefined")
                    })?
                    .text()?;
                if !text.starts_with("Quit ") {
                    return Err(std::io::Error::other("unexpected application Quit item").into());
                }
                app_menu.remove(&quit)?;
                app_menu.append(&tauri::menu::MenuItem::with_id(
                    app,
                    "mobarust.quit",
                    text,
                    true,
                    Some("CmdOrCtrl+Q"),
                )?)?;
            }
            Ok(menu)
        })
        .on_menu_event(|app, event| {
            if event.id().as_ref() == "mobarust.quit" {
                app.exit(0);
            }
        });
    let desktop = builder
        .manage(TerminalManager::default())
        .manage(SshManager::default())
        .manage(Mutex::new(RemoteEditorExitGate::default()))
        .manage(RestartAfterExit::default())
        .manage(SerialManager::default())
        .manage(NetworkManager::default())
        .manage(TelnetManager::default())
        .setup(move |app| {
            #[cfg(target_os = "macos")]
            {
                let handle = app.handle().clone();
                if let Err(error) = macos_quit::install(move || {
                    cocoa_exit_ready.load(Ordering::Acquire) || begin_native_exit(&handle)
                }) {
                    tracing::warn!(event = "macos_quit_hook_unavailable", %error);
                }
            }
            let portable_dir = detect_portable_data_dir();
            let (data_dir, portable_enabled) = match portable_dir {
                Some(path) => (path, true),
                None => (
                    app.path()
                        .app_local_data_dir()
                        .map_err(|error| error.to_string())?,
                    false,
                ),
            };
            let platform_vault = PlatformVault::default();
            let portable_vault = Arc::new(Mutex::new(None));
            app.manage(platform_vault.clone());
            let bitwarden = Bitwarden::default();
            app.manage(bitwarden.clone());
            let managers = PasswordManagers::default();
            app.manage(managers.clone());
            app.manage(CredentialResolver {
                platform: platform_vault,
                bitwarden,
                managers,
                portable: Arc::clone(&portable_vault),
            });
            app.manage(PortableVaultState {
                enabled: portable_enabled,
                path: data_dir.join("vault.bin"),
                vault: portable_vault,
            });
            let mut store = SessionStore::open_for_desktop(data_dir.join("sessions.json"));
            let settings = SettingsStore::open(data_dir.join("settings.json"))
                .map_err(|error| error.to_string())?;
            let snippets = SnippetStore::open(data_dir.join("snippets.json"))
                .map_err(|error| error.to_string())?;
            let macros = MacroStore::open(data_dir.join("macros.json"))
                .map_err(|error| error.to_string())?;
            let audit =
                AuditStore::open(data_dir.join("audit.json")).map_err(|error| error.to_string())?;
            if store.load_error().is_none() && store.list().is_empty() {
                match store.save(SessionRecord::local_terminal("Local workstation")) {
                    Ok(_) => {}
                    Err(StoreError::SessionCatalogChanged | StoreError::SessionCatalogBusy) => {
                        store = SessionStore::open_for_desktop(store.path());
                    }
                    Err(error) => return Err(error.to_string().into()),
                }
            }
            app.manage(Mutex::new(store));
            app.manage(Mutex::new(settings));
            app.manage(Mutex::new(snippets));
            app.manage(Mutex::new(macros));
            app.manage(Mutex::new(audit));
            app.manage(RemoteDesktopManager::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            clipboard_read_text,
            #[cfg(any(target_os = "linux", target_os = "macos"))]
            clipboard_write_text,
            app_snapshot,
            app_restart,
            browser_open,
            public_ip_info,
            local_import_text,
            kube::kube_discover,
            kube::kube_pick,
            kube::kube_inspect,
            kube::kube_open,
            kube::kube_state,
            kube::kube_namespaces,
            kube::kube_use_context,
            kube::kube_use_namespace,
            web_tab_open,
            web_tab_bounds,
            web_tab_close,
            terminal_detach,
            terminal_reattach,
            local_open_prepare,
            local_open_file,
            diagnostic_export,
            session_list,
            session_edit_many,
            session_use_saved_password,
            session_save,
            session_pin_host_key,
            session_import_openssh,
            session_preview_mobaxterm,
            session_preview_import,
            session_preview_import_path,
            session_apply_import,
            launch_open_group,
            session_export,
            session_import,
            session_restore,
            session_set_favorite,
            session_touch,
            settings_get,
            settings_save,
            tunnels_save,
            bitwarden_status,
            bitwarden_unlock,
            bitwarden_lock,
            bitwarden_items,
            password_manager_status,
            password_manager_items,
            keepassxc_unlock,
            keepassxc_lock,
            settings_reset,
            settings_export,
            settings_import,
            audit_list,
            audit_record,
            audit_clear,
            vault_put,
            vault_delete,
            portable_vault_status,
            portable_vault_create,
            portable_vault_unlock,
            portable_vault_lock,
            portable_vault_list,
            portable_vault_put,
            portable_vault_delete,
            snippet_list,
            snippet_save,
            snippet_delete,
            macro_list,
            macro_save,
            macro_delete,
            session_save_ssh,
            session_save_serial,
            session_save_telnet,
            session_save_ftp,
            session_save_remote_desktop,
            session_delete,
            network_resolve_host,
            network_check_tcp,
            ssh_inspect_host_key,
            network_ping_start,
            network_traceroute_start,
            network_diagnostic_cancel,
            network_scan_start,
            network_scan_cancel,
            tools_generate_key,
            tools_wake_on_lan,
            tools_discover_hosts,
            remote_desktop_start,
            remote_desktop_framebuffer,
            remote_desktop_key,
            remote_desktop_pointer,
            remote_desktop_wheel,
            remote_desktop_resize,
            remote_desktop_clipboard,
            remote_desktop_stop,
            ssh_connect,
            ssh::mosh::mosh_connect,
            ssh_open_shared,
            ssh_authentication_answer,
            ssh_write,
            ssh_resize,
            ssh_close,
            ssh_attach,
            ssh_list_directory,
            remote_editor_set_open,
            ssh_open_remote_text_file,
            ssh_collect_remote_monitor,
            ssh_save_remote_text_file,
            ssh_save_remote_text_file_as,
            ssh_rename_remote,
            ssh_delete_remote,
            ssh_create_remote_directory,
            ssh_set_remote_permissions,
            ssh_download,
            ssh_upload,
            local_pick_upload_paths,
            local_pick_download_path,
            local_export_text,
            ssh_cancel_transfer,
            ssh_start_local_forward,
            ssh_start_dynamic_forward,
            ssh_start_remote_forward,
            ssh_cancel_tunnel,
            ssh::saved_tunnels::ssh_open_tunnel,
            telnet_connect,
            ftp_connect,
            telnet_write,
            telnet_resize,
            telnet_attach,
            telnet_close,
            telnet_reconnect,
            serial_connect,
            serial_list_devices,
            serial_write,
            serial_attach,
            serial_close,
            serial_reconnect,
            terminal_spawn,
            terminal_attach,
            terminal_list_wsl,
            terminal_write,
            terminal_resize,
            terminal_close
        ])
        .build(tauri::generate_context!())
        .expect("error while building MobaRust");
    desktop.run(move |app, event| match event {
        RunEvent::WindowEvent {
            label,
            event: WindowEvent::CloseRequested { api, .. },
            ..
        } if label == "main" && !exit_ready.load(Ordering::Acquire) => {
            api.prevent_close();
            app.exit(0);
        }
        RunEvent::WindowEvent {
            label,
            event: WindowEvent::Destroyed,
            ..
        } if label.starts_with(DETACHED_PREFIX) => {
            let _ = app.emit(
                "tab://reattached",
                label.trim_start_matches(DETACHED_PREFIX).to_string(),
            );
        }
        RunEvent::ExitRequested { api, code, .. } if !exit_ready.load(Ordering::Acquire) => {
            api.prevent_exit();
            // Taken even if a remote file keeps MobaRust open: the next exit is an ordinary one.
            let restart = app
                .state::<RestartAfterExit>()
                .0
                .swap(false, Ordering::AcqRel);
            if begin_native_exit(app) {
                let _ = app.emit("app://shutdown", "closing");
                let manager = app.state::<SshManager>().inner().clone();
                let local_cleanup = app.state::<TerminalManager>().shutdown();
                let app = app.clone();
                let exit_ready = Arc::clone(&exit_ready);
                tauri::async_runtime::spawn(async move {
                    finish_native_shutdown(manager, local_cleanup).await;
                    exit_ready.store(true, Ordering::Release);
                    if restart {
                        app.request_restart();
                    } else {
                        app.exit(code.unwrap_or(0));
                    }
                });
            }
        }
        RunEvent::Exit if !exit_ready.load(Ordering::Acquire) => {
            // Cocoa termination ends the event loop directly, so finish cleanup here.
            let manager = app.state::<SshManager>().inner().clone();
            let local_cleanup = app.state::<TerminalManager>().shutdown();
            tauri::async_runtime::block_on(finish_native_shutdown(manager, local_cleanup));
        }
        _ => {}
    });
}

#[cfg(test)]
#[test]
fn open_remote_editor_blocks_exit_until_released() {
    let mut gate = RemoteEditorExitGate::default();
    gate.set_open(true).unwrap();
    assert!(!gate.begin_exit());
    assert!(gate.set_open(true).is_err());
    assert!(!gate.begin_exit());
    gate.set_open(false).unwrap();
    assert!(gate.begin_exit());
    assert!(gate.set_open(true).is_err());
    assert!(!gate.begin_exit());
}

#[cfg(test)]
mod tests {
    use super::{
        MAX_NATIVE_PICKER_PATHS, Protocol, SessionRecord, SessionStore, SshConnectFailure,
        SshError, cli_message, diagnostic_export, native_picker_file_name, native_picker_paths,
        portable_data_dir_for, save_new_host_pin,
    };
    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn a_file_named_only_by_its_extension_is_still_blocked() {
        use super::{BLOCKED_OPEN_EXTENSIONS, open_extension};
        use std::path::Path;
        for name in [".bat", "a.BAT", "a.exe. ", "x.tar.cmd"] {
            assert!(
                BLOCKED_OPEN_EXTENSIONS.contains(&open_extension(Path::new(name)).as_str()),
                "{name}"
            );
        }
        assert_eq!(open_extension(Path::new("Makefile")), "");
    }

    #[test]
    fn only_a_first_target_key_rejection_is_offered_for_pinning() {
        let target = || Some(("127.0.0.1".into(), 22633));
        let rejection = || SshError::HostKeyRejected {
            fingerprint: "SHA256:fixture".into(),
        };
        let first = SshConnectFailure::new(rejection().into(), target(), &[]);
        assert_eq!(first.observed_host_key.unwrap().port, 22633);
        assert!(
            SshConnectFailure::new(rejection().into(), None, &[])
                .observed_host_key
                .is_none()
        );
        let jump = |untrusted: &[(String, u16)]| {
            SshConnectFailure::new(
                SshError::JumpHostKeyRejected {
                    host: "127.0.0.1".into(),
                    port: 22632,
                    fingerprint: "SHA256:jump".into(),
                }
                .into(),
                target(),
                untrusted,
            )
        };
        let first_jump = jump(&[("127.0.0.1".into(), 22632)]);
        assert_eq!(first_jump.observed_host_key.unwrap().port, 22632);
        let jump = jump(&[]);
        assert!(jump.observed_host_key.is_none());
        assert!(jump.message.contains("jump host [127.0.0.1]:22632"));
    }

    #[test]
    fn host_pin_preserves_current_session_and_refuses_a_replacement() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        let mut store = SessionStore::open(&path).unwrap();
        let mut session = SessionRecord::local_terminal("Imported");
        session.protocol = Protocol::Ssh;
        session.hostname = "127.0.0.1".into();
        session.port = 22631;
        session.username = Some("fixture".into());
        let id = session.id;
        store.save(session).unwrap();
        store.set_favorite(id, false).unwrap();
        let fingerprint = format!("SHA256:{}", "A".repeat(43));
        assert!(
            save_new_host_pin(&mut store, id, "127.0.0.1", 22632, fingerprint.clone()).is_err()
        );
        let updated =
            save_new_host_pin(&mut store, id, "127.0.0.1", 22631, fingerprint.clone()).unwrap();
        assert!(!updated.favorite);
        assert_eq!(
            updated.pinned_fingerprint.as_deref(),
            Some(fingerprint.as_str())
        );
        assert!(
            save_new_host_pin(
                &mut store,
                id,
                "127.0.0.1",
                22631,
                format!("SHA256:{}", "B".repeat(43))
            )
            .is_err()
        );
        assert_eq!(SessionStore::open(&path).unwrap().list(), &[updated]);
        store.delete(id).unwrap();
        assert!(save_new_host_pin(&mut store, id, "127.0.0.1", 22631, fingerprint).is_err());
        assert!(store.list().is_empty());
    }

    #[test]
    fn native_picker_paths_are_bounded_without_opening_the_selected_paths() {
        let selected: Vec<PathBuf> = (0..MAX_NATIVE_PICKER_PATHS)
            .map(|index| PathBuf::from(format!("/tmp/mobarust-picker-{index}")))
            .collect();

        let paths = native_picker_paths(selected.clone()).expect("fixture paths are UTF-8");

        assert_eq!(paths.len(), MAX_NATIVE_PICKER_PATHS);
        assert_eq!(
            paths.first().map(String::as_str),
            Some("/tmp/mobarust-picker-0")
        );
        assert_eq!(
            paths.last().map(String::as_str),
            Some("/tmp/mobarust-picker-15")
        );
        let mut oversized = selected;
        oversized.push(PathBuf::from("/tmp/mobarust-picker-16"));
        let error = native_picker_paths(oversized).unwrap_err();
        assert!(error.contains("Select up to 16 files"));
        assert!(error.contains("Split this selection"));
    }

    #[test]
    fn diagnostic_export_contains_only_sanitized_runtime_metadata() {
        let report = diagnostic_export().expect("diagnostic export should serialize");
        let value: serde_json::Value =
            serde_json::from_str(&report).expect("diagnostic export should be valid JSON");

        assert_eq!(value["schemaVersion"], 1);
        assert_eq!(value["product"], "MobaRust");
        assert_eq!(value["platform"], std::env::consts::OS);
        assert_eq!(value["architecture"], std::env::consts::ARCH);
        for forbidden in [
            "password",
            "private-key",
            "sessions.json",
            "/Users/",
            "HOME",
            "terminal output",
        ] {
            assert!(
                !report.contains(forbidden),
                "diagnostic export leaked forbidden value: {forbidden}"
            );
        }
    }

    #[test]
    fn cli_version_exits_before_initializing_the_desktop_runtime() {
        assert_eq!(
            cli_message(Some("--version")).as_deref(),
            Some(concat!("MobaRust ", env!("CARGO_PKG_VERSION")))
        );
        assert!(cli_message(Some("--help")).is_some());
        assert_eq!(cli_message(Some("--unexpected")), None);
        assert_eq!(cli_message(None), None);
    }

    #[test]
    fn native_picker_suggested_name_is_a_bounded_filename_hint_only() {
        assert_eq!(
            native_picker_file_name("../../remote:name?.txt"),
            "remotename.txt"
        );
        assert_eq!(native_picker_file_name("\n\0"), "download.bin");
        assert!(native_picker_file_name(&"x".repeat(256)).len() <= 128);
    }

    #[test]
    fn portable_mode_requires_a_regular_marker_beside_the_executable() {
        let root = std::env::temp_dir().join(format!(
            "mobarust-portable-marker-test-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system clock")
                .as_nanos()
        ));
        fs::create_dir_all(&root).expect("create test directory");
        let executable = root.join("mobarust");

        assert_eq!(portable_data_dir_for(&executable), None);
        fs::create_dir(root.join("portable.flag")).expect("create marker directory");
        assert_eq!(portable_data_dir_for(&executable), None);
        fs::remove_dir(root.join("portable.flag")).expect("remove marker directory");
        fs::write(root.join("portable.flag"), b"").expect("write marker");
        assert_eq!(
            portable_data_dir_for(&executable),
            Some(root.join("portable-data"))
        );

        fs::remove_dir_all(root).expect("remove test directory");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn prepared_ui_lab_refuses_a_direct_launch_with_an_ambient_home() {
        let lab = tempfile::tempdir().expect("create isolated lab");
        let executable = lab
            .path()
            .join("MobaRust UI Lab.app/Contents/MacOS/mobarust");
        fs::create_dir_all(executable.parent().unwrap()).unwrap();
        assert!(super::check_ui_lab_environment(&executable).is_ok());

        fs::write(executable.with_file_name("ui-lab.flag"), b"").unwrap();
        let error = super::check_ui_lab_environment(&executable).unwrap_err();
        assert!(error.to_string().contains("through its Launcher app"));
    }

    #[test]
    fn sensitive_ipc_payloads_reject_unknown_fields() {
        let vault_payload = serde_json::json!({
            "credentialId": "fixture-password",
            "secret": "fixture-secret",
            "extra": true
        });
        let error = match serde_json::from_value::<super::VaultPutRequest>(vault_payload) {
            Err(error) => error,
            Ok(_) => panic!("vault payload must reject unknown fields"),
        };
        assert!(error.to_string().contains("unknown field"));

        let clipboard_payload = serde_json::json!({
            "sessionId": "fixture-session",
            "text": "fixture-text",
            "extra": true
        });
        let error =
            serde_json::from_value::<super::RemoteDesktopClipboardRequest>(clipboard_payload)
                .expect_err("clipboard payload must reject unknown fields");
        assert!(error.to_string().contains("unknown field"));

        let session_payload = serde_json::json!({
            "name": "fixture desktop",
            "request": {
                "protocol": "vnc",
                "host": "127.0.0.1",
                "port": 5900,
                "username": "viewer",
                "width": 1024,
                "height": 768
            },
            "extra": true
        });
        let error =
            match serde_json::from_value::<super::SaveRemoteDesktopSessionRequest>(session_payload)
            {
                Err(error) => error,
                Ok(_) => panic!("saved remote-desktop payload must reject unknown fields"),
            };
        assert!(error.to_string().contains("unknown field"));

        let import_open_ssh_payload = serde_json::json!({
            "path": "fixture-config",
            "extra": true
        });
        let error = serde_json::from_value::<super::ImportOpenSshRequest>(import_open_ssh_payload)
            .expect_err("OpenSSH import payload must reject unknown fields");
        assert!(error.to_string().contains("unknown field"));

        let import_session_payload = serde_json::json!({
            "json": "{}",
            "extra": true
        });
        let error = serde_json::from_value::<super::ImportSessionRequest>(import_session_payload)
            .expect_err("session import payload must reject unknown fields");
        assert!(error.to_string().contains("unknown field"));

        let import_settings_payload = serde_json::json!({
            "json": "{}",
            "extra": true
        });
        let error = serde_json::from_value::<super::ImportSettingsRequest>(import_settings_payload)
            .expect_err("settings import payload must reject unknown fields");
        assert!(error.to_string().contains("unknown field"));

        let audit_payload = serde_json::json!({
            "kind": "sessionOpened",
            "sessionId": null,
            "protocol": "SSH",
            "extra": true
        });
        let error = serde_json::from_value::<super::AuditRecordRequest>(audit_payload)
            .expect_err("audit payload must reject unknown fields");
        assert!(error.to_string().contains("unknown field"));

        let resolve_payload = serde_json::json!({
            "host": "127.0.0.1",
            "timeoutMs": 1000,
            "extra": true
        });
        let error = serde_json::from_value::<super::NetworkResolveRequest>(resolve_payload)
            .expect_err("network resolve payload must reject unknown fields");
        assert!(error.to_string().contains("unknown field"));

        let tcp_check_payload = serde_json::json!({
            "host": "127.0.0.1",
            "port": 22,
            "timeoutMs": 1000,
            "extra": true
        });
        let error = serde_json::from_value::<super::NetworkTcpCheckRequest>(tcp_check_payload)
            .expect_err("TCP check payload must reject unknown fields");
        assert!(error.to_string().contains("unknown field"));

        let traceroute_payload = serde_json::json!({
            "host": "127.0.0.1",
            "timeoutMs": 1000,
            "maxHops": 4,
            "extra": true
        });
        let error = serde_json::from_value::<super::NetworkTracerouteRequest>(traceroute_payload)
            .expect_err("traceroute payload must reject unknown fields");
        assert!(error.to_string().contains("unknown field"));

        let fingerprint_payload = serde_json::json!({
            "host": "127.0.0.1",
            "port": 22,
            "timeoutMs": 1000,
            "extra": true
        });
        let error = serde_json::from_value::<super::SshFingerprintRequest>(fingerprint_payload)
            .expect_err("fingerprint payload must reject unknown fields");
        assert!(error.to_string().contains("unknown field"));
    }
}
