use mobarust_core::{SessionEnvironment, SessionOptions};

use super::*;

fn mark(label: &str, guarded: bool) -> SessionEnvironment {
    SessionEnvironment {
        label: label.into(),
        color: Default::default(),
        guarded,
        tint: false,
    }
}

fn session(environment: Option<SessionEnvironment>) -> SessionRecord {
    let mut session = SessionRecord::local_terminal("web");
    session.protocol = mobarust_core::Protocol::Ssh;
    session.folder = Some("Office/Web".into());
    session.options = SessionOptions {
        environment,
        ..Default::default()
    };
    session
}

fn folder(environment: SessionEnvironment) -> BTreeMap<String, FolderMarks> {
    let marks = FolderMarks {
        environment: Some(environment),
        icon: None,
    };
    BTreeMap::from([("Office".to_owned(), marks)])
}

#[test]
fn production_guarded_and_unmarked_servers_are_never_allowed() {
    let none = BTreeMap::new();
    let refused = |environment, marks: &_| refusal(&session(environment), marks).is_some();
    assert!(refused(None, &none));
    assert!(!refused(Some(mark("Lab", false)), &none));
    assert!(refused(Some(mark("Lab", true)), &none));
    // Without its guard, or with another name for it.
    assert!(refused(Some(mark("Production", false)), &none));
    assert!(refused(Some(mark("PROD-EU", false)), &none));
    // The folder counts, unless the session says something else.
    assert!(refused(None, &folder(mark("Production", true))));
    assert!(!refused(None, &folder(mark("Staging", false))));
    assert!(!refused(
        Some(mark("Lab", false)),
        &folder(mark("Production", true))
    ));
    // Left out of the environment of its folder.
    assert!(refused(
        Some(mark("", false)),
        &folder(mark("Staging", false))
    ));

    let mut local = session(Some(mark("Lab", false)));
    local.protocol = mobarust_core::Protocol::Telnet;
    assert!(refusal(&local, &none).is_some());
}

fn request(change: impl FnOnce(&mut serde_json::Value)) -> SshConnectRequest {
    let mut value = serde_json::json!({
        "host": "10.0.0.1", "port": 22, "username": "lab", "auth": { "method": "agent" },
        "pinnedFingerprint": "SHA256:one",
        "jumpHosts": [{ "host": "10.0.0.2", "port": 22, "username": "lab", "auth": { "method": "agent" }, "pinnedFingerprint": "SHA256:two" }],
    });
    change(&mut value);
    serde_json::from_value(value).unwrap()
}

#[test]
fn a_grant_ends_when_the_way_to_the_server_changes() {
    let first = target_of(&request(|_| {})).unwrap();
    assert_eq!(first.lines().last(), Some("lab@10.0.0.1:22 SHA256:one"));
    assert_eq!(
        target_of(&request(|value| value["cols"] = 80.into())).unwrap(),
        first
    );
    for (path, new) in [
        ("/host", "10.0.0.9"),
        ("/username", "root"),
        ("/pinnedFingerprint", "SHA256:new"),
        ("/jumpHosts/0/host", "10.0.0.9"),
        ("/jumpHosts/0/pinnedFingerprint", "SHA256:new"),
    ] {
        let changed = request(|value| *value.pointer_mut(path).unwrap() = new.into());
        assert_ne!(target_of(&changed).unwrap(), first, "{path}");
    }
    let direct = request(|value| value["jumpHosts"] = serde_json::json!([]));
    assert_ne!(target_of(&direct).unwrap(), first);
    let proxy = request(|value| {
        value["ssh"] =
            serde_json::json!({ "proxy": { "kind": "socks5", "host": "127.0.0.1", "port": 1080 } });
    });
    assert_ne!(target_of(&proxy).unwrap(), first);
    let file = std::env::temp_dir().join(format!("mobarust-{}", Uuid::new_v4()));
    std::fs::write(&file, "one").unwrap();
    let from_file = request(|value| {
        value["pinnedFingerprint"] = serde_json::Value::Null;
        value["knownHostsPath"] = file.to_str().unwrap().into();
    });
    let known = target_of(&from_file).unwrap();
    assert_eq!(target_of(&from_file).unwrap(), known);
    std::fs::write(&file, "two").unwrap();
    assert_ne!(target_of(&from_file).unwrap(), known);
    std::fs::remove_file(&file).unwrap();
    assert!(target_of(&from_file).is_err());
    for path in ["/pinnedFingerprint", "/jumpHosts/0/pinnedFingerprint"] {
        let unknown = request(|value| *value.pointer_mut(path).unwrap() = serde_json::Value::Null);
        assert!(target_of(&unknown).is_err(), "{path}");
    }
}

#[test]
fn a_long_output_is_cut_after_secrets_are_gone() {
    let secret = SecretMaterial::new("s3cret-value");
    let output = RunCommandResult {
        stdout: format!("{}s3cret-value", "\u{e9}".repeat(MAX_OUTPUT_BYTES / 2 - 3)),
        stderr: String::new(),
        exit_code: Some(0),
        signal: None,
        truncated: false,
        timed_out: false,
        duration_ms: 1500,
    };
    let text = describe(&output, "web", &[secret]);
    assert!(text.starts_with("Exit code 0 on web after 1 s."));
    assert!(text.contains("cut by MobaRust") && !text.contains("s3cret"));
}

#[tokio::test]
async fn the_channel_takes_one_listener_and_closes_with_it() {
    let folder = std::env::temp_dir().join(format!("mr-{}", Uuid::new_v4().simple()));
    std::fs::create_dir(&folder).unwrap();
    let mut listener = Listener::open(&folder).await.unwrap();
    assert!(Listener::open(&folder).await.is_err());
    let served = async {
        loop {
            // On Linux the refused second listener is still in the queue: it
            // looked for an owner and left. The app serves such a caller too.
            let mut stream = listener.accept().await.unwrap();
            if let Ok(byte) = stream.read_u8().await {
                return (stream, byte);
            }
        }
    };
    let called = async {
        let mut stream = channel::connect(&folder).await.unwrap();
        stream.write_all(b"x").await.unwrap();
        stream
    };
    let ((server, byte), client) = tokio::join!(served, called);
    assert_eq!(byte, b'x');
    drop((server, client, listener));
    assert!(channel::connect(&folder).await.is_err());
    assert!(Listener::open(&folder).await.is_ok());

    // A folder whose path is too long for a socket.
    let deep = folder.join("a".repeat(120));
    std::fs::create_dir(&deep).unwrap();
    let mut listener = Listener::open(&deep).await.unwrap();
    let (server, client) = tokio::join!(listener.accept(), channel::connect(&deep));
    assert!(server.is_ok() && client.is_ok());
    drop(listener);
    std::fs::remove_dir_all(folder).unwrap();
}
