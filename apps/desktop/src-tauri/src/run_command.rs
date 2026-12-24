//! One command on one server, over a connection of its own and without a
//! terminal. The interface runs several of them side by side.

use tauri::State;

use super::*;
use crate::CredentialResolver;

const MAX_RUNS: usize = 64;
const MAX_COMMAND_BYTES: usize = 64 * 1024;
const OUTPUT_LIMIT: usize = 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunCommandRequest {
    pub id: String,
    pub request: SshConnectRequest,
    pub command: String,
    pub timeout_ms: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunCommandResult {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: Option<u32>,
    pub signal: Option<String>,
    /// The output was longer than what is kept.
    pub truncated: bool,
    pub timed_out: bool,
    pub duration_ms: u64,
}

struct Registered(SshManager, String);

impl Drop for Registered {
    fn drop(&mut self) {
        if let Ok(mut runs) = self.0.runs.lock() {
            runs.remove(&self.1);
        }
    }
}

impl SshManager {
    pub fn cancel_command(&self, id: &str) {
        if let Ok(runs) = self.runs.lock()
            && let Some(cancel) = runs.get(id)
        {
            let _ = cancel.send(true);
        }
    }

    pub async fn run_command(
        &self,
        vault: &dyn CredentialLookup,
        wanted: RunCommandRequest,
        auth_events: Channel<SshAuthEvent>,
    ) -> Result<RunCommandResult, SshManagerError> {
        let RunCommandRequest {
            id,
            request,
            command,
            timeout_ms,
        } = wanted;
        if command.trim().is_empty() || command.len() > MAX_COMMAND_BYTES || command.contains('\0')
        {
            return Err(SshManagerError::InvalidRequest(
                "the command is empty or too long".into(),
            ));
        }
        if !(1_000..=3_600_000).contains(&timeout_ms) {
            return Err(SshManagerError::InvalidRequest(
                "the time limit must be between 1 second and 1 hour".into(),
            ));
        }
        validate_ssh_connection_policy(&request)?;
        let mut shutdown = self.shutdown.subscribe();
        let (cancel, mut cancelled) = watch::channel(false);
        {
            let mut runs = self.runs.lock().map_err(|_| SshManagerError::Closed)?;
            if *shutdown.borrow() {
                return Err(SshManagerError::Closed);
            }
            if runs.len() >= MAX_RUNS || runs.contains_key(&id) {
                return Err(SshManagerError::InvalidRequest(
                    "too many commands run at the same time".into(),
                ));
            }
            runs.insert(id.clone(), cancel);
        }
        let _registered = Registered(self.clone(), id);
        let stop = async {
            tokio::select! {
                _ = shutdown.changed() => SshManagerError::Closed,
                _ = cancelled.changed() => SshManagerError::Cancelled,
            }
        };
        tokio::pin!(stop);
        let connection = tokio::select! {
            biased;
            reason = &mut stop => return Err(reason),
            connection = connect_transport(vault, &request, self, &auth_events, None) => connection?,
        };
        let began = Instant::now();
        let mut stopped = None;
        let output = connection
            .run_command(
                &command,
                OUTPUT_LIMIT,
                Duration::from_millis(timeout_ms),
                async { stopped = Some(stop.await) },
            )
            .await;
        let duration_ms = u64::try_from(began.elapsed().as_millis()).unwrap_or(u64::MAX);
        let _ = tokio::time::timeout(Duration::from_secs(2), connection.disconnect()).await;
        if let Some(reason) = stopped {
            return Err(reason);
        }
        let output = output?;
        Ok(RunCommandResult {
            stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
            exit_code: output.exit_status,
            signal: output.signal,
            truncated: output.truncated,
            timed_out: output.timed_out,
            duration_ms,
        })
    }
}

#[tauri::command]
pub async fn ssh_run_command(
    manager: State<'_, SshManager>,
    vault: State<'_, CredentialResolver>,
    request: RunCommandRequest,
    auth_events: Channel<SshAuthEvent>,
) -> Result<RunCommandResult, crate::SshConnectFailure> {
    let explain = crate::SshConnectFailure::explainer(&request.request);
    manager
        .run_command(vault.inner(), request, auth_events)
        .await
        .map_err(explain)
}

#[tauri::command]
pub fn ssh_cancel_command(manager: State<'_, SshManager>, id: String) {
    manager.cancel_command(&id);
}
