//! Bitwarden and Vaultwarden through the official `bw` command.
//!
//! The renderer receives item names and opaque references. Passwords stay in
//! this process and the `bw` child, and never appear in its arguments.

use std::{
    collections::HashMap,
    ffi::OsString,
    path::PathBuf,
    process::Stdio,
    sync::{Arc, Mutex},
    time::Duration,
};

use mobarust_vault::{CredentialId, SecretMaterial};
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use zeroize::Zeroizing;

const REFERENCE_PREFIX: &str = "bitwarden.";
const COMMAND_TIMEOUT: Duration = Duration::from_secs(60);
const LOGIN_ITEM: u8 = 1;
const PASSWORD_VARIABLE: &str = "MOBARUST_BW_PASSWORD";
pub const LOCKED: &str =
    "Bitwarden is locked. Unlock it in Tools → Credential vault, then connect again.";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BitwardenStatus {
    installed: bool,
    signed_in: bool,
    unlocked: bool,
    server: Option<String>,
    account: Option<String>,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BitwardenItem {
    credential_id: String,
    name: String,
    username: Option<String>,
    folder: Option<String>,
    shared: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CliStatus {
    server_url: Option<String>,
    user_email: Option<String>,
    status: String,
}

// The password in this output is deliberately not a field here.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CliItem {
    id: Uuid,
    #[serde(rename = "type")]
    kind: u8,
    name: String,
    folder_id: Option<String>,
    organization_id: Option<String>,
    login: Option<CliLogin>,
}

#[derive(Deserialize)]
struct CliLogin {
    username: Option<String>,
}

#[derive(Deserialize)]
struct CliFolder {
    // Empty for the built-in "No Folder" entry.
    id: Option<String>,
    name: String,
}

/// The key `bw unlock` returned. It lives only in memory, until lock or exit.
#[derive(Clone, Default)]
pub struct Bitwarden {
    session: Arc<Mutex<Option<Zeroizing<String>>>>,
}

/// The Bitwarden item a credential reference points to, if it is one.
pub fn item_id(credential_id: &CredentialId) -> Option<Uuid> {
    credential_id
        .as_str()
        .strip_prefix(REFERENCE_PREFIX)
        .and_then(|id| Uuid::try_parse(id).ok())
}

impl Bitwarden {
    fn session(&self) -> Result<Zeroizing<String>, String> {
        self.session
            .lock()
            .map_err(|_| "Bitwarden state is unavailable.".to_owned())?
            .clone()
            .ok_or_else(|| LOCKED.to_owned())
    }

    fn set_session(&self, session: Option<Zeroizing<String>>) -> Result<(), String> {
        *self
            .session
            .lock()
            .map_err(|_| "Bitwarden state is unavailable.".to_owned())? = session;
        Ok(())
    }

    /// Runs `bw` on the unlocked vault. Unlocking or locking it from another
    /// program ends this session, so forget the key when that happened.
    async fn run_unlocked(&self, arguments: &[&str]) -> Result<Zeroizing<Vec<u8>>, String> {
        let session = self.session()?;
        let result = run(arguments, Some(("BW_SESSION", &session))).await;
        if result.as_ref().is_err_and(|error| error == LOCKED) {
            self.set_session(None)?;
        }
        result
    }

    pub async fn status(&self) -> Result<BitwardenStatus, String> {
        if find_program().is_none() {
            return Ok(BitwardenStatus {
                installed: false,
                signed_in: false,
                unlocked: false,
                server: None,
                account: None,
            });
        }
        let status: CliStatus = parse(&run(&["status"], None).await?)?;
        let signed_in = status.status != "unauthenticated";
        if !signed_in {
            self.set_session(None)?;
        }
        Ok(BitwardenStatus {
            installed: true,
            signed_in,
            unlocked: signed_in && self.session().is_ok(),
            server: status.server_url,
            account: status.user_email,
        })
    }

    pub async fn unlock(&self, password: Zeroizing<String>) -> Result<BitwardenStatus, String> {
        if password.is_empty() {
            return Err("Enter your Bitwarden master password.".into());
        }
        let output = run(
            &["unlock", "--raw", "--passwordenv", PASSWORD_VARIABLE],
            Some((PASSWORD_VARIABLE, &password)),
        )
        .await
        .map_err(|error| {
            // Recent versions report a wrong password as a decryption failure.
            if error.contains("Cryptography") || error.contains("Invalid master password") {
                return "Bitwarden did not accept this master password.".to_owned();
            }
            error
        })?;
        let session = text(&output)?;
        if session.is_empty() {
            return Err("Bitwarden did not unlock.".into());
        }
        self.set_session(Some(session))?;
        self.status().await
    }

    pub async fn lock(&self) -> Result<BitwardenStatus, String> {
        self.set_session(None)?;
        run(&["lock"], None).await?;
        self.status().await
    }

    /// Fetches the latest vault, then lists its logins without their secrets.
    pub async fn items(&self) -> Result<Vec<BitwardenItem>, String> {
        self.run_unlocked(&["sync"]).await?;
        let items = self.run_unlocked(&["list", "items"]).await?;
        let folders = self.run_unlocked(&["list", "folders"]).await?;
        login_items(&items, &folders)
    }

    pub async fn password(&self, item: Uuid) -> Result<SecretMaterial, String> {
        let output = self
            .run_unlocked(&["get", "password", &item.to_string()])
            .await?;
        let password = text(&output)?;
        if password.is_empty() {
            return Err("This Bitwarden item has no password.".into());
        }
        Ok(SecretMaterial::from_zeroizing(password))
    }
}

fn login_items(items: &[u8], folders: &[u8]) -> Result<Vec<BitwardenItem>, String> {
    let folders: HashMap<String, String> = parse::<Vec<CliFolder>>(folders)?
        .into_iter()
        .filter_map(|folder| Some((folder.id.filter(|id| !id.is_empty())?, folder.name)))
        .collect();
    let mut items: Vec<_> = parse::<Vec<CliItem>>(items)?
        .into_iter()
        .filter(|item| item.kind == LOGIN_ITEM)
        .map(|item| BitwardenItem {
            credential_id: format!("{REFERENCE_PREFIX}{}", item.id),
            name: item.name,
            username: item.login.and_then(|login| login.username),
            folder: item.folder_id.and_then(|id| folders.get(&id).cloned()),
            shared: item.organization_id.is_some(),
        })
        .collect();
    items.sort_by_key(|item| {
        (
            item.folder.is_none(),
            item.folder.clone(),
            item.name.to_lowercase(),
        )
    });
    Ok(items)
}

/// Desktop launchers start applications with a short PATH, so the usual
/// install folders are searched too. npm installs of `bw` also need `node`.
fn search_path() -> OsString {
    let mut folders: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|path| std::env::split_paths(&path).collect())
        .unwrap_or_default();
    #[cfg(unix)]
    {
        folders.extend(["/opt/homebrew/bin", "/usr/local/bin", "/snap/bin"].map(PathBuf::from));
        if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
            folders.extend([".local/bin", "bin", ".npm-global/bin"].map(|end| home.join(end)));
        }
    }
    #[cfg(windows)]
    if let Some(data) = std::env::var_os("APPDATA").map(PathBuf::from) {
        folders.push(data.join("npm"));
    }
    // An empty or relative entry would run `bw` from whatever folder this is.
    folders.retain(|folder| folder.is_absolute());
    std::env::join_paths(folders).unwrap_or_default()
}

fn find_program() -> Option<PathBuf> {
    let names: &[&str] = if cfg!(windows) {
        &["bw.exe", "bw.cmd"]
    } else {
        &["bw"]
    };
    std::env::split_paths(&search_path())
        .flat_map(|folder| names.iter().map(move |name| folder.join(name)))
        .find(|program| program.is_file())
}

async fn run(
    arguments: &[&str],
    secret: Option<(&str, &str)>,
) -> Result<Zeroizing<Vec<u8>>, String> {
    let program = find_program().ok_or("The Bitwarden command-line tool (bw) is not installed.")?;
    let mut command = tokio::process::Command::new(program);
    command
        .args(arguments)
        .arg("--nointeraction")
        .env("PATH", search_path())
        .env_remove("BW_SESSION")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    if let Some((name, value)) = secret {
        command.env(name, value);
    }
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let output = tokio::time::timeout(COMMAND_TIMEOUT, command.output())
        .await
        .map_err(|_| "Bitwarden did not answer in time.".to_owned())?
        .map_err(|error| format!("Bitwarden could not be started: {error}"))?;
    let stdout = Zeroizing::new(output.stdout);
    if output.status.success() {
        return Ok(stdout);
    }
    Err(failure(&String::from_utf8_lossy(&output.stderr)))
}

/// One bounded line of what `bw` printed on its error stream.
fn failure(stderr: &str) -> String {
    let line = stderr
        .lines()
        .map(str::trim)
        .rfind(|line| !line.is_empty())
        .unwrap_or("the command failed");
    if line.contains("is locked") {
        return LOCKED.to_owned();
    }
    let line: String = line
        .chars()
        .filter(|character| !character.is_control())
        .take(200)
        .collect();
    format!("Bitwarden: {line}")
}

fn text(output: &[u8]) -> Result<Zeroizing<String>, String> {
    std::str::from_utf8(output)
        .map(|value| Zeroizing::new(value.trim_end_matches(['\r', '\n']).to_owned()))
        .map_err(|_| "Bitwarden returned text that is not UTF-8.".to_owned())
}

// The parser's own message could quote the output, which holds passwords.
fn parse<'a, T: Deserialize<'a>>(output: &'a [u8]) -> Result<T, String> {
    serde_json::from_slice(output)
        .map_err(|_| "Bitwarden returned an answer MobaRust does not understand.".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    const ITEM: &str = "3f0b8f0e-2b1c-4d8a-9c55-0123456789ab";
    const FOLDER: &str = "5a0b8f0e-2b1c-4d8a-9c55-0123456789ab";

    #[test]
    fn only_a_prefixed_uuid_is_a_bitwarden_reference() {
        let id = |value: &str| item_id(&CredentialId::new(value).unwrap());
        assert_eq!(id(&format!("bitwarden.{ITEM}")), Uuid::try_parse(ITEM).ok());
        assert_eq!(id("bitwarden.prod-password"), None);
        assert_eq!(id(ITEM), None);
    }

    #[test]
    fn items_keep_names_and_drop_passwords() {
        let items = format!(
            r#"[{{"id":"{ITEM}","type":1,"name":"web","folderId":"{FOLDER}","organizationId":"{FOLDER}","login":{{"username":"ops","password":"fixture-secret"}}}},
               {{"id":"{FOLDER}","type":2,"name":"a note"}}]"#
        );
        let folders =
            format!(r#"[{{"id":"{FOLDER}","name":"MobaRust"}},{{"id":"","name":"No Folder"}}]"#);
        let items = login_items(items.as_bytes(), folders.as_bytes()).unwrap();
        assert_eq!(
            items,
            [BitwardenItem {
                credential_id: format!("bitwarden.{ITEM}"),
                name: "web".into(),
                username: Some("ops".into()),
                folder: Some("MobaRust".into()),
                shared: true,
            }]
        );
        assert!(!serde_json::to_string(&items).unwrap().contains("secret"));
        assert!(
            !login_items(b"[fixture-secret", b"[]")
                .unwrap_err()
                .contains("secret")
        );
    }

    #[test]
    fn failures_are_one_bounded_line() {
        assert_eq!(failure("Vault is locked.\n"), LOCKED);
        assert_eq!(
            failure("noise\nInvalid master password.\n\n"),
            "Bitwarden: Invalid master password."
        );
        assert!(failure(&"x".repeat(900)).len() < 220);
    }

    #[tokio::test]
    async fn a_locked_vault_gives_no_password() {
        let error = Bitwarden::default()
            .password(Uuid::nil())
            .await
            .unwrap_err();
        assert_eq!(error, LOCKED);
    }
}
