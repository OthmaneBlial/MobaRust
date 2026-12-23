//! SSH keys of this computer, for the user to look at and manage (ADR 0049).

use std::path::PathBuf;
use std::sync::Mutex;

use mobarust_ssh::{CertificateInfo, KeyFacts, KeyFile, KnownHostsPage, NewKeyKind};
use mobarust_store::SessionStore;
use serde::{Deserialize, Serialize};
use tauri::State;
use zeroize::Zeroizing;

use crate::ssh::{SshManager, expand_user_path};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyFolder {
    folder: PathBuf,
    keys: Vec<KeyFile>,
}

// Not `Debug`: the passphrase must not reach a log.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NewKeyRequest {
    name: String,
    kind: NewKeyKind,
    comment: String,
    passphrase: Zeroizing<String>,
}

fn folder() -> Result<PathBuf, String> {
    let folder = expand_user_path("~/.ssh");
    folder
        .is_absolute()
        .then_some(folder)
        .ok_or_else(|| "The home folder is unknown.".into())
}

/// The certificate next to a private key. The key itself is not opened.
#[tauri::command(async)]
pub fn ssh_certificate_info(path: String) -> Option<CertificateInfo> {
    let path = expand_user_path(path.trim());
    path.is_absolute()
        .then(|| mobarust_ssh::certificate_info(&path))
        .flatten()
}

#[tauri::command(async)]
pub fn ssh_keys_list() -> Result<KeyFolder, String> {
    let folder = folder()?;
    let keys = mobarust_ssh::list_key_files(&folder).map_err(|error| error.to_string())?;
    Ok(KeyFolder { folder, keys })
}

#[tauri::command(async)]
pub fn ssh_key_create(payload: NewKeyRequest) -> Result<KeyFile, String> {
    mobarust_ssh::create_key_file(
        &folder()?,
        payload.name.trim(),
        payload.kind,
        &payload.comment,
        &payload.passphrase,
    )
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn ssh_agent_keys() -> Result<Vec<KeyFacts>, String> {
    mobarust_ssh::list_agent_keys()
        .await
        .map_err(|error| error.to_string())
}

/// Adds a public key on a server that is already connected, so its host key is
/// known and the user is signed in. Returns whether the key was new there.
#[tauri::command]
pub async fn ssh_key_install(
    manager: State<'_, SshManager>,
    terminal_id: String,
    public_key: String,
) -> Result<bool, String> {
    manager
        .install_key(&terminal_id, public_key)
        .await
        .map_err(|error| error.to_string())
}

/// More hosts than this are not readable as a list; the search narrows it.
const KNOWN_HOSTS_SHOWN: usize = 300;

/// The user's own file, and every file that a saved session checks.
#[tauri::command(async)]
pub fn known_hosts_files(store: State<'_, Mutex<SessionStore>>) -> Result<Vec<PathBuf>, String> {
    let store = store.lock().map_err(|_| "session store lock poisoned")?;
    let mut files = vec![folder()?.join("known_hosts")];
    for session in store.list() {
        let jumps = session
            .jump_host_profiles
            .iter()
            .map(|jump| &jump.known_hosts_path);
        for path in jumps.chain([&session.known_hosts_path]).flatten() {
            let path = expand_user_path(path);
            if path.is_absolute() && !files.contains(&path) {
                files.push(path);
            }
        }
    }
    Ok(files)
}

/// Only files from `known_hosts_files` may be read or changed.
fn allowed(store: State<'_, Mutex<SessionStore>>, path: PathBuf) -> Result<PathBuf, String> {
    if known_hosts_files(store)?.contains(&path) {
        Ok(path)
    } else {
        Err("No session uses this known hosts file.".into())
    }
}

#[tauri::command(async)]
pub fn known_hosts_list(
    store: State<'_, Mutex<SessionStore>>,
    path: PathBuf,
    search: String,
) -> Result<KnownHostsPage, String> {
    mobarust_ssh::list_known_hosts(&allowed(store, path)?, &search, KNOWN_HOSTS_SHOWN)
        .map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn known_hosts_remove(
    store: State<'_, Mutex<SessionStore>>,
    path: PathBuf,
    revision: String,
    lines: Vec<usize>,
) -> Result<(), String> {
    mobarust_ssh::remove_known_hosts(&allowed(store, path)?, &revision, &lines)
        .map_err(|error| error.to_string())
}
