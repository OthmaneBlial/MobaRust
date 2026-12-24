//! Reads sessions that other programs saved, and spreadsheets.
//!
//! The kind of a file is found from its text, so the user only has to choose
//! files or a folder. Nothing is stored here: the result is a preview.
//! Passwords in these files are counted and never copied.

mod csv;
mod putty;
mod securecrt;

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use mobarust_core::session::{
    DEFAULT_REMOTE_DESKTOP_RECONNECT_ATTEMPTS, DEFAULT_REMOTE_DESKTOP_RECONNECT_ENABLED,
};
use mobarust_core::{
    DEFAULT_VNC_QUALITY, FtpOptions, JumpHostRecord, PortForward, Protocol, Proxy,
    RemoteDesktopProfile, SerialProfile, SessionRecord, TelnetProfile, WebOptions,
};

use crate::mobaxterm::{
    MobaXtermCandidate as Candidate, MobaXtermPreview as Preview, clean_user,
    decode_mobaxterm_bytes, find_duplicate, key_auth, parse_mobaxterm_sessions,
};

pub use csv::export_csv;

/// One chosen file. `path` is relative to the folder that was chosen.
#[derive(Debug, Clone)]
pub struct ImportFile {
    pub path: String,
    pub bytes: Vec<u8>,
}

const MAX_FILES: usize = 5_000;
const MAX_TOTAL_BYTES: u64 = 16 * 1024 * 1024;
const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_DEPTH: usize = 16;

/// What the formats have in common, before it becomes a session.
#[derive(Debug, Default)]
struct Found {
    /// Where the file kept it, with `/` between the names.
    folder: String,
    name: String,
    protocol: Option<Protocol>,
    host: String,
    port: Option<u16>,
    user: String,
    key: String,
    /// The path of the session that this one connects through.
    through: Option<String>,
    /// A server that this one connects through: host, port, user.
    gateway: Option<(String, u16, String)>,
    proxy: Option<Proxy>,
    compression: bool,
    forwards: Vec<PortForward>,
    agent_forwarding: bool,
    serial: Option<SerialProfile>,
    terminal: String,
    command: String,
    keepalive: Option<u64>,
    tags: Vec<String>,
    notes: Vec<String>,
}

#[derive(Debug, Default)]
struct Reading {
    found: Vec<Found>,
    skipped: Vec<String>,
    warnings: BTreeSet<String>,
    passwords: usize,
}

impl Reading {
    fn skip(&mut self, name: &str, reason: &str) {
        self.skipped.push(format!("{name}: {reason}"));
    }
}

/// Reads a file, or a folder with everything in it. Links are not followed.
pub fn read_import_path(path: &Path) -> std::io::Result<Vec<ImportFile>> {
    fn visit(
        path: &Path,
        relative: String,
        depth: usize,
        left: &mut u64,
        files: &mut Vec<ImportFile>,
    ) -> std::io::Result<()> {
        let facts = std::fs::symlink_metadata(path)?;
        if facts.is_dir() {
            if depth == 0 {
                return Ok(());
            }
            let mut entries = std::fs::read_dir(path)?.collect::<Result<Vec<_>, _>>()?;
            entries.sort_by_key(std::fs::DirEntry::file_name);
            for entry in entries {
                let name = entry.file_name().to_string_lossy().into_owned();
                let relative = if relative.is_empty() {
                    name
                } else {
                    format!("{relative}/{name}")
                };
                visit(&entry.path(), relative, depth - 1, left, files)?;
            }
            return Ok(());
        }
        if !facts.is_file() || facts.len() > MAX_FILE_BYTES {
            return Ok(());
        }
        *left = left.checked_sub(facts.len()).ok_or_else(|| {
            std::io::Error::other("this folder has more than 16 MiB of files. Choose a smaller one")
        })?;
        if files.len() >= MAX_FILES {
            return Err(std::io::Error::other(
                "this folder has more than 5000 files. Choose a smaller one",
            ));
        }
        files.push(ImportFile {
            path: relative,
            bytes: std::fs::read(path)?,
        });
        Ok(())
    }
    let mut files = Vec::new();
    let mut left = MAX_TOTAL_BYTES;
    // Only what is inside may not be a link: the user named this path.
    let path = std::fs::canonicalize(path)?;
    let name = if path.is_file() {
        path.file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_default()
    } else {
        String::new()
    };
    visit(&path, name, MAX_DEPTH, &mut left, &mut files)?;
    Ok(files)
}

/// Turns the files into sessions to review.
pub fn preview_import(files: &[ImportFile], existing: &[SessionRecord]) -> Preview {
    let mut preview = Preview::default();
    let mut reading = Reading::default();
    let mut kinds = BTreeSet::new();
    let mut unknown = 0_usize;
    for file in files {
        let text = decode_mobaxterm_bytes(&file.bytes);
        let start = text.trim_start();
        let before = reading.found.len();
        if start.starts_with("Windows Registry Editor") || start.starts_with("REGEDIT4") {
            putty::read_registry(&text, &mut reading);
            kinds.insert("PuTTY");
        } else if start.starts_with('<') && text.contains("<VanDyke") {
            securecrt::read_xml(&text, &mut reading);
            kinds.insert("SecureCRT");
        } else if text.contains("[Bookmarks") {
            let mut moba = parse_mobaxterm_sessions(&text, existing);
            preview.candidates.append(&mut moba.candidates);
            preview.skipped.append(&mut moba.skipped);
            preview.warnings.append(&mut moba.warnings);
        } else if securecrt::is_ini(&text) {
            securecrt::read_ini(&file.path, &text, &mut reading);
            kinds.insert("SecureCRT");
        } else if putty::is_session_file(&text) {
            putty::read_session_file(&file.path, &text, &mut reading);
            kinds.insert("PuTTY");
        } else if let Some(table) = csv::Table::read(&text) {
            table.sessions(&mut reading);
            kinds.insert("CSV");
        } else {
            unknown += 1;
        }
        let kind = kinds.iter().next_back().copied().unwrap_or("CSV");
        for found in &mut reading.found[before..] {
            found.tags.insert(0, kind.to_lowercase());
            found.tags.insert(0, "imported".into());
        }
    }
    add_found(reading, existing, &mut preview);
    if unknown > 0 && (preview.candidates.is_empty() || files.len() > unknown) {
        preview.warnings.push(format!(
            "{unknown} file{} with no sessions MobaRust can read.",
            if unknown == 1 { "" } else { "s" }
        ));
    }
    if preview.candidates.is_empty() && preview.skipped.is_empty() {
        preview.warnings.push(
            "No sessions were found. MobaRust reads PuTTY, SecureCRT and MobaXterm sessions, and CSV files with a “host” column.".into(),
        );
    }
    preview
}

fn add_found(mut reading: Reading, existing: &[SessionRecord], preview: &mut Preview) {
    // A session may connect through another one of the same import.
    let gateways: BTreeMap<String, (String, u16, String, String)> = reading
        .found
        .iter()
        .filter(|found| found.protocol == Some(Protocol::Ssh))
        .map(|found| {
            let path = if found.folder.is_empty() {
                found.name.clone()
            } else {
                format!("{}/{}", found.folder, found.name)
            };
            (
                path,
                (
                    found.host.clone(),
                    found.port.unwrap_or(22),
                    found.user.clone(),
                    found.key.clone(),
                ),
            )
        })
        .collect();
    let mut seen = BTreeSet::new();
    for found in std::mem::take(&mut reading.found) {
        let name = found.name.clone();
        match build(found, &gateways) {
            Ok(session) => {
                if !seen.insert((session.folder.clone(), session.name.clone())) {
                    reading.skip(&name, "a second session with the same name and folder");
                    continue;
                }
                let duplicate_of = find_duplicate(existing, &session);
                preview.candidates.push(Candidate {
                    session,
                    duplicate_of,
                });
            }
            Err(reason) => reading.skip(&name, &reason),
        }
    }
    if reading.passwords > 0 {
        preview.warnings.push(format!(
            "{} saved password{} not read. Add them to the vault yourself.",
            reading.passwords,
            if reading.passwords == 1 {
                " was"
            } else {
                "s were"
            }
        ));
    }
    preview.skipped.append(&mut reading.skipped);
    preview.warnings.extend(reading.warnings);
}

fn build(
    mut found: Found,
    gateways: &BTreeMap<String, (String, u16, String, String)>,
) -> Result<SessionRecord, String> {
    let protocol = found
        .protocol
        .ok_or("this kind of session is not supported")?;
    let ssh = protocol == Protocol::Ssh;
    let mut session = SessionRecord::local_terminal(found.name.trim());
    session.favorite = false;
    session.protocol = protocol;
    session.folder =
        Some(found.folder.trim_matches('/').to_owned()).filter(|folder| !folder.trim().is_empty());
    session.tags = std::mem::take(&mut found.tags);
    session.tags.dedup();
    let mut user = clean_user(&found.user);
    // user@host is a common way to write a host.
    if let Some((name, host)) = found.host.rsplit_once('@') {
        user = user.or_else(|| clean_user(name));
        found.host = host.to_owned();
    }
    if protocol == Protocol::Serial {
        let serial = found.serial.take().ok_or("the serial line has no device")?;
        session.hostname = serial.device.clone();
        session.serial_profile = Some(serial);
    } else if protocol != Protocol::Local {
        session.hostname = found.host.trim().to_owned();
        if session.hostname.is_empty() {
            return Err("it has no host".into());
        }
        session.port = found.port.unwrap_or(match protocol {
            Protocol::Telnet => 23,
            Protocol::Ftp => 21,
            Protocol::Rdp => 3389,
            Protocol::Vnc => 5900,
            _ => 22,
        });
    }
    match protocol {
        Protocol::Ssh => {
            let (auth, note) = key_auth(&found.key);
            session.auth = auth;
            found.notes.extend(note);
            session.username = user;
            if session.username.is_none() {
                found
                    .notes
                    .push("No user name was saved; set one before connecting.".into());
            }
            session.startup_command =
                Some(found.command.trim().to_owned()).filter(|command| !command.is_empty());
            session.server_alive_interval = found
                .keepalive
                .filter(|seconds| (1..=3_600).contains(seconds));
            session.options.ssh.proxy = found.proxy.take();
            session.options.ssh.compression = found.compression;
            session.options.ssh.forwards = found.forwards;
            session.options.ssh.agent_forwarding = found.agent_forwarding;
            let gateway = match &found.through {
                Some(path) => Some(gateways.get(path).cloned().ok_or_else(|| {
                    format!("it connects through “{path}”, which is not in these files")
                })?),
                None => found
                    .gateway
                    .take()
                    .map(|(host, port, user)| (host, port, user, String::new())),
            };
            if let Some((host, port, gateway_user, key)) = gateway {
                let username = clean_user(&gateway_user)
                    .or_else(|| session.username.clone())
                    .ok_or("the server it connects through has no user name")?;
                session.jump_hosts = vec![host.clone()];
                session.jump_host_profiles = vec![JumpHostRecord {
                    host,
                    port,
                    username,
                    auth: key_auth(&key).0,
                    known_hosts_path: None,
                    pinned_fingerprint: None,
                    server_alive_interval: None,
                }];
            }
        }
        Protocol::Telnet => {
            session.telnet_profile = Some(TelnetProfile {
                terminal: Some(found.terminal.trim().to_owned())
                    .filter(|terminal| !terminal.is_empty())
                    .unwrap_or_else(|| "xterm-256color".into()),
                encoding: "utf-8".into(),
                columns: 120,
                rows: 32,
            });
        }
        Protocol::Ftp => {
            session.username = user.or_else(|| Some("anonymous".into()));
            session.options.ftp = Some(FtpOptions::default());
        }
        Protocol::Web => {
            let web = WebOptions {
                address: std::mem::take(&mut session.hostname),
                trusted_certificate: None,
                through: None,
            };
            (session.hostname, session.port) =
                web.server().ok_or("its web address is not complete")?;
            session.options.web = Some(web);
        }
        Protocol::Rdp | Protocol::Vnc => {
            session.username = user;
            session.remote_desktop_profile = Some(RemoteDesktopProfile {
                domain: None,
                gateway: None,
                width: 1280,
                height: 720,
                color_depth: 32,
                audio_enabled: false,
                clipboard_enabled: false,
                vnc_quality: DEFAULT_VNC_QUALITY.into(),
                allow_insecure_vnc: false,
                reconnect_enabled: DEFAULT_REMOTE_DESKTOP_RECONNECT_ENABLED,
                reconnect_attempts: DEFAULT_REMOTE_DESKTOP_RECONNECT_ATTEMPTS,
            });
        }
        Protocol::Serial | Protocol::Local | Protocol::Sftp | Protocol::Scp => {}
    }
    if !ssh && (found.through.is_some() || found.gateway.is_some() || found.proxy.is_some()) {
        return Err("it needs a proxy, which works for SSH sessions only".into());
    }
    session.notes = Some(found.notes.join("\n")).filter(|notes| !notes.trim().is_empty());
    session.validate().map_err(|error| error.to_string())?;
    Ok(session)
}

fn serial_profile(device: &str, speed: u32) -> SerialProfile {
    SerialProfile {
        device: device.trim().into(),
        baud_rate: speed,
        data_bits: "eight".into(),
        stop_bits: "one".into(),
        parity: "none".into(),
        flow_control: "none".into(),
        line_ending: "cr".into(),
        local_echo: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mobarust_core::AuthMethod;

    fn read(files: &[(&str, &str)]) -> Preview {
        let files: Vec<_> = files
            .iter()
            .map(|(path, text)| ImportFile {
                path: (*path).into(),
                bytes: text.as_bytes().to_vec(),
            })
            .collect();
        preview_import(&files, &[])
    }

    fn session<'a>(preview: &'a Preview, name: &str) -> &'a SessionRecord {
        &preview
            .candidates
            .iter()
            .find(|candidate| candidate.session.name == name)
            .unwrap_or_else(|| panic!("{name} is missing: {preview:?}"))
            .session
    }

    #[test]
    fn putty_registry_file() {
        let text = "Windows Registry Editor Version 5.00\r\n\r\n\
            [HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\Default%20Settings]\r\n\"HostName\"=\"\"\r\n\r\n\
            [HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\web%20one]\r\n\
            \"HostName\"=\"ops@web.example\"\r\n\"Protocol\"=\"ssh\"\r\n\"PortNumber\"=dword:000008ae\r\n\
            \"PublicKeyFile\"=\"C:\\\\Keys\\\\web.ppk\"\r\n\"Compression\"=dword:00000001\r\n\
             \"PortForwardings\"=\"L8080=db:5432,4D1080=,R90=broken\"\r\n\
            \"ProxyMethod\"=dword:00000002\r\n\"ProxyHost\"=\"proxy.example\"\r\n\"ProxyPort\"=dword:00000438\r\n\"ProxyPassword\"=\"hunter2\"\r\n\r\n\
            [HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\switch]\r\n\
            \"HostName\"=\"10.0.0.2\"\r\n\"Protocol\"=\"telnet\"\r\n\"PortNumber\"=dword:00000017\r\n\r\n\
            [HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\old]\r\n\"HostName\"=\"x\"\r\n\"Protocol\"=\"rlogin\"\r\n\r\n\
            [HKEY_CURRENT_USER\\Software\\Other]\r\n\"HostName\"=\"never.example\"\r\n";
        let preview = read(&[("putty.reg", text)]);
        assert_eq!(preview.candidates.len(), 2, "{preview:?}");
        let web = session(&preview, "web one");
        assert_eq!(web.hostname, "web.example");
        assert_eq!((web.port, web.username.as_deref()), (2222, Some("ops")));
        assert!(web.options.ssh.compression);
        let ports: Vec<_> = web
            .options
            .ssh
            .forwards
            .iter()
            .map(|forward| forward.bind_port)
            .collect();
        assert_eq!(ports, [8080, 1080]);
        assert!(
            web.notes
                .as_deref()
                .unwrap_or_default()
                .contains("not imported: R90=broken")
        );
        assert!(
            matches!(&web.options.ssh.proxy, Some(Proxy::Socks5(server)) if server.host == "proxy.example" && server.port == 1080)
        );
        assert!(
            matches!(&web.auth, AuthMethod::PrivateKey { key_ref, .. } if key_ref == "~/.ssh/web.ppk")
        );
        assert_eq!(session(&preview, "switch").protocol, Protocol::Telnet);
        let text = format!("{preview:?}");
        assert!(!text.contains("hunter2") && !text.contains("never.example"));
        assert!(text.contains("1 saved password was not read"));
        assert_eq!(preview.skipped.len(), 1);
    }

    #[test]
    fn putty_folder() {
        let preview = read(&[(
            "lab%2Done",
            "PortNumber=22\nHostName=lab.example\nProtocol=ssh\nUserName=lab\nRemoteCommand=\nPingIntervalSecs=30\n",
        )]);
        let lab = session(&preview, "lab-one");
        assert_eq!(lab.username.as_deref(), Some("lab"));
        assert_eq!(lab.server_alive_interval, Some(30));
    }

    #[test]
    fn securecrt_folder_with_a_jump_session() {
        let jump = "S:\"Protocol Name\"=SSH2\r\nS:\"Hostname\"=jump.example\r\nS:\"Username\"=hop\r\nD:\"[SSH2] Port\"=00000016\r\nS:\"Password V2\"=02:abcd\r\n";
        let inner = "\u{feff}S:\"Protocol Name\"=SSH2\r\nS:\"Hostname\"=inner.example\r\nS:\"Username\"=ops\r\nD:\"[SSH2] Port\"=000008AE\r\n\
            S:\"Firewall Name\"=Session:Lab\\jump\r\nZ:\"Description\"=00000002\r\n first line\r\n S:\"Hostname\"=trap.example\r\n";
        let serial =
            "S:\"Protocol Name\"=Serial\r\nS:\"Com Port\"=COM3\r\nD:\"Baud Rate\"=00002580\r\n";
        let preview = read(&[
            ("Config/Sessions/Lab/jump.ini", jump),
            ("Config/Sessions/Lab/Deep/inner.ini", inner),
            ("Config/Sessions/console.ini", serial),
            (
                "Config/Sessions/Lab/__FolderData__.ini",
                "S:\"Folder List\"=a:\r\n",
            ),
        ]);
        assert_eq!(preview.candidates.len(), 3, "{preview:?}");
        let inner = session(&preview, "inner");
        assert_eq!(inner.folder.as_deref(), Some("Lab/Deep"));
        assert_eq!(
            (inner.hostname.as_str(), inner.port),
            ("inner.example", 2222)
        );
        assert_eq!(inner.jump_host_profiles[0].username, "hop");
        assert!(inner.notes.as_deref().unwrap().contains("first line"));
        assert_eq!(
            session(&preview, "console")
                .serial_profile
                .as_ref()
                .unwrap()
                .baud_rate,
            9600
        );
        assert!(!format!("{preview:?}").contains("abcd"));
    }

    #[test]
    fn securecrt_xml() {
        let text = r#"<?xml version="1.0" encoding="UTF-8"?><VanDyke version="3.0"><key name="Sessions">
            <key name="Routers"><key name="edge &amp; core">
              <string name="Protocol Name">SSH2</string><string name="Hostname">edge.example</string>
              <string name="Username">net</string><dword name="[SSH2] Port">2022</dword>
              <string name="Password V2">02:abcd</string><array name="Description"><string>rack 4</string></array>
            </key></key>
            <key name="Default"><string name="Protocol Name">SSH2</string><string name="Hostname"/></key>
            </key><key name="SSH2"><string name="Hostname">never.example</string></key></VanDyke>"#;
        let preview = read(&[("export.xml", text)]);
        assert_eq!(preview.candidates.len(), 1, "{preview:?}");
        let edge = session(&preview, "edge & core");
        assert_eq!((edge.folder.as_deref(), edge.port), (Some("Routers"), 2022));
        assert_eq!(edge.notes.as_deref(), Some("rack 4"));
        assert!(preview.warnings.iter().any(|text| text.contains("1 saved")));
    }

    #[test]
    fn csv_round_trip() {
        let text = "Name;Host;User;Password;Group;Tags;Notes\r\n\"one; two\";a.example:2200;ops;hunter2;Lab/West;x, y;\"says \"\"hi\"\"\r\nagain\"\r\nplain;b.example;;;;;\r\n;;;;;;\r\n";
        let preview = read(&[("list.csv", text)]);
        assert_eq!(preview.candidates.len(), 2, "{preview:?}");
        let one = session(&preview, "one; two");
        assert_eq!((one.port, one.folder.as_deref()), (2200, Some("Lab/West")));
        assert_eq!(one.notes.as_deref(), Some("says \"hi\"\r\nagain"));
        assert!(!format!("{preview:?}").contains("hunter2"));
        let mut sessions: Vec<_> = preview
            .candidates
            .into_iter()
            .map(|candidate| candidate.session)
            .collect();
        sessions[1].name = "=cmd()".into();
        let written = export_csv(&sessions);
        assert!(written.contains("'=cmd()"), "{written}");
        let again = read(&[("again.csv", &written)]);
        for session_before in &sessions {
            let after = session(&again, &session_before.name);
            assert_eq!(after.hostname, session_before.hostname);
            assert_eq!(after.port, session_before.port);
            assert_eq!(after.folder, session_before.folder);
        }
    }

    #[test]
    fn web_pages_come_back_from_a_table() {
        let text = "name,protocol,host,port\r\nswitch,http,10.0.0.1,8080\r\nfirewall,web,https://fw.example:4443/ui?a=b,\r\nlogin,https,https://a:b@fw.example/,\r\n";
        let preview = read(&[("list.csv", text)]);
        assert_eq!(preview.candidates.len(), 2, "{preview:?}");
        let address = |name: &str| session(&preview, name).options.web.as_ref().unwrap();
        assert_eq!(address("switch").address, "http://10.0.0.1:8080/");
        let sessions: Vec<_> = preview
            .candidates
            .iter()
            .map(|candidate| candidate.session.clone())
            .collect();
        let again = read(&[("again.csv", &export_csv(&sessions))]);
        let firewall = session(&again, "firewall");
        assert_eq!(
            (firewall.hostname.as_str(), firewall.port),
            ("fw.example", 4443)
        );
        assert_eq!(
            firewall.options.web.as_ref().unwrap().address,
            "https://fw.example:4443/ui?a=b"
        );
    }

    #[test]
    fn a_text_without_sessions_is_named() {
        let preview = read(&[("notes.txt", "nothing to see here\n")]);
        assert!(preview.candidates.is_empty());
        assert!(
            preview
                .warnings
                .iter()
                .any(|text| text.contains("No sessions"))
        );
    }
}
