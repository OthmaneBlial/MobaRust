//! Finds the local X server and lets forwarded programs in.
//!
//! The server only ever gets a random key. MobaRust checks it on every program
//! and puts the real key of the X server in its place (ADR 0051).

use crate::{SshError, X11Display, X11ForwardingOptions};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt};

const COOKIE: &[u8] = b"MIT-MAGIC-COOKIE-1";
const SOCKETS: &str = "/tmp/.X11-unix";
/// XQuartz starts on the first connection, which takes some seconds.
const XAUTH_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct X11Server {
    pub name: String,
    pub address: String,
}

/// The X servers of this computer, the one of the desktop first.
pub async fn find_x11_servers() -> Vec<X11Server> {
    let mut found = Vec::new();
    // Not probed: a connection would start XQuartz.
    let own = std::env::var("DISPLAY").ok().and_then(|d| from_display(&d));
    if let Some(own) = own.filter(|own| !matches!(own, X11Display::Unix(path) if !path.exists())) {
        found.push(own);
    }
    let mut others = Vec::new();
    if cfg!(windows) {
        others.extend((6000..6010).map(|port| X11Display::Tcp(([127, 0, 0, 1], port).into())));
    } else {
        let mut numbers: Vec<u16> = std::fs::read_dir(SOCKETS)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|entry| entry.file_name().to_str()?.strip_prefix('X')?.parse().ok())
            .collect();
        numbers.sort_unstable();
        others.extend(numbers.into_iter().map(unix_display));
    }
    for display in others {
        if !found.contains(&display)
            && matches!(
                tokio::time::timeout(Duration::from_millis(300), display.connect()).await,
                Ok(Ok(_))
            )
        {
            found.push(display);
        }
    }
    found
        .iter()
        .map(|display| X11Server {
            name: server_name(display),
            address: address(display),
        })
        .collect()
}

/// What to do when there is no X server.
pub fn x11_hint() -> &'static str {
    if cfg!(target_os = "macos") {
        if Path::new("/Applications/Utilities/XQuartz.app").exists() {
            "XQuartz is installed but not ready. Open it once. After a new installation, also log out of macOS and in again."
        } else {
            "No X server found. Install XQuartz, then log out of macOS and in again."
        }
    } else if cfg!(windows) {
        "No X server found. Install and start one, such as VcXsrv."
    } else {
        "No X server found. On a Wayland desktop, install XWayland."
    }
}

pub(crate) async fn first_server() -> Result<X11Display, SshError> {
    match find_x11_servers().await.first() {
        Some(server) => Ok(X11Display::parse(&server.address)?),
        None => Err(SshError::X11Transport(x11_hint().into())),
    }
}

fn unix_display(number: u16) -> X11Display {
    X11Display::Unix(PathBuf::from(format!("{SOCKETS}/X{number}")))
}

/// Reads `$DISPLAY`. A display on another computer is not used.
fn from_display(value: &str) -> Option<X11Display> {
    // launchd gives XQuartz a socket with a full path that ends in ":0".
    if value.starts_with('/') {
        return cfg!(unix).then(|| X11Display::Unix(value.into()));
    }
    let (host, number) = value.rsplit_once(':')?;
    let number: u16 = number.split('.').next()?.parse().ok()?;
    match host {
        "" | "unix" if cfg!(unix) => Some(unix_display(number)),
        "" | "localhost" | "127.0.0.1" => Some(X11Display::Tcp(
            ([127, 0, 0, 1], number.checked_add(6000)?).into(),
        )),
        _ => None,
    }
}

fn address(display: &X11Display) -> String {
    match display {
        X11Display::Auto => "auto".into(),
        X11Display::Tcp(address) => format!("tcp://{address}"),
        X11Display::Unix(path) => format!("unix://{}", path.display()),
    }
}

fn number(display: &X11Display) -> Option<u16> {
    match display {
        X11Display::Auto => None,
        X11Display::Tcp(address) => address.port().checked_sub(6000),
        X11Display::Unix(path) if path.parent() == Some(Path::new(SOCKETS)) => {
            path.file_name()?.to_str()?.strip_prefix('X')?.parse().ok()
        }
        X11Display::Unix(_) => None,
    }
}

fn server_name(display: &X11Display) -> String {
    if address(display).contains("xquartz") {
        return "XQuartz".into();
    }
    if cfg!(target_os = "linux") {
        if Path::new("/mnt/wslg").exists() {
            return "WSLg".into();
        }
        if let Some(name) = number(display).and_then(running_server) {
            return name;
        }
    }
    "X server".into()
}

/// The program behind a display, from the public process list of Linux.
fn running_server(number: u16) -> Option<String> {
    let wanted = format!(":{number}");
    let servers: Vec<(String, bool)> = std::fs::read_dir("/proc")
        .ok()?
        .flatten()
        .filter_map(|entry| std::fs::read(entry.path().join("cmdline")).ok())
        .filter_map(|line| {
            let mut words = line.split(|byte| *byte == 0).map(String::from_utf8_lossy);
            let program = words.next()?.rsplit('/').next()?.to_owned();
            matches!(
                program.as_str(),
                "X" | "Xorg" | "Xwayland" | "Xvfb" | "Xephyr" | "Xvnc" | "Xtigervnc"
            )
            .then(|| (program, words.any(|word| word == wanted.as_str())))
        })
        .collect();
    // A desktop often starts Xorg without a number.
    let (name, _) = match servers.iter().find(|(_, named)| *named) {
        Some(server) => server,
        None if servers.len() == 1 => &servers[0],
        None => return None,
    };
    Some(match name.as_str() {
        "X" => "Xorg".into(),
        "Xwayland" => "XWayland".into(),
        name => name.to_owned(),
    })
}

/// What `xauth` calls a display: one name to look up, one to connect to.
fn xauth_names(display: &X11Display) -> Option<(String, String)> {
    match (display, number(display)) {
        (X11Display::Tcp(_), Some(n)) => Some((format!("unix:{n}"), format!("127.0.0.1:{n}"))),
        (X11Display::Unix(_), Some(n)) => Some((format!("unix:{n}"), format!(":{n}"))),
        (X11Display::Unix(path), None) => {
            let path = path.to_str()?.to_owned();
            Some((path.clone(), path))
        }
        _ => None,
    }
}

fn xauth_program() -> Option<PathBuf> {
    let name = if cfg!(windows) { "xauth.exe" } else { "xauth" };
    let mut folders = vec![PathBuf::from("/opt/X11/bin"), "/usr/bin".into()];
    folders.extend(["/usr/local/bin", "/opt/homebrew/bin"].map(PathBuf::from));
    if cfg!(windows) {
        folders = vec![r"C:\Program Files\VcXsrv".into()];
    }
    if let Some(path) = std::env::var_os("PATH") {
        folders.extend(std::env::split_paths(&path).filter(|folder| folder.is_absolute()));
    }
    folders
        .into_iter()
        .map(|folder| folder.join(name))
        .find(|program| program.is_file())
}

/// Runs `xauth` and gives back its answer. Keys never go on the command line.
async fn xauth(file: Option<&Path>, arguments: &[&str]) -> Option<String> {
    let mut command = tokio::process::Command::new(xauth_program()?);
    if let Some(file) = file {
        command.arg("-f").arg(file);
    }
    command
        .args(arguments)
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true);
    let output = tokio::time::timeout(XAUTH_TIMEOUT, command.output())
        .await
        .ok()?
        .ok()?;
    output
        .status
        .success()
        .then(|| String::from_utf8_lossy(&output.stdout).into_owned())
}

/// The first key in a list from `xauth`.
fn cookie_in(list: &str) -> Option<Vec<u8>> {
    list.lines().find_map(|line| {
        let mut words = line.split_whitespace().skip(1);
        let hex = (words.next()?.as_bytes() == COOKIE).then(|| words.next())??;
        decode_hex(hex).filter(|key| !key.is_empty())
    })
}

pub(crate) fn decode_hex(hex: &str) -> Option<Vec<u8>> {
    if !hex.is_ascii() || !hex.len().is_multiple_of(2) {
        return None;
    }
    (0..hex.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(&hex[at..at + 2], 16).ok())
        .collect()
}

/// The key that the local X server wants, or nothing when it has none.
async fn real_cookie(
    options: &X11ForwardingOptions,
    display: &X11Display,
) -> Result<Option<Vec<u8>>, SshError> {
    let names = xauth_names(display);
    if options.limited {
        let limited = async {
            let (_, connect) = names.as_ref()?;
            let folder = tempfile::tempdir().ok()?;
            let file = folder.path().join("key");
            // The X server forgets the key a minute after the last program left.
            #[rustfmt::skip]
            let generate = ["generate", connect, "MIT-MAGIC-COOKIE-1", "untrusted", "timeout", "60"];
            xauth(Some(&file), &generate).await?;
            cookie_in(&xauth(Some(&file), &["list"]).await?)
        };
        return limited.await.map(Some).ok_or_else(|| {
            SshError::X11Transport(
                "This X server cannot limit what forwarded programs see, or xauth is missing. If you trust the server, choose \"Full access\" for X11 in the session."
                    .into(),
            )
        });
    }
    let Some((list, connect)) = names else {
        return Ok(None);
    };
    Ok(xauth(None, &["list", &list, &connect])
        .await
        .and_then(|list| cookie_in(&list)))
}

fn u16_at(head: &[u8; 12], at: usize) -> usize {
    let bytes = [head[at], head[at + 1]];
    usize::from(if head[0] == b'B' {
        u16::from_be_bytes(bytes)
    } else {
        u16::from_le_bytes(bytes)
    })
}

/// Reads the first message of a forwarded program and checks its key. Returns
/// the fixed part of the message, which names the version it speaks.
async fn admit(
    program: &mut (impl AsyncRead + Unpin),
    expected: &[u8],
) -> Result<[u8; 12], SshError> {
    let read = async {
        let mut head = [0; 12];
        program.read_exact(&mut head).await.ok()?;
        let (name, data) = (u16_at(&head, 6), u16_at(&head, 8));
        if !matches!(head[0], b'B' | b'l') || name > 64 || data > 256 {
            return None;
        }
        let start = name.next_multiple_of(4);
        let mut body = vec![0; start + data.next_multiple_of(4)];
        program.read_exact(&mut body).await.ok()?;
        let key = &body[start..start + data];
        let different = key
            .iter()
            .zip(expected)
            .fold(key.len() ^ expected.len(), |sum, (a, b)| {
                sum | usize::from(a ^ b)
            });
        (&body[..name] == COOKIE && different == 0).then_some(head)
    };
    read.await.ok_or_else(|| {
        SshError::X11Transport(
            "A program on the server tried to use your display without the key of this connection. It was refused.".into(),
        )
    })
}

/// The first message again, with the key of the local X server or with none.
fn with_key(head: [u8; 12], real: Option<&[u8]>) -> Vec<u8> {
    let (name, data) = real.map_or((&[][..], &[][..]), |real| (COOKIE, real));
    let mut message = head.to_vec();
    for (at, part) in [(6, name), (8, data)] {
        let length = part.len() as u16;
        message[at..at + 2].copy_from_slice(&if head[0] == b'B' {
            length.to_be_bytes()
        } else {
            length.to_le_bytes()
        });
        message.extend_from_slice(part);
        message.resize(message.len().next_multiple_of(4), 0);
    }
    message
}

/// Checks a forwarded program and connects it to the local X server. Returns
/// the connection and the first bytes to send there.
pub(crate) async fn let_in(
    options: &X11ForwardingOptions,
    program: &mut (impl AsyncRead + Unpin),
    expected: &[u8],
) -> Result<(crate::X11Stream, Vec<u8>), SshError> {
    // The key is checked first, so a wrong program cannot start an X server.
    let checked = tokio::time::timeout(XAUTH_TIMEOUT, admit(program, expected))
        .await
        .map_err(|_| SshError::Timeout)??;
    let display = match &options.display {
        X11Display::Auto => first_server().await?,
        display => display.clone(),
    };
    let real = real_cookie(options, &display).await?;
    Ok((display.connect().await?, with_key(checked, real.as_deref())))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup(order: u8, key: &[u8]) -> Vec<u8> {
        let mut head = [0; 12];
        head[0] = order;
        head[if order == b'B' { 3 } else { 2 }] = 11;
        with_key(head, Some(key))
    }

    #[tokio::test]
    async fn only_programs_with_the_key_get_in_and_with_another_key() {
        for order in [b'B', b'l'] {
            let head = admit(
                &mut &setup(order, b"0123456789abcdef")[..],
                b"0123456789abcdef",
            )
            .await
            .unwrap();
            assert_eq!(
                with_key(head, Some(b"the real key 123")),
                setup(order, b"the real key 123")
            );
            assert_eq!(with_key(head, None).len(), 12);
        }
        let good = setup(b'l', b"0123456789abcdef");
        for wrong in [
            setup(b'l', b"0123456789abcdeX"),
            setup(b'l', b"0123456789abcde"),
            setup(b'l', b""),
            with_key(good[..12].try_into().unwrap(), None),
            good[..good.len() - 1].to_vec(),
            vec![0xff; 400],
            b"GET / HTTP/1.1\r\n\r\n".to_vec(),
        ] {
            assert!(admit(&mut &wrong[..], b"0123456789abcdef").await.is_err());
        }
    }

    #[test]
    fn displays_and_keys_are_read_as_xauth_and_launchd_write_them() {
        let tcp = |port: u16| Some(X11Display::Tcp(([127, 0, 0, 1], port).into()));
        assert_eq!(from_display("localhost:10.0"), tcp(6010));
        assert_eq!(from_display("other-computer:0"), None);
        assert_eq!(from_display("localhost:65535"), None);
        #[cfg(unix)]
        {
            assert_eq!(from_display(":1.0"), Some(unix_display(1)));
            let path = "/private/tmp/com.apple.launchd.x/org.xquartz:0";
            let xquartz = from_display(path).unwrap();
            assert_eq!(server_name(&xquartz), "XQuartz");
            assert_eq!(xauth_names(&xquartz), Some((path.into(), path.into())));
            assert_eq!(
                xauth_names(&unix_display(7)),
                Some(("unix:7".into(), ":7".into()))
            );
        }
        let list =
            "host/unix:0  XDM-AUTHORIZATION-1  00\nhost/unix:0  MIT-MAGIC-COOKIE-1  00ff10\n";
        assert_eq!(cookie_in(list), Some(vec![0, 0xff, 0x10]));
        assert_eq!(cookie_in("host/unix:0  MIT-MAGIC-COOKIE-1  zz"), None);
    }
}
