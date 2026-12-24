//! Tunnels that run without a tab, each over a connection of its own.

use tauri::State;

use super::*;
use crate::CredentialResolver;
use mobarust_core::{ForwardKind, PortForward};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenTunnelRequest {
    pub id: String,
    pub request: SshConnectRequest,
    pub forward: PortForward,
}

/// What runs for one tunnel. The listener outlives a lost connection.
struct Plan {
    id: String,
    forward: PortForward,
    listener: Option<TunnelListener>,
    port: u16,
    cancel: watch::Receiver<bool>,
}

impl Plan {
    fn event(&self, state: TunnelState, error: Option<String>) -> SshTunnelEvent {
        SshTunnelEvent {
            tunnel_id: self.id.clone(),
            terminal_id: String::new(),
            local_host: self.forward.bind_host.clone(),
            local_port: self.port,
            target_host: match self.forward.kind {
                ForwardKind::Dynamic => "SOCKS5".into(),
                _ => self.forward.target_host.clone(),
            },
            target_port: self.forward.target_port,
            kind: match self.forward.kind {
                ForwardKind::Local => TunnelKind::Local,
                ForwardKind::Remote => TunnelKind::Remote,
                ForwardKind::Dynamic => TunnelKind::Dynamic,
            },
            state,
            connections: 0,
            bytes_forwarded: 0,
            error,
        }
    }

    /// Runs until the user stops it or it fails. A remote listener reports the
    /// port the server gave it.
    async fn run(
        &self,
        manager: &SshManager,
        app: &AppHandle,
        connection: Arc<SshConnection>,
        ready: oneshot::Sender<Result<SshTunnelResponse, String>>,
    ) {
        let emit = |event| manager.emit_tunnel(app, event);
        let bind_host = self.forward.bind_host.clone();
        let answer = SshTunnelResponse {
            tunnel_id: self.id.clone(),
            bind_host: bind_host.clone(),
            bind_port: self.port,
        };
        match (self.forward.kind, self.listener.clone()) {
            (ForwardKind::Local, Some(listener)) => {
                let _ = ready.send(Ok(answer));
                let job = LocalForwardJob {
                    tunnel_id: self.id.clone(),
                    terminal_id: String::new(),
                    bind_host,
                    bind_port: self.port,
                    target_host: self.forward.target_host.clone(),
                    target_port: self.forward.target_port,
                    listener,
                    cancel: self.cancel.clone(),
                };
                run_local_forward(emit, manager.clone(), connection, job).await;
            }
            (ForwardKind::Dynamic, Some(listener)) => {
                let _ = ready.send(Ok(answer));
                let job = DynamicForwardJob {
                    tunnel_id: self.id.clone(),
                    terminal_id: String::new(),
                    bind_host,
                    bind_port: self.port,
                    listener,
                    cancel: self.cancel.clone(),
                };
                run_dynamic_forward(emit, manager.clone(), connection, job).await;
            }
            _ => {
                let job = RemoteForwardJob {
                    tunnel_id: self.id.clone(),
                    terminal_id: String::new(),
                    bind_host,
                    bind_port: self.forward.bind_port,
                    target_host: self.forward.target_host.clone(),
                    target_port: self.forward.target_port,
                    cancel: self.cancel.clone(),
                };
                run_remote_forward(emit, manager.clone(), connection, job, ready).await;
            }
        }
    }
}

/// Removes the tunnel when its start did not get as far as a running task.
struct Registered {
    manager: SshManager,
    id: Option<String>,
}

impl Drop for Registered {
    fn drop(&mut self) {
        if let Some(id) = &self.id {
            self.manager.finish_tunnel(id);
        }
    }
}

impl SshManager {
    /// Takes the port, signs in, and answers when the tunnel listens.
    pub async fn open_tunnel(
        &self,
        app: AppHandle,
        vault: Arc<dyn CredentialLookup>,
        wanted: OpenTunnelRequest,
        auth_events: Channel<SshAuthEvent>,
    ) -> Result<SshTunnelResponse, SshManagerError> {
        let OpenTunnelRequest {
            id,
            request,
            forward,
        } = wanted;
        forward
            .validate()
            .map_err(|error| SshManagerError::InvalidRequest(error.into()))?;
        validate_ssh_connection_policy(&request)?;
        let mut shutdown = self.shutdown.subscribe();
        if *shutdown.borrow() {
            return Err(SshManagerError::Closed);
        }
        let (cancel, mut cancelled) = watch::channel(false);
        {
            let mut tunnels = self.tunnels.lock().map_err(|_| SshManagerError::Closed)?;
            if tunnels.contains_key(&id) {
                return Err(SshManagerError::InvalidRequest(
                    "this tunnel is already running".into(),
                ));
            }
            tunnels.insert(
                id.clone(),
                TunnelControl {
                    terminal_id: String::new(),
                    cancel,
                },
            );
        }
        let mut registered = Registered {
            manager: self.clone(),
            id: Some(id.clone()),
        };
        // A port that is taken is known before any password is asked for.
        let listener = match forward.kind {
            ForwardKind::Remote => None,
            _ => Some(
                bind_tunnel_listener(&forward.bind_host, forward.bind_port)
                    .await
                    .map_err(|error| {
                        listener_error(&forward.bind_host, forward.bind_port, &error)
                    })?,
            ),
        };
        let port = match &listener {
            Some(listener) => listener
                .local_addr()
                .map_err(|error| SshManagerError::InvalidRequest(error.to_string()))?
                .port(),
            None => forward.bind_port,
        };
        let connection = tokio::select! {
            biased;
            _ = shutdown.changed() => return Err(SshManagerError::Closed),
            _ = cancelled.changed() => return Err(SshManagerError::InvalidRequest("the tunnel was stopped".into())),
            connection = connect_transport(vault.as_ref(), &request, self, &auth_events, None) => Arc::new(connection?),
        };
        let plan = Plan {
            id,
            forward,
            listener,
            port,
            cancel: cancelled,
        };
        registered.id = None;
        let (ready, answer) = oneshot::channel();
        tauri::async_runtime::spawn(keep_open(
            self.clone(),
            app,
            vault,
            request,
            auth_events,
            plan,
            connection,
            ready,
        ));
        answer
            .await
            .map_err(|_| SshManagerError::Closed)?
            .map_err(SshManagerError::InvalidRequest)
    }
}

/// Keeps one tunnel open until it is stopped, or the tries are used up.
#[allow(clippy::too_many_arguments)]
async fn keep_open(
    manager: SshManager,
    app: AppHandle,
    vault: Arc<dyn CredentialLookup>,
    request: SshConnectRequest,
    auth_events: Channel<SshAuthEvent>,
    plan: Plan,
    mut connection: Arc<SshConnection>,
    ready: oneshot::Sender<Result<SshTunnelResponse, String>>,
) {
    #[cfg(target_os = "macos")]
    let _activity = session_activity::SshActivity::begin();
    let mut shutdown = manager.shutdown.subscribe();
    let mut network = manager.network.subscribe();
    let mut cancel = plan.cancel.clone();
    let mut ready = Some(ready);
    let mut started = Instant::now();
    let mut tries = 0;
    loop {
        network.mark_unchanged();
        let answer = ready.take().unwrap_or_else(|| oneshot::channel().0);
        let lost = tokio::select! {
            () = plan.run(&manager, &app, Arc::clone(&connection), answer) => {
                // Stopped by the user, or it failed and said why. A remote
                // listener also ends when the line does.
                if !connection.is_closed() || *cancel.borrow() {
                    let _ = connection.disconnect().await;
                    return;
                }
                "the SSH connection was lost".to_owned()
            }
            () = connection.closed() => "the SSH connection was lost".to_owned(),
            () = found_dead(&connection, &mut network) => {
                "the server did not answer after the computer woke up or changed its network".to_owned()
            }
            _ = shutdown.changed() => {
                let _ = connection.disconnect().await;
                return;
            }
        };
        let _ = connection.disconnect().await;
        let outcome = match next_shell_reconnect_count(
            tries,
            started.elapsed(),
            request.reconnect_attempts,
        ) {
            None => ReconnectOutcome::Failed {
                attempts: request.reconnect_attempts,
                last_error: lost,
            },
            Some(next) => {
                tries = next;
                reconnect_with_backoff(
                    &mut cancel,
                    &mut network,
                    lost,
                    request.reconnect_attempts,
                    |attempt, error| {
                        manager.emit_tunnel(
                            &app,
                            plan.event(
                                TunnelState::Reconnecting,
                                Some(format!("Try {attempt}: {error}")),
                            ),
                        );
                    },
                    |_| connect_transport(vault.as_ref(), &request, &manager, &auth_events, None),
                    |attempt| Duration::from_secs(1_u64 << (attempt - 1).min(5)),
                )
                .await
            }
        };
        match outcome {
            ReconnectOutcome::Connected { value, .. } => {
                connection = Arc::new(value);
                started = Instant::now();
            }
            ReconnectOutcome::Cancelled => {
                manager.finish_tunnel(&plan.id);
                manager.emit_tunnel(&app, plan.event(TunnelState::Stopped, None));
                return;
            }
            ReconnectOutcome::Failed { last_error, .. } => {
                manager.finish_tunnel(&plan.id);
                manager.emit_tunnel(&app, plan.event(TunnelState::Failed, Some(last_error)));
                return;
            }
        }
    }
}

#[tauri::command]
pub async fn ssh_open_tunnel(
    app: AppHandle,
    manager: State<'_, SshManager>,
    vault: State<'_, CredentialResolver>,
    request: OpenTunnelRequest,
    auth_events: Channel<SshAuthEvent>,
) -> Result<SshTunnelResponse, crate::SshConnectFailure> {
    let vault: Arc<dyn CredentialLookup> = Arc::new(vault.inner().clone());
    let explain = crate::SshConnectFailure::explainer(&request.request);
    manager
        .open_tunnel(app, vault, request, auth_events)
        .await
        .map_err(explain)
}
