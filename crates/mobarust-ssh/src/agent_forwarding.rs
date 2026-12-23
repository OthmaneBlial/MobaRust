//! Lets a server ask the user's agent for signatures. Only sessions that turn
//! this on offer it.

use crate::proxy::Transport;
use crate::{AGENT_CONNECT_TIMEOUT, SessionBinding, connect_agent_socket, connect_default_agent};
use russh::client::{ChannelOpenHandle, Msg};
use russh::{Channel, ChannelOpenFailure};
use std::sync::Arc;
use tokio::sync::Semaphore;

/// Programs on the server that may use the agent at the same time.
const MAX_AGENT_CHANNELS: usize = 16;

#[derive(Clone)]
pub(crate) struct ForwardedAgent {
    /// The agent the session signs in with, or the one of the environment.
    socket: Option<String>,
    require_binding: bool,
    channels: Arc<Semaphore>,
}

impl ForwardedAgent {
    pub(crate) fn new(chosen: Option<(String, bool)>) -> Self {
        let (socket, require_binding) =
            chosen.map_or((None, false), |(socket, required)| (Some(socket), required));
        Self {
            socket,
            require_binding,
            channels: Arc::new(Semaphore::new(MAX_AGENT_CHANNELS)),
        }
    }

    /// Connects one request of the server to the agent. The agent first learns
    /// which server asks, so a key can be limited to certain hosts.
    pub(crate) fn serve(
        &self,
        channel: Channel<Msg>,
        reply: ChannelOpenHandle,
        binding: &SessionBinding,
    ) {
        let agent = self.clone();
        let binding = binding
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone();
        tokio::spawn(async move {
            let Ok(_slot) = agent.channels.clone().try_acquire_owned() else {
                reply.reject(ChannelOpenFailure::ResourceShortage).await;
                return;
            };
            let Ok(Some(mut stream)) =
                tokio::time::timeout(AGENT_CONNECT_TIMEOUT, agent.open(binding)).await
            else {
                reply.reject(ChannelOpenFailure::ConnectFailed).await;
                return;
            };
            reply.accept().await;
            let _ = tokio::io::copy_bidirectional(&mut channel.into_stream(), &mut stream).await;
        });
    }

    async fn open(&self, binding: Option<Vec<u8>>) -> Option<impl Transport> {
        let mut agent = match &self.socket {
            Some(path) => connect_agent_socket(path).await,
            None => connect_default_agent().await,
        }
        .ok()?;
        let mut binding = binding?;
        // The last field says that the signature is for a forwarded agent.
        *binding.last_mut()? = 1;
        let bound = agent
            .extension(b"session-bind@openssh.com", &binding)
            .await
            .is_ok();
        // Older agents do not know the extension. They still work as before.
        (bound || !self.require_binding).then(|| agent.into_inner())
    }
}
