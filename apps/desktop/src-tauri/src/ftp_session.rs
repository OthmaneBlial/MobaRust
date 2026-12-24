//! FTP sessions. They have files only, and share the queue, the copies and the
//! way to close with SSH sessions.

use mobarust_core::FtpSecurity;
use mobarust_ftp::{FtpError, FtpServer, FtpServerOptions, RefusedCertificate};

use super::*;
use mobarust_ssh::Secret;
use zeroize::Zeroizing;

const FILES_ONLY: &str = "An FTP session has files only.";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FtpConnectRequest {
    pub host: String,
    pub port: u16,
    pub username: String,
    /// Without one the user is asked, except for the public name `anonymous`.
    #[serde(default)]
    pub credential_id: Option<String>,
    pub security: FtpSecurity,
    #[serde(default)]
    pub trusted_certificate: Option<String>,
    #[serde(default)]
    pub connect_timeout_ms: Option<u64>,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FtpConnectFailure {
    message: String,
    /// A certificate the user may trust by its fingerprint.
    #[serde(skip_serializing_if = "Option::is_none")]
    certificate: Option<FtpCertificate>,
    #[serde(skip_serializing_if = "Option::is_none")]
    refused_credential: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FtpCertificate {
    fingerprint: String,
    reason: String,
}

impl From<SshManagerError> for FtpConnectFailure {
    fn from(error: SshManagerError) -> Self {
        Self {
            message: error.to_string(),
            ..Self::default()
        }
    }
}

fn failure(error: FtpError, credential_id: Option<String>) -> FtpConnectFailure {
    let message = error.to_string();
    match error {
        // A changed certificate is not offered: it stops the connection.
        FtpError::Certificate(RefusedCertificate {
            fingerprint,
            reason,
            changed: false,
        }) => FtpConnectFailure {
            message,
            certificate: Some(FtpCertificate {
                fingerprint,
                reason,
            }),
            ..FtpConnectFailure::default()
        },
        FtpError::SignIn => FtpConnectFailure {
            message,
            refused_credential: credential_id,
            ..FtpConnectFailure::default()
        },
        _ => FtpConnectFailure {
            message,
            ..FtpConnectFailure::default()
        },
    }
}

impl SshManager {
    pub async fn connect_ftp(
        &self,
        app: AppHandle,
        vault: Arc<dyn CredentialLookup>,
        request: FtpConnectRequest,
        auth_events: Channel<SshAuthEvent>,
    ) -> Result<SshConnectResponse, FtpConnectFailure> {
        let credential_id = request.credential_id;
        let mut options = FtpServerOptions {
            host: request.host,
            port: request.port,
            username: request.username,
            password: Zeroizing::default(),
            security: request.security,
            trusted_certificate: request.trusted_certificate,
            connect_timeout: Duration::from_millis(
                request
                    .connect_timeout_ms
                    .unwrap_or(DEFAULT_SSH_CONNECT_TIMEOUT_MS)
                    .clamp(1_000, 120_000),
            ),
        };
        let host = options.host.clone();
        let mut shutdown = self.shutdown.subscribe();
        let connect = async {
            if let Some(id) = &credential_id {
                let id = CredentialId::new(id.clone()).map_err(SshManagerError::from)?;
                options.password = vault
                    .get(&id)
                    .map_err(SshManagerError::from)?
                    .into_zeroizing();
            } else if options.username == "anonymous" {
                // Public servers expect any address. Never send a real one.
                options.password = Zeroizing::new("anonymous@".into());
            } else {
                FtpServer::check(options.clone())
                    .await
                    .map_err(|error| failure(error, None))?;
                options.password = self.ask_ftp_password(&options, auth_events).await?;
            }
            FtpServer::connect(options)
                .await
                .map_err(|error| failure(error, credential_id))
        };
        let server = tokio::select! {
            biased;
            _ = shutdown.changed() => return Err(SshManagerError::Closed.into()),
            server = connect => server?,
        };
        Ok(self.start_ftp_session(app, server, host)?)
    }

    async fn ask_ftp_password(
        &self,
        options: &FtpServerOptions,
        events: Channel<SshAuthEvent>,
    ) -> Result<Zeroizing<String>, SshManagerError> {
        let prompt = AuthPromptContext {
            manager: self.clone(),
            events,
            host: options.host.clone(),
            port: options.port,
            username: options.username.clone(),
            terminal_id: None,
        };
        let instructions = match options.security {
            FtpSecurity::None => "FTP without encryption sends this password in readable form.",
            _ => "",
        };
        let answers = prompt
            .ask(KeyboardInteractiveChallenge {
                name: String::new(),
                instructions: instructions.into(),
                prompts: vec!["Password: ".into()],
            })
            .await?;
        let answer = answers.into_iter().next();
        Ok(answer.map(Secret::into_zeroizing).unwrap_or_default())
    }

    fn start_ftp_session(
        &self,
        app: AppHandle,
        server: Arc<FtpServer>,
        host: String,
    ) -> Result<SshConnectResponse, SshManagerError> {
        let terminal_id = Uuid::new_v4().to_string();
        let (sender, commands) = mpsc::channel(COMMAND_CAPACITY);
        let (close, close_receiver) = watch::channel(false);
        let (finished, finished_receiver) = watch::channel(false);
        {
            let mut sessions = self.sessions.lock().map_err(|_| SshManagerError::Closed)?;
            if *self.shutdown.borrow() {
                return Err(SshManagerError::Closed);
            }
            sessions.insert(
                terminal_id.clone(),
                SessionState {
                    sender,
                    size: watch::channel((1, 1)).0,
                    close,
                    finished: finished_receiver,
                    attached: false,
                    pending_output: Vec::new(),
                    output_decoder: Utf8OutputDecoder::default(),
                    connection: std::sync::Weak::new(),
                    ftp: Some(Arc::clone(&server)),
                },
            );
        }
        let manager = self.clone();
        let id = terminal_id.clone();
        tauri::async_runtime::spawn(async move {
            run_ftp_session(app, manager, id, server, commands, close_receiver).await;
            finished.send_replace(true);
        });
        Ok(SshConnectResponse { terminal_id, host })
    }
}

async fn run_ftp_session(
    app: AppHandle,
    manager: SshManager,
    terminal_id: String,
    server: Arc<FtpServer>,
    mut commands: mpsc::Receiver<SshCommand>,
    mut close: watch::Receiver<bool>,
) {
    let mut workers = JoinSet::new();
    let transfer_event = |event| manager.emit_transfer(&app, event);
    let tunnel_event = |event| manager.emit_tunnel(&app, event);
    while !*close.borrow() && !*manager.shutdown.borrow() {
        let command = tokio::select! {
            biased;
            _ = close.changed() => continue,
            _ = workers.join_next(), if !workers.is_empty() => continue,
            command = commands.recv() => match command {
                Some(command) => command,
                None => break,
            },
        };
        let Some(command) =
            manager.admit_session_command(command, &mut workers, transfer_event, tunnel_event)
        else {
            continue;
        };
        match spawn_file_operation(command, Arc::clone(&server).into(), &mut workers) {
            None => {}
            Some(SshCommand::StartTransfer { job, cancel }) => {
                workers.spawn(run_transfer(
                    app.clone(),
                    manager.clone(),
                    Arc::clone(&server).into(),
                    job,
                    cancel,
                ));
            }
            Some(command) => manager.reject_command(
                command,
                FILES_ONLY,
                TransferState::Failed,
                TunnelState::Failed,
                transfer_event,
                tunnel_event,
            ),
        }
    }
    manager
        .retire_command_queue(&terminal_id, &mut commands, transfer_event, tunnel_event)
        .await;
    manager
        .finish_session_operations(&terminal_id, &mut workers)
        .await;
    server.close().await;
    manager.remove(&terminal_id);
    let _ = app.emit(
        "ssh://closed",
        SshClosedEvent {
            terminal_id,
            reason: "closed".into(),
        },
    );
}
