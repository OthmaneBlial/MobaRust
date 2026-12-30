//! Versioned, secret-free persistence for saved session definitions.
//!
//! This crate deliberately stores only [`mobarust_core::SessionRecord`] data.
//! Credential references are safe identifiers; credential material belongs to
//! `mobarust-vault` and never enters this file.

use std::collections::{BTreeMap, HashSet};
use std::fmt;
use std::fs::{self, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use mobarust_core::{
    AppSettings, AuditEvent, AuditEventKind, AuthMethod, ForwardKind, MAX_FORWARDS,
    MAX_SERVER_ALIVE_INTERVAL_SECONDS, MAX_SSH_JUMP_HOSTS, MacroRecord, PortForward, Protocol,
    Proxy, SessionId, SessionOptions, SessionRecord, SnippetRecord, SshOptions,
    split_simple_command,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use thiserror::Error;
use uuid::Uuid;

mod import;
mod mobaxterm;
pub use import::{ImportFile, read_import_path};
pub use mobaxterm::{
    ImportAction, ImportDecision, MobaXtermCandidate, MobaXtermPreview, decode_mobaxterm_bytes,
    parse_mobaxterm_sessions, use_agent_for_missing_keys,
};

const CURRENT_SCHEMA_VERSION: u32 = 1;
const CURRENT_AUDIT_SCHEMA_VERSION: u32 = 1;
pub const MAX_AUDIT_EVENTS: usize = 1_000;
const MAX_OPENSSH_CONFIG_BYTES: usize = 1024 * 1024;
const MAX_LOCAL_STORE_FILE_BYTES: usize = 64 * 1024 * 1024;
const MAX_IMPORT_JSON_BYTES: usize = MAX_LOCAL_STORE_FILE_BYTES;

#[derive(Error)]
pub enum StoreError {
    #[error("could not read session store")]
    Read {
        path: PathBuf,
        #[source]
        source: io::Error,
    },
    #[error("session store contains invalid data")]
    Decode {
        path: PathBuf,
        #[source]
        source: serde_json::Error,
    },
    #[error("session import exceeds the 64 MiB limit")]
    SessionImportTooLarge,
    #[error("session store uses an unsupported schema version {version}")]
    UnsupportedSchema { path: PathBuf, version: u32 },
    #[error("saved sessions are unavailable. See the session sidebar for recovery options")]
    SessionCatalogUnavailable,
    #[error("the saved session file has changed. Retry loading saved sessions before restoring")]
    SessionRecoveryConflict,
    #[error(
        "another copy of MobaRust is writing saved sessions. Try again once that write finishes"
    )]
    SessionCatalogBusy,
    #[error(
        "the session file changed since it was opened. Reopen MobaRust before editing saved sessions"
    )]
    SessionCatalogChanged,
    #[error(
        "This profile changed while it was open. Copy any edits you want to keep, then reopen the profile."
    )]
    SavedSessionChanged,
    #[error(
        "This profile was deleted while it was open. Copy any edits you want to keep before closing."
    )]
    SavedSessionDeleted,
    #[error("the export has duplicate session IDs")]
    SessionRecoveryDuplicateId,
    #[error("the session catalog exceeds the 64 MiB limit")]
    SessionCatalogTooLarge,
    #[error(
        "could not back up the original session file. Check available disk space and write permissions"
    )]
    SessionRecoveryBackup {
        #[source]
        source: io::Error,
    },
    #[error("saved session is invalid: {0}")]
    InvalidSession(#[from] mobarust_core::SessionValidationError),
    #[error("could not serialize session store")]
    Encode(#[source] serde_json::Error),
    #[error("could not write session store")]
    Write {
        path: PathBuf,
        #[source]
        source: io::Error,
    },
    #[error("could not read import file")]
    ImportRead {
        path: PathBuf,
        #[source]
        source: io::Error,
    },
    #[error("import file is too large (maximum 1 MiB)")]
    ImportTooLarge(PathBuf),
    #[error("import path is not a regular file")]
    ImportPathUnsafe(PathBuf),
    #[error("settings file contains invalid data")]
    SettingsDecode {
        path: PathBuf,
        #[source]
        source: serde_json::Error,
    },
    #[error("settings import exceeds the 64 MiB limit")]
    SettingsImportTooLarge,
    #[error("settings file uses an unsupported schema version {version}")]
    SettingsUnsupportedSchema { path: PathBuf, version: u32 },
    #[error("settings are invalid: {0}")]
    InvalidSettings(#[from] mobarust_core::SettingsValidationError),
    #[error("could not serialize settings")]
    SettingsEncode(#[source] serde_json::Error),
    #[error("could not write settings file")]
    SettingsWrite {
        path: PathBuf,
        #[source]
        source: io::Error,
    },
    #[error("snippet is invalid: {0}")]
    InvalidSnippet(#[from] mobarust_core::SnippetValidationError),
    #[error("snippet file contains invalid data")]
    SnippetDecode {
        path: PathBuf,
        #[source]
        source: serde_json::Error,
    },
    #[error("snippet file uses an unsupported schema version {version}")]
    SnippetUnsupportedSchema { path: PathBuf, version: u32 },
    #[error("could not serialize snippets")]
    SnippetEncode(#[source] serde_json::Error),
    #[error("could not write snippet file")]
    SnippetWrite {
        path: PathBuf,
        #[source]
        source: io::Error,
    },
    #[error("macro is invalid: {0}")]
    InvalidMacro(#[from] mobarust_core::MacroValidationError),
    #[error("macro file contains invalid data")]
    MacroDecode {
        path: PathBuf,
        #[source]
        source: serde_json::Error,
    },
    #[error("macro file uses an unsupported schema version {version}")]
    MacroUnsupportedSchema { path: PathBuf, version: u32 },
    #[error("could not serialize macros")]
    MacroEncode(#[source] serde_json::Error),
    #[error("could not write macro file")]
    MacroWrite {
        path: PathBuf,
        #[source]
        source: io::Error,
    },
    #[error("could not read audit file")]
    AuditRead {
        path: PathBuf,
        #[source]
        source: io::Error,
    },
    #[error("audit file contains invalid data")]
    AuditDecode {
        path: PathBuf,
        #[source]
        source: serde_json::Error,
    },
    #[error("audit file uses an unsupported schema version {version}")]
    AuditUnsupportedSchema { path: PathBuf, version: u32 },
    #[error("audit history cannot contain more than {MAX_AUDIT_EVENTS} events")]
    AuditTooLarge,
    #[error("could not serialize audit file")]
    AuditEncode(#[source] serde_json::Error),
    #[error("could not write audit file")]
    AuditWrite {
        path: PathBuf,
        #[source]
        source: io::Error,
    },
}

impl fmt::Debug for StoreError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        // Keep `?error` logging as safe as the user-facing Display text. The
        // structured source chain remains available through Error::source for
        // an explicitly controlled internal diagnostic path.
        write!(formatter, "StoreError({self})")
    }
}

impl StoreError {
    pub fn allows_session_restore(&self) -> bool {
        matches!(self, Self::Decode { .. } | Self::InvalidSession(_))
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct StoreFile {
    schema_version: u32,
    sessions: Vec<SessionRecord>,
}

#[derive(Deserialize)]
struct StoreVersion {
    schema_version: u32,
}

const CURRENT_SETTINGS_SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct SettingsFile {
    schema_version: u32,
    #[serde(default)]
    settings: AppSettings,
}

const CURRENT_SNIPPET_SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct SnippetFile {
    schema_version: u32,
    snippets: Vec<SnippetRecord>,
}

const CURRENT_MACRO_SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct MacroFile {
    schema_version: u32,
    macros: Vec<MacroRecord>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct AuditFile {
    schema_version: u32,
    events: Vec<AuditEvent>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenSshImportReport {
    pub source: String,
    pub imported: Vec<SessionRecord>,
    pub skipped_hosts: Vec<String>,
    pub unsupported_directives: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionImportReport {
    pub imported_count: usize,
    pub skipped: Vec<String>,
}

#[derive(Debug, Default)]
struct OpenSshHostBlock {
    patterns: Vec<String>,
    options: Vec<(String, String)>,
}

/// A serialized session catalog protected by an in-process mutex in the
/// desktop layer. The store itself remains synchronous so each mutation has a
/// clear durable completion point before its command returns.
#[derive(Debug)]
pub struct SessionStore {
    path: PathBuf,
    sessions: Vec<SessionRecord>,
    unavailable: Option<StoreError>,
    revision: Option<[u8; 32]>,
}

/// Versioned, non-secret application preferences stored separately from the
/// session catalog. This separation makes it impossible for a settings export
/// to accidentally become a credential export.
#[derive(Debug)]
pub struct SettingsStore {
    path: PathBuf,
    settings: AppSettings,
}

/// A versioned, secret-free command snippet catalog. Snippets are data only;
/// the desktop never executes a saved command without an explicit operator
/// action in the terminal.
#[derive(Debug)]
pub struct SnippetStore {
    path: PathBuf,
    snippets: Vec<SnippetRecord>,
}

/// A versioned, secret-free macro catalog. Macro actions are typed data and
/// never execute as part of loading or saving; the desktop must request an
/// explicit, visible run.
#[derive(Debug)]
pub struct MacroStore {
    path: PathBuf,
    macros: Vec<MacroRecord>,
}

/// A bounded, secret-free local audit history. This store is intentionally
/// separate from saved sessions and credential storage. It is not exported
/// with session definitions and never stores terminal input or file paths.
#[derive(Debug)]
pub struct AuditStore {
    path: PathBuf,
    events: Vec<AuditEvent>,
}

impl AuditStore {
    pub fn open(path: impl Into<PathBuf>) -> Result<Self, StoreError> {
        let path = path.into();
        let exists = local_store_path_exists(&path).map_err(|source| StoreError::AuditRead {
            path: path.clone(),
            source,
        })?;
        let events = if exists {
            let bytes = read_local_store_file(&path).map_err(|source| StoreError::AuditRead {
                path: path.clone(),
                source,
            })?;
            let file: AuditFile =
                serde_json::from_slice(&bytes).map_err(|source| StoreError::AuditDecode {
                    path: path.clone(),
                    source,
                })?;
            if file.schema_version != CURRENT_AUDIT_SCHEMA_VERSION {
                return Err(StoreError::AuditUnsupportedSchema {
                    path,
                    version: file.schema_version,
                });
            }
            if file.events.len() > MAX_AUDIT_EVENTS {
                return Err(StoreError::AuditTooLarge);
            }
            file.events
        } else {
            Vec::new()
        };

        Ok(Self { path, events })
    }

    pub fn list(&self) -> &[AuditEvent] {
        &self.events
    }

    pub fn append(
        &mut self,
        kind: AuditEventKind,
        session_id: Option<SessionId>,
        protocol: Option<Protocol>,
    ) -> Result<AuditEvent, StoreError> {
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        self.append_at(kind, session_id, protocol, timestamp)
    }

    pub fn append_at(
        &mut self,
        kind: AuditEventKind,
        session_id: Option<SessionId>,
        protocol: Option<Protocol>,
        timestamp: u64,
    ) -> Result<AuditEvent, StoreError> {
        let event = AuditEvent::new(kind, session_id, protocol, timestamp);
        let previous = self.events.clone();
        self.events.push(event.clone());
        if self.events.len() > MAX_AUDIT_EVENTS {
            let overflow = self.events.len() - MAX_AUDIT_EVENTS;
            self.events.drain(..overflow);
        }
        if let Err(error) = self.persist() {
            self.events = previous;
            return Err(error);
        }
        Ok(event)
    }

    pub fn clear(&mut self) -> Result<(), StoreError> {
        let previous = self.events.clone();
        self.events.clear();
        if let Err(error) = self.persist() {
            self.events = previous;
            return Err(error);
        }
        Ok(())
    }

    fn persist(&self) -> Result<(), StoreError> {
        let parent = self.path.parent().unwrap_or_else(|| Path::new("."));
        fs::create_dir_all(parent).map_err(|source| StoreError::AuditWrite {
            path: parent.to_path_buf(),
            source,
        })?;
        let bytes = serde_json::to_vec_pretty(&AuditFile {
            schema_version: CURRENT_AUDIT_SCHEMA_VERSION,
            events: self.events.clone(),
        })
        .map_err(StoreError::AuditEncode)?;
        let file_name = self
            .path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("audit.json");
        let temporary_path = parent.join(format!(".{file_name}.{}.tmp", Uuid::new_v4()));
        let mut temporary = private_temp_options()
            .open(&temporary_path)
            .map_err(|source| StoreError::AuditWrite {
                path: temporary_path.clone(),
                source,
            })?;
        let write_result = (|| -> io::Result<()> {
            temporary.write_all(&bytes)?;
            temporary.sync_all()?;
            drop(temporary);
            replace_file(&temporary_path, &self.path)
        })();
        if let Err(source) = write_result {
            let _ = fs::remove_file(&temporary_path);
            return Err(StoreError::AuditWrite {
                path: self.path.clone(),
                source,
            });
        }
        Ok(())
    }
}

impl MacroStore {
    pub fn open(path: impl Into<PathBuf>) -> Result<Self, StoreError> {
        let path = path.into();
        let exists = local_store_path_exists(&path).map_err(|source| StoreError::MacroWrite {
            path: path.clone(),
            source,
        })?;
        let macros = if exists {
            let bytes = read_local_store_file(&path).map_err(|source| StoreError::MacroWrite {
                path: path.clone(),
                source,
            })?;
            let file: MacroFile =
                serde_json::from_slice(&bytes).map_err(|source| StoreError::MacroDecode {
                    path: path.clone(),
                    source,
                })?;
            if file.schema_version != CURRENT_MACRO_SCHEMA_VERSION {
                return Err(StoreError::MacroUnsupportedSchema {
                    path,
                    version: file.schema_version,
                });
            }
            for record in &file.macros {
                record.validate()?;
            }
            file.macros
        } else {
            Vec::new()
        };
        Ok(Self { path, macros })
    }

    pub fn list(&self) -> &[MacroRecord] {
        &self.macros
    }

    pub fn save(&mut self, record: MacroRecord) -> Result<MacroRecord, StoreError> {
        record.validate()?;
        let previous = self.macros.clone();
        if let Some(existing) = self.macros.iter_mut().find(|item| item.id == record.id) {
            *existing = record.clone();
        } else {
            self.macros.push(record.clone());
        }
        if let Err(error) = self.persist() {
            self.macros = previous;
            return Err(error);
        }
        Ok(record)
    }

    pub fn delete(&mut self, id: Uuid) -> Result<bool, StoreError> {
        let previous = self.macros.clone();
        let original_len = self.macros.len();
        self.macros.retain(|record| record.id != id);
        if self.macros.len() == original_len {
            return Ok(false);
        }
        if let Err(error) = self.persist() {
            self.macros = previous;
            return Err(error);
        }
        Ok(true)
    }

    fn persist(&self) -> Result<(), StoreError> {
        let parent = self.path.parent().unwrap_or_else(|| Path::new("."));
        fs::create_dir_all(parent).map_err(|source| StoreError::MacroWrite {
            path: parent.to_path_buf(),
            source,
        })?;
        let bytes = serde_json::to_vec_pretty(&MacroFile {
            schema_version: CURRENT_MACRO_SCHEMA_VERSION,
            macros: self.macros.clone(),
        })
        .map_err(StoreError::MacroEncode)?;
        let file_name = self
            .path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("macros.json");
        let temporary_path = parent.join(format!(".{file_name}.{}.tmp", Uuid::new_v4()));
        let mut temporary = private_temp_options()
            .open(&temporary_path)
            .map_err(|source| StoreError::MacroWrite {
                path: temporary_path.clone(),
                source,
            })?;
        let write_result = (|| -> io::Result<()> {
            temporary.write_all(&bytes)?;
            temporary.sync_all()?;
            drop(temporary);
            replace_file(&temporary_path, &self.path)
        })();
        if let Err(source) = write_result {
            let _ = fs::remove_file(&temporary_path);
            return Err(StoreError::MacroWrite {
                path: self.path.clone(),
                source,
            });
        }
        Ok(())
    }
}

impl SnippetStore {
    pub fn open(path: impl Into<PathBuf>) -> Result<Self, StoreError> {
        let path = path.into();
        let exists = local_store_path_exists(&path).map_err(|source| StoreError::SnippetWrite {
            path: path.clone(),
            source,
        })?;
        let snippets = if exists {
            let bytes =
                read_local_store_file(&path).map_err(|source| StoreError::SnippetWrite {
                    path: path.clone(),
                    source,
                })?;
            let file: SnippetFile =
                serde_json::from_slice(&bytes).map_err(|source| StoreError::SnippetDecode {
                    path: path.clone(),
                    source,
                })?;
            if file.schema_version != CURRENT_SNIPPET_SCHEMA_VERSION {
                return Err(StoreError::SnippetUnsupportedSchema {
                    path,
                    version: file.schema_version,
                });
            }
            for snippet in &file.snippets {
                snippet.validate()?;
            }
            file.snippets
        } else {
            Vec::new()
        };
        Ok(Self { path, snippets })
    }

    pub fn list(&self) -> &[SnippetRecord] {
        &self.snippets
    }

    pub fn save(&mut self, snippet: SnippetRecord) -> Result<SnippetRecord, StoreError> {
        snippet.validate()?;
        let previous = self.snippets.clone();
        if let Some(existing) = self.snippets.iter_mut().find(|item| item.id == snippet.id) {
            *existing = snippet.clone();
        } else {
            self.snippets.push(snippet.clone());
        }
        if let Err(error) = self.persist() {
            self.snippets = previous;
            return Err(error);
        }
        Ok(snippet)
    }

    pub fn delete(&mut self, id: Uuid) -> Result<bool, StoreError> {
        let previous = self.snippets.clone();
        let original_len = self.snippets.len();
        self.snippets.retain(|snippet| snippet.id != id);
        if self.snippets.len() == original_len {
            return Ok(false);
        }
        if let Err(error) = self.persist() {
            self.snippets = previous;
            return Err(error);
        }
        Ok(true)
    }

    fn persist(&self) -> Result<(), StoreError> {
        let parent = self.path.parent().unwrap_or_else(|| Path::new("."));
        fs::create_dir_all(parent).map_err(|source| StoreError::SnippetWrite {
            path: parent.to_path_buf(),
            source,
        })?;
        let bytes = serde_json::to_vec_pretty(&SnippetFile {
            schema_version: CURRENT_SNIPPET_SCHEMA_VERSION,
            snippets: self.snippets.clone(),
        })
        .map_err(StoreError::SnippetEncode)?;
        let file_name = self
            .path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("snippets.json");
        let temporary_path = parent.join(format!(".{file_name}.{}.tmp", Uuid::new_v4()));
        let mut temporary = private_temp_options()
            .open(&temporary_path)
            .map_err(|source| StoreError::SnippetWrite {
                path: temporary_path.clone(),
                source,
            })?;
        let write_result = (|| -> io::Result<()> {
            temporary.write_all(&bytes)?;
            temporary.sync_all()?;
            drop(temporary);
            replace_file(&temporary_path, &self.path)
        })();
        if let Err(source) = write_result {
            let _ = fs::remove_file(&temporary_path);
            return Err(StoreError::SnippetWrite {
                path: self.path.clone(),
                source,
            });
        }
        Ok(())
    }
}

impl SettingsStore {
    pub fn open(path: impl Into<PathBuf>) -> Result<Self, StoreError> {
        let path = path.into();
        let exists =
            local_store_path_exists(&path).map_err(|source| StoreError::SettingsWrite {
                path: path.clone(),
                source,
            })?;
        let settings = if exists {
            let bytes =
                read_local_store_file(&path).map_err(|source| StoreError::SettingsWrite {
                    path: path.clone(),
                    source,
                })?;
            let mut file: SettingsFile =
                serde_json::from_slice(&bytes).map_err(|source| StoreError::SettingsDecode {
                    path: path.clone(),
                    source,
                })?;
            if file.schema_version != CURRENT_SETTINGS_SCHEMA_VERSION {
                return Err(StoreError::SettingsUnsupportedSchema {
                    path,
                    version: file.schema_version,
                });
            }
            file.settings.keyboard.make_room_for_search_sessions();
            file.settings.validate()?;
            file.settings
        } else {
            AppSettings::default()
        };

        Ok(Self { path, settings })
    }

    pub fn get(&self) -> &AppSettings {
        &self.settings
    }

    pub fn save(&mut self, settings: AppSettings) -> Result<AppSettings, StoreError> {
        settings.validate()?;
        let previous = self.settings.clone();
        self.settings = settings.clone();
        if let Err(error) = self.persist() {
            self.settings = previous;
            return Err(error);
        }
        Ok(settings)
    }

    pub fn reset(&mut self) -> Result<AppSettings, StoreError> {
        // These lists are the user's own work, not preferences.
        let own = self.settings.clone();
        self.save(AppSettings {
            color_schemes: own.color_schemes,
            monitoring_servers: own.monitoring_servers,
            saved_logins: own.saved_logins,
            folder_marks: own.folder_marks,
            workspaces: own.workspaces,
            tunnels: own.tunnels,
            agents: own.agents,
            ..AppSettings::default()
        })
    }

    /// Serializes only validated, non-secret preferences. Credentials and
    /// session definitions live in separate stores and cannot enter this
    /// export by construction.
    pub fn export_json(&self) -> Result<String, StoreError> {
        serde_json::to_string_pretty(&SettingsFile {
            schema_version: CURRENT_SETTINGS_SCHEMA_VERSION,
            settings: AppSettings {
                // The ids belong to the tools of this computer.
                agents: Default::default(),
                ..self.settings.clone()
            },
        })
        .map_err(StoreError::SettingsEncode)
    }

    /// Replaces preferences only after the complete payload has decoded,
    /// passed schema validation, and been durably persisted. A failed write
    /// restores the in-memory settings so callers never observe a half-import.
    pub fn import_json(&mut self, json: &str) -> Result<AppSettings, StoreError> {
        if json.len() > MAX_IMPORT_JSON_BYTES {
            return Err(StoreError::SettingsImportTooLarge);
        }
        let path = PathBuf::from("<settings-import>");
        let file: SettingsFile =
            serde_json::from_str(json).map_err(|error| StoreError::SettingsDecode {
                path: path.clone(),
                source: error,
            })?;
        if file.schema_version != CURRENT_SETTINGS_SCHEMA_VERSION {
            return Err(StoreError::SettingsUnsupportedSchema {
                path,
                version: file.schema_version,
            });
        }
        let mut settings = file.settings;
        settings.keyboard.make_room_for_search_sessions();
        // A file from somewhere else must not let a program in.
        settings.agents = self.settings.agents.clone();
        // The color schemes the user already has are not replaced.
        let imported: HashSet<_> = settings.color_schemes.iter().map(|s| s.id).collect();
        let kept = self.settings.color_schemes.iter().cloned();
        settings
            .color_schemes
            .extend(kept.filter(|scheme| !imported.contains(&scheme.id)));
        settings.validate()?;
        let previous = std::mem::replace(&mut self.settings, settings);
        if let Err(error) = self.persist() {
            self.settings = previous;
            return Err(error);
        }
        Ok(self.settings.clone())
    }

    fn persist(&self) -> Result<(), StoreError> {
        let parent = self.path.parent().unwrap_or_else(|| Path::new("."));
        fs::create_dir_all(parent).map_err(|source| StoreError::SettingsWrite {
            path: parent.to_path_buf(),
            source,
        })?;
        let bytes = serde_json::to_vec_pretty(&SettingsFile {
            schema_version: CURRENT_SETTINGS_SCHEMA_VERSION,
            settings: self.settings.clone(),
        })
        .map_err(StoreError::SettingsEncode)?;
        let file_name = self
            .path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("settings.json");
        let temporary_path = parent.join(format!(".{file_name}.{}.tmp", Uuid::new_v4()));
        let mut temporary = private_temp_options()
            .open(&temporary_path)
            .map_err(|source| StoreError::SettingsWrite {
                path: temporary_path.clone(),
                source,
            })?;
        let write_result = (|| -> io::Result<()> {
            temporary.write_all(&bytes)?;
            temporary.sync_all()?;
            drop(temporary);
            replace_file(&temporary_path, &self.path)
        })();
        if let Err(source) = write_result {
            let _ = fs::remove_file(&temporary_path);
            return Err(StoreError::SettingsWrite {
                path: self.path.clone(),
                source,
            });
        }
        Ok(())
    }
}

impl SessionStore {
    pub fn open(path: impl Into<PathBuf>) -> Result<Self, StoreError> {
        let path = path.into();
        let bytes = read_session_catalog_if_present(&path)?;
        let sessions = bytes
            .as_deref()
            .map(|bytes| read_session_catalog(bytes, &path))
            .transpose()?
            .unwrap_or_default();

        Ok(Self {
            path,
            sessions,
            unavailable: None,
            revision: bytes.as_deref().map(session_catalog_revision),
        })
    }

    /// Keep the desktop usable when its catalog cannot be loaded.
    pub fn open_for_desktop(path: impl Into<PathBuf>) -> Self {
        let path = path.into();
        match Self::open(path.clone()) {
            Ok(store) => store,
            Err(error) => Self {
                path,
                sessions: Vec::new(),
                unavailable: Some(error),
                revision: None,
            },
        }
    }

    pub fn load_error(&self) -> Option<&StoreError> {
        self.unavailable.as_ref()
    }

    pub fn retry_load(&mut self) {
        if self.unavailable.is_none() {
            return;
        }
        let load = |bytes: Vec<u8>| {
            Ok((
                read_session_catalog(&bytes, &self.path)?,
                session_catalog_revision(&bytes),
            ))
        };
        match read_session_catalog_bytes(&self.path).and_then(load) {
            Ok((sessions, revision)) => {
                self.sessions = sessions;
                self.unavailable = None;
                self.revision = Some(revision);
            }
            Err(error) => self.unavailable = Some(error),
        }
    }

    fn check_available(&self) -> Result<(), StoreError> {
        if self.unavailable.is_some() {
            return Err(StoreError::SessionCatalogUnavailable);
        }
        Ok(())
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn list(&self) -> &[SessionRecord] {
        &self.sessions
    }

    pub fn save(&mut self, session: SessionRecord) -> Result<SessionRecord, StoreError> {
        self.check_available()?;
        session.validate()?;
        let previous = self.sessions.clone();
        if let Some(existing) = self.sessions.iter_mut().find(|item| item.id == session.id) {
            *existing = session.clone();
        } else {
            self.sessions.push(session.clone());
        }
        if let Err(error) = self.persist() {
            self.sessions = previous;
            return Err(error);
        }
        Ok(session)
    }

    pub fn save_edit(
        &mut self,
        mut original: SessionRecord,
        mut edited: SessionRecord,
    ) -> Result<SessionRecord, StoreError> {
        self.check_available()?;
        if original.id != edited.id {
            return Err(StoreError::SavedSessionChanged);
        }
        let current = self
            .sessions
            .iter()
            .find(|session| session.id == original.id)
            .ok_or(StoreError::SavedSessionDeleted)?;
        original.last_used_at = current.last_used_at;
        if &original != current {
            return Err(StoreError::SavedSessionChanged);
        }
        edited.last_used_at = current.last_used_at;
        self.save(edited)
    }

    pub fn delete(&mut self, id: SessionId) -> Result<bool, StoreError> {
        self.check_available()?;
        let previous = self.sessions.clone();
        let original_len = self.sessions.len();
        self.sessions.retain(|session| session.id != id);
        let deleted = self.sessions.len() != original_len;
        if deleted && let Err(error) = self.persist() {
            self.sessions = previous;
            return Err(error);
        }
        Ok(deleted)
    }

    pub fn set_favorite(&mut self, id: SessionId, favorite: bool) -> Result<bool, StoreError> {
        self.check_available()?;
        let previous = self.sessions.clone();
        let Some(session) = self.sessions.iter_mut().find(|session| session.id == id) else {
            return Ok(false);
        };
        session.favorite = favorite;
        if let Err(error) = self.persist() {
            self.sessions = previous;
            return Err(error);
        }
        Ok(true)
    }

    pub fn touch(&mut self, id: SessionId) -> Result<bool, StoreError> {
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        self.touch_at(id, timestamp)
    }

    pub fn touch_at(&mut self, id: SessionId, timestamp: u64) -> Result<bool, StoreError> {
        self.check_available()?;
        let previous = self.sessions.clone();
        let Some(session) = self.sessions.iter_mut().find(|session| session.id == id) else {
            return Ok(false);
        };
        session.last_used_at = Some(timestamp);
        if let Err(error) = self.persist() {
            self.sessions = previous;
            return Err(error);
        }
        Ok(true)
    }

    /// Serializes only the versioned session catalog. The format contains
    /// credential references, never credential material.
    pub fn export_json(&self) -> Result<String, StoreError> {
        self.check_available()?;
        let json = serde_json::to_string_pretty(&StoreFile {
            schema_version: CURRENT_SCHEMA_VERSION,
            sessions: self.sessions.clone(),
        })
        .map_err(StoreError::Encode)?;
        if json.len() > MAX_LOCAL_STORE_FILE_BYTES {
            return Err(StoreError::SessionCatalogTooLarge);
        }
        Ok(json)
    }

    /// Adds new sessions from a previously exported secret-free catalog.
    /// Existing IDs are kept unchanged; malformed or unknown-schema input
    /// fails before the current store is changed.
    pub fn import_json(&mut self, json: &str) -> Result<SessionImportReport, StoreError> {
        self.check_available()?;
        let file = decode_session_export(json)?;
        let mut imported_count = 0;
        let mut skipped = Vec::new();
        let mut changed = false;
        let previous = self.sessions.clone();
        let mut known_ids: HashSet<_> = self.sessions.iter().map(|session| session.id).collect();
        for session in file.sessions {
            if let Err(error) = session.validate() {
                skipped.push(format!("{}: {error}", session.name));
                continue;
            }
            if !known_ids.insert(session.id) {
                skipped.push(format!("{}: session ID already exists", session.name));
                continue;
            }
            imported_count += 1;
            self.sessions.push(session);
            changed = true;
        }
        if changed && let Err(error) = self.persist() {
            self.sessions = previous;
            return Err(error);
        }
        Ok(SessionImportReport {
            imported_count,
            skipped,
        })
    }

    /// Replace a damaged catalog only after saving its original bytes.
    pub fn restore_session_export(&mut self, json: &str) -> Result<PathBuf, StoreError> {
        if !self
            .load_error()
            .is_some_and(StoreError::allows_session_restore)
        {
            return Err(StoreError::SessionRecoveryConflict);
        }
        let sessions = decode_session_export(json)?.sessions;
        let mut ids = HashSet::with_capacity(sessions.len());
        for session in &sessions {
            session.validate()?;
            if !ids.insert(session.id) {
                return Err(StoreError::SessionRecoveryDuplicateId);
            }
        }
        let original = read_session_catalog_bytes(&self.path)?;
        match read_session_catalog(&original, &self.path) {
            Ok(_) => return Err(StoreError::SessionRecoveryConflict),
            Err(error) if !error.allows_session_restore() => return Err(error),
            Err(_) => {}
        }

        let backup_path = self
            .path
            .with_file_name(format!("sessions.recovery-{}.json", Uuid::new_v4()));
        let backup_error = |source| StoreError::SessionRecoveryBackup { source };
        let mut backup = private_temp_options()
            .open(&backup_path)
            .map_err(backup_error)?;
        let backup_written = backup.write_all(&original).and_then(|()| backup.sync_all());
        drop(backup);
        if let Err(source) = backup_written {
            let _ = fs::remove_file(&backup_path);
            return Err(backup_error(source));
        }
        #[cfg(unix)]
        fs::File::open(
            self.path
                .parent()
                .filter(|path| !path.as_os_str().is_empty())
                .unwrap_or_else(|| Path::new(".")),
        )
        .and_then(|parent| parent.sync_all())
        .map_err(backup_error)?;

        let mut replacement = Self {
            path: self.path.clone(),
            sessions,
            unavailable: None,
            revision: Some(session_catalog_revision(&original)),
        };
        replacement.persist().map_err(|error| match error {
            StoreError::SessionCatalogChanged => StoreError::SessionRecoveryConflict,
            error => error,
        })?;
        *self = replacement;
        Ok(backup_path)
    }

    /// Imports the commonly used, secret-free connection fields from an
    /// OpenSSH config. Unsupported directives are returned in the report so a
    /// user can see the boundary instead of receiving a misleadingly partial
    /// profile.
    pub fn import_openssh_config(
        &mut self,
        path: impl Into<PathBuf>,
    ) -> Result<OpenSshImportReport, StoreError> {
        self.check_available()?;
        let path = path.into();
        let OpenSshImportReport {
            source,
            imported: found,
            mut skipped_hosts,
            unsupported_directives,
        } = read_openssh_sessions(&path)?;
        let known: HashSet<_> = self
            .sessions
            .iter()
            .filter(|session| session.protocol == Protocol::Ssh)
            .map(|session| session.name.clone())
            .collect();
        let (existing, imported): (Vec<_>, Vec<_>) = found
            .into_iter()
            .partition(|session| known.contains(&session.name));
        skipped_hosts.extend(
            existing
                .into_iter()
                .map(|session| format!("{} (already exists)", session.name)),
        );
        if !imported.is_empty() {
            let previous = self.sessions.clone();
            self.sessions.extend(imported.iter().cloned());
            if let Err(error) = self.persist() {
                self.sessions = previous;
                return Err(error);
            }
        }
        Ok(OpenSshImportReport {
            source,
            imported,
            skipped_hosts,
            unsupported_directives,
        })
    }

    /// Reads and parses a MobaXterm session export without changing the store.
    pub fn preview_mobaxterm(
        &self,
        path: impl Into<PathBuf>,
    ) -> Result<MobaXtermPreview, StoreError> {
        self.check_available()?;
        let path = path.into();
        let bytes = read_import_bytes(&path)?;
        self.preview_mobaxterm_bytes(&bytes)
    }

    /// Parses MobaXterm export bytes chosen by the user (bounded to 1 MiB).
    pub fn preview_mobaxterm_bytes(&self, bytes: &[u8]) -> Result<MobaXtermPreview, StoreError> {
        self.check_available()?;
        if bytes.len() > MAX_OPENSSH_CONFIG_BYTES {
            return Err(StoreError::ImportTooLarge(PathBuf::from(
                "<mobaxterm-import>",
            )));
        }
        let mut preview = parse_mobaxterm_sessions(&decode_mobaxterm_bytes(bytes), &self.sessions);
        use_agent_for_missing_keys(&mut preview, key_in_home);
        Ok(preview)
    }

    /// Finds the sessions in files of other programs. Nothing is saved.
    pub fn preview_import(&self, files: &[ImportFile]) -> Result<MobaXtermPreview, StoreError> {
        self.check_available()?;
        let mut preview = import::preview_import(files, &self.sessions);
        use_agent_for_missing_keys(&mut preview, key_in_home);
        Ok(preview)
    }

    pub fn export_csv(&self) -> Result<String, StoreError> {
        self.check_available()?;
        Ok(import::export_csv(&self.sessions))
    }

    /// Applies reviewed import decisions in one durable write. Nothing changes
    /// if any decision is invalid or persisting fails.
    pub fn apply_import(
        &mut self,
        decisions: Vec<ImportDecision>,
    ) -> Result<SessionImportReport, StoreError> {
        self.check_available()?;
        let previous = self.sessions.clone();
        let mut imported_count = 0;
        let mut skipped = Vec::new();
        for decision in decisions {
            let mut session = decision.session;
            match decision.action {
                ImportAction::Skip => {
                    skipped.push(format!("{}: skipped", session.name));
                    continue;
                }
                ImportAction::Add => {
                    session.id = SessionId::new();
                    if let Err(error) = session.validate() {
                        self.sessions = previous;
                        return Err(error.into());
                    }
                    self.sessions.push(session);
                }
                ImportAction::Replace => {
                    if let Err(error) = session.validate() {
                        self.sessions = previous;
                        return Err(error.into());
                    }
                    let Some(existing) = decision
                        .replace_id
                        .and_then(|id| self.sessions.iter_mut().find(|item| item.id == id))
                    else {
                        skipped.push(format!(
                            "{}: replacement target no longer exists",
                            session.name
                        ));
                        continue;
                    };
                    // Keep identity and user state of the replaced session.
                    session.id = existing.id;
                    session.favorite = existing.favorite;
                    session.last_used_at = existing.last_used_at;
                    *existing = session;
                }
            }
            imported_count += 1;
        }
        if imported_count > 0
            && let Err(error) = self.persist()
        {
            self.sessions = previous;
            return Err(error);
        }
        Ok(SessionImportReport {
            imported_count,
            skipped,
        })
    }

    fn persist(&mut self) -> Result<(), StoreError> {
        let json = self.export_json()?;
        let parent = self.path.parent().unwrap_or_else(|| Path::new("."));
        fs::create_dir_all(parent).map_err(|source| StoreError::Write {
            path: parent.to_path_buf(),
            source,
        })?;

        let file_name = self
            .path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("sessions.json");
        let temporary_path = parent.join(format!(".{file_name}.{}.tmp", Uuid::new_v4()));
        let mut temporary = private_temp_options()
            .open(&temporary_path)
            .map_err(|source| StoreError::Write {
                path: temporary_path.clone(),
                source,
            })?;

        let write_result = (|| -> Result<(), StoreError> {
            let write_error = |source| StoreError::Write {
                path: self.path.clone(),
                source,
            };
            temporary.write_all(json.as_bytes()).map_err(write_error)?;
            temporary.sync_all().map_err(write_error)?;
            drop(temporary);
            let _lock = lock_session_catalog(&parent.join(format!(".{file_name}.lock")))?;
            let revision = read_session_catalog_if_present(&self.path)?;
            if revision.as_deref().map(session_catalog_revision) != self.revision {
                return Err(StoreError::SessionCatalogChanged);
            }
            replace_file(&temporary_path, &self.path).map_err(write_error)
        })();

        match write_result {
            Ok(()) => {
                self.revision = Some(session_catalog_revision(json.as_bytes()));
                Ok(())
            }
            Err(error) => {
                let _ = fs::remove_file(&temporary_path);
                Err(error)
            }
        }
    }
}

fn session_catalog_revision(bytes: &[u8]) -> [u8; 32] {
    Sha256::digest(bytes).into()
}

struct SessionCatalogLock(fs::File);

impl Drop for SessionCatalogLock {
    fn drop(&mut self) {
        // A forked shell can hold a copy of this descriptor until it execs.
        let _ = self.0.unlock();
    }
}

fn lock_session_catalog(path: &Path) -> Result<SessionCatalogLock, StoreError> {
    let write_error = |source| StoreError::Write {
        path: path.to_owned(),
        source,
    };
    let mut options = OpenOptions::new();
    options.read(true).write(true).create(true).truncate(false);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
        options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    let file = options.open(path).map_err(write_error)?;
    if !file.metadata().map_err(write_error)?.file_type().is_file() {
        return Err(write_error(io::Error::new(
            io::ErrorKind::InvalidInput,
            "session lock is not a regular file",
        )));
    }
    file.try_lock().map_err(|error| match error {
        fs::TryLockError::WouldBlock => StoreError::SessionCatalogBusy,
        fs::TryLockError::Error(source) => write_error(source),
    })?;
    Ok(SessionCatalogLock(file))
}

fn read_session_catalog_if_present(path: &Path) -> Result<Option<Vec<u8>>, StoreError> {
    let exists = local_store_path_exists(path).map_err(|source| StoreError::Read {
        path: path.to_owned(),
        source,
    })?;
    if exists {
        return read_session_catalog_bytes(path).map(Some);
    }
    Ok(None)
}

fn read_session_catalog_bytes(path: &Path) -> Result<Vec<u8>, StoreError> {
    read_local_store_file(path).map_err(|source| StoreError::Read {
        path: path.to_owned(),
        source,
    })
}

fn read_session_catalog(bytes: &[u8], path: &Path) -> Result<Vec<SessionRecord>, StoreError> {
    let file = decode_session_catalog(bytes, path)?;
    for session in &file.sessions {
        session.validate()?;
    }
    Ok(file.sessions)
}

fn decode_session_export(json: &str) -> Result<StoreFile, StoreError> {
    if json.len() > MAX_IMPORT_JSON_BYTES {
        return Err(StoreError::SessionImportTooLarge);
    }
    decode_session_catalog(json.as_bytes(), Path::new("<session-import>"))
}

fn decode_session_catalog(bytes: &[u8], path: &Path) -> Result<StoreFile, StoreError> {
    let version = match serde_json::from_slice::<StoreFile>(bytes) {
        Ok(file) if file.schema_version == CURRENT_SCHEMA_VERSION => return Ok(file),
        Ok(file) => file.schema_version,
        Err(source) => match serde_json::from_slice::<StoreVersion>(bytes) {
            Ok(header) if header.schema_version != CURRENT_SCHEMA_VERSION => header.schema_version,
            _ => {
                return Err(StoreError::Decode {
                    path: path.to_owned(),
                    source,
                });
            }
        },
    };
    Err(StoreError::UnsupportedSchema {
        path: path.to_owned(),
        version,
    })
}

fn parse_openssh_config(contents: &str) -> (Vec<OpenSshHostBlock>, Vec<String>) {
    let mut blocks = Vec::new();
    let mut current = OpenSshHostBlock {
        patterns: vec!["*".into()],
        options: Vec::new(),
    };
    let mut unsupported = Vec::new();
    let mut seen_unsupported = HashSet::new();

    for raw_line in contents.lines() {
        let line = strip_openssh_comment(raw_line).trim();
        if line.is_empty() {
            continue;
        }
        let Some(separator) =
            line.find(|character: char| character.is_whitespace() || character == '=')
        else {
            continue;
        };
        let directive = line[..separator].to_ascii_lowercase();
        let value = line[separator..].trim_start();
        let value = value.strip_prefix('=').unwrap_or(value).trim();
        if value.is_empty() {
            continue;
        }
        if directive == "host" || directive == "match" {
            blocks.push(current);
            current = OpenSshHostBlock {
                patterns: if directive == "host" {
                    value.split_whitespace().map(str::to_owned).collect()
                } else {
                    Vec::new()
                },
                options: Vec::new(),
            };
            if directive == "match" && seen_unsupported.insert(directive.clone()) {
                unsupported.push(directive);
            }
        } else if matches!(
            directive.as_str(),
            "hostname"
                | "user"
                | "port"
                | "identityfile"
                | "proxyjump"
                | "proxycommand"
                | "serveraliveinterval"
                | "localforward"
                | "remoteforward"
                | "dynamicforward"
        ) {
            // The quotes in a command belong to its words.
            let value = if directive == "proxycommand" {
                value
            } else {
                strip_quotes(value)
            };
            current.options.push((directive, value.to_owned()));
        } else if seen_unsupported.insert(directive.clone()) {
            unsupported.push(directive);
        }
    }
    blocks.push(current);
    (blocks, unsupported)
}

enum ProxyCommand {
    /// The same as a `ProxyJump` entry.
    Jump(String),
    Program(Vec<String>),
}

/// `None` for a command that only a shell can run.
fn proxy_command(command: &str, alias: &str) -> Option<ProxyCommand> {
    let mut arguments = split_simple_command(command)?;
    if let Some(jump) = ssh_forwarding_jump(&arguments) {
        return Some(ProxyCommand::Jump(jump));
    }
    for argument in &mut arguments {
        // `%n` is the alias, which a connection does not know any more.
        *argument = argument.replace("%n", &alias.replace('%', "%%"));
    }
    Some(ProxyCommand::Program(arguments))
}

/// `ssh -W %h:%p jump`, the way to jump before `ProxyJump` existed. An option
/// that would be lost, such as `-i`, keeps the command as it is.
fn ssh_forwarding_jump(arguments: &[String]) -> Option<String> {
    let (program, rest) = arguments.split_first()?;
    let program = program.rsplit(['/', '\\']).next()?;
    if program != "ssh" && !program.eq_ignore_ascii_case("ssh.exe") {
        return None;
    }
    let (mut target, mut user, mut port, mut forwards) = (None, None, None, false);
    let mut rest = rest.iter().map(String::as_str);
    while let Some(argument) = rest.next() {
        let mut value = |flag: &str| match argument.strip_prefix(flag) {
            Some("") => rest.next(),
            attached => attached,
        };
        match argument {
            "-q" | "-T" | "-a" | "-x" => {}
            _ if argument.starts_with("-W") => {
                if !matches!(value("-W")?, "%h:%p" | "[%h]:%p") {
                    return None;
                }
                forwards = true;
            }
            _ if argument.starts_with("-l") => user = Some(value("-l")?.to_owned()),
            _ if argument.starts_with("-p") => port = Some(value("-p")?.parse::<u16>().ok()?),
            _ if argument.starts_with('-') || target.is_some() => return None,
            _ => target = Some(argument.to_owned()),
        }
    }
    let mut jump = target.filter(|target| forwards && !target.contains('%'))?;
    if let Some(user) = user.filter(|_| !jump.contains('@')) {
        jump = format!("{user}@{jump}");
    }
    if let Some(port) = port {
        jump = format!("{jump}:{port}");
    }
    Some(jump)
}

fn strip_openssh_comment(line: &str) -> &str {
    let mut quote = None;
    let mut escaped = false;
    for (index, character) in line.char_indices() {
        if escaped {
            escaped = false;
        } else if character == '\\' && quote.is_some() {
            escaped = true;
        } else if quote == Some(character) {
            quote = None;
        } else if quote.is_none() && (character == '"' || character == '\'') {
            quote = Some(character);
        } else if character == '#' && quote.is_none() {
            return &line[..index];
        }
    }
    line
}

fn host_block_matches(block: &OpenSshHostBlock, alias: &str) -> bool {
    let mut matched = false;
    for pattern in &block.patterns {
        match pattern.strip_prefix('!') {
            Some(pattern) if host_pattern_matches(pattern, alias) => return false,
            Some(_) => {}
            None => matched |= host_pattern_matches(pattern, alias),
        }
    }
    matched
}

fn effective_options(blocks: &[OpenSshHostBlock], alias: &str) -> BTreeMap<String, String> {
    let mut options = BTreeMap::new();
    for (key, value) in blocks
        .iter()
        .filter(|block| host_block_matches(block, alias))
        .flat_map(|block| &block.options)
    {
        options.entry(key.clone()).or_insert_with(|| value.clone());
    }
    options
}

fn host_pattern_matches(pattern: &str, host: &str) -> bool {
    if pattern == "*" {
        return true;
    }
    if !pattern.contains(['*', '?']) {
        return pattern == host;
    }
    let pattern = pattern.chars().collect::<Vec<_>>();
    let host = host.chars().collect::<Vec<_>>();
    let (mut pattern_index, mut host_index) = (0, 0);
    let mut star_index = None;
    let mut star_match_index = 0;

    while host_index < host.len() {
        match pattern.get(pattern_index) {
            Some('*') => {
                star_index = Some(pattern_index);
                pattern_index += 1;
                star_match_index = host_index;
            }
            Some('?') => {
                pattern_index += 1;
                host_index += 1;
            }
            Some(character) if *character == host[host_index] => {
                pattern_index += 1;
                host_index += 1;
            }
            _ => match star_index {
                Some(index) if star_match_index < host.len() => {
                    star_match_index += 1;
                    host_index = star_match_index;
                    pattern_index = index + 1;
                }
                _ => return false,
            },
        }
    }

    while pattern.get(pattern_index) == Some(&'*') {
        pattern_index += 1;
    }
    pattern_index == pattern.len()
}

/// Unlike other options, forwards of all matching blocks count. One with a
/// socket file or without a target on the server's side is left out.
fn openssh_forwards(blocks: &[OpenSshHostBlock], alias: &str) -> Vec<PortForward> {
    blocks
        .iter()
        .filter(|block| host_block_matches(block, alias))
        .flat_map(|block| &block.options)
        .filter_map(|(directive, value)| {
            let kind = match directive.as_str() {
                "localforward" => ForwardKind::Local,
                "remoteforward" => ForwardKind::Remote,
                "dynamicforward" => ForwardKind::Dynamic,
                _ => return None,
            };
            let mut words = value.split_whitespace();
            PortForward::from_config(kind, words.next()?, words.next())
        })
        .take(MAX_FORWARDS)
        .collect()
}

/// The hosts of an OpenSSH configuration as sessions. The same host has the
/// same id each time.
pub fn read_openssh_sessions(path: &Path) -> Result<OpenSshImportReport, StoreError> {
    let contents = read_openssh_config(path)?;
    let (blocks, unsupported_directives) = parse_openssh_config(&contents);
    let mut imported = Vec::new();
    let mut skipped_hosts = Vec::new();
    let mut seen = HashSet::new();

    for alias in blocks
        .iter()
        .flat_map(|block| block.patterns.iter())
        .filter(|pattern| is_exact_host_pattern(pattern))
    {
        if !seen.insert(alias.clone()) {
            continue;
        }
        let options = effective_options(&blocks, alias);
        let hostname = options
            .get("hostname")
            .cloned()
            .filter(|value| !value.trim().is_empty() && value != "%h")
            .unwrap_or_else(|| alias.clone());
        let port = match options.get("port") {
            None => 22,
            Some(value) => match value.parse::<u16>() {
                Ok(port) if port > 0 => port,
                _ => {
                    skipped_hosts.push(format!("{alias} (invalid Port)"));
                    continue;
                }
            },
        };
        let identity = options
            .get("identityfile")
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let username = options
            .get("user")
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let mut jump_hosts = options
            .get("proxyjump")
            .into_iter()
            .flat_map(|value| value.split(','))
            .map(str::trim)
            .filter(|value| !value.is_empty() && *value != "none")
            .map(str::to_owned)
            .collect::<Vec<_>>();
        if jump_hosts.len() > MAX_SSH_JUMP_HOSTS {
            skipped_hosts.push(format!("{alias} (too many ProxyJump hosts)"));
            continue;
        }
        let mut proxy = None;
        if let Some(command) = options
            .get("proxycommand")
            .filter(|command| !options.contains_key("proxyjump") && *command != "none")
        {
            match proxy_command(command, alias) {
                Some(ProxyCommand::Jump(jump)) => jump_hosts.push(jump),
                Some(ProxyCommand::Program(arguments)) => {
                    proxy = Some(Proxy::Command { arguments });
                }
                None => {
                    skipped_hosts.push(format!("{alias} (its ProxyCommand needs a shell)"));
                    continue;
                }
            }
        }
        let notes = options
            .get("serveraliveinterval")
            .map(|interval| format!("Imported from OpenSSH; ServerAliveInterval={interval}"));
        let server_alive_interval = options
            .get("serveraliveinterval")
            .and_then(|interval| interval.parse::<u64>().ok())
            .filter(|seconds| *seconds <= MAX_SERVER_ALIVE_INTERVAL_SECONDS);
        let forwards = openssh_forwards(&blocks, alias);
        let digest = Sha256::digest(format!("{}\n{alias}", path.display()));
        let session = SessionRecord {
            id: SessionId::from_bytes(std::array::from_fn(|index| digest[index])),
            name: alias.clone(),
            protocol: Protocol::Ssh,
            hostname,
            port,
            username,
            auth: identity.map_or(AuthMethod::Agent, |key_ref| AuthMethod::PrivateKey {
                key_ref,
                credential_ref: None,
            }),
            last_used_at: None,
            known_hosts_path: None,
            pinned_fingerprint: None,
            x11_display: None,
            x11_single_connection: false,
            server_alive_interval,
            folder: Some("Imported / OpenSSH".into()),
            tags: vec!["imported".into(), "openssh".into()],
            favorite: false,
            startup_directory: None,
            startup_command: None,
            environment: Vec::new(),
            jump_hosts,
            jump_host_profiles: Vec::new(),
            notes,
            serial_profile: None,
            telnet_profile: None,
            remote_desktop_profile: None,
            options: SessionOptions {
                ssh: SshOptions {
                    proxy,
                    forwards,
                    ..Default::default()
                },
                ..Default::default()
            },
        };
        if let Err(error) = session.validate() {
            skipped_hosts.push(format!("{alias} ({error})"));
            continue;
        }
        imported.push(session);
    }
    Ok(OpenSshImportReport {
        source: path.to_string_lossy().into_owned(),
        imported,
        skipped_hosts,
        unsupported_directives,
    })
}

fn key_in_home(key_ref: &str) -> bool {
    key_ref
        .strip_prefix("~/")
        .zip(std::env::home_dir())
        .is_some_and(|(relative, home)| home.join(relative).is_file())
}

fn read_openssh_config(path: &Path) -> Result<String, StoreError> {
    let file = open_store_file(path).map_err(|source| StoreError::ImportRead {
        path: path.to_path_buf(),
        source,
    })?;
    let metadata = file.metadata().map_err(|source| StoreError::ImportRead {
        path: path.to_path_buf(),
        source,
    })?;
    if !metadata.file_type().is_file() {
        return Err(StoreError::ImportPathUnsafe(path.to_path_buf()));
    }
    if metadata.len() > MAX_OPENSSH_CONFIG_BYTES as u64 {
        return Err(StoreError::ImportTooLarge(path.to_path_buf()));
    }

    let mut contents = String::with_capacity(metadata.len() as usize);
    file.take(MAX_OPENSSH_CONFIG_BYTES as u64 + 1)
        .read_to_string(&mut contents)
        .map_err(|source| StoreError::ImportRead {
            path: path.to_path_buf(),
            source,
        })?;
    if contents.len() > MAX_OPENSSH_CONFIG_BYTES {
        return Err(StoreError::ImportTooLarge(path.to_path_buf()));
    }
    Ok(contents)
}

fn read_import_bytes(path: &Path) -> Result<Vec<u8>, StoreError> {
    let file = open_store_file(path).map_err(|source| StoreError::ImportRead {
        path: path.to_path_buf(),
        source,
    })?;
    let metadata = file.metadata().map_err(|source| StoreError::ImportRead {
        path: path.to_path_buf(),
        source,
    })?;
    if !metadata.file_type().is_file() {
        return Err(StoreError::ImportPathUnsafe(path.to_path_buf()));
    }
    let mut bytes = Vec::new();
    file.take(MAX_OPENSSH_CONFIG_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|source| StoreError::ImportRead {
            path: path.to_path_buf(),
            source,
        })?;
    if bytes.len() > MAX_OPENSSH_CONFIG_BYTES {
        return Err(StoreError::ImportTooLarge(path.to_path_buf()));
    }
    Ok(bytes)
}

/// A broken symlink is an existing unsafe path, not a missing store.
fn local_store_path_exists(path: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

/// Read a persisted application store through a bounded, regular-file handle.
/// Store files contain no secrets, but a hostile local file must not be able to
/// force an allocation proportional to an arbitrary reported file size.
fn read_local_store_file(path: &Path) -> io::Result<Vec<u8>> {
    let file = open_store_file(path)?;
    let metadata = file.metadata()?;
    if !metadata.file_type().is_file() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "local store is not a regular file",
        ));
    }
    if metadata.len() > MAX_LOCAL_STORE_FILE_BYTES as u64 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "local store exceeds the 64 MiB safety limit",
        ));
    }

    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.take(MAX_LOCAL_STORE_FILE_BYTES as u64 + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() > MAX_LOCAL_STORE_FILE_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "local store exceeds the 64 MiB safety limit",
        ));
    }
    Ok(bytes)
}

fn is_exact_host_pattern(pattern: &str) -> bool {
    !pattern.is_empty()
        && pattern != "*"
        && !pattern.starts_with('!')
        && !pattern.contains(['*', '?'])
}

fn strip_quotes(value: &str) -> &str {
    value
        .strip_prefix('"')
        .and_then(|value| value.strip_suffix('"'))
        .or_else(|| {
            value
                .strip_prefix('\'')
                .and_then(|value| value.strip_suffix('\''))
        })
        .unwrap_or(value)
}

/// Interface preferences of a portable copy, such as folder order and colors.
/// They are conveniences: a damaged file starts again from nothing.
pub struct UiPrefStore {
    path: PathBuf,
}

const MAX_UI_PREF_BYTES: usize = 1024 * 1024;

impl UiPrefStore {
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self { path: path.into() }
    }

    pub fn load(&self) -> io::Result<BTreeMap<String, String>> {
        if !local_store_path_exists(&self.path)? {
            return Ok(BTreeMap::new());
        }
        let bytes = read_local_store_file(&self.path)?;
        Ok(serde_json::from_slice(&bytes).unwrap_or_default())
    }

    /// Reads the file again first, so copies sharing the folder keep each
    /// other's changes to different preferences.
    pub fn set(&self, key: String, value: String) -> io::Result<()> {
        if key.is_empty() || key.len() > 64 || value.len() > MAX_UI_PREF_BYTES {
            return Err(io::Error::other("interface preference is too large"));
        }
        let mut prefs = self.load()?;
        prefs.insert(key, value);
        let parent = self.path.parent().unwrap_or_else(|| Path::new("."));
        fs::create_dir_all(parent)?;
        let temporary_path = parent.join(format!(".ui.json.{}.tmp", Uuid::new_v4()));
        let result = (|| {
            let mut temporary = private_temp_options().open(&temporary_path)?;
            temporary.write_all(&serde_json::to_vec_pretty(&prefs)?)?;
            temporary.sync_all()?;
            drop(temporary);
            replace_file(&temporary_path, &self.path)
        })();
        if result.is_err() {
            let _ = fs::remove_file(&temporary_path);
        }
        result
    }
}

fn replace_file(temporary: &Path, destination: &Path) -> io::Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::{
            MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH, MoveFileExW,
        };

        let temporary = temporary
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect::<Vec<_>>();
        let destination = destination
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect::<Vec<_>>();
        let flags = MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH;
        if unsafe { MoveFileExW(temporary.as_ptr(), destination.as_ptr(), flags) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    #[cfg(not(windows))]
    {
        fs::rename(temporary, destination)
    }
}

#[cfg(unix)]
fn open_store_file(path: &Path) -> io::Result<fs::File> {
    use std::os::unix::fs::OpenOptionsExt;

    let mut options = OpenOptions::new();
    options
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    options.open(path)
}

#[cfg(not(unix))]
fn open_store_file(path: &Path) -> io::Result<fs::File> {
    fs::File::open(path)
}

fn private_temp_options() -> OpenOptions {
    let mut options = OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options
}

impl SessionStore {
    pub fn into_sessions(self) -> Vec<SessionRecord> {
        self.sessions
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mobarust_core::{
        AuthMethod, ColorScheme, JumpHostRecord, MacroAction, MacroKey, MacroRecord, Protocol,
        RdpGatewayProfile, RemoteDesktopProfile, SessionRecord, SnippetRecord, TelnetProfile,
    };
    use tempfile::tempdir;

    #[test]
    fn copies_sharing_a_folder_keep_each_others_preferences() {
        let folder = tempdir().unwrap();
        let path = folder.path().join("data/ui.json");
        let (one, two) = (UiPrefStore::new(&path), UiPrefStore::new(&path));
        assert!(one.load().unwrap().is_empty());
        one.set("folders".into(), "[]".into()).unwrap();
        two.set("terminalFont".into(), "Hack".into()).unwrap();
        assert_eq!(one.load().unwrap().len(), 2);
        assert!(one.set("x".repeat(65), String::new()).is_err());
        fs::write(&path, b"damaged").unwrap();
        assert!(one.load().unwrap().is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn broken_store_symlinks_are_rejected_without_replacing_them() {
        use std::os::unix::fs::symlink;

        let directory = tempdir().unwrap();
        let missing = directory.path().join("missing.json");
        for name in ["sessions", "settings", "snippets", "macros", "audit"] {
            let path = directory.path().join(format!("{name}.json"));
            symlink(&missing, &path).unwrap();
            let rejected = match name {
                "sessions" => SessionStore::open(&path).is_err(),
                "settings" => SettingsStore::open(&path).is_err(),
                "snippets" => SnippetStore::open(&path).is_err(),
                "macros" => MacroStore::open(&path).is_err(),
                "audit" => AuditStore::open(&path).is_err(),
                _ => unreachable!(),
            };
            assert!(rejected, "{name} store accepted a broken symlink");
            assert!(
                fs::symlink_metadata(&path)
                    .unwrap()
                    .file_type()
                    .is_symlink()
            );
        }
    }

    #[test]
    fn persistence_errors_redact_paths_and_os_details_from_display() {
        let private_path = PathBuf::from("/Users/example/.ssh/private-key");
        let invalid_json = || {
            serde_json::from_str::<serde_json::Value>("{invalid-json")
                .expect_err("fixture must be invalid")
        };
        let io_error = || io::Error::other(format!("raw OS detail at {private_path:?}"));
        let errors = vec![
            StoreError::Read {
                path: private_path.clone(),
                source: io_error(),
            },
            StoreError::Decode {
                path: private_path.clone(),
                source: invalid_json(),
            },
            StoreError::UnsupportedSchema {
                path: private_path.clone(),
                version: 99,
            },
            StoreError::Write {
                path: private_path.clone(),
                source: io_error(),
            },
            StoreError::ImportRead {
                path: private_path.clone(),
                source: io_error(),
            },
            StoreError::ImportTooLarge(private_path.clone()),
            StoreError::ImportPathUnsafe(private_path.clone()),
            StoreError::SettingsDecode {
                path: private_path.clone(),
                source: invalid_json(),
            },
            StoreError::SettingsUnsupportedSchema {
                path: private_path.clone(),
                version: 99,
            },
            StoreError::SettingsWrite {
                path: private_path.clone(),
                source: io_error(),
            },
            StoreError::SnippetDecode {
                path: private_path.clone(),
                source: invalid_json(),
            },
            StoreError::SnippetUnsupportedSchema {
                path: private_path.clone(),
                version: 99,
            },
            StoreError::SnippetWrite {
                path: private_path.clone(),
                source: io_error(),
            },
            StoreError::MacroDecode {
                path: private_path.clone(),
                source: invalid_json(),
            },
            StoreError::MacroUnsupportedSchema {
                path: private_path.clone(),
                version: 99,
            },
            StoreError::MacroWrite {
                path: private_path.clone(),
                source: io_error(),
            },
            StoreError::AuditRead {
                path: private_path.clone(),
                source: io_error(),
            },
            StoreError::AuditDecode {
                path: private_path.clone(),
                source: invalid_json(),
            },
            StoreError::AuditUnsupportedSchema {
                path: private_path.clone(),
                version: 99,
            },
            StoreError::AuditWrite {
                path: private_path.clone(),
                source: io_error(),
            },
        ];

        for error in errors {
            let display = error.to_string();
            let debug = format!("{error:?}");
            assert!(!display.contains(private_path.to_string_lossy().as_ref()));
            assert!(!display.contains("raw OS detail"));
            assert!(!display.contains("private-key"));
            assert!(!debug.contains(private_path.to_string_lossy().as_ref()));
            assert!(!debug.contains("raw OS detail"));
            assert!(!debug.contains("private-key"));
        }

        let error = StoreError::Read {
            path: private_path.clone(),
            source: io_error(),
        };
        assert!(std::error::Error::source(&error).is_some());
    }

    fn assert_private_file_permissions(path: &Path) {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;

            let mode = fs::metadata(path).unwrap().permissions().mode() & 0o777;
            assert_eq!(
                mode,
                0o600,
                "{} is not owner-only: {mode:o}",
                path.display()
            );
        }
        #[cfg(not(unix))]
        let _ = path;
    }

    fn remote_session() -> SessionRecord {
        SessionRecord {
            id: SessionId::new(),
            name: "Production bastion".into(),
            protocol: Protocol::Ssh,
            hostname: "bastion.example.test".into(),
            port: 22,
            username: Some("ops".into()),
            auth: AuthMethod::Password {
                credential_ref: "session-password".into(),
            },
            last_used_at: None,
            known_hosts_path: None,
            pinned_fingerprint: None,
            x11_display: None,
            x11_single_connection: false,
            server_alive_interval: None,
            folder: Some("Production".into()),
            tags: vec!["prod".into()],
            favorite: true,
            startup_directory: None,
            startup_command: None,
            environment: Vec::new(),
            jump_hosts: Vec::new(),
            jump_host_profiles: Vec::new(),
            notes: None,
            serial_profile: None,
            telnet_profile: None,
            remote_desktop_profile: None,
            options: Default::default(),
        }
    }

    #[test]
    fn mobaxterm_import_applies_add_replace_skip_atomically() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        let fixture = directory.path().join("sample.mxtsessions");
        fs::write(
            &fixture,
            include_str!("../tests/fixtures/sample.mxtsessions"),
        )
        .unwrap();
        let mut store = SessionStore::open(&path).unwrap();
        let preview = store.preview_mobaxterm(&fixture).unwrap();
        assert_eq!(preview.candidates.len(), 3);
        let decisions = preview
            .candidates
            .iter()
            .map(|c| ImportDecision {
                session: c.session.clone(),
                action: ImportAction::Add,
                replace_id: None,
            })
            .collect();
        assert_eq!(store.apply_import(decisions).unwrap().imported_count, 3);
        let original = store.list()[0].clone();
        store.set_favorite(original.id, true).unwrap();

        let again = store.preview_mobaxterm(&fixture).unwrap();
        let first = &again.candidates[0];
        assert_eq!(first.duplicate_of, Some(original.id));
        let mut changed = first.session.clone();
        changed.hostname = "replaced.example.test".into();
        let report = store
            .apply_import(vec![
                ImportDecision {
                    session: changed,
                    action: ImportAction::Replace,
                    replace_id: first.duplicate_of,
                },
                ImportDecision {
                    session: again.candidates[1].session.clone(),
                    action: ImportAction::Skip,
                    replace_id: None,
                },
            ])
            .unwrap();
        assert_eq!((report.imported_count, report.skipped.len()), (1, 1));
        let reopened = SessionStore::open(&path).unwrap();
        assert_eq!(reopened.list().len(), 3);
        assert_eq!(reopened.list()[0].id, original.id);
        assert!(reopened.list()[0].favorite);
        assert_eq!(reopened.list()[0].hostname, "replaced.example.test");

        // An invalid decision rolls back the whole batch.
        let mut invalid = again.candidates[2].session.clone();
        invalid.hostname.clear();
        let valid = again.candidates[1].session.clone();
        assert!(
            store
                .apply_import(vec![
                    ImportDecision {
                        session: valid,
                        action: ImportAction::Add,
                        replace_id: None
                    },
                    ImportDecision {
                        session: invalid,
                        action: ImportAction::Add,
                        replace_id: None
                    },
                ])
                .is_err()
        );
        assert_eq!(store.list().len(), 3);
    }

    #[test]
    fn round_trip_persists_session_references_without_secret_material() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        let mut store = SessionStore::open(&path).unwrap();
        let session = remote_session();
        store.save(session.clone()).unwrap();
        assert_private_file_permissions(&path);

        let json = fs::read_to_string(&path).unwrap();
        assert!(json.contains("session-password"));
        assert!(!json.contains("super-secret"));

        let reopened = SessionStore::open(&path).unwrap();
        assert_eq!(reopened.list(), &[session]);
    }

    #[test]
    fn remote_desktop_profiles_persist_metadata_and_opaque_credentials_only() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        let mut store = SessionStore::open(&path).unwrap();
        let mut session = remote_session();
        session.protocol = Protocol::Vnc;
        session.auth = AuthMethod::Password {
            credential_ref: "vnc-password-ref".into(),
        };
        session.remote_desktop_profile = Some(RemoteDesktopProfile {
            domain: None,
            gateway: None,
            width: 1280,
            height: 800,
            color_depth: 32,
            audio_enabled: false,
            clipboard_enabled: false,
            vnc_quality: "balanced".into(),
            allow_insecure_vnc: false,
            reconnect_enabled: true,
            reconnect_attempts: 3,
        });
        store.save(session.clone()).unwrap();

        let json = fs::read_to_string(&path).unwrap();
        assert!(json.contains("remote_desktop_profile"));
        assert!(json.contains("vnc-password-ref"));
        assert!(!json.contains("super-secret"));
        assert_eq!(SessionStore::open(&path).unwrap().list(), &[session]);
    }

    #[test]
    fn rdp_gateway_profiles_round_trip_without_plaintext_credentials() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        let mut store = SessionStore::open(&path).unwrap();
        let mut session = remote_session();
        session.protocol = Protocol::Rdp;
        session.auth = AuthMethod::Password {
            credential_ref: "rdp-session-password-ref".into(),
        };
        session.remote_desktop_profile = Some(RemoteDesktopProfile {
            domain: Some("LAB".into()),
            gateway: Some(RdpGatewayProfile {
                endpoint: "gateway.invalid:443".into(),
                username: "gateway-user".into(),
                credential_ref: "rdp-gateway-password-ref".into(),
            }),
            width: 1280,
            height: 800,
            color_depth: 32,
            audio_enabled: false,
            clipboard_enabled: false,
            vnc_quality: "balanced".into(),
            allow_insecure_vnc: false,
            reconnect_enabled: true,
            reconnect_attempts: 3,
        });
        store.save(session.clone()).unwrap();

        let json = fs::read_to_string(&path).unwrap();
        assert!(json.contains("gateway.invalid:443"));
        assert!(json.contains("rdp-session-password-ref"));
        assert!(json.contains("rdp-gateway-password-ref"));
        assert!(!json.contains("session-plaintext-secret"));
        assert!(!json.contains("gateway-plaintext-secret"));
        assert_eq!(SessionStore::open(&path).unwrap().list(), &[session]);
    }

    #[test]
    fn telnet_profiles_round_trip_without_authentication_material() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        let mut store = SessionStore::open(&path).unwrap();
        let mut session = remote_session();
        session.protocol = Protocol::Telnet;
        session.port = 23;
        session.username = None;
        session.auth = AuthMethod::None;
        session.folder = Some("Telnet sessions".into());
        session.telnet_profile = Some(TelnetProfile {
            terminal: "xterm-256color".into(),
            encoding: "utf-8".into(),
            columns: 120,
            rows: 32,
        });
        store.save(session.clone()).unwrap();

        let json = fs::read_to_string(&path).unwrap();
        assert!(json.contains("telnet_profile"));
        assert!(json.contains("xterm-256color"));
        assert!(!json.contains("password"));
        assert_eq!(SessionStore::open(&path).unwrap().list(), &[session]);
    }

    #[test]
    fn corrupt_or_unknown_store_is_not_silently_replaced() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        fs::write(
            &path,
            br#"{"schema_version":1,"sessions":[],"unknown":true}"#,
        )
        .unwrap();
        let error = SessionStore::open(&path).unwrap_err();
        assert!(matches!(error, StoreError::Decode { .. }));
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            r#"{"schema_version":1,"sessions":[],"unknown":true}"#
        );
    }

    #[test]
    fn session_store_rejects_an_oversized_file_before_parsing() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        let file = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&path)
            .unwrap();
        file.set_len(super::MAX_LOCAL_STORE_FILE_BYTES as u64 + 1)
            .unwrap();

        let error = SessionStore::open(&path).unwrap_err();
        assert!(
            matches!(error, StoreError::Read { source, .. } if source.kind() == io::ErrorKind::InvalidData)
        );
    }

    #[test]
    fn jump_host_profiles_round_trip_as_credential_references() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        let mut store = SessionStore::open(&path).unwrap();
        let mut session = remote_session();
        session.jump_hosts = vec!["bastion".into()];
        session.jump_host_profiles = vec![JumpHostRecord {
            host: "bastion.example.test".into(),
            port: 22,
            username: "ops".into(),
            auth: AuthMethod::Password {
                credential_ref: "bastion-password".into(),
            },
            known_hosts_path: None,
            pinned_fingerprint: Some("SHA256:test".into()),
            server_alive_interval: Some(15),
        }];
        store.save(session.clone()).unwrap();

        let reopened = SessionStore::open(&path).unwrap();
        assert_eq!(reopened.list(), &[session]);
        let json = fs::read_to_string(&path).unwrap();
        assert!(json.contains("bastion-password"));
        assert!(!json.contains("super-secret"));
    }

    #[test]
    fn x11_display_profile_round_trip_remains_explicit_and_secret_free() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        let mut store = SessionStore::open(&path).unwrap();
        let mut session = remote_session();
        session.x11_display = Some("tcp://127.0.0.1:6000".into());
        session.x11_single_connection = true;
        store.save(session.clone()).unwrap();

        let reopened = SessionStore::open(&path).unwrap();
        assert_eq!(reopened.list(), &[session]);
        let json = fs::read_to_string(path).unwrap();
        assert!(json.contains("tcp://127.0.0.1:6000"));
        assert!(json.contains("session-password"));
        assert!(!json.contains("plaintext-secret"));
    }

    #[test]
    fn delete_is_idempotent_and_durable() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        let mut store = SessionStore::open(&path).unwrap();
        let session = remote_session();
        let id = session.id;
        store.save(session).unwrap();
        assert!(store.delete(id).unwrap());
        assert!(!store.delete(id).unwrap());
        assert!(SessionStore::open(&path).unwrap().list().is_empty());
    }

    #[test]
    fn damaged_session_store_only_accepts_a_valid_export_and_archives_original() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        let damaged = b"{\"schema_version\":1,\"sessions\":[";
        fs::write(&path, damaged).unwrap();
        let mut store = SessionStore::open_for_desktop(&path);
        assert!(store.load_error().unwrap().allows_session_restore());

        let session = remote_session();
        let mut backup_source = SessionStore::open(directory.path().join("source.json")).unwrap();
        backup_source.save(session.clone()).unwrap();
        let export = backup_source.export_json().unwrap();
        let duplicate =
            serde_json::json!({ "schema_version": 1, "sessions": [&session, &session] });

        assert!(store.save(session.clone()).is_err());
        assert!(store.export_json().is_err());
        assert!(store.import_json(&export).is_err());
        assert!(store.restore_session_export("{").is_err());
        assert!(matches!(
            store.restore_session_export(&duplicate.to_string()),
            Err(StoreError::SessionRecoveryDuplicateId)
        ));
        assert_eq!(fs::read(&path).unwrap(), damaged);
        assert!(!fs::read_dir(directory.path()).unwrap().any(|entry| {
            entry
                .unwrap()
                .file_name()
                .to_string_lossy()
                .starts_with("sessions.recovery-")
        }));

        let archived = store.restore_session_export(&export).unwrap();
        assert_ne!(archived, path);
        assert_eq!(fs::read(&archived).unwrap(), damaged);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(&archived).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        assert!(store.load_error().is_none());
        assert_eq!(SessionStore::open(&path).unwrap().list(), &[session]);
    }

    #[test]
    fn session_recovery_refuses_newer_schema_and_an_externally_repaired_file() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        let export = r#"{"schema_version":1,"sessions":[]}"#;
        fs::write(&path, b"{").unwrap();
        let mut store = SessionStore::open_for_desktop(&path);
        let newer = br#"{"schema_version":99,"books":{"v2":[]}}"#;
        fs::write(&path, newer).unwrap();
        assert!(matches!(
            store.restore_session_export(export),
            Err(StoreError::UnsupportedSchema { version: 99, .. })
        ));
        store.retry_load();
        assert!(matches!(
            store.load_error(),
            Some(StoreError::UnsupportedSchema { version: 99, .. })
        ));
        assert!(!store.load_error().unwrap().allows_session_restore());
        assert!(store.restore_session_export(export).is_err());
        assert_eq!(fs::read(&path).unwrap(), newer);

        fs::write(&path, b"{").unwrap();
        store.retry_load();
        let session = remote_session();
        let repaired =
            serde_json::json!({ "schema_version": 1, "sessions": [&session] }).to_string();
        fs::write(&path, &repaired).unwrap();
        assert!(matches!(
            store.restore_session_export(export),
            Err(StoreError::SessionRecoveryConflict)
        ));
        assert_eq!(fs::read_to_string(&path).unwrap(), repaired);
        assert_eq!(fs::read_dir(directory.path()).unwrap().count(), 1);
        store.retry_load();
        assert!(store.load_error().is_none());
        assert_eq!(store.list(), &[session]);
    }

    #[test]
    fn stale_session_catalog_refuses_to_overwrite_a_committed_profile() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        let mut first = SessionStore::open(&path).unwrap();
        let mut stale = SessionStore::open(&path).unwrap();
        let profile_a = SessionRecord::local_terminal("First profile");
        let profile_b = SessionRecord::local_terminal("Second profile");
        first.save(profile_a.clone()).unwrap();

        assert!(matches!(
            stale.save(profile_b.clone()),
            Err(StoreError::SessionCatalogChanged)
        ));
        assert!(stale.list().is_empty());
        assert_eq!(
            SessionStore::open(&path).unwrap().list(),
            std::slice::from_ref(&profile_a)
        );

        let mut reopened = SessionStore::open(&path).unwrap();
        reopened.save(profile_b.clone()).unwrap();
        assert_eq!(
            SessionStore::open(&path).unwrap().list(),
            &[profile_a, profile_b]
        );
    }

    #[test]
    fn active_session_catalog_writer_blocks_a_second_writer_and_releases_the_lock() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        let mut store = SessionStore::open(&path).unwrap();
        let lock = lock_session_catalog(&directory.path().join(".sessions.json.lock")).unwrap();
        let profile = SessionRecord::local_terminal("Local profile");
        assert!(matches!(
            store.save(profile.clone()),
            Err(StoreError::SessionCatalogBusy)
        ));
        assert!(store.list().is_empty());
        assert!(!path.exists());
        assert_eq!(fs::read_dir(directory.path()).unwrap().count(), 1);
        drop(lock);

        store.save(profile.clone()).unwrap();
        assert_eq!(SessionStore::open(&path).unwrap().list(), &[profile]);
    }

    #[cfg(unix)]
    #[test]
    fn catalog_lock_releases_while_a_shared_descriptor_is_open() {
        let directory = tempdir().unwrap();
        let path = directory.path().join(".sessions.json.lock");
        let lock = lock_session_catalog(&path).unwrap();
        let inherited = lock.0.try_clone().unwrap();
        assert!(matches!(
            lock_session_catalog(&path),
            Err(StoreError::SessionCatalogBusy)
        ));

        drop(lock);
        assert!(lock_session_catalog(&path).is_ok());
        drop(inherited);
    }

    #[test]
    fn schema_one_sessions_without_host_trust_fields_still_migrate_in_memory() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        let session = remote_session();
        let mut serialized = serde_json::to_value(&session).unwrap();
        let object = serialized.as_object_mut().unwrap();
        object.remove("last_used_at");
        object.remove("known_hosts_path");
        object.remove("pinned_fingerprint");
        let file = serde_json::json!({ "schema_version": 1, "sessions": [serialized] });
        fs::write(&path, serde_json::to_vec(&file).unwrap()).unwrap();

        let reopened = SessionStore::open(&path).unwrap();
        assert_eq!(reopened.list()[0].known_hosts_path, None);
        assert_eq!(reopened.list()[0].pinned_fingerprint, None);
        assert_eq!(reopened.list()[0].last_used_at, None);
    }

    #[test]
    fn legacy_remote_desktop_profiles_default_vnc_quality_safely() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        let mut session = remote_session();
        session.protocol = Protocol::Vnc;
        session.remote_desktop_profile = Some(RemoteDesktopProfile {
            domain: None,
            gateway: None,
            width: 1280,
            height: 800,
            color_depth: 32,
            audio_enabled: false,
            clipboard_enabled: false,
            vnc_quality: "balanced".into(),
            allow_insecure_vnc: false,
            reconnect_enabled: true,
            reconnect_attempts: 3,
        });
        let mut serialized = serde_json::to_value(&session).unwrap();
        serialized["remote_desktop_profile"]
            .as_object_mut()
            .unwrap()
            .remove("vnc_quality");
        let file = serde_json::json!({ "schema_version": 1, "sessions": [serialized] });
        fs::write(&path, serde_json::to_vec(&file).unwrap()).unwrap();

        let reopened = SessionStore::open(&path).unwrap();
        assert_eq!(
            reopened.list()[0]
                .remote_desktop_profile
                .as_ref()
                .unwrap()
                .vnc_quality,
            "balanced"
        );
    }

    #[test]
    fn credential_references_use_stable_frontend_safe_names() {
        let value = serde_json::to_value(AuthMethod::Password {
            credential_ref: "prod-password".into(),
        })
        .unwrap();
        assert_eq!(value["kind"], "password");
        assert_eq!(value["credentialRef"], "prod-password");
        assert!(value.get("credential_ref").is_none());
    }

    #[test]
    fn favorites_are_durable_and_unknown_ids_are_safe() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        let mut store = SessionStore::open(&path).unwrap();
        let session = remote_session();
        let id = session.id;
        store.save(session).unwrap();

        assert!(store.set_favorite(id, true).unwrap());
        assert!(!store.set_favorite(SessionId::new(), true).unwrap());
        let reopened = SessionStore::open(&path).unwrap();
        assert!(reopened.list()[0].favorite);
    }

    #[test]
    fn session_mutations_roll_back_when_persistence_fails() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        let mut store = SessionStore::open(&path).unwrap();
        let original = remote_session();
        store.save(original.clone()).unwrap();

        let blocked_parent = directory.path().join("not-a-directory");
        fs::write(&blocked_parent, b"fixture blocker").unwrap();
        store.path = blocked_parent.join("sessions.json");

        let mut replacement = original.clone();
        replacement.name = "Changed but not durable".into();
        assert!(store.save(replacement).is_err());
        assert_eq!(store.list(), std::slice::from_ref(&original));

        assert!(store.set_favorite(original.id, false).is_err());
        assert!(store.list()[0].favorite);

        assert!(store.delete(original.id).is_err());
        assert_eq!(store.list(), std::slice::from_ref(&original));

        let mut imported = original.clone();
        imported.id = SessionId::new();
        imported.name = "Imported but not durable".into();
        let payload = serde_json::json!({
            "schema_version": 1,
            "sessions": [imported],
        });
        assert!(store.import_json(&payload.to_string()).is_err());
        assert_eq!(store.list(), std::slice::from_ref(&original));

        let config = directory.path().join("config");
        fs::write(&config, "Host fixture\n  HostName 127.0.0.1\n").unwrap();
        assert!(store.import_openssh_config(&config).is_err());
        assert_eq!(store.list(), &[original]);
    }

    #[test]
    fn recent_session_timestamps_are_durable_and_unknown_ids_are_safe() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        let mut store = SessionStore::open(&path).unwrap();
        let first = remote_session();
        let first_id = first.id;
        let second = remote_session();
        let second_id = second.id;
        store.save(first).unwrap();
        store.save(second).unwrap();

        assert!(store.touch_at(first_id, 10).unwrap());
        assert!(store.touch_at(second_id, 20).unwrap());
        assert!(!store.touch_at(SessionId::new(), 30).unwrap());

        let reopened = SessionStore::open(&path).unwrap();
        assert_eq!(reopened.list()[0].last_used_at, Some(10));
        assert_eq!(reopened.list()[1].last_used_at, Some(20));
    }

    #[test]
    fn profile_edits_keep_recency_and_refuse_changed_or_deleted_records() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        let mut store = SessionStore::open(&path).unwrap();
        let original = store.save(remote_session()).unwrap();
        let mut draft = original.clone();
        draft.name = "New profile name".into();

        store.touch_at(original.id, 100).unwrap();
        let saved = store.save_edit(original, draft).unwrap();
        assert_eq!(saved.name, "New profile name");
        assert_eq!(saved.last_used_at, Some(100));

        let mut current = saved.clone();
        current.pinned_fingerprint = Some("SHA256:fixture".into());
        store.save(current.clone()).unwrap();
        let mut draft = saved.clone();
        draft.notes = Some("Unsaved text".into());
        assert!(matches!(
            store.save_edit(saved, draft.clone()),
            Err(StoreError::SavedSessionChanged)
        ));
        assert_eq!(SessionStore::open(&path).unwrap().list(), &[current]);

        store.delete(draft.id).unwrap();
        assert!(matches!(
            store.save_edit(draft.clone(), draft),
            Err(StoreError::SavedSessionDeleted)
        ));
        assert!(SessionStore::open(&path).unwrap().list().is_empty());
    }

    #[test]
    fn export_and_import_merge_secret_free_profiles() {
        let source_directory = tempdir().unwrap();
        let source_path = source_directory.path().join("sessions.json");
        let mut source = SessionStore::open(&source_path).unwrap();
        source.save(remote_session()).unwrap();
        let exported = source.export_json().unwrap();
        assert!(exported.contains("credentialRef"));
        assert!(!exported.contains("super-secret"));

        let target_directory = tempdir().unwrap();
        let target_path = target_directory.path().join("sessions.json");
        let mut target = SessionStore::open(&target_path).unwrap();
        let report = target.import_json(&exported).unwrap();
        assert_eq!(report.imported_count, 1);
        assert!(report.skipped.is_empty());
        assert_eq!(target.list().len(), 1);

        let mut edited = target.list()[0].clone();
        edited.favorite = true;
        edited.auth = AuthMethod::Agent;
        edited.known_hosts_path = Some("/fixture/known_hosts".into());
        target.save(edited.clone()).unwrap();
        let second = target.import_json(&exported).unwrap();
        assert_eq!(second.imported_count, 0);
        assert_eq!(
            second.skipped,
            vec!["Production bastion: session ID already exists"]
        );
        assert_eq!(target.list().len(), 1);
        assert_eq!(SessionStore::open(&target_path).unwrap().list(), &[edited]);
    }

    #[test]
    fn session_import_skips_duplicate_ids_within_one_export() {
        let directory = tempdir().unwrap();
        let mut store = SessionStore::open(directory.path().join("sessions.json")).unwrap();
        let session = remote_session();
        let payload = serde_json::json!({
            "schema_version": 1,
            "sessions": [session.clone(), session.clone()],
        });

        let report = store.import_json(&payload.to_string()).unwrap();
        assert_eq!(report.imported_count, 1);
        assert_eq!(
            report.skipped,
            vec!["Production bastion: session ID already exists"]
        );
        assert_eq!(SessionStore::open(store.path()).unwrap().list(), &[session]);
    }

    #[test]
    fn invalid_export_is_rejected_without_mutating_store() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        let mut store = SessionStore::open(&path).unwrap();
        let error = store.import_json(r#"{"schema_version":1,"sessions":[],"extra":true}"#);
        assert!(matches!(error, Err(StoreError::Decode { .. })));
        assert!(store.list().is_empty());
    }

    #[test]
    fn session_import_rejects_an_oversized_payload_before_parsing() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        let mut store = SessionStore::open(&path).unwrap();
        let oversized = "x".repeat(super::MAX_IMPORT_JSON_BYTES + 1);

        let error = store.import_json(&oversized).unwrap_err();
        assert!(matches!(error, StoreError::SessionImportTooLarge));
        assert!(store.list().is_empty());
    }

    #[test]
    fn settings_round_trip_and_reset_are_durable() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("settings.json");
        let mut store = SettingsStore::open(&path).unwrap();
        let mut settings = AppSettings::default();
        settings.appearance.font_size = 18;
        settings.general.confirm_multiline_paste = false;
        store.save(settings.clone()).unwrap();
        assert_private_file_permissions(&path);
        assert_eq!(SettingsStore::open(&path).unwrap().get(), &settings);

        store.reset().unwrap();
        assert_eq!(
            SettingsStore::open(&path).unwrap().get(),
            &AppSettings::default()
        );
    }

    #[test]
    fn color_schemes_survive_a_reset_and_an_import() {
        let scheme = |name: &str| ColorScheme {
            id: Uuid::new_v4(),
            name: name.into(),
            foreground: "#ffffff".into(),
            background: "#000000".into(),
            cursor: "#ff8800".into(),
            selection: None,
            colors: std::array::from_fn(|_| "#123456".into()),
        };
        let directory = tempdir().unwrap();
        let mut store = SettingsStore::open(directory.path().join("settings.json")).unwrap();
        let (mine, both) = (scheme("Mine"), scheme("Both"));
        let settings = |font_size, color_schemes: &[ColorScheme]| {
            let mut settings = AppSettings::default();
            settings.appearance.font_size = font_size;
            settings.color_schemes = color_schemes.to_vec();
            settings
        };
        store
            .save(settings(20, std::slice::from_ref(&both)))
            .unwrap();
        let export = store.export_json().unwrap();
        let mut renamed = both.clone();
        renamed.name = "Renamed".into();
        store.save(settings(12, &[mine.clone(), renamed])).unwrap();
        assert_eq!(
            store.import_json(&export).unwrap(),
            settings(20, &[both.clone(), mine.clone()])
        );
        assert_eq!(store.reset().unwrap(), settings(13, &[both, mine]));
    }

    #[test]
    fn settings_save_rolls_back_when_persistence_fails() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("settings.json");
        let mut store = SettingsStore::open(&path).unwrap();
        let original = store.get().clone();

        let blocked_parent = directory.path().join("not-a-directory");
        fs::write(&blocked_parent, b"fixture blocker").unwrap();
        store.path = blocked_parent.join("settings.json");

        let mut changed = original.clone();
        changed.appearance.font_size = 18;
        assert!(store.save(changed).is_err());
        assert_eq!(store.get(), &original);
    }

    /// Without this, a file from an older version stops the app from starting.
    #[test]
    fn a_shortcut_chosen_before_search_sessions_keeps_its_keys() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("settings.json");
        let json = r#"{"schema_version":1,"settings":{"keyboard":{"openMacros":"Shift+Mod+s","quickConnect":"Mod+Shift+O"}}}"#;
        fs::write(&path, json).unwrap();

        let store = SettingsStore::open(&path).unwrap();
        assert_eq!(store.get().keyboard.open_macros, "Shift+Mod+s");
        assert_eq!(store.get().keyboard.search_sessions, "Mod+Shift+U");

        let mut other = SettingsStore::open(directory.path().join("other.json")).unwrap();
        let imported = other.import_json(json).unwrap();
        assert_eq!(imported.keyboard.search_sessions, "Mod+Shift+U");
    }

    #[test]
    fn settings_without_keyboard_section_use_safe_defaults() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("settings.json");
        fs::write(
            &path,
            br#"{"schema_version":1,"settings":{"terminal":{"scrollbackLines":6000}}}"#,
        )
        .unwrap();

        let store = SettingsStore::open(&path).unwrap();
        assert_eq!(store.get().terminal.scrollback_lines, 6_000);
        assert_eq!(
            store.get().keyboard,
            mobarust_core::KeyboardSettings::default()
        );
        assert_eq!(store.get().keyboard.command_palette, "Mod+Shift+P");
        assert_eq!(store.get().keyboard.search_sessions, "Mod+Shift+S");
    }

    #[test]
    fn settings_export_import_is_secret_free_and_rejects_invalid_payloads() {
        let directory = tempdir().unwrap();
        let source_path = directory.path().join("source-settings.json");
        let target_path = directory.path().join("target-settings.json");
        let mut source = SettingsStore::open(&source_path).unwrap();
        let mut settings = AppSettings::default();
        settings.appearance.font_size = 19;
        settings.network.scan_concurrency = 8;
        settings.keyboard.search_sessions = "Mod+Shift+O".into();
        source.save(settings.clone()).unwrap();

        let json = source.export_json().unwrap();
        assert!(json.contains("scanConcurrency"));
        assert!(json.contains("searchSessions"));
        assert!(!json.contains("password"));
        assert!(!json.contains("credential"));

        let mut target = SettingsStore::open(&target_path).unwrap();
        assert_eq!(target.import_json(&json).unwrap(), settings);
        assert_eq!(SettingsStore::open(&target_path).unwrap().get(), &settings);

        let original_bytes = fs::read(&target_path).unwrap();
        for invalid in [
            "{bad",
            r#"{"schema_version":1,"settings":{},"secret":"nope"}"#,
            r#"{"schema_version":2,"settings":{}}"#,
            r#"{"schema_version":1,"settings":{"appearance":{"fontSize":99}}}"#,
            r#"{"schema_version":1,"settings":{"general":{"secret":"nope"}}}"#,
        ] {
            assert!(target.import_json(invalid).is_err());
            assert_eq!(target.get(), &settings);
            assert_eq!(fs::read(&target_path).unwrap(), original_bytes);
            assert_eq!(SettingsStore::open(&target_path).unwrap().get(), &settings);
        }
    }

    #[test]
    fn settings_import_rejects_an_oversized_payload_before_parsing() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("settings.json");
        let mut store = SettingsStore::open(&path).unwrap();
        let oversized = "x".repeat(super::MAX_IMPORT_JSON_BYTES + 1);

        let error = store.import_json(&oversized).unwrap_err();
        assert!(matches!(error, StoreError::SettingsImportTooLarge));
        assert_eq!(store.get(), &AppSettings::default());
    }

    #[test]
    fn corrupt_settings_are_not_silently_replaced() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("settings.json");
        fs::write(
            &path,
            br#"{"schema_version":1,"settings":{},"unknown":true}"#,
        )
        .unwrap();
        let error = SettingsStore::open(&path).unwrap_err();
        assert!(matches!(error, StoreError::SettingsDecode { .. }));
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            r#"{"schema_version":1,"settings":{},"unknown":true}"#
        );
    }

    #[test]
    fn imports_supported_openssh_fields_without_private_material() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("config");
        fs::write(
            &path,
            r#"
                Host *
                    ServerAliveInterval 30
                Host prod bastion-alias
                    HostName = "prod.internal.example"
                    User=deploy
                    Port = 2201 # production port
                    IdentityFile="~/.ssh/id#ed25519" # key path
                    ProxyJump= "jump.example"
                    Include ~/.ssh/conf.d/*
                Host staging
                    HostName staging.example
                    User ops
            "#,
        )
        .unwrap();

        let mut store = SessionStore::open(directory.path().join("sessions.json")).unwrap();
        let report = store.import_openssh_config(&path).unwrap();

        assert_eq!(report.imported.len(), 3);
        assert_eq!(report.imported[0].name, "prod");
        assert_eq!(report.imported[1].name, "bastion-alias");
        assert_eq!(report.imported[0].hostname, "prod.internal.example");
        assert_eq!(report.imported[0].port, 2201);
        assert_eq!(report.imported[0].username.as_deref(), Some("deploy"));
        assert_eq!(
            report.imported[0].auth,
            AuthMethod::PrivateKey {
                key_ref: "~/.ssh/id#ed25519".into(),
                credential_ref: None,
            }
        );
        assert_eq!(report.imported[0].jump_hosts, vec!["jump.example"]);
        assert_eq!(report.imported[0].server_alive_interval, Some(30));
        assert_eq!(
            report.imported[0].notes.as_deref(),
            Some("Imported from OpenSSH; ServerAliveInterval=30")
        );
        assert!(report.unsupported_directives.contains(&"include".into()));
        assert!(!serde_json::to_string(&report).unwrap().contains("password"));
        assert_eq!(store.list().len(), 3);

        let second_report = store.import_openssh_config(&path).unwrap();
        assert!(second_report.imported.is_empty());
        assert_eq!(second_report.skipped_hosts.len(), 3);
        assert_eq!(store.list().len(), 3);
    }

    #[test]
    fn openssh_reimport_preserves_existing_profile_edits() {
        let directory = tempdir().unwrap();
        let config = directory.path().join("config");
        fs::write(&config, "Host prod\n  HostName first.example\n  User ops\n").unwrap();
        let mut store = SessionStore::open(directory.path().join("sessions.json")).unwrap();
        let mut edited = store
            .import_openssh_config(&config)
            .unwrap()
            .imported
            .remove(0);
        edited.auth = AuthMethod::Password {
            credential_ref: "saved-credential".into(),
        };
        edited.known_hosts_path = Some("/fixture/known_hosts".into());
        edited.favorite = true;
        edited.notes = Some("Keep this note".into());
        store.save(edited.clone()).unwrap();

        fs::write(
            &config,
            "Host prod\n  HostName changed.example\nHost new\n  HostName new.example\n",
        )
        .unwrap();
        let report = store.import_openssh_config(&config).unwrap();
        assert_eq!(report.skipped_hosts, vec!["prod (already exists)"]);
        assert_eq!(report.imported.len(), 1);
        assert_eq!(report.imported[0].name, "new");
        let reopened = SessionStore::open(store.path()).unwrap();
        assert_eq!(
            reopened
                .list()
                .iter()
                .find(|session| session.name == "prod"),
            Some(&edited)
        );
        assert_eq!(reopened.list().len(), 2);
    }

    #[test]
    fn openssh_host_patterns_apply_wildcards_and_negated_exceptions() {
        let (blocks, _) =
            super::parse_openssh_config("Host * !prod-*\n  User shared\nHost app-?\n  Port 2222\n");

        let production = super::effective_options(&blocks, "prod-1");
        assert!(!production.contains_key("user"));

        let ordinary = super::effective_options(&blocks, "staging");
        assert_eq!(ordinary.get("user").map(String::as_str), Some("shared"));

        let single_character = super::effective_options(&blocks, "app-x");
        assert_eq!(
            single_character.get("port").map(String::as_str),
            Some("2222")
        );
        assert!(!super::effective_options(&blocks, "app-xy").contains_key("port"));
        assert!(super::host_pattern_matches("prod", "prod"));
        assert!(!super::host_pattern_matches("prod", "production"));
        assert!(super::host_pattern_matches("*", "staging"));
    }

    #[test]
    fn openssh_forwards_of_every_matching_block_count() {
        let (blocks, _) = super::parse_openssh_config(
            "Host web\n  LocalForward 8080 db:5432\n  LocalForward /tmp/s db:1\nHost *\n  DynamicForward *:1080\n",
        );
        let forwards = super::openssh_forwards(&blocks, "web");
        assert_eq!(
            forwards
                .iter()
                .map(|forward| (forward.bind_port, forward.auto))
                .collect::<Vec<_>>(),
            [(8080, true), (1080, false)]
        );
    }

    #[test]
    fn unsupported_match_blocks_do_not_leak_options_into_host_profiles() {
        let (blocks, unsupported) = super::parse_openssh_config(
            "Host production\n  HostName prod.example\nMatch user deploy\n  User conditional\nHost staging\n  User stage\n",
        );

        assert!(unsupported.contains(&"match".to_owned()));
        assert!(!super::effective_options(&blocks, "production").contains_key("user"));
        assert_eq!(
            super::effective_options(&blocks, "staging")
                .get("user")
                .map(String::as_str),
            Some("stage")
        );
    }

    #[test]
    fn openssh_import_rejects_an_oversized_config_before_parsing() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("config");
        let file = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&path)
            .unwrap();
        file.set_len(super::MAX_OPENSSH_CONFIG_BYTES as u64 + 1)
            .unwrap();

        let mut store = SessionStore::open(directory.path().join("sessions.json")).unwrap();
        assert!(matches!(
            store.import_openssh_config(&path),
            Err(StoreError::ImportTooLarge(rejected)) if rejected == path
        ));
        assert!(store.list().is_empty());
    }

    #[test]
    fn preserves_disabled_keepalives_and_uses_the_default_for_out_of_range_values() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("config");
        fs::write(
            &path,
            format!(
                "Host disabled\n    ServerAliveInterval 0\nHost too-long\n    ServerAliveInterval {}\n",
                MAX_SERVER_ALIVE_INTERVAL_SECONDS + 1
            ),
        )
        .unwrap();

        let mut store = SessionStore::open(directory.path().join("sessions.json")).unwrap();
        let report = store.import_openssh_config(&path).unwrap();

        assert_eq!(report.imported.len(), 2);
        assert_eq!(report.imported[0].server_alive_interval, Some(0));
        assert_eq!(report.imported[1].server_alive_interval, None);
        assert_eq!(
            report.imported[0].notes.as_deref(),
            Some("Imported from OpenSSH; ServerAliveInterval=0")
        );
        let expected_note = format!(
            "Imported from OpenSSH; ServerAliveInterval={}",
            MAX_SERVER_ALIVE_INTERVAL_SECONDS + 1
        );
        assert_eq!(
            report.imported[1].notes.as_deref(),
            Some(expected_note.as_str())
        );
    }

    #[test]
    fn does_not_create_profiles_for_wildcard_or_invalid_hosts() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("config");
        fs::write(
            &path,
            "Host *\n  User ops\nHost prod-*\n  HostName prod.example\nHost broken\n  Port nope\n",
        )
        .unwrap();

        let mut store = SessionStore::open(directory.path().join("sessions.json")).unwrap();
        let report = store.import_openssh_config(&path).unwrap();

        assert!(report.imported.is_empty());
        assert_eq!(report.skipped_hosts, vec!["broken (invalid Port)"]);
        assert!(store.list().is_empty());
    }

    #[test]
    fn invalid_openssh_profile_does_not_discard_valid_neighbors() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("config");
        fs::write(
            &path,
            "Host broken\n  IdentityFile \"/tmp/bad\0key\"\nHost valid\n  HostName valid.example\n",
        )
        .unwrap();

        let mut store = SessionStore::open(directory.path().join("sessions.json")).unwrap();
        let report = store.import_openssh_config(&path).unwrap();

        assert_eq!(
            report.skipped_hosts,
            vec!["broken (saved private-key reference is invalid)"]
        );
        assert_eq!(report.imported.len(), 1);
        assert_eq!(report.imported[0].name, "valid");
        assert_eq!(SessionStore::open(store.path()).unwrap().list().len(), 1);
    }

    #[test]
    fn proxy_commands_become_jump_hosts_or_programs_without_a_shell() {
        let directory = tempdir().unwrap();
        let config = directory.path().join("config");
        fs::write(
            &config,
            "Host a\n  ProxyCommand ssh -q -W %h:%p ops@bastion -p 2200\n\
             Host b\n  ProxyCommand cloudflared access ssh --hostname %h --id %n\n\
             Host c\n  ProxyCommand nc %h %p 2>/dev/null\n\
             Host d\n  ProxyCommand none\n\
             Host e\n  ProxyJump first\n  ProxyCommand nc %h %p\n\
             Host f\n  ProxyCommand ssh -i key -W %h:%p bastion\n",
        )
        .unwrap();
        let mut store = SessionStore::open(directory.path().join("sessions.json")).unwrap();
        let report = store.import_openssh_config(&config).unwrap();
        assert_eq!(report.skipped_hosts, ["c (its ProxyCommand needs a shell)"]);
        assert!(report.unsupported_directives.is_empty());
        let found = |name: &str| {
            let session = report.imported.iter().find(|session| session.name == name);
            let session = session.unwrap();
            (
                session.jump_hosts.clone(),
                session.options.ssh.proxy.clone(),
            )
        };
        let program = |words: &[&str]| {
            let arguments = words.iter().map(|word| (*word).to_owned()).collect();
            (Vec::new(), Some(Proxy::Command { arguments }))
        };
        assert_eq!(found("a"), (vec!["ops@bastion:2200".into()], None));
        assert_eq!(
            found("b"),
            program(&[
                "cloudflared",
                "access",
                "ssh",
                "--hostname",
                "%h",
                "--id",
                "b"
            ])
        );
        assert_eq!(found("d"), (Vec::new(), None));
        assert_eq!(found("e"), (vec!["first".into()], None));
        // Its key would be lost in a jump host.
        assert_eq!(
            found("f"),
            program(&["ssh", "-i", "key", "-W", "%h:%p", "bastion"])
        );
    }

    #[test]
    fn oversized_proxyjump_skips_only_that_host() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("config");
        let hops = (0..=MAX_SSH_JUMP_HOSTS)
            .map(|index| format!("hop{index}"))
            .collect::<Vec<_>>()
            .join(",");
        fs::write(
            &path,
            format!("Host oversized\n  ProxyJump {hops}\nHost valid\n  HostName valid.example\n"),
        )
        .unwrap();

        let mut store = SessionStore::open(directory.path().join("sessions.json")).unwrap();
        let report = store.import_openssh_config(&path).unwrap();
        assert_eq!(
            report.skipped_hosts,
            vec!["oversized (too many ProxyJump hosts)"]
        );
        assert_eq!(report.imported.len(), 1);
        assert_eq!(report.imported[0].name, "valid");
        assert_eq!(SessionStore::open(store.path()).unwrap().list().len(), 1);

        let mut existing = remote_session();
        existing.jump_hosts = vec!["legacy-hop".into(); MAX_SSH_JUMP_HOSTS + 1];
        store.save(existing).unwrap();
        assert_eq!(SessionStore::open(store.path()).unwrap().list().len(), 2);
    }

    #[test]
    fn snippets_round_trip_and_delete_durably() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("snippets.json");
        let mut store = SnippetStore::open(&path).unwrap();
        let mut snippet = SnippetRecord::new("Docker logs", "docker logs ${container}");
        snippet.tags = vec!["docker".into(), "debug".into()];
        snippet.variables = vec!["container".into()];
        store.save(snippet.clone()).unwrap();
        assert_private_file_permissions(&path);
        assert_eq!(
            SnippetStore::open(&path).unwrap().list(),
            &[snippet.clone()]
        );
        assert!(store.delete(snippet.id).unwrap());
        assert!(SnippetStore::open(&path).unwrap().list().is_empty());
    }

    #[test]
    fn corrupt_snippets_are_not_silently_replaced() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("snippets.json");
        fs::write(
            &path,
            br#"{"schema_version":1,"snippets":[],"unknown":true}"#,
        )
        .unwrap();
        let error = SnippetStore::open(&path).unwrap_err();
        assert!(matches!(error, StoreError::SnippetDecode { .. }));
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            r#"{"schema_version":1,"snippets":[],"unknown":true}"#
        );
    }

    #[test]
    fn macros_round_trip_and_delete_durably() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("macros.json");
        let mut store = MacroStore::open(&path).unwrap();
        let mut record = MacroRecord::new("Restart service");
        record.tags = vec!["ops".into()];
        record.actions = vec![
            MacroAction::ExecuteCommand {
                command: "sudo systemctl restart app".into(),
            },
            MacroAction::SendKey {
                key: MacroKey::Enter,
            },
            MacroAction::Wait { milliseconds: 250 },
        ];
        store.save(record.clone()).unwrap();
        assert_private_file_permissions(&path);
        assert_eq!(MacroStore::open(&path).unwrap().list(), &[record.clone()]);
        assert!(store.delete(record.id).unwrap());
        assert!(MacroStore::open(&path).unwrap().list().is_empty());
    }

    #[test]
    fn corrupt_macros_are_not_silently_replaced() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("macros.json");
        fs::write(&path, br#"{"schema_version":1,"macros":[],"unknown":true}"#).unwrap();
        let error = MacroStore::open(&path).unwrap_err();
        assert!(matches!(error, StoreError::MacroDecode { .. }));
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            r#"{"schema_version":1,"macros":[],"unknown":true}"#
        );
    }

    #[test]
    fn audit_history_is_bounded_secret_free_and_durable() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("audit.json");
        let session_id = SessionId::new();
        let mut store = AuditStore::open(&path).unwrap();

        for timestamp in 0..=MAX_AUDIT_EVENTS as u64 {
            store
                .append_at(
                    AuditEventKind::ConnectionSucceeded,
                    Some(session_id),
                    Some(Protocol::Ssh),
                    timestamp,
                )
                .unwrap();
        }
        assert_private_file_permissions(&path);

        assert_eq!(store.list().len(), MAX_AUDIT_EVENTS);
        assert_eq!(store.list().first().unwrap().timestamp, 1);
        assert_eq!(
            store.list().last().unwrap().timestamp,
            MAX_AUDIT_EVENTS as u64
        );

        let json = fs::read_to_string(&path).unwrap();
        assert!(!json.contains("password"));
        assert!(!json.contains("private_key"));
        assert_eq!(
            AuditStore::open(&path).unwrap().list().len(),
            MAX_AUDIT_EVENTS
        );
    }

    #[test]
    fn audit_clear_is_durable_and_corrupt_data_is_not_replaced() {
        let directory = tempdir().unwrap();
        let path = directory.path().join("audit.json");
        let mut store = AuditStore::open(&path).unwrap();
        store
            .append_at(
                AuditEventKind::SessionOpened,
                None,
                Some(Protocol::Local),
                42,
            )
            .unwrap();
        store.clear().unwrap();
        assert!(AuditStore::open(&path).unwrap().list().is_empty());

        fs::write(&path, br#"{"schema_version":1,"events":[],"unknown":true}"#).unwrap();
        let error = AuditStore::open(&path).unwrap_err();
        assert!(matches!(error, StoreError::AuditDecode { .. }));
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            r#"{"schema_version":1,"events":[],"unknown":true}"#
        );
    }

    #[test]
    fn nested_unknown_fields_are_rejected_in_each_persisted_store() {
        let directory = tempdir().unwrap();

        let session_path = directory.path().join("nested-sessions.json");
        let mut session = serde_json::to_value(remote_session()).unwrap();
        session["auth"]["unknown"] = serde_json::json!(true);
        fs::write(
            &session_path,
            serde_json::to_vec(&serde_json::json!({
                "schema_version": 1,
                "sessions": [session]
            }))
            .unwrap(),
        )
        .unwrap();
        assert!(matches!(
            SessionStore::open(&session_path),
            Err(StoreError::Decode { .. })
        ));

        let settings_path = directory.path().join("nested-settings.json");
        fs::write(
            &settings_path,
            br#"{"schema_version":1,"settings":{"terminal":{"scrollbackLines":5000,"unknown":true}}}"#,
        )
        .unwrap();
        assert!(matches!(
            SettingsStore::open(&settings_path),
            Err(StoreError::SettingsDecode { .. })
        ));

        let snippet_path = directory.path().join("nested-snippets.json");
        fs::write(
            &snippet_path,
            serde_json::to_vec(&serde_json::json!({
                "schema_version": 1,
                "snippets": [{
                    "id": uuid::Uuid::nil(),
                    "title": "Fixture",
                    "description": "",
                    "command": "printf ready",
                    "tags": [],
                    "variables": [],
                    "unknown": true
                }]
            }))
            .unwrap(),
        )
        .unwrap();
        assert!(matches!(
            SnippetStore::open(&snippet_path),
            Err(StoreError::SnippetDecode { .. })
        ));

        let macro_path = directory.path().join("nested-macros.json");
        fs::write(
            &macro_path,
            serde_json::to_vec(&serde_json::json!({
                "schema_version": 1,
                "macros": [{
                    "id": uuid::Uuid::nil(),
                    "title": "Fixture",
                    "description": "",
                    "tags": [],
                    "actions": [{"kind": "sendKey", "key": "enter", "unknown": true}]
                }]
            }))
            .unwrap(),
        )
        .unwrap();
        assert!(matches!(
            MacroStore::open(&macro_path),
            Err(StoreError::MacroDecode { .. })
        ));

        let audit_path = directory.path().join("nested-audit.json");
        fs::write(
            &audit_path,
            serde_json::to_vec(&serde_json::json!({
                "schema_version": 1,
                "events": [{
                    "id": uuid::Uuid::nil(),
                    "timestamp": 42,
                    "kind": "sessionOpened",
                    "sessionId": null,
                    "protocol": "LOCAL",
                    "unknown": true
                }]
            }))
            .unwrap(),
        )
        .unwrap();
        assert!(matches!(
            AuditStore::open(&audit_path),
            Err(StoreError::AuditDecode { .. })
        ));
    }
}
