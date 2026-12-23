//! What the user asks of session logs. Writing them is the desktop's job.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LogFormat {
    /// The lines the screen showed, without escape codes.
    #[default]
    Text,
    /// Everything the program sent, escape codes included.
    Raw,
    /// The lines the screen showed, with their colours.
    Html,
}

impl LogFormat {
    pub fn extension(self) -> &'static str {
        match self {
            Self::Text => "log",
            Self::Raw => "raw",
            Self::Html => "html",
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LogTimestamps {
    #[default]
    None,
    Local,
    Utc,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct LoggingSettings {
    pub enabled: bool,
    pub format: LogFormat,
    pub timestamps: LogTimestamps,
    /// Path below the log folder, without its extension.
    pub file_name: String,
    /// `None` is the `logs` folder beside the other application data.
    pub folder: Option<String>,
    /// Add to a file of the same name instead of starting a new one.
    pub append: bool,
    /// A first and last line that name the session and the times.
    pub header: bool,
    /// Go on in a new file at this size; 0 never does.
    pub rotate_mb: u32,
    /// Remove the oldest logs above this size; 0 keeps all of them.
    pub total_mb: u32,
}

impl Default for LoggingSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            format: LogFormat::default(),
            timestamps: LogTimestamps::default(),
            file_name: "{folder}/{session}_{date}_{time}".into(),
            folder: None,
            append: false,
            header: true,
            rotate_mb: 100,
            total_mb: 0,
        }
    }
}

pub const LOG_NAME_FIELDS: [&str; 6] = ["folder", "host", "user", "session", "date", "time"];
const MAX_LOG_NAME_BYTES: usize = 200;

impl LoggingSettings {
    /// Returns what is wrong, in words for the settings window.
    pub fn validate(&self) -> Result<(), &'static str> {
        let name = self.file_name.trim();
        if name.is_empty() || name.len() > MAX_LOG_NAME_BYTES || name.chars().any(char::is_control)
        {
            return Err("the log file name must have between 1 and 200 characters");
        }
        if name
            .split(['/', '\\'])
            .any(|part| matches!(part.trim(), "" | "." | ".."))
        {
            return Err("the log file name must stay inside the log folder");
        }
        let mut rest = name;
        while let Some(start) = rest.find('{') {
            let end = rest[start..].find('}').map(|end| start + end);
            if end.is_none_or(|end| !LOG_NAME_FIELDS.contains(&&rest[start + 1..end])) {
                return Err(
                    "the log file name can use {folder}, {host}, {user}, {session}, {date} and {time}",
                );
            }
            rest = &rest[end.unwrap_or(start) + 1..];
        }
        if self.folder.as_deref().is_some_and(|folder| {
            folder.trim().is_empty() || folder.len() > 4_096 || folder.chars().any(char::is_control)
        }) {
            return Err("the log folder is not a usable path");
        }
        if self.rotate_mb > 10_000 || self.total_mb > 10_000_000 {
            return Err("the log size limits are too large");
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::LoggingSettings;

    #[test]
    fn a_log_name_uses_known_fields_and_stays_in_its_folder() {
        assert!(LoggingSettings::default().validate().is_ok());
        let valid = |name: &str| {
            LoggingSettings {
                file_name: name.into(),
                ..LoggingSettings::default()
            }
            .validate()
            .is_ok()
        };
        assert!(valid("{date}/{user}@{host}"));
        for name in [
            "",
            "/absolute",
            "../up",
            "a/../b",
            "a//b",
            "a/",
            "..\\up",
            "{nam}",
            "{session",
            "a\nb",
        ] {
            assert!(!valid(name), "{name:?}");
        }
    }
}
