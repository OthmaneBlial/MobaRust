//! PuTTY sessions: a `.reg` export, or the files in `~/.putty/sessions`.

use std::collections::BTreeMap;

use mobarust_core::{ForwardKind, PortForward, Protocol, Proxy, ProxyServer};

use super::{Found, Reading, serial_profile};

type Values = BTreeMap<String, String>;

pub(super) fn is_session_file(text: &str) -> bool {
    let mut host = false;
    let mut protocol = false;
    for line in text.lines() {
        host |= line.starts_with("HostName=");
        protocol |= line.starts_with("Protocol=");
    }
    host && protocol
}

pub(super) fn read_session_file(path: &str, text: &str, reading: &mut Reading) {
    let name = decode_name(path.rsplit('/').next().unwrap_or(path));
    let values = text
        .lines()
        .filter_map(|line| line.split_once('='))
        .map(|(key, value)| (key.to_owned(), value.to_owned()))
        .collect();
    add(name, &values, reading);
}

pub(super) fn read_registry(text: &str, reading: &mut Reading) {
    let mut current: Option<(String, Values)> = None;
    for line in text.lines().map(str::trim) {
        if let Some(key) = line.strip_prefix('[').and_then(|key| key.strip_suffix(']')) {
            if let Some((name, values)) = current.take() {
                add(name, &values, reading);
            }
            let (parent, name) = key.rsplit_once('\\').unwrap_or(("", key));
            if parent
                .to_ascii_lowercase()
                .ends_with("\\simontatham\\putty\\sessions")
            {
                current = Some((decode_name(name), Values::new()));
            }
            continue;
        }
        let Some((_, values)) = &mut current else {
            continue;
        };
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let value = if let Some(number) = value.strip_prefix("dword:") {
            u32::from_str_radix(number, 16)
                .unwrap_or_default()
                .to_string()
        } else {
            value
                .trim_matches('"')
                .replace("\\\"", "\"")
                .replace("\\\\", "\\")
        };
        values.insert(key.trim_matches('"').to_owned(), value);
    }
    if let Some((name, values)) = current {
        add(name, &values, reading);
    }
}

/// PuTTY writes characters that a file or key name cannot have as `%XX`.
fn decode_name(name: &str) -> String {
    let bytes = name.as_bytes();
    let mut text = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        let code = (bytes[index] == b'%')
            .then(|| name.get(index + 1..index + 3))
            .flatten()
            .and_then(|digits| u8::from_str_radix(digits, 16).ok());
        text.push(code.unwrap_or(bytes[index]));
        index += if code.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&text).into_owned()
}

/// `L8080=host:80`, `R…` or `D1080`, perhaps after the version of IP.
fn forward(entry: &str) -> Option<PortForward> {
    let entry = entry.strip_prefix(['4', '6']).unwrap_or(entry);
    let (listen, target) = entry.split_once('=').unwrap_or((entry, ""));
    let kind = match listen.get(..1)? {
        "L" => ForwardKind::Local,
        "R" => ForwardKind::Remote,
        "D" => ForwardKind::Dynamic,
        _ => return None,
    };
    PortForward::from_config(
        kind,
        &listen[1..],
        Some(target).filter(|text| !text.is_empty()),
    )
}

fn add(name: String, values: &Values, reading: &mut Reading) {
    let text = |key: &str| values.get(key).map(String::as_str).unwrap_or_default();
    let number = |key: &str| text(key).trim().parse::<u32>().unwrap_or_default();
    if !text("ProxyPassword").is_empty() {
        reading.passwords += 1;
    }
    if name == "Default Settings" {
        return;
    }
    let port = |key: &str| u16::try_from(number(key)).ok().filter(|port| *port > 0);
    let mut found = Found {
        folder: "PuTTY".into(),
        name: name.clone(),
        host: text("HostName").trim().into(),
        port: port("PortNumber"),
        user: text("UserName").into(),
        key: text("PublicKeyFile").into(),
        compression: number("Compression") == 1,
        agent_forwarding: number("AgentFwd") == 1,
        terminal: text("TerminalType").into(),
        command: text("RemoteCommand").into(),
        keepalive: Some(u64::from(
            number("PingInterval") * 60 + number("PingIntervalSecs"),
        )),
        ..Default::default()
    };
    found.protocol = match text("Protocol") {
        "ssh" => Some(Protocol::Ssh),
        "telnet" => Some(Protocol::Telnet),
        "serial" => {
            let mut serial = serial_profile(text("SerialLine"), number("SerialSpeed"));
            serial.data_bits = match number("SerialDataBits") {
                5 => "five",
                6 => "six",
                7 => "seven",
                _ => "eight",
            }
            .into();
            if number("SerialStopHalfbits") == 4 {
                serial.stop_bits = "two".into();
            }
            serial.parity = match number("SerialParity") {
                1 => "odd",
                2 => "even",
                _ => "none",
            }
            .into();
            serial.flow_control = match number("SerialFlowControl") {
                1 => "software",
                2 => "hardware",
                _ => "none",
            }
            .into();
            found.serial = Some(serial);
            Some(Protocol::Serial)
        }
        other => {
            reading.skip(&name, &format!("“{other}” sessions are not supported"));
            return;
        }
    };
    for entry in text("PortForwardings").split(',').map(str::trim) {
        match forward(entry) {
            _ if entry.is_empty() => {}
            Some(forward) => found.forwards.push(forward),
            None => found
                .notes
                .push(format!("PuTTY tunnel, not imported: {entry}")),
        }
    }
    let server = || {
        port("ProxyPort").map(|port| ProxyServer {
            host: text("ProxyHost").trim().into(),
            port,
            username: Some(text("ProxyUsername").trim().to_owned()).filter(|user| !user.is_empty()),
            credential_ref: None,
        })
    };
    match number("ProxyMethod") {
        0 => {}
        2 => found.proxy = server().map(Proxy::Socks5),
        3 => found.proxy = server().map(Proxy::Http),
        // The numbers of the SSH proxies differ by one between versions.
        6..=8 => {
            found.gateway = server().map(|server| {
                (
                    server.host,
                    server.port,
                    server.username.unwrap_or_default(),
                )
            });
        }
        _ => {
            reading.skip(
                &name,
                "it uses a kind of proxy that MobaRust cannot import. Check how it reaches the server",
            );
            return;
        }
    }
    if number("ProxyMethod") != 0 && found.proxy.is_none() && found.gateway.is_none() {
        reading.skip(&name, "its proxy has no valid port");
        return;
    }
    reading.found.push(found);
}
