//! Remote listener ownership over real SSH packets, restricted to loopback.
use mobarust_ssh::{
    HostKeyPolicy, Secret, SshConnectOptions, SshConnection, SshCredentials, SshError,
};
use russh::keys::ssh_key::private::{Ed25519Keypair, KeypairData};
use russh::keys::{HashAlg, PrivateKey};
use russh::server::{self, Auth};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use uuid::Uuid;
use zeroize::Zeroizing;

struct Peer {
    password: Zeroizing<String>,
    reserved: Option<TcpListener>,
    listener: Option<Arc<TcpListener>>,
    listener_owner: Arc<Mutex<Option<Weak<TcpListener>>>>,
    requests: Arc<AtomicUsize>,
    cancellations: Arc<AtomicUsize>,
    pause_forward: Gate,
    pause_cancel: Gate,
    reject_cancel: bool,
}

impl server::Handler for Peer {
    type Error = russh::Error;

    async fn auth_password(&mut self, user: &str, password: &str) -> Result<Auth, Self::Error> {
        Ok(if user == "fixture" && password == self.password.as_str() {
            Auth::Accept
        } else {
            Auth::reject()
        })
    }

    async fn tcpip_forward(
        &mut self,
        address: &str,
        port: &mut u32,
        _session: &mut server::Session,
    ) -> Result<bool, Self::Error> {
        self.requests.fetch_add(1, Ordering::SeqCst);
        if address != "127.0.0.1" || self.listener.is_some() {
            return Ok(false);
        }
        // Keep the explicit fixture port reserved until the peer takes it.
        let listener = if *port == 0 {
            TcpListener::bind(("127.0.0.1", 0)).await?
        } else if let Some(reserved) = self.reserved.as_ref()
            && u32::from(reserved.local_addr()?.port()) == *port
        {
            self.reserved.take().unwrap()
        } else {
            return Ok(false);
        };
        if *port == 0 {
            *port = u32::from(listener.local_addr()?.port());
        }
        let listener = Arc::new(listener);
        *self.listener_owner.lock().unwrap() = Some(Arc::downgrade(&listener));
        self.listener = Some(listener);
        if let Some((entered, release)) = self.pause_forward.take() {
            entered
                .send(self.listener.as_ref().unwrap().local_addr()?.port())
                .unwrap();
            release.await.unwrap();
        }
        Ok(true)
    }

    async fn cancel_tcpip_forward(
        &mut self,
        address: &str,
        port: u32,
        _session: &mut server::Session,
    ) -> Result<bool, Self::Error> {
        let matches = address == "127.0.0.1"
            && self
                .listener
                .as_ref()
                .is_some_and(|listener| u32::from(listener.local_addr().unwrap().port()) == port);
        if let Some((entered, release)) = self.pause_cancel.take() {
            entered
                .send(self.listener.as_ref().unwrap().local_addr()?.port())
                .unwrap();
            release.await.unwrap();
        }
        if self.reject_cancel {
            return Ok(false);
        }
        if matches {
            drop(self.listener.take());
            self.cancellations.fetch_add(1, Ordering::SeqCst);
        }
        Ok(matches)
    }
}

type Gate = Option<(oneshot::Sender<u16>, oneshot::Receiver<()>)>;

struct ListenerOwners {
    ssh: Weak<TcpListener>,
    forwarded: Arc<Mutex<Option<Weak<TcpListener>>>>,
}

impl ListenerOwners {
    fn forward_is_open(&self) -> bool {
        self.forwarded
            .lock()
            .unwrap()
            .as_ref()
            .expect("observe the listener the peer accepted")
            .upgrade()
            .is_some()
    }
}

async fn fixture(
    reserved: Option<TcpListener>,
    pause_forward: Gate,
    pause_cancel: Gate,
    reject_cancel: bool,
) -> (
    SshConnection,
    tokio::task::JoinHandle<Result<(), russh::Error>>,
    ListenerOwners,
    Arc<AtomicUsize>,
    Arc<AtomicUsize>,
) {
    let listener = Arc::new(TcpListener::bind(("127.0.0.1", 0)).await.unwrap());
    let address = listener.local_addr().unwrap();
    let listeners = ListenerOwners {
        ssh: Arc::downgrade(&listener),
        forwarded: Arc::new(Mutex::new(None)),
    };
    let mut seed = Zeroizing::new([0; 32]);
    seed[..16].copy_from_slice(Uuid::new_v4().as_bytes());
    seed[16..].copy_from_slice(Uuid::new_v4().as_bytes());
    let key = PrivateKey::new(KeypairData::Ed25519(Ed25519Keypair::from_seed(&seed)), "").unwrap();
    let fingerprint = key.public_key().fingerprint(HashAlg::Sha256).to_string();
    let password = Zeroizing::new(Uuid::new_v4().to_string());
    let requests = Arc::new(AtomicUsize::new(0));
    let cancellations = Arc::new(AtomicUsize::new(0));
    let peer = Peer {
        password: password.clone(),
        reserved,
        listener: None,
        listener_owner: listeners.forwarded.clone(),
        requests: requests.clone(),
        cancellations: cancellations.clone(),
        pause_forward,
        pause_cancel,
        reject_cancel,
    };
    let config = Arc::new(server::Config {
        keys: vec![key],
        auth_rejection_time: Duration::ZERO,
        auth_rejection_time_initial: Some(Duration::ZERO),
        inactivity_timeout: None,
        ..Default::default()
    });
    let server = tokio::spawn(async move {
        let (stream, remote) = listener.accept().await.unwrap();
        assert!(remote.ip().is_loopback());
        let result = server::run_stream(config, stream, peer)
            .await
            .unwrap()
            .await;
        drop(listener);
        result
    });
    let connection = SshConnection::connect(SshConnectOptions {
        host: "127.0.0.1".into(),
        port: address.port(),
        host_key_policy: HostKeyPolicy::PinnedFingerprint(fingerprint),
        timeout: Duration::from_secs(5),
        credentials: SshCredentials::password_secret("fixture", Secret::from_zeroizing(password)),
        keepalive_interval: None,
        x11: None,
        environment: Vec::new(),
        startup_directory: None,
        startup_command: None,
        extras: Default::default(),
    })
    .await
    .unwrap();
    (connection, server, listeners, requests, cancellations)
}

async fn closed(
    server: &mut tokio::task::JoinHandle<Result<(), russh::Error>>,
    listeners: &ListenerOwners,
) {
    let result = tokio::time::timeout(Duration::from_secs(2), server)
        .await
        .expect("uncertain forwarding must close the owned SSH transport")
        .unwrap();
    if let Err(error) = result {
        assert!(
            matches!(error, russh::Error::Disconnect)
                || matches!(&error, russh::Error::IO(error) if matches!(error.kind(),
                std::io::ErrorKind::UnexpectedEof | std::io::ErrorKind::ConnectionReset
                | std::io::ErrorKind::ConnectionAborted | std::io::ErrorKind::BrokenPipe)),
            "unexpected fixture error: {error}"
        );
    }
    assert!(
        listeners.ssh.upgrade().is_none(),
        "owned SSH listener released"
    );
    assert!(
        !listeners.forward_is_open(),
        "uncertain remote listener released"
    );
}

#[tokio::test]
async fn dropped_forward_requests_and_rejected_revocation_retire_the_transport() {
    tokio::time::timeout(Duration::from_secs(10), async {
        for kind in [
            "explicit-drop",
            "allocated-drop",
            "cancel-drop",
            "cancel-refused",
        ] {
            let pending = kind.ends_with("drop") && kind != "cancel-drop";
            let reservation = if kind == "allocated-drop" {
                None
            } else {
                Some(TcpListener::bind(("127.0.0.1", 0)).await.unwrap())
            };
            let requested = reservation
                .as_ref()
                .map_or(0, |listener| listener.local_addr().unwrap().port());
            let (entered, ready) = oneshot::channel();
            let (release, resumed) = oneshot::channel();
            let (pause_forward, pause_cancel) = if pending {
                (Some((entered, resumed)), None)
            } else if kind == "cancel-drop" {
                (None, Some((entered, resumed)))
            } else {
                (None, None)
            };
            let (connection, mut server, listeners, _, _) = fixture(
                reservation,
                pause_forward,
                pause_cancel,
                kind == "cancel-refused",
            )
            .await;
            if pending {
                let request = connection.request_remote_forward("127.0.0.1", u32::from(requested));
                tokio::pin!(request);
                let bound = tokio::select! {
                    _ = &mut request => panic!("server approval is withheld"),
                    port = ready => port.unwrap(),
                };
                assert_ne!(bound, 0);
                assert!(listeners.forward_is_open());
                // Scope exit drops the request after the server allocated its
                // listener, but before the client can learn the result.
            } else {
                let bound = connection
                    .request_remote_forward("127.0.0.1", u32::from(requested))
                    .await
                    .unwrap();
                assert_eq!(bound, requested);
                if kind == "cancel-drop" {
                    let cancellation =
                        connection.cancel_remote_forward("127.0.0.1", u32::from(bound));
                    tokio::pin!(cancellation);
                    tokio::select! {
                        _ = &mut cancellation => panic!("revocation acknowledgement is withheld"),
                        port = ready => { assert_eq!(port.unwrap(), bound); }
                    }
                } else {
                    assert!(matches!(
                        connection
                            .cancel_remote_forward("127.0.0.1", u32::from(bound))
                            .await,
                        Err(SshError::RemoteForwardUncertain)
                    ));
                }
            }
            if pending || kind == "cancel-drop" {
                release.send(()).unwrap();
            }
            closed(&mut server, &listeners).await;
            assert_eq!(
                connection.state(),
                mobarust_core::ConnectionState::Disconnected
            );
            connection.disconnect().await.unwrap();
        }
    })
    .await
    .expect("uncertain forwarding cleanup deadline");
}

#[tokio::test]
async fn forward_approval_and_revocation_deadlines_retire_the_transport() {
    tokio::time::timeout(Duration::from_secs(35), async {
        for approval in [true, false] {
            let reservation = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
            let requested = reservation.local_addr().unwrap().port();
            let (entered, ready) = oneshot::channel();
            let (release, resumed) = oneshot::channel();
            let (pause_forward, pause_cancel) = if approval {
                (Some((entered, resumed)), None)
            } else {
                (None, Some((entered, resumed)))
            };
            let (connection, mut server, listeners, _, _) =
                fixture(Some(reservation), pause_forward, pause_cancel, false).await;
            if approval {
                let request = connection.request_remote_forward("127.0.0.1", u32::from(requested));
                tokio::pin!(request);
                tokio::select! {
                    _ = &mut request => panic!("approval is withheld"),
                    port = ready => { assert_eq!(port.unwrap(), requested); }
                }
                assert!(matches!(
                    request.await,
                    Err(SshError::RemoteForwardUncertain)
                ));
            } else {
                let bound = connection
                    .request_remote_forward("127.0.0.1", u32::from(requested))
                    .await
                    .unwrap();
                let cancellation = connection.cancel_remote_forward("127.0.0.1", u32::from(bound));
                tokio::pin!(cancellation);
                tokio::select! {
                    _ = &mut cancellation => panic!("revocation is withheld"),
                    port = ready => { assert_eq!(port.unwrap(), requested); }
                }
                assert!(matches!(
                    cancellation.await,
                    Err(SshError::RemoteForwardUncertain)
                ));
            }
            release.send(()).unwrap();
            closed(&mut server, &listeners).await;
            assert_eq!(
                connection.state(),
                mobarust_core::ConnectionState::Disconnected
            );
        }
    })
    .await
    .expect("both production 12-second forwarding deadlines and cleanup");
}

#[tokio::test]
async fn explicit_forward_refusal_preserves_a_healthy_transport() {
    let (connection, mut server, listeners, _, _) = fixture(None, None, None, false).await;
    // This memory-only peer refuses any bind host other than literal IPv4 loopback.
    assert!(matches!(
        connection.request_remote_forward("::1", 0).await,
        Err(SshError::Channel(russh::Error::RequestDenied))
    ));
    assert_eq!(
        connection.state(),
        mobarust_core::ConnectionState::Connected
    );
    assert!(matches!(
        connection.cancel_remote_forward("127.0.0.1", 65536).await,
        Err(SshError::InvalidOptions)
    ));
    assert_eq!(
        connection.state(),
        mobarust_core::ConnectionState::Connected
    );
    let bound = connection
        .request_remote_forward("127.0.0.1", 0)
        .await
        .unwrap();
    connection
        .cancel_remote_forward("127.0.0.1", u32::from(bound))
        .await
        .unwrap();
    connection.disconnect().await.unwrap();
    closed(&mut server, &listeners).await;
}

#[tokio::test]
async fn remote_forward_returns_the_bound_port_and_cancels_without_disconnect() {
    tokio::time::timeout(Duration::from_secs(10), async {
        for allocated in [false, true] {
            let reservation = if allocated {
                None
            } else {
                Some(TcpListener::bind(("127.0.0.1", 0)).await.unwrap())
            };
            let requested = reservation.as_ref().map_or(0, |listener| {
                u32::from(listener.local_addr().unwrap().port())
            });
            let (connection, mut server, listeners, requests, cancellations) =
                fixture(reservation, None, None, false).await;
            let bound = connection
                .request_remote_forward("127.0.0.1", requested)
                .await
                .unwrap();
            assert_ne!(
                bound, 0,
                "successful forwarding must identify the actual listener"
            );
            if !allocated {
                assert_eq!(u32::from(bound), requested);
            }
            assert!(listeners.forward_is_open(), "server owns the listener");
            connection
                .cancel_remote_forward("127.0.0.1", u32::from(bound))
                .await
                .unwrap();
            assert_eq!(cancellations.load(Ordering::SeqCst), 1);
            assert!(
                !listeners.forward_is_open(),
                "Cancel releases the original listener before disconnect"
            );
            assert!(!server.is_finished(), "Cancel preserves the SSH transport");
            assert!(matches!(
                connection.request_remote_forward("127.0.0.1", 65536).await,
                Err(SshError::InvalidOptions)
            ));
            assert_eq!(
                requests.load(Ordering::SeqCst),
                1,
                "invalid ports never reach the server"
            );
            let second = connection
                .request_remote_forward("127.0.0.1", 0)
                .await
                .expect("the same SSH transport can start another forward after Cancel");
            assert_ne!(second, 0);
            assert!(listeners.forward_is_open());
            connection
                .cancel_remote_forward("127.0.0.1", u32::from(second))
                .await
                .unwrap();
            assert_eq!(requests.load(Ordering::SeqCst), 2);
            assert_eq!(cancellations.load(Ordering::SeqCst), 2);
            assert!(!listeners.forward_is_open());
            connection.disconnect().await.unwrap();
            drop(connection);
            closed(&mut server, &listeners).await;
        }
    })
    .await
    .expect("remote forward fixture cleanup deadline");
}
