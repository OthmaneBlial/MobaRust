//! Hands a remote desktop to the program that this computer has for it. The
//! password never goes along; that program asks for it.

use std::{
    ffi::OsStr,
    fs::OpenOptions,
    io::Write,
    path::{Path, PathBuf},
    time::Duration,
};

use mobarust_remote_desktop::DesktopProtocol;

#[cfg(not(target_os = "macos"))]
use crate::external;
use crate::remote_desktop::{
    RemoteDesktopConnectRequest, authorize_remote_desktop_caller, validate_request,
};

/// The programs read the file when they start.
const FILE_LIFETIME: Duration = Duration::from_secs(120);

#[tauri::command]
pub async fn remote_desktop_system_client(
    window: tauri::Window,
    request: RemoteDesktopConnectRequest,
) -> Result<(), String> {
    authorize_remote_desktop_caller(window.label(), None, true)?;
    validate_request(&request)?;
    let (host, port) = match request.tunnel_port {
        Some(port) => ("127.0.0.1", port),
        None => (request.host.as_str(), request.port),
    };
    // Some of these programs would read such a name as an option.
    if host.starts_with('-') || host.contains(char::is_whitespace) {
        return Err("The host name is not valid.".into());
    }
    let host = host.trim_matches(['[', ']']);
    match request.protocol {
        DesktopProtocol::Rdp => {
            let file = write_file(&rdp_file(&request, &address(host, port)))
                .map_err(|error| format!("The connection file could not be written: {error}."))?;
            open_rdp(&file)
        }
        DesktopProtocol::Vnc => open_vnc(host, port, &request.username),
    }
}

fn address(host: &str, port: u16) -> String {
    if host.contains(':') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    }
}

/// `validate_request` refused control characters, so a value cannot add a line.
fn rdp_file(request: &RemoteDesktopConnectRequest, address: &str) -> String {
    let mut lines = vec![
        format!("full address:s:{address}"),
        format!("username:s:{}", request.username),
        format!("desktopwidth:i:{}", request.width),
        format!("desktopheight:i:{}", request.height),
        format!("session bpp:i:{}", request.color_depth),
        format!(
            "redirectclipboard:i:{}",
            u8::from(request.clipboard_enabled)
        ),
        "screen mode id:i:1".into(),
        "smart sizing:i:1".into(),
        "enablecredsspsupport:i:1".into(),
        // Ask before connecting to a server that cannot prove its name.
        "authentication level:i:2".into(),
        "prompt for credentials:i:1".into(),
        "redirectdrives:i:0".into(),
        "redirectprinters:i:0".into(),
        "audiomode:i:2".into(),
    ];
    if let Some(domain) = &request.domain {
        lines.push(format!("domain:s:{domain}"));
    }
    if let Some(gateway) = &request.gateway_endpoint {
        lines.push(format!("gatewayhostname:s:{gateway}"));
        lines.push("gatewayusagemethod:i:1".into());
        lines.push("gatewayprofileusagemethod:i:1".into());
    }
    lines.push(String::new());
    lines.join("\r\n")
}

fn write_file(text: &str) -> std::io::Result<PathBuf> {
    let path = std::env::temp_dir().join(format!("mobarust-{}.rdp", uuid::Uuid::new_v4()));
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options.open(&path)?.write_all(text.as_bytes())?;
    let old = path.clone();
    std::thread::spawn(move || {
        std::thread::sleep(FILE_LIFETIME);
        let _ = std::fs::remove_file(old);
    });
    Ok(path)
}

#[cfg(any(not(windows), test))]
fn vnc_address(host: &str, port: u16, username: &str) -> Result<String, String> {
    let mut url = tauri::Url::parse(&format!("vnc://{}", address(host, port)))
        .map_err(|_| "The host name is not valid.")?;
    if !username.is_empty() {
        let _ = url.set_username(username);
    }
    Ok(url.into())
}

#[cfg(target_os = "macos")]
fn open(argument: &OsStr, missing: &str) -> Result<(), String> {
    match std::process::Command::new("/usr/bin/open")
        .arg(argument)
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
    {
        Ok(status) if status.success() => Ok(()),
        _ => Err(missing.into()),
    }
}

#[cfg(target_os = "macos")]
fn open_rdp(file: &Path) -> Result<(), String> {
    open(
        file.as_os_str(),
        "No program on this Mac opens remote desktops. Install \"Windows App\" from the App Store.",
    )
}

#[cfg(target_os = "macos")]
fn open_vnc(host: &str, port: u16, username: &str) -> Result<(), String> {
    open(
        OsStr::new(&vnc_address(host, port, username)?),
        "Screen Sharing could not be opened.",
    )
}

#[cfg(windows)]
fn open_rdp(file: &Path) -> Result<(), String> {
    external::start("mstsc.exe", &[file.as_os_str()])
        .map_err(|error| format!("Remote Desktop Connection could not be started: {error}."))
}

#[cfg(windows)]
fn open_vnc(host: &str, port: u16, _username: &str) -> Result<(), String> {
    start_first(
        &[("vncviewer.exe", vec![viewer_address(host, port)])],
        "Windows has no VNC program of its own, and no vncviewer was found.",
    )
}

#[cfg(not(any(target_os = "macos", windows)))]
fn open_rdp(file: &Path) -> Result<(), String> {
    let file = file.to_string_lossy().into_owned();
    start_first(
        &[
            ("remmina", vec!["-c".into(), file.clone()]),
            ("sdl-freerdp3", vec![file.clone()]),
            ("sdl-freerdp", vec![file]),
        ],
        "No program for remote desktops was found. Install Remmina or the SDL client of FreeRDP.",
    )
}

#[cfg(not(any(target_os = "macos", windows)))]
fn open_vnc(host: &str, port: u16, username: &str) -> Result<(), String> {
    let address = vnc_address(host, port, username)?;
    start_first(
        &[
            ("vncviewer", vec![viewer_address(host, port)]),
            ("remmina", vec!["-c".into(), address.clone()]),
            ("krdc", vec![address]),
        ],
        "No VNC program was found. Install TigerVNC, Remmina or KRDC.",
    )
}

/// The usual VNC viewers read two colons as "a port, not a screen number".
#[cfg(not(target_os = "macos"))]
fn viewer_address(host: &str, port: u16) -> String {
    if host.contains(':') {
        format!("[{host}]::{port}")
    } else {
        format!("{host}::{port}")
    }
}

#[cfg(not(target_os = "macos"))]
fn start_first(programs: &[(&str, Vec<String>)], missing: &str) -> Result<(), String> {
    for (program, arguments) in programs {
        let arguments: Vec<_> = arguments.iter().map(OsStr::new).collect();
        match external::start(program, &arguments) {
            Ok(()) => return Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("{program} could not be started: {error}.")),
        }
    }
    Err(missing.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_file_holds_the_connection_and_never_the_password() {
        let request: RemoteDesktopConnectRequest = serde_json::from_value(serde_json::json!({
            "protocol": "rdp", "host": "pc.example", "port": 3390, "username": "lab",
            "domain": "OFFICE", "width": 1280, "height": 720,
            "password": "never-in-a-file", "clipboardEnabled": true,
        }))
        .unwrap();
        let text = rdp_file(&request, &address("pc.example", 3390));
        assert!(text.starts_with("full address:s:pc.example:3390\r\nusername:s:lab\r\n"));
        assert!(text.contains("domain:s:OFFICE\r\n"));
        assert!(text.contains("authentication level:i:2\r\n"));
        assert!(!text.contains("never-in-a-file") && !text.contains("password"));
    }

    #[test]
    fn addresses_keep_ports_and_names_apart() {
        assert_eq!(address("fe80::1", 5900), "[fe80::1]:5900");
        assert_eq!(
            vnc_address("mac.example", 5901, "a b").unwrap(),
            "vnc://a%20b@mac.example:5901"
        );
    }
}
