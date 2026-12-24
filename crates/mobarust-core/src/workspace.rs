//! Named sets of tabs. They hold no address and no secret: a tab names a saved
//! session or a local shell.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Workspace {
    pub id: Uuid,
    pub name: String,
    /// Tabs open without connecting; each connects when the user asks for it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub cold: bool,
    pub tabs: Vec<WorkspaceTab>,
    /// The tabs that share the terminal area.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub splits: Vec<WorkspaceLayout>,
    #[serde(default)]
    pub active: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkspaceTab {
    pub label: String,
    /// The user chose this name, so the title of the shell does not replace it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub renamed: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub pinned: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// A saved session. Without one the tab is a local shell.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shell: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
}

/// Leaves are places in the list of tabs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub enum WorkspaceLayout {
    Tab(usize),
    Split {
        direction: SplitDirection,
        /// How much of the area the first part has, in percent.
        ratio: u8,
        first: Box<WorkspaceLayout>,
        second: Box<WorkspaceLayout>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SplitDirection {
    Right,
    Down,
}

impl WorkspaceLayout {
    /// Adds the tabs of this layout; false when one is unknown or used twice.
    fn collect(&self, seen: &mut [bool]) -> bool {
        match self {
            Self::Tab(index) => seen
                .get_mut(*index)
                .is_some_and(|used| !std::mem::replace(used, true)),
            Self::Split {
                ratio,
                first,
                second,
                ..
            } => (1..=99).contains(ratio) && first.collect(seen) && second.collect(seen),
        }
    }
}

impl Workspace {
    pub const MAX: usize = 100;
    const MAX_TABS: usize = 100;

    pub(crate) fn is_valid(&self) -> bool {
        let short = |text: &str, max: usize| {
            !text.trim().is_empty() && text.len() <= max && !text.chars().any(char::is_control)
        };
        let short_or_none =
            |text: &Option<String>, max| text.as_deref().is_none_or(|text| short(text, max));
        let mut seen = vec![false; self.tabs.len()];
        short(&self.name, 100)
            && (1..=Self::MAX_TABS).contains(&self.tabs.len())
            && self.tabs.iter().all(|tab| {
                short(&tab.label, 400)
                    && short_or_none(&tab.color, 20)
                    && short_or_none(&tab.session, 128)
                    && short_or_none(&tab.shell, 128)
                    && short_or_none(&tab.folder, 4096)
            })
            && self.splits.iter().all(|split| split.collect(&mut seen))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_workspace_is_read_and_checked() {
        let text = r#"{"id":"6f0f1c3e-3c1c-4a4e-9d8f-1f2d3c4b5a60","name":"Lab","tabs":[
            {"label":"one","session":"a"},{"label":"two","shell":"zsh","folder":"/srv"}],
            "splits":[{"direction":"right","ratio":50,"first":0,"second":1}],"active":1}"#;
        let workspace: Workspace = serde_json::from_str(text).unwrap();
        assert!(workspace.is_valid());
        let written = serde_json::to_string(&workspace).unwrap();
        assert_eq!(
            serde_json::from_str::<Workspace>(&written).unwrap(),
            workspace
        );
        for (from, to) in [
            (r#""second":1"#, r#""second":2"#),
            (r#""second":1"#, r#""second":0"#),
            (r#""ratio":50"#, r#""ratio":0"#),
            (r#""name":"Lab""#, r#""name":" ""#),
        ] {
            let broken: Workspace = serde_json::from_str(&text.replace(from, to)).unwrap();
            assert!(!broken.is_valid(), "{to}");
        }
    }
}
