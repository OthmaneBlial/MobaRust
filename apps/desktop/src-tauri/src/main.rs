#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod admin_shell;
mod agents;
mod appearance;
mod bitwarden;
mod clipboard;
mod crash_report;
mod desktop_client;
mod external;
mod file_copy;
mod highlight;
mod keyboard;
mod local_files;
mod local_shells;
mod logging;
#[cfg(target_os = "macos")]
mod macos_quit;
mod monitoring_servers;
mod network;
mod network_tools;
mod password_managers;
mod private_files;
mod programs;
mod remote_desktop;
mod remote_files;
mod serial;
mod session_log;
mod sign_in;
mod ssh;
mod ssh_keys;
mod telnet;
mod terminal;
mod terminal_transfer;
mod updates;
mod web_page;
mod window;
mod zmodem;

use bitwarden::{Bitwarden, BitwardenItem, BitwardenStatus};
use mobarust_core::{
    AppSettings, AuditEvent, AuditEventKind, AuthMethod, JumpHostRecord, Protocol,
    RdpGatewayProfile, RemoteDesktopProfile, SerialProfile, SessionId, SessionOptions,
    SessionRecord, TelnetProfile,
};
use mobarust_network::{TcpCheckOptions, check_tcp, resolve_host};
use mobarust_remote_desktop::HelperCommand;
use mobarust_ssh::{SshError, SshFingerprintOptions, SshHostKeyInspection, inspect_host_key};
use mobarust_store::{
    AuditStore, ImportAction, ImportDecision, ImportFile, MacroStore, MobaXtermPreview,
    OpenSshImportReport, SessionImportReport, SessionStore, SettingsStore, SnippetStore,
    StoreError, UiPrefStore, read_import_path, read_openssh_sessions,
};
use mobarust_vault::{
    CredentialId, CredentialLookup, PlatformVault, PortableVault, SecretMaterial, VaultError,
};
use network::{NetworkManager, NetworkScanRequest};
use password_managers::{ManagedItem, ManagerStatus, PasswordManagers};
use private_files::PrivateFiles;
use remote_desktop::{
    RemoteDesktopConnectRequest, RemoteDesktopConnectResponse, RemoteDesktopManager, helper_program,
};
use serde::Serialize;
use serial::{SerialConnectRequest, SerialManager};
use session_log::{LogContext, SessionLogs};
use ssh::{
    SshAuthRequest, SshConnectRequest, SshDynamicForwardRequest, SshLocalForwardRequest,
    SshManager, SshManagerError, SshRemoteForwardRequest, SshTransferRequest,
};
use std::collections::BTreeMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::State;
use tauri::{Emitter, Manager, RunEvent, WindowEvent};
use telnet::{TelnetConnectRequest, TelnetManager};
use terminal::TerminalManager;
use terminal_transfer::Transfers;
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
struct SaveWebSessionRequest {
    name: String,
    request: mobarust_core::WebOptions,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SaveTelnetSessionRequest {
    name: String,
    request: TelnetConnectRequest,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SaveRemoteDesktopSessionRequest {
    name: String,
    request: RemoteDesktopConnectRequest,
    #[serde(default)]
    desktop: mobarust_core::DesktopOptions,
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
    unlocked: bool,
    exists: bool,
    path: String,
}

#[derive(Clone)]
struct PortableVaultState {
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
                tokio::runtime::Handle::current().block_on(self.bitwarden.password(item))
            })
            .map_err(VaultError::External);
        }
        if let Some(reference) = password_managers::reference(credential_id) {
            return tokio::task::block_in_place(|| {
                tokio::runtime::Handle::current().block_on(self.managers.password(reference))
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

#[tauri::command]
async fn remote_desktop_start(
    window: tauri::Window,
    app: tauri::AppHandle,
    manager: State<'_, RemoteDesktopManager>,
    resolver: State<'_, CredentialResolver>,
    request: RemoteDesktopConnectRequest,
    on_event: tauri::ipc::Channel,
) -> Result<RemoteDesktopConnectResponse, String> {
    remote_desktop::authorize_remote_desktop_caller(window.label(), None, true)?;
    let program = helper_program(&app, request.protocol)?;
    manager
        .start(window.label(), on_event, program, &*resolver, request)
        .await
}

#[tauri::command]
async fn remote_desktop_attach(
    window: tauri::Window,
    manager: State<'_, RemoteDesktopManager>,
    session_id: String,
    on_event: tauri::ipc::Channel,
) -> Result<u64, String> {
    remote_desktop::authorize_remote_desktop_caller(window.label(), Some(&session_id), false)?;
    manager.attach(&session_id, window.label(), on_event).await
}

#[tauri::command]
async fn remote_desktop_detach(
    window: tauri::Window,
    manager: State<'_, RemoteDesktopManager>,
    session_id: String,
    attach_id: Option<u64>,
) -> Result<(), String> {
    remote_desktop::authorize_remote_desktop_caller(window.label(), Some(&session_id), false)?;
    manager.detach(&session_id, window.label(), attach_id).await
}

#[tauri::command]
fn remote_desktop_register_main_sink(
    window: tauri::Window,
    manager: State<'_, RemoteDesktopManager>,
    on_message: tauri::ipc::Channel,
) -> Result<(), String> {
    remote_desktop::authorize_remote_desktop_caller(window.label(), None, true)?;
    manager.register_main_sink(on_message);
    Ok(())
}

#[tauri::command]
fn remote_desktop_window_message(
    window: tauri::Window,
    manager: State<'_, RemoteDesktopManager>,
    session_id: String,
    message: remote_desktop::DetachedDesktopClientMessage,
) -> Result<(), String> {
    remote_desktop::authorize_detached_desktop_window(window.label(), &session_id)?;
    manager.relay_detached_message(&session_id, message)
}

#[tauri::command]
async fn remote_desktop_key(
    window: tauri::Window,
    manager: State<'_, RemoteDesktopManager>,
    session_id: String,
    scancode: u32,
    pressed: bool,
) -> Result<(), String> {
    remote_desktop::authorize_remote_desktop_caller(window.label(), Some(&session_id), false)?;
    manager
        .send(&session_id, HelperCommand::Key { scancode, pressed })
        .await
}

#[tauri::command]
async fn remote_desktop_pointer(
    window: tauri::Window,
    manager: State<'_, RemoteDesktopManager>,
    session_id: String,
    x: u16,
    y: u16,
    buttons: u8,
) -> Result<(), String> {
    remote_desktop::authorize_remote_desktop_caller(window.label(), Some(&session_id), false)?;
    manager
        .send(&session_id, HelperCommand::Pointer { x, y, buttons })
        .await
}

#[tauri::command]
async fn remote_desktop_wheel(
    window: tauri::Window,
    manager: State<'_, RemoteDesktopManager>,
    session_id: String,
    x: u16,
    y: u16,
    delta: i16,
) -> Result<(), String> {
    remote_desktop::authorize_remote_desktop_caller(window.label(), Some(&session_id), false)?;
    manager
        .send(&session_id, HelperCommand::Wheel { x, y, delta })
        .await
}

#[tauri::command]
async fn remote_desktop_resize(
    window: tauri::Window,
    manager: State<'_, RemoteDesktopManager>,
    session_id: String,
    width: u16,
    height: u16,
    scale: u16,
) -> Result<(), String> {
    remote_desktop::authorize_remote_desktop_caller(window.label(), Some(&session_id), false)?;
    manager
        .send(
            &session_id,
            HelperCommand::Resize {
                display: mobarust_remote_desktop::DisplaySize { width, height },
                scale,
            },
        )
        .await
}

#[tauri::command]
async fn remote_desktop_text(
    window: tauri::Window,
    manager: State<'_, RemoteDesktopManager>,
    payload: RemoteDesktopClipboardRequest,
) -> Result<(), String> {
    remote_desktop::authorize_remote_desktop_caller(
        window.label(),
        Some(&payload.session_id),
        false,
    )?;
    manager
        .send(
            &payload.session_id,
            HelperCommand::Text { text: payload.text },
        )
        .await
}

#[tauri::command]
async fn remote_desktop_offer_files(
    window: tauri::Window,
    manager: State<'_, RemoteDesktopManager>,
    session_id: String,
    paths: Vec<String>,
) -> Result<(), String> {
    remote_desktop::authorize_remote_desktop_caller(window.label(), Some(&session_id), true)?;
    manager
        .send(&session_id, HelperCommand::OfferFiles { paths })
        .await
}

/// Without a folder, a copy that is running stops.
#[tauri::command]
async fn remote_desktop_save_files(
    window: tauri::Window,
    manager: State<'_, RemoteDesktopManager>,
    session_id: String,
    folder: Option<String>,
) -> Result<(), String> {
    remote_desktop::authorize_remote_desktop_caller(window.label(), Some(&session_id), true)?;
    let command = match folder {
        Some(folder) => HelperCommand::SaveFiles { folder },
        None => HelperCommand::CancelFiles,
    };
    manager.send(&session_id, command).await
}

#[tauri::command]
async fn remote_desktop_clipboard(
    window: tauri::Window,
    manager: State<'_, RemoteDesktopManager>,
    payload: RemoteDesktopClipboardRequest,
) -> Result<(), String> {
    remote_desktop::authorize_remote_desktop_caller(
        window.label(),
        Some(&payload.session_id),
        false,
    )?;
    manager
        .send(
            &payload.session_id,
            HelperCommand::Clipboard { text: payload.text },
        )
        .await
}

#[tauri::command]
async fn remote_desktop_framebuffer(
    window: tauri::Window,
    manager: State<'_, RemoteDesktopManager>,
    session_id: String,
    generation: u64,
) -> Result<tauri::ipc::Response, String> {
    remote_desktop::authorize_remote_desktop_caller(window.label(), Some(&session_id), false)?;
    manager.take_framebuffer(&session_id, generation).await
}

#[tauri::command]
async fn remote_desktop_stop(
    window: tauri::Window,
    manager: State<'_, RemoteDesktopManager>,
    session_id: String,
) -> Result<(), String> {
    remote_desktop::authorize_remote_desktop_caller(window.label(), Some(&session_id), true)?;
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

#[tauri::command]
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
            | AuthMethod::AgentSocket { .. }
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

#[tauri::command]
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

#[tauri::command]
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

#[tauri::command]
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

#[tauri::command]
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

#[tauri::command]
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
struct ImportPreviewFile {
    path: String,
    bytes: Vec<u8>,
}

/// Files the user chose, in the format of any program MobaRust can read.
#[tauri::command]
fn session_preview_import(
    store: State<'_, Mutex<SessionStore>>,
    files: Vec<ImportPreviewFile>,
) -> Result<MobaXtermPreview, String> {
    let files: Vec<_> = files
        .into_iter()
        .map(|ImportPreviewFile { path, bytes }| ImportFile { path, bytes })
        .collect();
    preview_import(&store, &files)
}

/// The same for a folder or file that the user named.
#[tauri::command]
async fn session_preview_import_path(
    store: State<'_, Mutex<SessionStore>>,
    path: String,
) -> Result<MobaXtermPreview, String> {
    let path = ssh::expand_user_path(path.trim());
    let files = tauri::async_runtime::spawn_blocking(move || read_import_path(&path))
        .await
        .map_err(|_| "the folder could not be read".to_owned())?
        .map_err(|error| format!("The folder could not be read: {error}"))?;
    preview_import(&store, &files)
}

fn preview_import(
    store: &Mutex<SessionStore>,
    files: &[ImportFile],
) -> Result<MobaXtermPreview, String> {
    store
        .lock()
        .map_err(|_| "session store lock poisoned".to_owned())?
        .preview_import(files)
        .map_err(|error| error.to_string())
}

/// The hosts of an OpenSSH configuration that the user chose to show in the
/// session list. Nothing is saved.
#[tauri::command]
async fn ssh_config_sessions(path: String) -> Result<OpenSshImportReport, String> {
    let path = ssh::expand_user_path(path.trim());
    tauri::async_runtime::spawn_blocking(move || read_openssh_sessions(&path))
        .await
        .map_err(|_| "the SSH configuration could not be read".to_owned())?
        .map_err(|error| error.to_string())
}

#[tauri::command]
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

#[tauri::command]
fn session_export(store: State<'_, Mutex<SessionStore>>) -> Result<String, String> {
    store
        .lock()
        .map_err(|_| "session store lock poisoned".to_owned())?
        .export_json()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn session_export_csv(store: State<'_, Mutex<SessionStore>>) -> Result<String, String> {
    store
        .lock()
        .map_err(|_| "session store lock poisoned".to_owned())?
        .export_csv()
        .map_err(|error| error.to_string())
}

#[tauri::command]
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

#[tauri::command]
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

#[tauri::command]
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

#[tauri::command]
fn settings_save(
    store: State<'_, Mutex<SettingsStore>>,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    store
        .lock()
        .map_err(|_| "settings store lock poisoned".to_owned())?
        .save(settings)
        .map_err(|error| error.to_string())
}

#[tauri::command]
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

#[tauri::command]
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

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SessionLogRequest {
    terminal_id: String,
    context: LogContext,
    columns: u16,
    rows: u16,
    /// What the session or the user chose; `None` follows the settings.
    enabled: Option<bool>,
    format: Option<mobarust_core::LogFormat>,
}

fn logging_settings(app: &tauri::AppHandle) -> Result<mobarust_core::LoggingSettings, String> {
    app.state::<Mutex<SettingsStore>>()
        .lock()
        .map(|store| store.get().logging.clone())
        .map_err(|_| "settings store lock poisoned".to_owned())
}

/// Starts the log of a terminal, unless this session is to have none. What
/// happens to the file is reported by `session-log://state` events.
#[tauri::command]
fn session_log_start(app: tauri::AppHandle, request: SessionLogRequest) -> Result<(), String> {
    let mut settings = logging_settings(&app)?;
    if !request.enabled.unwrap_or(settings.enabled) {
        return Ok(());
    }
    settings.format = request.format.unwrap_or(settings.format);
    let mut context = request.context;
    if context.user.is_empty() && context.protocol == "LOCAL" {
        context.user = std::env::var("USER")
            .or_else(|_| std::env::var("USERNAME"))
            .unwrap_or_default();
    }
    let logs = app.state::<SessionLogs>().inner().clone();
    logs.start(
        app,
        request.terminal_id,
        settings,
        context,
        (request.columns, request.rows),
    )
    .map_err(|error| error.to_string())
}

#[tauri::command]
fn session_log_stop(logs: State<'_, SessionLogs>, terminal_id: String) {
    logs.close(&terminal_id);
}

/// Shows in the settings window where a log would go.
#[tauri::command]
fn session_log_example(
    logs: State<'_, SessionLogs>,
    settings: mobarust_core::LoggingSettings,
) -> Result<String, String> {
    settings.validate()?;
    let context = LogContext {
        session: "web-01".into(),
        folder: "Production".into(),
        host: "web-01.example.com".into(),
        user: "deploy".into(),
        protocol: "SSH".into(),
    };
    let mut path = logs
        .folder(&settings)
        .join(session_log::log_name(
            &settings.file_name,
            &context,
            chrono::Local::now(),
        ))
        .into_os_string();
    path.push(".");
    path.push(settings.format.extension());
    Ok(path.to_string_lossy().into_owned())
}

/// Shows the folder of an open log, or the one that new logs go to.
#[tauri::command]
async fn session_log_open_folder(
    app: tauri::AppHandle,
    path: Option<PathBuf>,
) -> Result<(), String> {
    let logs = app.state::<SessionLogs>();
    let folder = match path.and_then(|path| logs.open_folder(&path)) {
        Some(folder) => folder,
        None => {
            let folder = logs.folder(&logging_settings(&app)?);
            session_log::create_private_folder(&folder).map_err(|error| error.to_string())?;
            folder
        }
    };
    external::open_folder(&folder)
}

#[tauri::command]
async fn local_pick_folder(window: tauri::Window, title: String) -> Result<Option<String>, String> {
    rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title(title)
        .pick_folder()
        .await
        .map(|folder| {
            folder
                .path()
                .to_str()
                .map(str::to_owned)
                .ok_or_else(|| "The name of this folder cannot be used.".to_owned())
        })
        .transpose()
}

#[tauri::command]
fn audit_list(store: State<'_, Mutex<AuditStore>>) -> Result<Vec<AuditEvent>, String> {
    store
        .lock()
        .map_err(|_| "audit store lock poisoned".to_owned())
        .map(|store| store.list().to_vec())
}

/// Append only a typed, secret-free lifecycle fact. The request intentionally
/// has no hostname, path, command, credential, or error-detail field.
#[tauri::command]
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

#[tauri::command]
fn audit_clear(store: State<'_, Mutex<AuditStore>>) -> Result<(), String> {
    store
        .lock()
        .map_err(|_| "audit store lock poisoned".to_owned())?
        .clear()
        .map_err(|error| error.to_string())
}

/// Store a secret only after an explicit user action. The secret is never
/// returned to the renderer and is owned by a zeroizing native wrapper while
/// the platform keyring call is in progress.
#[tauri::command]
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
#[tauri::command]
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

#[tauri::command]
fn portable_vault_create(
    state: State<'_, PortableVaultState>,
    payload: PortableVaultPassphraseRequest,
) -> Result<PortableVaultStatus, String> {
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

#[tauri::command]
fn portable_vault_unlock(
    state: State<'_, PortableVaultState>,
    payload: PortableVaultPassphraseRequest,
) -> Result<PortableVaultStatus, String> {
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

#[tauri::command]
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

#[tauri::command]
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

#[tauri::command]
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
async fn monitoring_server_read(
    resolver: State<'_, CredentialResolver>,
    server: mobarust_core::MonitoringServer,
) -> Result<mobarust_ssh::MonitoringSource, String> {
    server.validate().map_err(|error| error.to_string())?;
    let key = monitoring_servers::credential_id(server.id)
        .and_then(|credential_id| resolver.get(&credential_id))
        .map_err(|error| error.to_string())?;
    monitoring_servers::read(&server, key).await
}

#[tauri::command]
fn ssh_check_connections(manager: State<'_, SshManager>) {
    manager.check_connections();
}

/// The keyboard layout, for password fields. Not async: macOS answers only on
/// the main thread, where Tauri runs such commands.
#[tauri::command]
fn keyboard_layout() -> Option<String> {
    keyboard::layout()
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

/// Shows a saved password in a system dialog, so the renderer can ask for it
/// to be displayed but never receives it.
#[tauri::command]
async fn credential_show(
    app: tauri::AppHandle,
    resolver: State<'_, CredentialResolver>,
    payload: VaultCredentialRequest,
) -> Result<(), String> {
    let credential_id =
        CredentialId::new(payload.credential_id).map_err(|error| error.to_string())?;
    let secret = resolver
        .get(&credential_id)
        .map_err(|error| error.to_string())?;
    show_secret(&app, secret).await
}

const SHOW_SECRET_TITLE: &str = "Saved password";

// The dialog library shows messages on Linux by passing them to another
// program as arguments, which any local user can read.
#[cfg(target_os = "linux")]
async fn show_secret(app: &tauri::AppHandle, secret: SecretMaterial) -> Result<(), String> {
    use gtk::prelude::*;
    app.run_on_main_thread(move || {
        let dialog = gtk::MessageDialog::new(
            None::<&gtk::Window>,
            gtk::DialogFlags::empty(),
            gtk::MessageType::Info,
            gtk::ButtonsType::Close,
            SHOW_SECRET_TITLE,
        );
        dialog.set_secondary_text(Some(secret.as_str()));
        if let Ok(area) = dialog.message_area().downcast::<gtk::Container>() {
            for label in area.children() {
                if let Ok(label) = label.downcast::<gtk::Label>() {
                    label.set_selectable(true);
                }
            }
        }
        dialog.connect_response(|dialog, _| dialog.close());
        dialog.show_all();
    })
    .map_err(|error| error.to_string())
}

#[cfg(not(target_os = "linux"))]
async fn show_secret(_app: &tauri::AppHandle, secret: SecretMaterial) -> Result<(), String> {
    rfd::AsyncMessageDialog::new()
        .set_title(SHOW_SECRET_TITLE)
        .set_description(secret.as_str())
        .show()
        .await;
    Ok(())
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

#[tauri::command]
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

#[tauri::command]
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

#[tauri::command]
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

#[tauri::command]
fn macro_delete(store: State<'_, Mutex<MacroStore>>, macro_id: uuid::Uuid) -> Result<bool, String> {
    store
        .lock()
        .map_err(|_| "macro store lock poisoned".to_owned())?
        .delete(macro_id)
        .map_err(|error| error.to_string())
}

#[tauri::command]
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
        SshAuthRequest::AgentSocket {
            path,
            require_binding,
        } => AuthMethod::AgentSocket {
            path,
            require_binding,
        },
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
                    SshAuthRequest::AgentSocket {
                        path,
                        require_binding,
                    } => Ok(AuthMethod::AgentSocket {
                        path,
                        require_binding,
                    }),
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
        options: SessionOptions {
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

#[tauri::command]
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
            local_echo: request.local_echo,
        }),
        telnet_profile: None,
        remote_desktop_profile: None,
        options: SessionOptions {
            sign_in: request.sign_in,
            ..Default::default()
        },
    };
    store
        .lock()
        .map_err(|_| "session store lock poisoned".to_owned())?
        .save(session)
        .map_err(|error| error.to_string())
}

#[tauri::command]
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
        options: SessionOptions {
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

#[tauri::command]
fn session_save_web(
    store: State<'_, Mutex<SessionStore>>,
    payload: SaveWebSessionRequest,
) -> Result<SessionRecord, String> {
    let SaveWebSessionRequest { name, request } = payload;
    let (hostname, port) = request.server().ok_or("The web address is invalid.")?;
    let session = SessionRecord {
        id: SessionId::new(),
        name,
        protocol: Protocol::Web,
        hostname,
        port,
        username: None,
        auth: AuthMethod::None,
        last_used_at: None,
        known_hosts_path: None,
        pinned_fingerprint: None,
        x11_display: None,
        x11_single_connection: false,
        server_alive_interval: None,
        folder: Some("Web pages".into()),
        tags: vec!["web".into()],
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
        options: SessionOptions {
            web: Some(request),
            ..Default::default()
        },
    };
    store
        .lock()
        .map_err(|_| "session store lock poisoned".to_owned())?
        .save(session)
        .map_err(|error| error.to_string())
}

#[tauri::command]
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
        sign_in,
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
        options: SessionOptions {
            sign_in,
            ..Default::default()
        },
    };
    store
        .lock()
        .map_err(|_| "session store lock poisoned".to_owned())?
        .save(session)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn session_save_remote_desktop(
    store: State<'_, Mutex<SessionStore>>,
    payload: SaveRemoteDesktopSessionRequest,
) -> Result<SessionRecord, String> {
    remote_desktop::validate_request(&payload.request)?;
    let SaveRemoteDesktopSessionRequest {
        name,
        request,
        desktop,
    } = payload;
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
        options: SessionOptions {
            desktop: (desktop != Default::default()).then_some(desktop),
            ..Default::default()
        },
    };
    store
        .lock()
        .map_err(|_| "session store lock poisoned".to_owned())?
        .save(session)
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

#[derive(Serialize)]
struct X11Servers {
    servers: Vec<mobarust_ssh::X11Server>,
    hint: &'static str,
}

#[tauri::command]
async fn x11_servers() -> X11Servers {
    X11Servers {
        servers: mobarust_ssh::find_x11_servers().await,
        hint: mobarust_ssh::x11_hint(),
    }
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
    /// The saved password that the server did not accept.
    #[serde(skip_serializing_if = "Option::is_none")]
    refused_credential: Option<String>,
}

impl SshConnectFailure {
    /// Remembers what the message has to name, before the request is used up.
    fn explainer(request: &SshConnectRequest) -> impl FnOnce(SshManagerError) -> Self + use<> {
        // With jump hosts the refused password may be another one.
        let credential = match &request.auth {
            ssh::SshAuthRequest::Password { credential_id }
            | ssh::SshAuthRequest::KeyboardInteractive { credential_id }
                if request.jump_hosts.is_empty() =>
            {
                Some(credential_id.clone())
            }
            _ => None,
        };
        let untrusted_target = (request.known_hosts_path.is_none()
            && request.pinned_fingerprint.is_none())
        .then(|| (request.host.clone(), request.port));
        let untrusted_jumps: Vec<_> = request
            .jump_hosts
            .iter()
            .filter(|jump| jump.known_hosts_path.is_none() && jump.pinned_fingerprint.is_none())
            .map(|jump| (jump.host.clone(), jump.port))
            .collect();
        move |error| Self::new(error, credential, untrusted_target, &untrusted_jumps)
    }

    fn new(
        error: SshManagerError,
        credential: Option<String>,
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
        let refused_credential = credential.filter(|_| {
            matches!(
                error,
                SshManagerError::Transport(SshError::AuthenticationRejected)
            )
        });
        Self {
            message: error.to_string(),
            observed_host_key,
            refused_credential,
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
    in_startup_directory: Option<bool>,
) -> Result<ssh::SshConnectResponse, String> {
    let vault: Arc<dyn CredentialLookup> = Arc::new(vault.inner().clone());
    manager
        .connect_shared(
            app,
            vault,
            &source_terminal_id,
            request,
            auth_events,
            in_startup_directory.unwrap_or(false),
        )
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn ssh_file_facts(
    manager: State<'_, SshManager>,
    terminal_id: String,
    path: String,
) -> Result<Option<mobarust_ssh::RemoteFacts>, String> {
    manager
        .file_facts(&terminal_id, &path)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn ssh_terminal_folder(
    manager: State<'_, SshManager>,
    terminal_id: String,
) -> Result<mobarust_ssh::TerminalFolder, String> {
    manager
        .terminal_folder(&terminal_id)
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
    transfers: State<'_, Transfers>,
    terminal_id: String,
    data: String,
) -> Result<(), String> {
    if !transfers.admit_input(&terminal_id, &data)? {
        return Ok(());
    }
    manager
        .write(&terminal_id, data)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn ssh_resize(
    manager: State<'_, SshManager>,
    logs: State<'_, SessionLogs>,
    terminal_id: String,
    cols: u32,
    rows: u32,
) -> Result<(), String> {
    logs.resize(&terminal_id, cols as u16, rows as u16);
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
            session_log::output(&app, &terminal_id, &data);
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
) -> Result<ssh::RemoteFolder, String> {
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
async fn ssh_collect_monitoring_checks(
    manager: State<'_, SshManager>,
    terminal_id: String,
) -> Result<Vec<mobarust_ssh::MonitoringSource>, String> {
    manager
        .collect_monitoring_checks(&terminal_id)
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
async fn ssh_delete_many(
    manager: State<'_, SshManager>,
    terminal_id: String,
    entries: Vec<ssh::DeleteEntry>,
) -> Result<Vec<ssh::FileProblem>, String> {
    manager
        .delete_many(&terminal_id, entries)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn ssh_move_many(
    manager: State<'_, SshManager>,
    terminal_id: String,
    paths: Vec<String>,
    folder: String,
) -> Result<Vec<ssh::FileProblem>, String> {
    manager
        .move_many(&terminal_id, paths, folder)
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
    transfers: State<'_, Transfers>,
    terminal_id: String,
    data: String,
) -> Result<(), String> {
    if !transfers.admit_input(&terminal_id, &data)? {
        return Ok(());
    }
    manager
        .write(&terminal_id, data)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn telnet_resize(
    manager: State<'_, TelnetManager>,
    logs: State<'_, SessionLogs>,
    terminal_id: String,
    columns: u16,
    rows: u16,
) -> Result<(), String> {
    logs.resize(&terminal_id, columns, rows);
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
            session_log::output(&app, &terminal_id, &data);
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
    transfers: State<'_, Transfers>,
    terminal_id: String,
    data: String,
) -> Result<(), String> {
    if !transfers.admit_input(&terminal_id, &data)? {
        return Ok(());
    }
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
            session_log::output(&app, &terminal_id, &data);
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
async fn serial_break(
    manager: State<'_, SerialManager>,
    terminal_id: String,
) -> Result<(), String> {
    manager
        .send_break(&terminal_id)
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

#[tauri::command]
fn terminal_spawn(
    app: tauri::AppHandle,
    manager: State<'_, TerminalManager>,
    cols: u16,
    rows: u16,
    target: terminal::LocalTerminalTarget,
) -> Result<String, String> {
    let choice = app
        .state::<Mutex<SettingsStore>>()
        .lock()
        .map_err(|_| "settings store lock poisoned")?
        .get()
        .terminal
        .default_shell
        .clone();
    let target = local_shells::with_default(target, choice.as_deref());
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

#[tauri::command(async)]
fn terminal_list_shells() -> Vec<local_shells::InstalledShell> {
    local_shells::installed()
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
    logs: State<'_, SessionLogs>,
    terminal_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    logs.resize(&terminal_id, cols, rows);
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

/// The folder given with `-p <path>`, if any.
fn data_dir_argument(mut args: impl Iterator<Item = OsString>) -> Result<Option<PathBuf>, String> {
    if !args.any(|argument| argument == "-p") {
        return Ok(None);
    }
    let path = args
        .next()
        .filter(|path| !path.is_empty() && !path.to_string_lossy().starts_with('-'))
        .ok_or("-p needs the path of a folder for the settings and data.")?;
    std::path::absolute(&path)
        .and_then(|path| std::fs::create_dir_all(&path).map(|()| Some(path)))
        .map_err(|error| format!("Cannot use {} for data: {error}", path.to_string_lossy()))
}

/// Where a user sees the application: the executable, or the `.app` or
/// AppImage it is packed in.
fn detect_portable_data_dir(appimage: Option<OsString>) -> Option<PathBuf> {
    let executable = std::env::current_exe().ok()?;
    let bundle = executable
        .ancestors()
        .find(|path| path.extension().is_some_and(|extension| extension == "app"));
    portable_data_dir_for(&executable)
        .or_else(|| portable_data_dir_for(bundle?))
        .or_else(|| portable_data_dir_for(Path::new(&appimage?)))
}

/// `portable-data` beside the application, once it exists or `portable.flag`
/// asks for it. Links are refused, so neither can point somewhere else.
fn portable_data_dir_for(application: &Path) -> Option<PathBuf> {
    let parent = application.parent()?;
    let data = parent.join("portable-data");
    let kind = |path: &Path| std::fs::symlink_metadata(path).map(|metadata| metadata.file_type());
    (kind(&data).is_ok_and(|kind| kind.is_dir())
        || kind(&parent.join("portable.flag")).is_ok_and(|kind| kind.is_file()))
    .then_some(data)
}

#[tauri::command]
fn ui_prefs_load(
    store: State<'_, Option<UiPrefStore>>,
) -> Result<Option<BTreeMap<String, String>>, String> {
    store
        .as_ref()
        .map(UiPrefStore::load)
        .transpose()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn ui_pref_save(
    store: State<'_, Option<UiPrefStore>>,
    key: String,
    value: String,
) -> Result<(), String> {
    match store.as_ref() {
        Some(store) => store.set(key, value).map_err(|error| error.to_string()),
        None => Ok(()),
    }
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
            Some("MobaRust desktop application\n  -p <path>            Keep settings and data in this folder\n  --open-group <name>  Open every SSH session of a folder\n  mcp --client <id>    Answer an AI tool; see Tools, AI tools\n  --version            Print the version and exit".to_owned())
        }
        _ => None,
    }
}

async fn finish_native_shutdown(
    ssh: SshManager,
    transfers: Transfers,
    local: impl std::future::Future<Output = Result<(), terminal::TerminalError>>,
    logs: SessionLogs,
    private_files: PrivateFiles,
) {
    ssh.shutdown().await;
    transfers.shutdown().await;
    if local.await.is_err() {
        tracing::warn!(event = "local_terminal_shutdown_incomplete");
    }
    logs.shutdown();
    private_files.clean();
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
    if app.state::<window::AskBeforeQuit>().ask(app) {
        return false;
    }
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

fn context() -> tauri::Context {
    tauri::generate_context!()
}

/// The folder the app uses, for a program that starts without it.
fn data_dir_without_app(named: Option<PathBuf>) -> Option<PathBuf> {
    named
        .or_else(|| detect_portable_data_dir(std::env::var_os("APPIMAGE")))
        .or_else(|| Some(dirs::data_local_dir()?.join(&context().config().identifier)))
}

fn main() {
    if let Some(message) = cli_message(std::env::args().nth(1).as_deref()) {
        println!("{message}");
        return;
    }
    let data_dir_argument = match data_dir_argument(std::env::args_os().skip(1)) {
        Ok(path) => path,
        Err(message) => {
            eprintln!("{message}");
            // A Windows application has no console to print to.
            #[cfg(windows)]
            rfd::MessageDialog::new()
                .set_title("MobaRust")
                .set_description(&message)
                .show();
            std::process::exit(2);
        }
    };
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    if arguments.first().is_some_and(|argument| argument == "mcp") {
        let data_dir = data_dir_without_app(data_dir_argument);
        std::process::exit(agents::bridge::main(&arguments[1..], data_dir));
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
        .manage(SerialManager::default())
        .manage(NetworkManager::default())
        .manage(TelnetManager::default())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(highlight::Highlighter::default())
        .manage(Transfers::default())
        .on_page_load(|webview, _| window::size_new_window(webview))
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
            #[cfg(target_os = "linux")]
            let appimage = app.env().appimage;
            #[cfg(not(target_os = "linux"))]
            let appimage = None;
            let named_data_dir = data_dir_argument.is_some();
            let portable_dir = data_dir_argument.or_else(|| detect_portable_data_dir(appimage));
            let is_portable = portable_dir.is_some();
            app.manage(
                portable_dir
                    .as_ref()
                    .map(|path| UiPrefStore::new(path.join("ui.json"))),
            );
            let data_dir = match portable_dir {
                Some(path) => path,
                None => app
                    .path()
                    .app_local_data_dir()
                    .map_err(|error| error.to_string())?,
            };
            let platform_vault = PlatformVault::default();
            let portable_vault = Arc::new(Mutex::new(None));
            app.manage(platform_vault.clone());
            let bitwarden = Bitwarden::default();
            app.manage(bitwarden.clone());
            let managers = PasswordManagers::default();
            app.manage(managers.clone());
            ssh::watch_for_wake(app.state::<SshManager>().inner().clone());
            app.manage(CredentialResolver {
                platform: platform_vault,
                bitwarden,
                managers,
                portable: Arc::clone(&portable_vault),
            });
            let window_place = window::WindowPlace::new(data_dir.join("window.json"));
            if let Some(main) = app.get_webview_window("main") {
                window_place.restore(&main);
            }
            app.manage(window_place);
            app.manage(window::AskBeforeQuit::default());
            app.manage(window::InterfaceSize::default());
            app.manage(SessionLogs::new(&data_dir));
            app.manage(PrivateFiles::new(&data_dir));
            app.manage(appearance::FontsFolder(data_dir.join("fonts")));
            app.manage(PortableVaultState {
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
            app.manage(crash_report::watch(&data_dir));
            app.manage(updates::Updates::new(&data_dir, is_portable));
            app.manage(agents::Agents::new(app.handle(), data_dir, named_data_dir));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            clipboard::clipboard_read_text,
            ssh_keys::ssh_certificate_info,
            ssh_keys::ssh_keys_list,
            ssh_keys::ssh_key_create,
            ssh_keys::ssh_agent_keys,
            ssh_keys::ssh_key_install,
            ssh_keys::known_hosts_files,
            ssh_keys::known_hosts_list,
            ssh_keys::known_hosts_remove,
            app_snapshot,
            diagnostic_export,
            session_list,
            session_edit_many,
            session_save,
            session_pin_host_key,
            session_import_openssh,
            session_preview_import,
            session_preview_import_path,
            session_export_csv,
            ssh_config_sessions,
            session_apply_import,
            launch_open_group,
            session_export,
            session_import,
            session_restore,
            session_set_favorite,
            session_touch,
            ui_prefs_load,
            ui_pref_save,
            session_log_start,
            session_log_stop,
            session_log_example,
            highlight::highlight_lines,
            highlight::find_in_lines,
            highlight::highlight_check,
            session_log_open_folder,
            external::open_link,
            clipboard::clipboard_write_text,
            appearance::terminal_fonts,
            appearance::terminal_font_faces,
            appearance::terminal_font_data,
            appearance::terminal_fonts_open_folder,
            appearance::color_scheme_open,
            local_pick_folder,
            settings_get,
            settings_save,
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
            credential_show,
            bitwarden_status,
            bitwarden_unlock,
            bitwarden_lock,
            bitwarden_items,
            password_manager_status,
            password_manager_items,
            keepassxc_unlock,
            keepassxc_lock,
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
            session_save_web,
            web_page::web_open,
            web_page::web_place,
            web_page::web_go,
            web_page::web_load,
            web_page::web_trust,
            web_page::web_sign_in,
            web_page::web_close,
            session_save_remote_desktop,
            session_delete,
            network_resolve_host,
            network_check_tcp,
            ssh_inspect_host_key,
            x11_servers,
            network_ping_start,
            network_traceroute_start,
            network_diagnostic_cancel,
            network_scan_start,
            network_scan_cancel,
            crash_report::crash_report_interface,
            crash_report::crash_report_read,
            crash_report::crash_report_delete,
            updates::updates_look,
            updates::updates_prepare,
            updates::updates_forget,
            agents::agents_overview,
            agents::agents_sync,
            agents::agents_setup,
            agents::agents_grant,
            agents::agents_revoke,
            agents::agents_stop,
            agents::agents_history,
            agents::agents_answer,
            network_tools::network_wake,
            network_tools::network_dns_records,
            network_tools::network_certificates,
            remote_desktop_start,
            remote_desktop_attach,
            remote_desktop_detach,
            remote_desktop_register_main_sink,
            remote_desktop_window_message,
            remote_desktop_framebuffer,
            remote_desktop_key,
            remote_desktop_pointer,
            remote_desktop_wheel,
            remote_desktop_resize,
            remote_desktop_clipboard,
            remote_desktop_text,
            remote_desktop_offer_files,
            remote_desktop_save_files,
            desktop_client::remote_desktop_system_client,
            remote_desktop_stop,
            ssh_connect,
            ssh_open_shared,
            ftp_connect,
            ssh_terminal_folder,
            ssh_file_facts,
            private_files::private_folder_create,
            private_files::private_folder_remove,
            private_files::editor_open,
            private_files::editor_state,
            private_files::editor_synced,
            private_files::editor_left_behind,
            private_files::editor_show_left_behind,
            private_files::local_pick_program,
            private_files::drag_out,
            ssh_authentication_answer,
            ssh_write,
            ssh_resize,
            ssh_close,
            ssh_attach,
            ssh_check_connections,
            keyboard_layout,
            ssh_list_directory,
            remote_editor_set_open,
            ssh_open_remote_text_file,
            ssh_collect_remote_monitor,
            ssh_collect_monitoring_checks,
            monitoring_server_read,
            ssh_save_remote_text_file,
            ssh_save_remote_text_file_as,
            ssh_rename_remote,
            ssh_delete_remote,
            ssh_delete_many,
            local_files::local_download_folder,
            local_files::local_names_in_use,
            local_files::local_list_folder,
            local_files::local_create_folder,
            local_files::local_rename,
            ssh_move_many,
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
            ssh::run_command::ssh_run_command,
            ssh::run_command::ssh_cancel_command,
            telnet_connect,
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
            terminal_transfer::terminal_transfer,
            terminal_transfer::terminal_transfer_receive,
            terminal_transfer::terminal_transfer_send,
            terminal_transfer::terminal_transfer_cancel,
            terminal_transfer::terminal_transfer_open_folder,
            serial_reconnect,
            serial_break,
            ssh::mosh::mosh_connect,
            terminal_spawn,
            terminal_attach,
            terminal_list_shells,
            admin_shell::terminal_open_administrator,
            window::app_ask_before_quit,
            window::app_quit,
            window::window_toggle_full_screen,
            window::window_set_size_of_interface,
            terminal_list_wsl,
            terminal_write,
            terminal_resize,
            terminal_close
        ])
        .build(context())
        .expect("error while building MobaRust");
    desktop.run(move |app, event| match event {
        // A terminal in its own window closes alone; only the main window quits.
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
            event: WindowEvent::Moved(_) | WindowEvent::Resized(_),
            ..
        } if label == "main" => {
            if let Some(main) = app.get_webview_window("main") {
                app.state::<window::WindowPlace>().note(&main);
            }
        }
        RunEvent::ExitRequested { api, code, .. } if !exit_ready.load(Ordering::Acquire) => {
            api.prevent_exit();
            if begin_native_exit(app) {
                app.state::<window::WindowPlace>().save();
                let _ = app.emit("app://shutdown", "closing");
                let manager = app.state::<SshManager>().inner().clone();
                let transfers = app.state::<Transfers>().inner().clone();
                let local_cleanup = app.state::<TerminalManager>().shutdown();
                let logs = app.state::<SessionLogs>().inner().clone();
                let private_files = app.state::<PrivateFiles>().inner().clone();
                let app = app.clone();
                let exit_ready = Arc::clone(&exit_ready);
                tauri::async_runtime::spawn(async move {
                    finish_native_shutdown(manager, transfers, local_cleanup, logs, private_files)
                        .await;
                    exit_ready.store(true, Ordering::Release);
                    app.state::<updates::Updates>().install_waiting();
                    app.exit(code.unwrap_or(0));
                });
            }
        }
        RunEvent::Exit if !exit_ready.load(Ordering::Acquire) => {
            app.state::<window::WindowPlace>().save();
            // Cocoa termination ends the event loop directly, so finish cleanup here.
            let manager = app.state::<SshManager>().inner().clone();
            let transfers = app.state::<Transfers>().inner().clone();
            let local_cleanup = app.state::<TerminalManager>().shutdown();
            let logs = app.state::<SessionLogs>().inner().clone();
            let private_files = app.state::<PrivateFiles>().inner().clone();
            tauri::async_runtime::block_on(finish_native_shutdown(
                manager,
                transfers,
                local_cleanup,
                logs,
                private_files,
            ));
            app.state::<updates::Updates>().install_waiting();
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
    fn only_a_first_target_key_rejection_is_offered_for_pinning() {
        let target = || Some(("127.0.0.1".into(), 22633));
        let rejection = || SshError::HostKeyRejected {
            fingerprint: "SHA256:fixture".into(),
        };
        let first =
            SshConnectFailure::new(rejection().into(), Some("router".into()), target(), &[]);
        assert!(first.refused_credential.is_none());
        let refused = SshConnectFailure::new(
            SshError::AuthenticationRejected.into(),
            Some("router".into()),
            None,
            &[],
        );
        assert_eq!(refused.refused_credential.as_deref(), Some("router"));
        assert_eq!(first.observed_host_key.unwrap().port, 22633);
        assert!(
            SshConnectFailure::new(rejection().into(), None, None, &[])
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
                None,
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

        fs::remove_file(root.join("portable.flag")).expect("remove marker");
        fs::create_dir(root.join("portable-data")).expect("create data directory");
        assert_eq!(
            portable_data_dir_for(&executable),
            Some(root.join("portable-data"))
        );

        fs::remove_dir_all(root).expect("remove test directory");
    }

    #[test]
    fn a_data_folder_argument_must_be_usable() {
        let root = tempfile::tempdir().unwrap();
        let read = |args: &[&std::ffi::OsStr]| {
            super::data_dir_argument(args.iter().map(|argument| argument.to_os_string()))
        };
        let folder = root.path().join("new/data");
        assert_eq!(read(&["--open-group".as_ref(), "x".as_ref()]), Ok(None));
        assert_eq!(
            read(&["-p".as_ref(), folder.as_os_str()]),
            Ok(Some(folder.clone()))
        );
        assert!(folder.is_dir());
        fs::write(folder.join("file"), b"").unwrap();
        assert!(read(&["-p".as_ref(), folder.join("file").as_os_str()]).is_err());
        assert!(read(&["-p".as_ref()]).is_err());
        assert!(read(&["-p".as_ref(), "--open-group".as_ref()]).is_err());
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
