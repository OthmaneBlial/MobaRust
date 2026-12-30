use std::collections::{BTreeMap, HashSet};

use serde::{Deserialize, Serialize};
use thiserror::Error;
use uuid::Uuid;

use crate::forwards::{MAX_SAVED_TUNNELS, SavedTunnel};
use crate::{
    AgentSettings, ColorScheme, FileSettings, FolderMarks, HighlightSettings, LoggingSettings,
    Workspace,
};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ThemePreference {
    #[default]
    Dark,
    Light,
    System,
    HighContrastDark,
    HighContrastLight,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GeneralSettings {
    #[serde(default)]
    pub theme: ThemePreference,
    #[serde(default = "default_true")]
    pub confirm_multiline_paste: bool,
    /// Close tabs and the window while sessions are open without a question.
    /// Guarded environments always ask.
    #[serde(default, skip_serializing_if = "is_default")]
    pub close_without_asking: bool,
}

impl Default for GeneralSettings {
    fn default() -> Self {
        Self {
            theme: ThemePreference::default(),
            confirm_multiline_paste: true,
            close_without_asking: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AppearanceSettings {
    #[serde(default = "default_font_size")]
    pub font_size: u16,
    /// The size of the whole interface in percent.
    #[serde(
        default = "default_interface_size",
        skip_serializing_if = "is_default_interface_size"
    )]
    pub interface_size: u16,
}

impl Default for AppearanceSettings {
    fn default() -> Self {
        Self {
            font_size: default_font_size(),
            interface_size: default_interface_size(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TerminalSettings {
    #[serde(default = "default_scrollback")]
    pub scrollback_lines: u32,
    #[serde(default = "default_true")]
    pub cursor_blink: bool,
    /// Copy selected terminal text to the clipboard as soon as it is selected.
    #[serde(default)]
    pub copy_on_select: bool,
    /// Programs in a terminal may put text on the clipboard, but never read it.
    #[serde(default, skip_serializing_if = "is_default")]
    pub remote_copy: bool,
    /// Paste with the middle mouse button. Without a choice, Linux does and
    /// other systems do not.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub middle_click_paste: Option<bool>,
    /// On Windows and Linux, Ctrl+C copies a selection and Ctrl+V pastes.
    #[serde(default, skip_serializing_if = "is_default")]
    pub ctrl_copy_paste: bool,
    /// What a new local terminal runs: a shell that MobaRust knows, or `wsl:` and
    /// a distribution. Without a choice it is the shell of the system.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_shell: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KeyboardSettings {
    #[serde(default = "default_shortcut_new_terminal")]
    pub new_terminal: String,
    #[serde(default = "default_shortcut_quick_connect")]
    pub quick_connect: String,
    #[serde(default = "default_shortcut_command_palette")]
    pub command_palette: String,
    #[serde(default = "default_shortcut_close_tab")]
    pub close_tab: String,
    #[serde(default = "default_shortcut_next_tab")]
    pub next_tab: String,
    #[serde(default = "default_shortcut_previous_tab")]
    pub previous_tab: String,
    #[serde(default = "default_shortcut_split_right")]
    pub split_right: String,
    #[serde(default = "default_shortcut_split_down")]
    pub split_down: String,
    #[serde(default = "default_shortcut_focus_pane")]
    pub focus_pane: String,
    #[serde(default = "default_shortcut_search_terminal")]
    pub search_terminal: String,
    #[serde(
        default = "default_shortcut_search_sessions",
        skip_serializing_if = "is_default_shortcut_search_sessions"
    )]
    pub search_sessions: String,
    #[serde(default = "default_shortcut_toggle_sidebar")]
    pub toggle_sidebar: String,
    #[serde(default = "default_shortcut_open_macros")]
    pub open_macros: String,
    #[serde(default = "default_shortcut_emergency_broadcast_disable")]
    pub emergency_broadcast_disable: String,
}

impl KeyboardSettings {
    fn shortcuts(&self) -> [&String; 14] {
        [
            &self.new_terminal,
            &self.quick_connect,
            &self.command_palette,
            &self.close_tab,
            &self.next_tab,
            &self.previous_tab,
            &self.split_right,
            &self.split_down,
            &self.focus_pane,
            &self.search_terminal,
            &self.search_sessions,
            &self.toggle_sidebar,
            &self.open_macros,
            &self.emergency_broadcast_disable,
        ]
    }

    /// A file from before `search_sessions` can use its keys for something else. That choice
    /// stays, and the new shortcut moves. There are more places than other shortcuts.
    pub fn make_room_for_search_sessions(&mut self) {
        let taken = |keys: &str| {
            let mut all = self.shortcuts().into_iter();
            all.any(|other| {
                !std::ptr::eq(other, &self.search_sessions)
                    && shortcut_signature(other) == shortcut_signature(keys)
            })
        };
        if !is_default_shortcut_search_sessions(&self.search_sessions)
            || !taken(&self.search_sessions)
        {
            return;
        }
        let free = ["Mod+Shift", "Mod+Alt+Shift"]
            .iter()
            .flat_map(|modifiers| {
                "OUYGJAIZ"
                    .chars()
                    .map(move |key| format!("{modifiers}+{key}"))
            })
            .find(|keys| !taken(keys));
        if let Some(free) = free {
            self.search_sessions = free;
        }
    }
}

impl Default for KeyboardSettings {
    fn default() -> Self {
        Self {
            new_terminal: default_shortcut_new_terminal(),
            quick_connect: default_shortcut_quick_connect(),
            command_palette: default_shortcut_command_palette(),
            close_tab: default_shortcut_close_tab(),
            next_tab: default_shortcut_next_tab(),
            previous_tab: default_shortcut_previous_tab(),
            split_right: default_shortcut_split_right(),
            split_down: default_shortcut_split_down(),
            focus_pane: default_shortcut_focus_pane(),
            search_terminal: default_shortcut_search_terminal(),
            search_sessions: default_shortcut_search_sessions(),
            toggle_sidebar: default_shortcut_toggle_sidebar(),
            open_macros: default_shortcut_open_macros(),
            emergency_broadcast_disable: default_shortcut_emergency_broadcast_disable(),
        }
    }
}

impl Default for TerminalSettings {
    fn default() -> Self {
        Self {
            scrollback_lines: default_scrollback(),
            cursor_blink: true,
            copy_on_select: false,
            remote_copy: false,
            middle_click_paste: None,
            ctrl_copy_paste: false,
            default_shell: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SshSettings {
    #[serde(default = "default_true")]
    pub reconnect_enabled: bool,
    #[serde(default = "default_reconnect_attempts")]
    pub reconnect_attempts: u8,
    #[serde(default = "default_connect_timeout")]
    pub connect_timeout_ms: u64,
}

impl Default for SshSettings {
    fn default() -> Self {
        Self {
            reconnect_enabled: true,
            reconnect_attempts: default_reconnect_attempts(),
            connect_timeout_ms: default_connect_timeout(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NetworkSettings {
    #[serde(default = "default_diagnostic_timeout")]
    pub diagnostic_timeout_ms: u64,
    #[serde(default = "default_scan_concurrency")]
    pub scan_concurrency: u16,
}

impl Default for NetworkSettings {
    fn default() -> Self {
        Self {
            diagnostic_timeout_ms: default_diagnostic_timeout(),
            scan_concurrency: default_scan_concurrency(),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AppSettings {
    #[serde(default)]
    pub general: GeneralSettings,
    #[serde(default)]
    pub appearance: AppearanceSettings,
    #[serde(default)]
    pub terminal: TerminalSettings,
    #[serde(default)]
    pub keyboard: KeyboardSettings,
    #[serde(default)]
    pub ssh: SshSettings,
    #[serde(default)]
    pub network: NetworkSettings,
    // The rest is left out while it has its default, so versions without it
    // can still read the file.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub monitoring_servers: Vec<MonitoringServer>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub saved_logins: Vec<SavedLogin>,
    #[serde(default, skip_serializing_if = "is_default")]
    pub logging: LoggingSettings,
    #[serde(default, skip_serializing_if = "is_default")]
    pub files: FileSettings,
    #[serde(default, skip_serializing_if = "is_default")]
    pub highlight: HighlightSettings,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub color_schemes: Vec<ColorScheme>,
    /// Marks of session folders, by the path of the folder.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub folder_marks: BTreeMap<String, FolderMarks>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub workspaces: Vec<Workspace>,
    /// Tunnels that run without a tab.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tunnels: Vec<SavedTunnel>,
    /// AI tools on this computer. Off by default.
    #[serde(default, skip_serializing_if = "is_default")]
    pub agents: AgentSettings,
    #[serde(default, skip_serializing_if = "is_default")]
    pub updates: UpdateSettings,
}

/// The look for a new version of MobaRust.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateSettings {
    /// Look by itself, at most once a day.
    pub check: bool,
    /// The user does not want to hear of this version again.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skipped: Option<String>,
}

impl Default for UpdateSettings {
    fn default() -> Self {
        Self {
            check: true,
            skipped: None,
        }
    }
}

fn is_default<T: Default + PartialEq>(value: &T) -> bool {
    *value == T::default()
}

/// One login that many sessions use. Its password is in the vault as
/// `login.<id>`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SavedLogin {
    pub id: Uuid,
    pub name: String,
    pub username: String,
}

impl SavedLogin {
    fn is_valid(&self) -> bool {
        [&self.name, &self.username].into_iter().all(|text| {
            !text.trim().is_empty() && text.len() <= 200 && !text.chars().any(char::is_control)
        })
    }
}

/// A central Splunk or PRTG server. Its API key is in the vault, not here.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MonitoringServer {
    pub id: Uuid,
    pub kind: MonitoringServerKind,
    pub url: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MonitoringServerKind {
    Splunk,
    Prtg,
}

impl MonitoringServer {
    /// Only an https host with an optional port and path. The key is sent there.
    pub fn validate(&self) -> Result<(), SettingsValidationError> {
        let valid = self.url.len() <= 1_000
            && self.url.strip_prefix("https://").is_some_and(|rest| {
                rest.starts_with(|first: char| first.is_ascii_alphanumeric() || first == '[')
                    && rest
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || "-._~:/[]%".contains(c))
            });
        valid
            .then_some(())
            .ok_or(SettingsValidationError::InvalidMonitoringServer)
    }
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum SettingsValidationError {
    #[error("terminal font size must be between 8 and 32")]
    InvalidFontSize,
    #[error("terminal scrollback must be between 100 and 100000 lines")]
    InvalidScrollback,
    #[error("the default shell is not a valid name")]
    InvalidDefaultShell,
    #[error("SSH reconnect attempts must be between 0 and 10")]
    InvalidReconnectAttempts,
    #[error("SSH connect timeout must be between 100 and 60000 milliseconds")]
    InvalidConnectTimeout,
    #[error("diagnostic timeout must be between 50 and 60000 milliseconds")]
    InvalidDiagnosticTimeout,
    #[error("scan concurrency must be between 1 and 128")]
    InvalidScanConcurrency,
    #[error("a monitoring server needs an address like https://prtg.example.com")]
    InvalidMonitoringServer,
    #[error("a saved login needs a name and a username")]
    InvalidSavedLogin,

    #[error("the interface size must be between 100 and 200 percent")]
    InvalidInterfaceSize,
    #[error("a folder has marks that are not valid")]
    InvalidFolderMarks,
    #[error("the skipped version is not valid")]
    InvalidSkippedVersion,
    #[error("the list of AI tools is not valid")]
    InvalidAgentTool,
    #[error("a workspace needs a name and between 1 and 100 tabs")]
    InvalidWorkspace,
    #[error("{0}")]
    InvalidTunnel(&'static str),
    #[error("only 20 monitoring servers can be saved")]
    TooManyMonitoringServers,
    #[error("{0}")]
    InvalidLogging(&'static str),
    #[error("the highlighting rules are too long")]
    InvalidHighlighting,
    #[error("{0}")]
    InvalidColorScheme(&'static str),
    #[error("keyboard shortcut is invalid")]
    InvalidShortcut,
    #[error("keyboard shortcuts must not collide")]
    DuplicateShortcut,
}

impl AppSettings {
    pub fn validate(&self) -> Result<(), SettingsValidationError> {
        if !(8..=32).contains(&self.appearance.font_size) {
            return Err(SettingsValidationError::InvalidFontSize);
        }
        if !(100..=200).contains(&self.appearance.interface_size) {
            return Err(SettingsValidationError::InvalidInterfaceSize);
        }
        if self.folder_marks.len() > 2_000
            || !self.folder_marks.iter().all(|(path, marks)| {
                !path.is_empty()
                    && path.len() <= 512
                    && !path.chars().any(char::is_control)
                    && marks.is_valid()
            })
        {
            return Err(SettingsValidationError::InvalidFolderMarks);
        }
        if self
            .updates
            .skipped
            .as_ref()
            .is_some_and(|version| version.len() > 64)
        {
            return Err(SettingsValidationError::InvalidSkippedVersion);
        }
        if !self.agents.is_valid() {
            return Err(SettingsValidationError::InvalidAgentTool);
        }
        if self.workspaces.len() > Workspace::MAX
            || !self.workspaces.iter().all(Workspace::is_valid)
        {
            return Err(SettingsValidationError::InvalidWorkspace);
        }
        if self.tunnels.len() > MAX_SAVED_TUNNELS {
            return Err(SettingsValidationError::InvalidTunnel(
                "there can be up to 200 saved tunnels",
            ));
        }
        self.tunnels
            .iter()
            .try_for_each(SavedTunnel::validate)
            .map_err(SettingsValidationError::InvalidTunnel)?;
        if !(100..=100_000).contains(&self.terminal.scrollback_lines) {
            return Err(SettingsValidationError::InvalidScrollback);
        }
        if self.terminal.default_shell.as_ref().is_some_and(|shell| {
            shell.is_empty() || shell.len() > 128 || shell.chars().any(char::is_control)
        }) {
            return Err(SettingsValidationError::InvalidDefaultShell);
        }
        if self.ssh.reconnect_attempts > 10 {
            return Err(SettingsValidationError::InvalidReconnectAttempts);
        }
        if !(100..=60_000).contains(&self.ssh.connect_timeout_ms) {
            return Err(SettingsValidationError::InvalidConnectTimeout);
        }
        if !(50..=60_000).contains(&self.network.diagnostic_timeout_ms) {
            return Err(SettingsValidationError::InvalidDiagnosticTimeout);
        }
        if !(1..=128).contains(&self.network.scan_concurrency) {
            return Err(SettingsValidationError::InvalidScanConcurrency);
        }
        if self.monitoring_servers.len() > 20 {
            return Err(SettingsValidationError::TooManyMonitoringServers);
        }
        for server in &self.monitoring_servers {
            server.validate()?;
        }
        if self.saved_logins.len() > 500 || !self.saved_logins.iter().all(SavedLogin::is_valid) {
            return Err(SettingsValidationError::InvalidSavedLogin);
        }
        self.logging
            .validate()
            .map_err(SettingsValidationError::InvalidLogging)?;
        if self.highlight.rules.len() > HighlightSettings::MAX_RULES_BYTES {
            return Err(SettingsValidationError::InvalidHighlighting);
        }
        ColorScheme::validate_all(&self.color_schemes)
            .map_err(SettingsValidationError::InvalidColorScheme)?;
        let mut signatures = HashSet::new();
        for shortcut in self.keyboard.shortcuts() {
            if !valid_shortcut(shortcut) {
                return Err(SettingsValidationError::InvalidShortcut);
            }
            if !signatures.insert(shortcut_signature(shortcut)) {
                return Err(SettingsValidationError::DuplicateShortcut);
            }
        }
        Ok(())
    }
}

fn default_true() -> bool {
    true
}

fn default_font_size() -> u16 {
    13
}

fn default_interface_size() -> u16 {
    100
}

fn is_default_interface_size(size: &u16) -> bool {
    *size == default_interface_size()
}

fn default_scrollback() -> u32 {
    5_000
}

fn default_reconnect_attempts() -> u8 {
    3
}

fn default_connect_timeout() -> u64 {
    12_000
}

fn default_diagnostic_timeout() -> u64 {
    1_500
}

fn default_scan_concurrency() -> u16 {
    32
}

fn valid_shortcut(shortcut: &str) -> bool {
    let parts = shortcut.split('+').collect::<Vec<_>>();
    if parts.is_empty()
        || parts
            .iter()
            .any(|part| part.trim() != *part || part.is_empty())
    {
        return false;
    }
    let mut modifiers = HashSet::new();
    let mut key = None;
    for part in parts {
        match part {
            "Mod" | "Ctrl" | "Alt" | "Shift" => {
                if !modifiers.insert(part) {
                    return false;
                }
            }
            "Tab" | "Escape" | "Enter" | "Backspace" | "Delete" | "Space" | "ArrowUp"
            | "ArrowDown" | "ArrowLeft" | "ArrowRight" | "PageUp" | "PageDown" => {
                if key.replace(part).is_some() {
                    return false;
                }
            }
            value if value.len() == 1 && value.as_bytes()[0].is_ascii_alphanumeric() => {
                if key.replace(value).is_some() {
                    return false;
                }
            }
            _ => return false,
        }
    }
    key.is_some() && !(modifiers.contains("Mod") && modifiers.contains("Ctrl"))
}

fn shortcut_signature(shortcut: &str) -> String {
    let parts = shortcut.split('+').collect::<Vec<_>>();
    let mut signature = String::new();
    for modifier in ["Mod", "Ctrl", "Alt", "Shift"] {
        if parts.contains(&modifier) {
            signature.push_str(modifier);
            signature.push('+');
        }
    }
    let key = parts.last().expect("validated shortcuts always have a key");
    signature.push_str(&key.to_ascii_lowercase());
    signature
}

fn default_shortcut_new_terminal() -> String {
    "Mod+N".into()
}

fn default_shortcut_quick_connect() -> String {
    "Mod+K".into()
}

fn default_shortcut_command_palette() -> String {
    "Mod+Shift+P".into()
}

fn default_shortcut_close_tab() -> String {
    "Mod+W".into()
}

fn default_shortcut_next_tab() -> String {
    "Ctrl+Tab".into()
}

fn default_shortcut_previous_tab() -> String {
    "Ctrl+Shift+Tab".into()
}

fn default_shortcut_split_right() -> String {
    "Mod+Shift+ArrowRight".into()
}

fn default_shortcut_split_down() -> String {
    "Mod+Shift+ArrowDown".into()
}

fn default_shortcut_focus_pane() -> String {
    "Mod+1".into()
}

fn default_shortcut_search_terminal() -> String {
    "Mod+F".into()
}

fn default_shortcut_search_sessions() -> String {
    "Mod+Shift+S".into()
}

fn is_default_shortcut_search_sessions(shortcut: &str) -> bool {
    shortcut == "Mod+Shift+S"
}

fn default_shortcut_toggle_sidebar() -> String {
    "Mod+Shift+B".into()
}

fn default_shortcut_open_macros() -> String {
    "Mod+Shift+M".into()
}

fn default_shortcut_emergency_broadcast_disable() -> String {
    "Escape".into()
}

#[cfg(test)]
mod tests {
    use super::{AppSettings, MonitoringServer, MonitoringServerKind, SettingsValidationError};

    #[test]
    fn monitoring_servers_need_a_plain_https_address() {
        let valid = |url: &str| {
            MonitoringServer {
                id: uuid::Uuid::nil(),
                kind: MonitoringServerKind::Prtg,
                url: url.into(),
            }
            .validate()
            .is_ok()
        };
        assert!(valid("https://splunk.example.com:8089"));
        assert!(valid("https://[::1]/prtg"));
        for url in [
            "http://prtg.example.com",
            "https://",
            "https://a@b",
            "https://a?b=c",
            "https://a\"\noutput = \"x",
        ] {
            assert!(!valid(url), "{url}");
        }
        let saved = serde_json::to_string(&AppSettings::default()).unwrap();
        assert!(!saved.contains("monitoringServers"));
        assert!(!saved.contains("savedLogins"));
        assert!(!saved.contains("logging"));
        assert!(!saved.contains("files"));
    }

    #[test]
    fn defaults_are_safe_and_valid() {
        let settings = AppSettings::default();
        settings.validate().unwrap();
        assert!(settings.general.confirm_multiline_paste);
        assert_eq!(settings.terminal.scrollback_lines, 5_000);
        assert_eq!(settings.keyboard.command_palette, "Mod+Shift+P");
        assert_eq!(settings.keyboard.search_sessions, "Mod+Shift+S");
        let saved = serde_json::to_string(&settings).unwrap();
        assert!(!saved.contains("searchSessions"));
    }

    #[test]
    fn unsafe_ranges_are_rejected() {
        let mut settings = AppSettings::default();
        settings.appearance.font_size = 100;
        assert_eq!(
            settings.validate(),
            Err(SettingsValidationError::InvalidFontSize)
        );
        settings = AppSettings::default();
        settings.network.scan_concurrency = 0;
        assert_eq!(
            settings.validate(),
            Err(SettingsValidationError::InvalidScanConcurrency)
        );
        settings = AppSettings::default();
        settings.keyboard.quick_connect = "Mod+Shift+Unknown".into();
        assert_eq!(
            settings.validate(),
            Err(SettingsValidationError::InvalidShortcut)
        );
        settings.keyboard.quick_connect = settings.keyboard.new_terminal.clone();
        assert_eq!(
            settings.validate(),
            Err(SettingsValidationError::DuplicateShortcut)
        );
        settings.keyboard.quick_connect = "Mod+Mod+K".into();
        assert_eq!(
            settings.validate(),
            Err(SettingsValidationError::InvalidShortcut)
        );
        settings.keyboard.quick_connect = "Mod+Ctrl+K".into();
        assert_eq!(
            settings.validate(),
            Err(SettingsValidationError::InvalidShortcut)
        );
        settings.keyboard.quick_connect = "Shift+Mod+k".into();
        settings.keyboard.new_terminal = "Mod+Shift+K".into();
        assert_eq!(
            settings.validate(),
            Err(SettingsValidationError::DuplicateShortcut)
        );
        settings = AppSettings::default();
        settings.keyboard.search_sessions = "Mod+Shift+Unknown".into();
        assert_eq!(
            settings.validate(),
            Err(SettingsValidationError::InvalidShortcut)
        );
        settings.keyboard.search_sessions = settings.keyboard.toggle_sidebar.clone();
        assert_eq!(
            settings.validate(),
            Err(SettingsValidationError::DuplicateShortcut)
        );
        settings.keyboard.search_sessions = "Mod+Shift+O".into();
        settings.validate().unwrap();
        let saved = serde_json::to_string(&settings).unwrap();
        assert!(saved.contains("\"searchSessions\":\"Mod+Shift+O\""));
    }
}
