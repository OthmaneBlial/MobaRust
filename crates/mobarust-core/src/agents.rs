//! Which AI tools may talk to the app. What they may reach is never saved.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub const MAX_AGENT_TOOLS: usize = 16;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentSettings {
    pub enabled: bool,
    pub tools: Vec<AgentTool>,
}

/// One tool on this computer. Its id is in the setup of the tool.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentTool {
    pub id: Uuid,
    pub name: String,
    /// The user has seen its first call and accepted it.
    #[serde(default)]
    pub paired: bool,
}

impl AgentSettings {
    pub(crate) fn is_valid(&self) -> bool {
        self.tools.len() <= MAX_AGENT_TOOLS
            && self.tools.iter().enumerate().all(|(index, tool)| {
                !tool.name.trim().is_empty()
                    && tool.name.chars().count() <= 40
                    && !tool.name.chars().any(char::is_control)
                    && !self.tools[..index].iter().any(|other| other.id == tool.id)
            })
    }
}
