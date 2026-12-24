//! A terminal over Mosh. SSH signs in and starts the server; the Mosh client of
//! this computer then runs in a local terminal.

use std::path::PathBuf;

use portable_pty::CommandBuilder;
use tauri::State;

use super::*;
use crate::CredentialResolver;
use crate::terminal::TerminalManager;

const PLACES: [&str; 4] = [
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/opt/local/bin",
    "/usr/bin",
];

/// An app started from the desktop often has a short search path.
fn client() -> Option<PathBuf> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    std::env::split_paths(&path)
        .chain(PLACES.map(PathBuf::from))
        .map(|folder| folder.join("mosh-client"))
        .find(|file| file.is_file())
}

fn missing_client() -> SshManagerError {
    SshManagerError::Mosh(
        if cfg!(windows) {
            "Mosh does not run on Windows. Turn it off in this session, or use it inside WSL."
        } else if cfg!(target_os = "macos") {
            "Mosh is not installed on this computer. Install it with “brew install mosh”, or turn Mosh off in this session."
        } else {
            "Mosh is not installed on this computer. Install the package mosh, or turn Mosh off in this session."
        }
        .into(),
    )
}

fn command(client: PathBuf, server: &mobarust_ssh::MoshServer) -> CommandBuilder {
    let mut command = CommandBuilder::new(client);
    command.arg(server.address.to_string());
    command.arg(server.port.to_string());
    // Mosh takes its key only this way. It never stands on the command line.
    command.env("MOSH_KEY", &server.key);
    command.env("MOSH_TITLE_NOPREFIX", "1");
    command.env("TERM", "xterm-256color");
    command.env("COLORTERM", "truecolor");
    let speaks_utf8 = ["LC_ALL", "LC_CTYPE", "LANG"]
        .into_iter()
        .filter_map(|name| std::env::var(name).ok())
        .find(|value| !value.is_empty())
        .is_some_and(|value| value.to_lowercase().replace('-', "").ends_with("utf8"));
    if !speaks_utf8 {
        command.env(
            "LC_ALL",
            if cfg!(target_os = "macos") {
                "en_US.UTF-8"
            } else {
                "C.UTF-8"
            },
        );
    }
    command
}

impl SshManager {
    async fn start_mosh(
        &self,
        vault: &dyn CredentialLookup,
        request: &SshConnectRequest,
        auth_events: &Channel<SshAuthEvent>,
    ) -> Result<mobarust_ssh::MoshServer, SshManagerError> {
        validate_ssh_connection_policy(request)?;
        let mut shutdown = self.shutdown.subscribe();
        let start = async {
            let connection = connect_transport(vault, request, self, auth_events, None).await?;
            let ports = request.ssh.mosh.and_then(|mosh| mosh.ports);
            let server = connection.start_mosh(ports).await;
            let _ = tokio::time::timeout(Duration::from_secs(2), connection.disconnect()).await;
            Ok(server?)
        };
        tokio::select! {
            biased;
            _ = shutdown.changed() => Err(SshManagerError::Closed),
            server = start => server,
        }
    }
}

#[tauri::command]
pub async fn mosh_connect(
    app: AppHandle,
    manager: State<'_, SshManager>,
    terminals: State<'_, TerminalManager>,
    vault: State<'_, CredentialResolver>,
    request: SshConnectRequest,
    auth_events: Channel<SshAuthEvent>,
) -> Result<SshConnectResponse, crate::SshConnectFailure> {
    let explain = crate::SshConnectFailure::explainer(&request);
    let connect = async {
        let client = client().ok_or_else(missing_client)?;
        if !request.jump_hosts.is_empty() || request.ssh.proxy.is_some() {
            return Err(SshManagerError::Mosh(
                "Mosh needs a direct way to the server. This session uses a proxy or a jump host."
                    .into(),
            ));
        }
        let server = manager
            .start_mosh(vault.inner(), &request, &auth_events)
            .await?;
        let typed = (request.ssh.start == mobarust_core::ShellStart::Shell)
            .then(|| request.startup_command.clone())
            .flatten();
        let size = |cells: u32| u16::try_from(cells).unwrap_or(u16::MAX);
        let terminal_id = terminals
            .start(
                app,
                size(request.cols),
                size(request.rows),
                command(client, &server),
                typed,
            )
            .map_err(|error| SshManagerError::Mosh(error.to_string()))?;
        Ok(SshConnectResponse {
            terminal_id,
            host: request.host.clone(),
        })
    };
    connect.await.map_err(explain)
}
