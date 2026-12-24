//! What a user puts on sessions and folders to tell them apart.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::SessionRecord;

/// Where a session belongs, such as production.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SessionEnvironment {
    /// Empty when a session does not belong to the environment of its folder.
    pub label: String,
    #[serde(default)]
    pub color: EnvironmentColor,
    /// Ask before pasting, broadcasting, deleting, overwriting, reconnecting
    /// and closing.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub guarded: bool,
    /// Color the background of the terminal as well.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub tint: bool,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EnvironmentColor {
    #[default]
    Red,
    Amber,
    Green,
    Blue,
    Violet,
}

impl SessionEnvironment {
    pub(crate) fn is_valid(&self) -> bool {
        self.label.chars().count() <= 24 && !self.label.chars().any(char::is_control)
    }
}

/// The name of a built-in picture. A version without it shows a server.
pub(crate) fn icon_is_valid(icon: &str) -> bool {
    (1..=24).contains(&icon.len()) && icon.bytes().all(|byte| byte.is_ascii_lowercase())
}

/// The sessions in a folder, and in the folders below it, have its marks.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct FolderMarks {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub environment: Option<SessionEnvironment>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
}

/// The environment of a session: its own, or that of the closest folder.
pub fn environment_of<'a>(
    session: &'a SessionRecord,
    marks: &'a BTreeMap<String, FolderMarks>,
) -> Option<&'a SessionEnvironment> {
    let around = || {
        let mut folder = session.folder.as_deref().unwrap_or("Unfiled");
        loop {
            if let Some(found) = marks
                .get(folder)
                .and_then(|marks| marks.environment.as_ref())
            {
                return Some(found);
            }
            folder = folder.rsplit_once('/')?.0;
        }
    };
    session
        .options
        .environment
        .as_ref()
        .or_else(around)
        .filter(|environment| !environment.label.is_empty())
}

impl FolderMarks {
    pub(crate) fn is_valid(&self) -> bool {
        self.environment
            .as_ref()
            .is_none_or(SessionEnvironment::is_valid)
            && self.icon.as_deref().is_none_or(icon_is_valid)
    }
}
