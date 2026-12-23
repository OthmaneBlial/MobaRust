use serde::{Deserialize, Serialize};

use crate::FilesPanel;

/// What happens to files whose names are already in use.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FileConflict {
    #[default]
    Ask,
    Overwrite,
    Skip,
    Rename,
    Newer,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct FileSettings {
    /// `None` is the Downloads folder of the computer.
    pub download_folder: Option<String>,
    pub ask_download_folder: bool,
    pub conflict: FileConflict,
    /// Compare SHA-256 sums after copying when the server can.
    pub verify: bool,
    pub keep_attributes: bool,
    /// The program or command that opens server files. `None` is a usual one.
    pub editor: Option<String>,
    /// A double click opens it instead of the built-in editor.
    pub own_editor_first: bool,
    /// `None` keeps the panel as the user left it.
    pub panel: Option<FilesPanel>,
}

impl Default for FileSettings {
    fn default() -> Self {
        Self {
            download_folder: None,
            ask_download_folder: true,
            conflict: FileConflict::default(),
            verify: true,
            keep_attributes: true,
            editor: None,
            own_editor_first: false,
            panel: None,
        }
    }
}
