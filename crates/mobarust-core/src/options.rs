//! Choices one saved session makes for itself.

use crate::{
    DesktopOptions, FtpOptions, HighlightSet, LogFormat, SessionEnvironment, SignInStep,
    SshOptions, WebOptions,
};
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
    /// The id of a built-in color scheme, or `my:` and the id of one the user has.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color_scheme: Option<String>,
    #[serde(skip_serializing_if = "SshOptions::is_default")]
    pub ssh: SshOptions,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub sign_in: Vec<SignInStep>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ftp: Option<FtpOptions>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub web: Option<WebOptions>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub desktop: Option<DesktopOptions>,
    /// `None` follows the folder of the session.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub environment: Option<SessionEnvironment>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
}

impl SessionOptions {
    pub fn is_default(&self) -> bool {
        *self == Self::default()
    }

    pub(crate) fn is_valid(&self) -> bool {
        self.color_scheme
            .as_deref()
            .is_none_or(|id| id.len() <= 100 && !id.chars().any(char::is_control))
            && crate::sign_in_steps_are_valid(&self.sign_in)
            && self.ftp.as_ref().is_none_or(FtpOptions::is_valid)
            && self.web.as_ref().is_none_or(WebOptions::is_valid)
            && self.desktop.as_ref().is_none_or(DesktopOptions::is_valid)
            && self
                .environment
                .as_ref()
                .is_none_or(SessionEnvironment::is_valid)
            && self.icon.as_deref().is_none_or(crate::marks::icon_is_valid)
    }
}
