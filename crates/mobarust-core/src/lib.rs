//! Protocol-neutral primitives shared by the MobaRust desktop shell and future
//! SSH/SFTP adapters. Secrets intentionally never appear in these types.

mod agents;
pub mod audit;
pub mod color_scheme;
mod desktop;
pub mod files;
mod forwards;
mod ftp;
pub mod highlight;
pub mod lifecycle;
pub mod logging;
pub mod r#macro;
mod marks;
pub mod options;
pub mod screen_text;
pub mod session;
pub mod settings;
pub mod sign_in;
pub mod snippet;
pub mod ssh_options;
pub mod terminal;
pub mod transfer;
mod web;
mod workspace;

pub use agents::{AgentSettings, AgentTool, MAX_AGENT_TOOLS};
pub use audit::{AuditEvent, AuditEventKind};
pub use color_scheme::ColorScheme;
pub use desktop::DesktopOptions;
pub use files::{FileConflict, FileSettings};
pub use forwards::{ForwardKind, MAX_FORWARDS, PortForward, SavedTunnel};
pub use ftp::{FtpOptions, FtpSecurity};
pub use highlight::{HighlightSet, HighlightSettings};
pub use lifecycle::{ConnectionEvent, ConnectionLifecycle, ConnectionState, TransitionError};
pub use logging::{LOG_NAME_FIELDS, LogFormat, LogTimestamps, LoggingSettings};
pub use r#macro::{
    MAX_MACRO_ACTIONS, MAX_MACRO_TEXT_BYTES, MAX_MACRO_WAIT_MILLISECONDS, MacroAction,
    MacroApprovalPolicy, MacroKey, MacroRecord, MacroValidationError,
};
pub use marks::{EnvironmentColor, FolderMarks, SessionEnvironment, environment_of};
pub use options::SessionOptions;
pub use screen_text::{ScreenLine, ScreenText, html_style_sheet};
pub use session::{
    AuthMethod, DEFAULT_VNC_QUALITY, JumpHostRecord, MAX_SERVER_ALIVE_INTERVAL_SECONDS,
    MAX_SESSION_ENVIRONMENT_ENTRIES, MAX_SESSION_ENVIRONMENT_NAME_BYTES,
    MAX_SESSION_ENVIRONMENT_TOTAL_BYTES, MAX_SESSION_ENVIRONMENT_VALUE_BYTES,
    MAX_SESSION_STARTUP_COMMAND_BYTES, MAX_SESSION_STARTUP_DIRECTORY_BYTES, MAX_SSH_JUMP_HOSTS,
    Protocol, RdpGatewayProfile, RemoteDesktopProfile, SerialProfile, SessionId, SessionRecord,
    SessionValidationError, TelnetProfile, validate_agent_path, validate_session_environment,
    validate_session_startup,
};
pub use settings::{
    AppSettings, AppearanceSettings, GeneralSettings, KeyboardSettings, MonitoringServer,
    MonitoringServerKind, NetworkSettings, SavedLogin, SettingsValidationError, SshSettings,
    TerminalSettings, ThemePreference,
};
pub use sign_in::{MAX_SIGN_IN_STEPS, SignInStep, sign_in_steps_are_valid};
pub use snippet::{SnippetRecord, SnippetValidationError};
pub use ssh_options::{
    FilesPanel, Mosh, OldAlgorithms, Proxy, ProxyServer, ShellStart, SshOptions,
    split_simple_command,
};
pub use terminal::{
    MAX_TERMINAL_INPUT_BYTES, OutputBatcher, OutputChunk, TerminalInputError, Utf8OutputDecoder,
    validate_terminal_input,
};
pub use transfer::{TransferEvent, TransferLifecycle, TransferState};
pub use web::WebOptions;
pub use workspace::{SplitDirection, Workspace, WorkspaceLayout, WorkspaceTab};
