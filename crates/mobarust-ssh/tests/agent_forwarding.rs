//! A pretend server asks a pretend agent. The user's own agent is never used.
#![cfg(unix)]

use std::sync::Arc;
use std::time::Duration;

use mobarust_ssh::{
    HostKeyPolicy, Secret, SshConnectOptions, SshConnection, SshCredentials, SshError, SshExtras,
};
use russh::keys::ssh_key::private::{Ed25519Keypair, KeypairData};
use russh::keys::{HashAlg, PrivateKey};
use russh::server::{self, Auth, Session};
use russh::{Channel, ChannelId, Pty};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, UnixListener};
use tokio::sync::oneshot;

struct Server {
    allow: bool,
    handle: Option<oneshot::Sender<server::Handle>>,
}

impl server::Handler for Server {
    type Error = russh::Error;

    async fn auth_password(&mut self, _: &str, _: &str) -> Result<Auth, Self::Error> {
        Ok(Auth::Accept)
    }

    async fn channel_open_session(
        &mut self,
        _: Channel<server::Msg>,
        reply: server::ChannelOpenHandle,
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        reply.accept().await;
        if let Some(handle) = self.handle.take() {
            let _ = handle.send(session.handle());
        }
        Ok(())
    }

    async fn pty_request(
        &mut self,
        _: ChannelId,
        _: &str,
        _: u32,
        _: u32,
        _: u32,
        _: u32,
        _: &[(Pty, u32)],
        _: &mut Session,
    ) -> Result<(), Self::Error> {
        Ok(())
    }

    async fn agent_request(
        &mut self,
        channel: ChannelId,
        session: &mut Session,
    ) -> Result<bool, Self::Error> {
        if self.allow {
            session.channel_success(channel)?;
        } else {
            session.channel_failure(channel)?;
        }
        Ok(self.allow)
    }

    async fn shell_request(
        &mut self,
        channel: ChannelId,
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        session.channel_success(channel)
    }
}

/// Connects with an agent socket for forwarding and opens a shell.
async fn connect(
    allow: bool,
    socket: &std::path::Path,
    extras: SshExtras,
) -> (SshConnection, oneshot::Receiver<server::Handle>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let key = PrivateKey::new(
        KeypairData::Ed25519(Ed25519Keypair::from_seed(&[7; 32])),
        "fixture",
    )
    .unwrap();
    let fingerprint = key.public_key().fingerprint(HashAlg::Sha256).to_string();
    let (sender, handle) = oneshot::channel();
    tokio::spawn(async move {
        let config = Arc::new(server::Config {
            keys: vec![key],
            ..Default::default()
        });
        let peer = Server {
            allow,
            handle: Some(sender),
        };
        let (stream, _) = listener.accept().await.unwrap();
        let _ = server::run_stream(config, stream, peer)
            .await
            .unwrap()
            .await;
    });
    // The password signs in; the environment of the test names the agent.
    assert_eq!(
        std::env::var_os("SSH_AUTH_SOCK").as_deref(),
        Some(socket.as_os_str())
    );
    let connection = SshConnection::connect(SshConnectOptions {
        host: "127.0.0.1".into(),
        port,
        host_key_policy: HostKeyPolicy::PinnedFingerprint(fingerprint),
        timeout: Duration::from_secs(5),
        keepalive_interval: None,
        credentials: SshCredentials::password_secret("fixture", Secret::new("fixture")),
        x11: None,
        environment: Vec::new(),
        startup_directory: None,
        startup_command: None,
        extras,
    })
    .await
    .unwrap();
    (connection, handle)
}

async fn frame(stream: &mut (impl AsyncReadExt + Unpin)) -> Vec<u8> {
    let mut bytes = vec![0; stream.read_u32().await.unwrap() as usize];
    stream.read_exact(&mut bytes).await.unwrap();
    bytes
}

#[test]
fn only_a_session_that_allows_it_reaches_the_agent() {
    const CHILD: &str = "MOBARUST_TEST_FORWARDED_AGENT";
    let Some(socket) = std::env::var_os(CHILD) else {
        // A child process gets the pretend agent as its only agent.
        let folder = tempfile::Builder::new().prefix("moba-").tempdir().unwrap();
        let socket = folder.path().join("agent.sock");
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "only_a_session_that_allows_it_reaches_the_agent",
                "--nocapture",
            ])
            .env(CHILD, &socket)
            .env("SSH_AUTH_SOCK", &socket)
            .status();
        assert!(status.unwrap().success());
        return;
    };
    let socket = std::path::PathBuf::from(socket);
    let on = || SshExtras {
        agent_forwarding: true,
        ..Default::default()
    };
    tokio::runtime::Runtime::new().unwrap().block_on(async {
        let agent = UnixListener::bind(&socket).unwrap();

        let (connection, handle) = connect(true, &socket, SshExtras::default()).await;
        let _shell = connection.open_shell(80, 24).await.unwrap();
        assert!(
            handle.await.unwrap().channel_open_agent().await.is_err(),
            "a server may not open the agent on its own"
        );

        let (connection, _handle) = connect(false, &socket, on()).await;
        assert!(matches!(
            connection.open_shell(80, 24).await,
            Err(SshError::ChannelRequestRejected {
                request: "agent forwarding"
            })
        ));

        let (connection, handle) = connect(true, &socket, on()).await;
        let _shell = connection.open_shell(80, 24).await.unwrap();
        let handle = handle.await.unwrap();
        let pretend_agent = async {
            let (mut stream, _) = agent.accept().await.unwrap();
            let binding = frame(&mut stream).await;
            assert_eq!(&binding[..5], [27, 0, 0, 0, 24]);
            assert_eq!(&binding[5..29], b"session-bind@openssh.com");
            assert_eq!(binding.last(), Some(&1), "is_forwarding must be true");
            // An agent that does not know the extension still serves.
            stream.write_all(&[0, 0, 0, 1, 5]).await.unwrap();
            assert_eq!(frame(&mut stream).await, [11]);
            stream
                .write_all(&[0, 0, 0, 5, 12, 0, 0, 0, 0])
                .await
                .unwrap();
        };
        let program_on_the_server = async {
            let channel = handle.channel_open_agent().await.unwrap();
            let mut stream = channel.into_stream();
            stream.write_all(&[0, 0, 0, 1, 11]).await.unwrap();
            stream.flush().await.unwrap();
            assert_eq!(frame(&mut stream).await, [12, 0, 0, 0, 0]);
        };
        tokio::time::timeout(Duration::from_secs(10), async {
            tokio::join!(pretend_agent, program_on_the_server)
        })
        .await
        .unwrap();

        std::fs::remove_file(&socket).unwrap();
        assert!(handle.channel_open_agent().await.is_err());
    });
}
