//! 1Password and KeePassXC through their own command-line tools.
//!
//! The rules are those for Bitwarden (ADR 0038): names and references go to the
//! interface, passwords stay in this process and never appear in arguments.

use std::sync::{Arc, Mutex, PoisonError};

use mobarust_vault::{CredentialId, SecretMaterial};
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use zeroize::Zeroizing;

use crate::bitwarden::text;
use crate::programs::{Tool, run_tool};

const ONE_PASSWORD: Tool = Tool {
    program: "op",
    name: "1Password",
};
const KEEPASSXC: Tool = Tool {
    program: "keepassxc-cli",
    name: "KeePassXC",
};
const ONE_PASSWORD_PREFIX: &str = "onepassword.";
const KEEPASSXC_PREFIX: &str = "keepassxc.";
const LOCKED: &str =
    "KeePassXC is locked. Unlock it in Tools → Credential vault, then connect again.";

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ManagedItem {
    credential_id: String,
    name: String,
    username: Option<String>,
    folder: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManagerStatus {
    installed: bool,
    unlocked: bool,
}

struct KeePassFile {
    path: String,
    key_file: Option<String>,
    password: Zeroizing<String>,
}

/// An open KeePassXC file. The master password lives only in memory, until
/// lock or exit. 1Password unlocks itself.
#[derive(Clone, Default)]
pub struct PasswordManagers {
    keepass: Arc<Mutex<Option<Arc<KeePassFile>>>>,
}

/// A password reference that belongs to one of the two programs.
pub enum Reference<'a> {
    OnePassword { vault: &'a str, item: &'a str },
    KeePassXc(&'a str),
}

pub fn reference(credential_id: &CredentialId) -> Option<Reference<'_>> {
    let id = credential_id.as_str();
    if let Some((vault, item)) = id
        .strip_prefix(ONE_PASSWORD_PREFIX)
        .and_then(|rest| rest.split_once('.'))
    {
        // Ids are letters and digits. Anything else could be read as an option.
        let is_id = |id: &str| id.len() == 26 && id.bytes().all(|b| b.is_ascii_alphanumeric());
        return (is_id(vault) && is_id(item)).then_some(Reference::OnePassword { vault, item });
    }
    id.strip_prefix(KEEPASSXC_PREFIX).map(Reference::KeePassXc)
}

impl PasswordManagers {
    pub fn status(&self, manager: &str) -> ManagerStatus {
        let is_keepass = manager == "keepassxc";
        ManagerStatus {
            installed: if is_keepass { KEEPASSXC } else { ONE_PASSWORD }.is_installed(),
            unlocked: !is_keepass || self.keepass().is_ok(),
        }
    }

    fn keepass(&self) -> Result<Arc<KeePassFile>, String> {
        self.keepass
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
            .ok_or_else(|| LOCKED.to_owned())
    }

    /// Opens a file and lists it, which also checks the password.
    pub async fn unlock(
        &self,
        path: String,
        key_file: Option<String>,
        password: Zeroizing<String>,
    ) -> Result<Vec<ManagedItem>, String> {
        let file = Arc::new(KeePassFile {
            path: absolute(&path)?,
            key_file: key_file.as_deref().map(absolute).transpose()?,
            password,
        });
        let items = file.items().await?;
        *self.keepass.lock().unwrap_or_else(PoisonError::into_inner) = Some(file);
        Ok(items)
    }

    pub fn lock(&self) {
        *self.keepass.lock().unwrap_or_else(PoisonError::into_inner) = None;
    }

    pub async fn items(&self, manager: &str) -> Result<Vec<ManagedItem>, String> {
        if manager == "keepassxc" {
            return self.keepass()?.items().await;
        }
        let arguments = ["item", "list", "--categories", "Login,Password,Server"];
        let output = run_tool(
            ONE_PASSWORD,
            &[&arguments[..], &["--format", "json"]].concat(),
            None,
        )
        .await?;
        one_password_items(&output)
    }

    pub async fn password(&self, reference: Reference<'_>) -> Result<SecretMaterial, String> {
        let output = match reference {
            Reference::OnePassword { vault, item } => {
                let source = format!("op://{vault}/{item}/password");
                run_tool(ONE_PASSWORD, &["read", &source], None).await?
            }
            Reference::KeePassXc(id) => {
                let file = self.keepass()?;
                let paths = file.paths().await?;
                let path = paths
                    .iter()
                    .find(|path| keepass_id(path) == id)
                    .ok_or("The KeePassXC entry of this session was moved, renamed or deleted.")?;
                // The dashes keep an entry from being read as an option.
                file.run(&["show", "-q", "-s", "-a", "Password"], &["--", path])
                    .await?
            }
        };
        let password = text(&output)?;
        if password.is_empty() {
            return Err("This entry has no password.".into());
        }
        Ok(SecretMaterial::from_zeroizing(password))
    }
}

impl KeePassFile {
    async fn run(&self, before: &[&str], after: &[&str]) -> Result<Zeroizing<Vec<u8>>, String> {
        let mut arguments = before.to_vec();
        if let Some(key_file) = &self.key_file {
            arguments.extend(["-k", key_file]);
        }
        let (dashes, rest) = match after.split_first() {
            Some((dashes, rest)) => (Some(*dashes), rest),
            None => (None, after),
        };
        arguments.extend(dashes);
        arguments.push(&self.path);
        arguments.extend(rest);
        let line = Zeroizing::new(format!("{}\n", self.password.as_str()));
        run_tool(KEEPASSXC, &arguments, Some(&line)).await
    }

    async fn paths(&self) -> Result<Vec<String>, String> {
        let output = self.run(&["ls", "-q", "-R", "-f"], &[]).await.map_err(|error| {
            // With -q the program does not say why.
            if error.ends_with("the command failed") {
                "KeePassXC did not open this file. Check the file, the key file and the password."
                    .into()
            } else {
                error
            }
        })?;
        Ok(entry_paths(&text(&output)?))
    }

    async fn items(&self) -> Result<Vec<ManagedItem>, String> {
        Ok(self
            .paths()
            .await?
            .iter()
            .map(|path| {
                let (folder, name) = path
                    .rsplit_once('/')
                    .map_or((None, path.as_str()), |(folder, name)| (Some(folder), name));
                ManagedItem {
                    credential_id: format!("{KEEPASSXC_PREFIX}{}", keepass_id(path)),
                    name: name.to_owned(),
                    username: None,
                    folder: folder.map(str::to_owned),
                }
            })
            .collect())
    }
}

/// Groups end with a slash. Deleted entries are in the recycle bin.
fn entry_paths(list: &str) -> Vec<String> {
    list.lines()
        .filter(|line| !line.is_empty() && !line.ends_with('/'))
        .filter(|line| !line.starts_with("Recycle Bin/"))
        .map(str::to_owned)
        .collect()
}

/// A short stable name for an entry. The tool does not show the real id.
fn keepass_id(path: &str) -> String {
    Uuid::new_v5(&Uuid::NAMESPACE_URL, path.as_bytes()).to_string()
}

fn absolute(path: &str) -> Result<String, String> {
    let path = crate::ssh::expand_user_path(path.trim());
    if !path.is_absolute() || !path.is_file() {
        return Err("Enter the full path of an existing file.".into());
    }
    path.into_os_string()
        .into_string()
        .map_err(|_| "This path has characters that cannot be used here.".into())
}

// Only these fields are read. The list holds no passwords.
#[derive(Deserialize)]
struct OnePasswordItem {
    id: String,
    title: String,
    vault: OnePasswordVault,
    additional_information: Option<String>,
}

#[derive(Deserialize)]
struct OnePasswordVault {
    id: String,
    name: Option<String>,
}

fn one_password_items(output: &[u8]) -> Result<Vec<ManagedItem>, String> {
    let mut items: Vec<_> = serde_json::from_slice::<Vec<OnePasswordItem>>(output)
        .map_err(|_| "1Password returned an answer MobaRust does not understand.".to_owned())?
        .into_iter()
        .map(|item| ManagedItem {
            credential_id: format!("{ONE_PASSWORD_PREFIX}{}.{}", item.vault.id, item.id),
            name: item.title,
            username: item
                .additional_information
                .filter(|name| !name.is_empty() && name != "—"),
            folder: item.vault.name,
        })
        .collect();
    items.sort_by_key(|item| (item.folder.clone(), item.name.to_lowercase()));
    Ok(items)
}

#[cfg(test)]
mod tests {
    use super::*;

    const VAULT: &str = "abcdefghijklmnopqrstuvwxyz";
    const ITEM: &str = "zyxwvutsrqponmlkjihgfedcba";

    #[test]
    fn references_never_look_like_options_or_other_paths() {
        let id = |value: &str| CredentialId::new(value).unwrap();
        assert!(matches!(
            reference(&id(&format!("onepassword.{VAULT}.{ITEM}"))),
            Some(Reference::OnePassword {
                vault: VAULT,
                item: ITEM
            })
        ));
        assert!(reference(&id(&format!("onepassword.{VAULT}.--account"))).is_none());
        assert!(reference(&id("onepassword.prod")).is_none());
        assert!(reference(&id("prod-password")).is_none());
    }

    #[test]
    fn lists_have_names_and_no_deleted_entries() {
        assert_eq!(
            entry_paths("top\nServers/\nServers/web one\nRecycle Bin/\nRecycle Bin/old\n"),
            ["top", "Servers/web one"]
        );
        let list = format!(
            r#"[{{"id":"{ITEM}","title":"web","vault":{{"id":"{VAULT}","name":"Work"}},"category":"LOGIN","additional_information":"ops"}}]"#
        );
        assert_eq!(
            one_password_items(list.as_bytes()).unwrap(),
            [ManagedItem {
                credential_id: format!("onepassword.{VAULT}.{ITEM}"),
                name: "web".into(),
                username: Some("ops".into()),
                folder: Some("Work".into()),
            }]
        );
        assert!(one_password_items(b"[ERROR] not signed in").is_err());
    }

    #[tokio::test]
    async fn a_locked_file_gives_no_password() {
        let managers = PasswordManagers::default();
        let error = managers.password(Reference::KeePassXc("x")).await;
        assert_eq!(error.err().as_deref(), Some(LOCKED));
        assert!(!managers.status("keepassxc").unlocked);
    }
}
