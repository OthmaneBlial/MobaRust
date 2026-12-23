//! Choices one saved session makes for itself.

use crate::{HighlightSet, LogFormat};
use serde::{Deserialize, Serialize};

/// Every field is left out of the file while it has its default, so sessions
/// that use none of them stay readable for versions that do not know them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct SessionOptions {
    /// Write a session log; `None` follows the application setting.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub log: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub log_format: Option<LogFormat>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub highlight: Option<HighlightSet>,
}

impl SessionOptions {
    pub fn is_default(&self) -> bool {
        *self == Self::default()
    }
}
