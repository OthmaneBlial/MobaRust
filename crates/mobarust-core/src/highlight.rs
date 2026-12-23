//! Which words of the terminal output get a color. Finding them is the desktop's job.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum HighlightSet {
    #[default]
    Off,
    /// Errors, warnings, good news and addresses.
    Generic,
    /// `Generic` and what Linux system logs print.
    Linux,
    /// `Generic` and what switches, routers and firewalls print.
    Network,
    /// Only the user's own rules.
    Custom,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct HighlightSettings {
    pub set: HighlightSet,
    /// The user's own rules, one per line: a color, then a regular expression.
    pub rules: String,
}

impl HighlightSettings {
    pub const MAX_RULES_BYTES: usize = 20_000;
}
