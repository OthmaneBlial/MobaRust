use super::*;
use tokio::io::duplex;

fn login() -> (String, Secret) {
    ("ana".into(), Secret::new("s3cret"))
}

/// Plays a proxy: reads exactly `expected`, answers, for every step.
async fn proxy(
    mut end: tokio::io::DuplexStream,
    steps: Vec<(Vec<u8>, Vec<u8>)>,
) -> tokio::io::DuplexStream {
    for (expected, answer) in steps {
        let mut read = vec![0; expected.len()];
        end.read_exact(&mut read).await.unwrap();
        assert_eq!(read, expected);
        end.write_all(&answer).await.unwrap();
    }
    end
}

#[tokio::test]
async fn socks5_signs_in_and_leaves_the_name_to_the_proxy() {
    let (mut near, far) = duplex(1024);
    let mut request = vec![5, 1, 0, 3, 8];
    request.extend(b"box.test");
    request.extend([0, 22]);
    let proxy = tokio::spawn(proxy(
        far,
        vec![
            (vec![5, 2, 0, 2], vec![5, 2]),
            (b"\x01\x03ana\x06s3cret".to_vec(), vec![1, 0]),
            (request, b"\x05\x00\x00\x03\x02ok\x00\x16SSH-2.0-x".to_vec()),
        ],
    ));
    socks5(&mut near, "box.test", 22, Some(&login()))
        .await
        .unwrap();
    // Nothing of the server's own greeting is lost.
    let mut greeting = [0; 9];
    near.read_exact(&mut greeting).await.unwrap();
    assert_eq!(&greeting, b"SSH-2.0-x");
    proxy.await.unwrap();
}

#[tokio::test]
async fn socks5_refusals_say_what_to_do() {
    for (steps, with_login, expected) in [
        (vec![vec![5, 0xff]], false, ProxyError::LoginRequired),
        (vec![vec![5, 2], vec![1, 1]], true, ProxyError::LoginRefused),
        (vec![b"HT".to_vec()], false, ProxyError::NotAProxy("SOCKS5")),
        (
            vec![vec![5, 0], vec![5, 5, 0, 1, 0, 0, 0, 0, 0, 0]],
            false,
            ProxyError::Refused("the connection was refused".into()),
        ),
    ] {
        let (mut near, mut far) = duplex(1024);
        far.write_all(&steps.concat()).await.unwrap();
        let login = login();
        let result = socks5(&mut near, "10.0.0.1", 22, with_login.then_some(&login)).await;
        assert_eq!(result, Err(expected));
    }
}

#[tokio::test]
async fn http_connect_keeps_the_greeting_that_follows_the_answer() {
    let (near, far) = duplex(1024);
    let request = "CONNECT [fd00::1]:22 HTTP/1.1\r\nHost: [fd00::1]:22\r\nProxy-Authorization: Basic YW5hOnMzY3JldA==\r\n\r\n";
    let proxy = tokio::spawn(proxy(
        far,
        vec![(
            request.into(),
            b"HTTP/1.1 200 Connection established\r\nVia: x\r\n\r\nSSH-2.0-x".to_vec(),
        )],
    ));
    let mut near = BufReader::new(near);
    http_connect(&mut near, "fd00::1", 22, Some(&login()))
        .await
        .unwrap();
    let mut greeting = [0; 9];
    near.read_exact(&mut greeting).await.unwrap();
    assert_eq!(&greeting, b"SSH-2.0-x");
    proxy.await.unwrap();
}

#[tokio::test]
async fn http_refusals_are_bounded_and_plain() {
    let endless = [b"HTTP/1.1 200 ".to_vec(), vec![b'x'; 20_000]].concat();
    for (answer, expected) in [
        (
            b"HTTP/1.1 407 Login\r\n\r\n".to_vec(),
            ProxyError::LoginRequired,
        ),
        (
            b"HTTP/1.0 403 No\x1b[2J way\r\n\r\n".to_vec(),
            ProxyError::Refused("403 No[2J way".into()),
        ),
        (b"SSH-2.0-x\r\n\r\n".to_vec(), ProxyError::NotAProxy("HTTP")),
        (
            b"HTTP/1.1 200 OK\r\n".to_vec(),
            ProxyError::NotAProxy("HTTP"),
        ),
        (endless, ProxyError::NotAProxy("HTTP")),
    ] {
        let (near, mut far) = duplex(64 * 1024);
        far.write_all(&answer).await.unwrap();
        far.shutdown().await.unwrap();
        let result = http_connect(&mut BufReader::new(near), "box", 22, None).await;
        assert_eq!(result, Err(expected));
    }
    let (near, _far) = duplex(64);
    let result = http_connect(&mut BufReader::new(near), "a\r\nX: y", 22, None).await;
    assert_eq!(result, Err(ProxyError::UnsafeName));
}

#[test]
fn placeholders_never_become_options() {
    let fill = |argument: &str, host, user| {
        fill_placeholders(&[argument.to_owned()], host, 2222, user).map(|mut all| all.remove(0))
    };
    assert_eq!(
        fill("%r@%h:%p 100%%", "box", "ana").unwrap(),
        "ana@box:2222 100%"
    );
    assert_eq!(
        fill("%h", "-oProxyCommand=x", "ana"),
        Err(ProxyError::UnsafeName)
    );
    assert_eq!(fill("%r", "box", "-x"), Err(ProxyError::UnsafeName));
    for unknown in ["%n", "50%"] {
        assert_eq!(
            fill(unknown, "box", "ana"),
            Err(ProxyError::UnknownPlaceholder)
        );
    }
}

#[cfg(unix)]
#[tokio::test]
async fn a_command_carries_bytes_and_its_last_words_explain_a_failure() {
    let command = |program: &str, arguments: &[&str]| SshProxy::Command {
        program: program.into(),
        arguments: arguments.iter().map(|text| (*text).into()).collect(),
        path: None,
    };
    let complaint = Complaint::default();
    let mut echo = command("/bin/cat", &[])
        .open("box", 22, "ana", &complaint)
        .await
        .unwrap();
    echo.write_all(b"SSH-2.0-x").await.unwrap();
    echo.flush().await.unwrap();
    let mut back = [0; 9];
    echo.read_exact(&mut back).await.unwrap();
    assert_eq!(&back, b"SSH-2.0-x");

    // `;` and `$` stay plain text: no shell reads them.
    let failing = command("/bin/ls", &["/missing-%h;$HOME"]);
    let mut stream = failing.open("box", 22, "ana", &complaint).await.unwrap();
    assert_eq!(stream.read(&mut back).await.unwrap(), 0);
    let error = failing
        .explain(SshError::ConnectionFailed, &complaint)
        .await
        .to_string();
    assert!(error.contains("/missing-box;$HOME"), "{error}");
    assert!(matches!(
        failing
            .explain(SshError::AuthenticationRejected, &complaint)
            .await,
        SshError::AuthenticationRejected
    ));
}
