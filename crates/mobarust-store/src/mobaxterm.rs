//! Parses MobaXterm exports and `MobaXterm.ini` bookmarks.
//! Bookmark fields follow the community description of the 26.3 file format.
//! Credential sections are ignored.

use std::collections::BTreeSet;

use mobarust_core::session::{
    DEFAULT_REMOTE_DESKTOP_RECONNECT_ATTEMPTS, DEFAULT_REMOTE_DESKTOP_RECONNECT_ENABLED,
};
use mobarust_core::{
    AuthMethod, JumpHostRecord, MAX_SSH_JUMP_HOSTS, Protocol, RemoteDesktopProfile, SerialProfile,
    SessionId, SessionRecord, TelnetProfile,
};
use serde::{Deserialize, Serialize};

pub const MOBAXTERM_SSH_TYPE: &str = "0";
const MOBAXTERM_SFTP_TYPE: &str = "7";
const ROOT_FOLDER: &str = "MobaXterm import";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MobaXtermCandidate {
    pub session: SessionRecord,
    /// An existing saved session that looks like the same target.
    pub duplicate_of: Option<SessionId>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MobaXtermPreview {
    pub candidates: Vec<MobaXtermCandidate>,
    /// Human-readable reasons for bookmarks that were not converted.
    pub skipped: Vec<String>,
    /// Fields or sections that exist in the input but are not imported.
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ImportAction {
    Add,
    Replace,
    Skip,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportDecision {
    pub session: SessionRecord,
    pub action: ImportAction,
    pub replace_id: Option<SessionId>,
}

/// Decode file bytes as Windows writes them: UTF-8 (optional BOM), UTF-16
/// with a BOM, otherwise Windows-1252 (MobaXterm's ANSI export encoding).
pub fn decode_mobaxterm_bytes(bytes: &[u8]) -> String {
    if let Some(rest) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        return decode_utf16(rest, u16::from_le_bytes);
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        return decode_utf16(rest, u16::from_be_bytes);
    }
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    match std::str::from_utf8(bytes) {
        Ok(text) => text.to_owned(),
        Err(_) => bytes.iter().map(|&byte| windows_1252(byte)).collect(),
    }
}

fn decode_utf16(bytes: &[u8], word: fn([u8; 2]) -> u16) -> String {
    let words: Vec<u16> = bytes
        .chunks_exact(2)
        .map(|pair| word([pair[0], pair[1]]))
        .collect();
    String::from_utf16_lossy(&words)
}

fn windows_1252(byte: u8) -> char {
    const HIGH: [char; 32] = [
        '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8D}', 'Ž',
        '\u{8F}', '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9D}',
        'ž', 'Ÿ',
    ];
    match byte {
        0x80..=0x9F => HIGH[usize::from(byte - 0x80)],
        _ => char::from(byte),
    }
}

/// Parse MobaXterm bookmarks without touching any store.
pub fn parse_mobaxterm_sessions(contents: &str, existing: &[SessionRecord]) -> MobaXtermPreview {
    let mut preview = MobaXtermPreview::default();
    let mut section: Option<String> = None;
    let mut folder = ROOT_FOLDER.to_owned();
    let mut ignored_sections = BTreeSet::new();
    let mut other_types = BTreeSet::new();
    let mut seen = BTreeSet::new();
    let mut found_bookmarks = false;

    for raw_line in contents.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with(';') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            let name = line[1..line.len() - 1].trim().to_owned();
            if is_bookmark_section(&name) {
                found_bookmarks = true;
                section = Some(name);
                folder = ROOT_FOLDER.to_owned();
            } else {
                // Never read credential or other sections; only name them.
                ignored_sections.insert(name);
                section = None;
            }
            continue;
        }
        let Some(section_name) = &section else {
            continue;
        };
        let Some((key, value)) = line.split_once('=') else {
            preview
                .skipped
                .push(format!("[{section_name}] malformed line without '='"));
            continue;
        };
        let key = key.trim();
        let value = value.trim();
        match key.to_ascii_lowercase().as_str() {
            "subrep" => {
                folder = folder_from_subrep(value);
                continue;
            }
            "imgnum" => continue,
            _ => {}
        }
        if key.is_empty() {
            preview
                .skipped
                .push(format!("[{section_name}] bookmark without a name"));
            continue;
        }
        // Layout: <reconnect flag>#<icon>#<type%host%port%user%...>#<terminal>#<start mode>#<comment>#...
        // The icon is user-editable; the session type is the first '%' field.
        let segments: Vec<&str> = value.split('#').collect();
        if segments.len() < 3 {
            preview
                .skipped
                .push(format!("{key}: unrecognized bookmark format"));
            continue;
        }
        let fields: Vec<&str> = segments[2].split('%').map(str::trim).collect();
        let field = |index: usize| fields.get(index).copied().unwrap_or_default();
        let kind = field(0);
        let protocol = match kind {
            MOBAXTERM_SSH_TYPE | MOBAXTERM_SFTP_TYPE => Protocol::Ssh,
            "1" => Protocol::Telnet,
            "4" => Protocol::Rdp,
            "5" => Protocol::Vnc,
            "8" => Protocol::Serial,
            _ => {
                let label = session_type_label(kind);
                other_types.insert(label.clone());
                preview
                    .skipped
                    .push(format!("{key}: {label} bookmarks are not supported"));
                continue;
            }
        };
        if let Some(reason) = match kind {
            MOBAXTERM_SSH_TYPE if !matches!(field(19), "" | "0") => Some("requires a proxy"),
            MOBAXTERM_SFTP_TYPE if !matches!(field(10), "" | "0") => Some("requires a proxy"),
            "1" if !is_direct_telnet_bookmark(&fields) => Some("has unrecognized Telnet options"),
            _ => None,
        } {
            preview.skipped.push(format!(
                "{key}: {reason}. Check how the original bookmark reaches the server."
            ));
            continue;
        }
        let serial_profile = if protocol == Protocol::Serial {
            let Some(profile) = import_serial_profile(&fields) else {
                preview.skipped.push(format!(
                    "{key}: serial bookmark needs a recognized device, speed and line settings"
                ));
                continue;
            };
            Some(profile)
        } else {
            None
        };
        let host = serial_profile
            .as_ref()
            .map_or_else(|| field(1), |profile| profile.device.as_str());
        if host.is_empty() || host.chars().any(char::is_control) {
            preview.skipped.push(format!("{key}: missing remote host"));
            continue;
        }
        let port = match protocol {
            Protocol::Serial => Some(0),
            Protocol::Telnet => parse_port(field(2), 23),
            Protocol::Vnc => parse_port(field(2), 5900),
            Protocol::Rdp => parse_port(field(2), 3389),
            _ => parse_port(field(2), 22),
        };
        let Some(port) = port else {
            preview.skipped.push(format!("{key}: invalid port"));
            continue;
        };
        let mut username = matches!(protocol, Protocol::Ssh | Protocol::Rdp)
            .then(|| clean_user(field(3)))
            .flatten();
        let remote_desktop_profile = if matches!(protocol, Protocol::Rdp | Protocol::Vnc) {
            match import_remote_desktop_profile(protocol, field, &mut username) {
                Ok(profile) => Some(profile),
                Err(reason) => {
                    preview.skipped.push(format!("{key}: {reason}"));
                    continue;
                }
            }
        } else {
            None
        };
        if !seen.insert((folder.clone(), key.to_owned())) {
            preview
                .skipped
                .push(format!("{folder}/{key}: duplicate bookmark in file"));
            continue;
        }
        let mut notes = vec!["Imported from MobaXterm.".to_owned()];
        if matches!(protocol, Protocol::Ssh | Protocol::Rdp) && username.is_none() {
            notes.push(
                "No username was saved (MobaXterm default login); set one before connecting."
                    .into(),
            );
        }
        let (auth, key_note) = match kind {
            MOBAXTERM_SSH_TYPE => key_auth(field(14)),
            MOBAXTERM_SFTP_TYPE => key_auth(field(9)),
            _ => (AuthMethod::None, None),
        };
        notes.extend(key_note);
        let mut jump_host_profiles = Vec::new();
        if kind == MOBAXTERM_SSH_TYPE {
            let hosts = split_pipe(field(8));
            let (ports, users, keys) = (
                split_pipe(field(9)),
                split_pipe(field(10)),
                split_pipe(field(15)),
            );
            if hosts.len() > MAX_SSH_JUMP_HOSTS {
                preview
                    .skipped
                    .push(format!("{key}: too many SSH gateways"));
                continue;
            }
            for (index, gateway_host) in hosts.iter().enumerate() {
                if gateway_host.is_empty() || gateway_host.chars().any(char::is_control) {
                    break;
                }
                let Some(gateway_port) =
                    parse_port(ports.get(index).map_or("", String::as_str), 22)
                else {
                    break;
                };
                let gateway_user = users
                    .get(index)
                    .and_then(|user| clean_user(user))
                    .or_else(|| username.clone());
                let Some(gateway_user) = gateway_user else {
                    break;
                };
                let (gateway_auth, gateway_note) =
                    key_auth(keys.get(index).map_or("", String::as_str));
                notes.extend(gateway_note.map(|note| format!("Gateway {gateway_host}: {note}")));
                jump_host_profiles.push(JumpHostRecord {
                    host: gateway_host.clone(),
                    port: gateway_port,
                    username: gateway_user,
                    auth: gateway_auth,
                    known_hosts_path: None,
                    pinned_fingerprint: None,
                    server_alive_interval: None,
                });
            }
            if jump_host_profiles.len() != hosts.len() {
                preview.skipped.push(format!(
                    "{key}: incomplete SSH gateway settings. Check the gateway host, port and username."
                ));
                continue;
            }
        }
        let startup_command = (kind == MOBAXTERM_SSH_TYPE)
            .then(|| unescape(field(7)))
            .filter(|command| !command.trim().is_empty());
        let telnet_profile = (protocol == Protocol::Telnet).then(|| {
            notes.push("Telnet sends traffic unencrypted.".into());
            TelnetProfile {
                terminal: "xterm-256color".into(),
                encoding: "utf-8".into(),
                columns: 120,
                rows: 32,
            }
        });
        if serial_profile.is_some() {
            notes.push("Serial defaults to 8N1 with no flow control. Check the device path and line settings before connecting.".into());
        }
        if protocol == Protocol::Rdp {
            notes.push("RDP is experimental. Select a vault credential before connecting.".into());
        } else if protocol == Protocol::Vnc {
            notes.push("VNC is experimental. Plaintext access outside loopback requires an explicit opt-in.".into());
        }
        notes.extend(
            segments
                .get(5)
                .map(|value| unescape(value.trim()))
                .filter(|comment| !comment.trim().is_empty()),
        );
        let session = SessionRecord {
            id: SessionId::new(),
            name: key.to_owned(),
            protocol,
            hostname: host.to_owned(),
            port,
            username,
            auth,
            last_used_at: None,
            known_hosts_path: None,
            pinned_fingerprint: None,
            x11_display: None,
            x11_single_connection: false,
            server_alive_interval: None,
            folder: Some(folder.clone()),
            tags: vec!["imported".into(), "mobaxterm".into()],
            favorite: false,
            startup_directory: None,
            startup_command,
            environment: Vec::new(),
            jump_hosts: jump_host_profiles
                .iter()
                .map(|jump| jump.host.clone())
                .collect(),
            jump_host_profiles,
            notes: Some(notes.join(" ")),
            serial_profile,
            telnet_profile,
            remote_desktop_profile,
        };
        if let Err(error) = session.validate() {
            preview.skipped.push(format!("{key}: {error}"));
            continue;
        }
        let duplicate_of = find_duplicate(existing, &session);
        preview.candidates.push(MobaXtermCandidate {
            session,
            duplicate_of,
        });
    }

    if !found_bookmarks {
        preview
            .warnings
            .push("No [Bookmarks] sections were found; is this a MobaXterm session export?".into());
    }
    if !preview.candidates.is_empty() {
        preview.warnings.push(
            "Supported bookmarks keep their folders and connection settings. SSH keys are matched by filename. The importer skips passwords, X11, proxies, and terminal and font preferences.".into(),
        );
    }
    if !ignored_sections.is_empty() {
        let names: Vec<_> = ignored_sections.into_iter().collect();
        preview.warnings.push(format!(
            "Ignored non-session sections (never read, including any stored credentials): {}",
            names.join(", ")
        ));
    }
    if !other_types.is_empty() {
        let names: Vec<_> = other_types.into_iter().collect();
        preview.warnings.push(format!(
            "Unsupported MobaXterm session types skipped: {}",
            names.join(", ")
        ));
    }
    preview
}

/// Keep the SSH agent for keys not present in ~/.ssh on this machine, so an
/// import never turns a working agent login into a missing-key failure.
pub fn use_agent_for_missing_keys(
    preview: &mut MobaXtermPreview,
    key_exists: impl Fn(&str) -> bool,
) {
    fn check(auth: &mut AuthMethod, missing: &mut Vec<String>, key_exists: &impl Fn(&str) -> bool) {
        if let AuthMethod::PrivateKey { key_ref, .. } = auth
            && !key_exists(key_ref)
        {
            missing.push(key_ref.clone());
            *auth = AuthMethod::Agent;
        }
    }
    for candidate in &mut preview.candidates {
        let session = &mut candidate.session;
        let mut missing = Vec::new();
        check(&mut session.auth, &mut missing, &key_exists);
        for jump in &mut session.jump_host_profiles {
            check(&mut jump.auth, &mut missing, &key_exists);
        }
        if !missing.is_empty() {
            let notes = session.notes.get_or_insert_with(String::new);
            notes.push_str(&format!(
                " Not found on this computer: {}. Copy the key there and select it; the SSH agent is used until then.",
                missing.join(", ")
            ));
        }
    }
}

fn parse_port(value: &str, default: u16) -> Option<u16> {
    if value.is_empty() {
        return Some(default);
    }
    value.parse::<u16>().ok().filter(|port| *port > 0)
}

fn is_direct_telnet_bookmark(fields: &[&str]) -> bool {
    // The verified direct export has these defaults after host and port.
    const DEFAULTS: &[&str] = &["", "", "2", "", "", "", "", "0", "0", "", "1080", ""];
    fields
        .iter()
        .skip(3)
        .enumerate()
        .all(|(index, value)| value.is_empty() || Some(value) == DEFAULTS.get(index))
}

fn import_remote_desktop_profile<'a>(
    protocol: Protocol,
    field: impl Fn(usize) -> &'a str,
    username: &mut Option<String>,
) -> Result<RemoteDesktopProfile, &'static str> {
    let (width, height, color_depth, domain) = if protocol == Protocol::Vnc {
        if !field(5).is_empty() || !matches!(field(11), "" | "0") || !matches!(field(13), "" | "0")
        {
            return Err("VNC bookmark needs a gateway, proxy or TLS mode MobaRust cannot import");
        }
        if !matches!(field(4), "" | "0") || !matches!(field(12), "" | "0") {
            return Err("VNC view-only or Unix login settings are unsupported");
        }
        (1280, 720, 32, None)
    } else {
        let mut expert = field(31).split(',');
        let flags = expert.next().unwrap_or_default().as_bytes();
        let gateway = expert.next().unwrap_or_default();
        let gateway_host = expert.next().unwrap_or_default();
        if !field(13).is_empty()
            || !field(20).is_empty()
            || !matches!(gateway, "" | "0")
            || !gateway_host.is_empty()
        {
            return Err("RDP bookmark needs a gateway. Add the route and credentials in MobaRust");
        }
        if !flags.is_empty()
            && (flags.len() != 12
                || !flags.iter().all(|flag| matches!(*flag, b'0' | b'1'))
                || flags[0] != b'1'
                || [1, 2, 5].into_iter().any(|index| flags[index] != b'0'))
            || [4, 17, 29]
                .into_iter()
                .any(|index| !matches!(field(index), "" | "0"))
            || !matches!(field(24), "" | "-1")
            || !field(12).is_empty()
        {
            return Err("RDP authentication or startup settings are unsupported");
        }
        let domain = if let Some((domain, user)) =
            username.as_deref().and_then(|user| user.split_once('\\'))
        {
            let domain = clean_user(domain);
            *username = clean_user(user);
            domain
        } else {
            None
        };
        const RESOLUTIONS: &[(u16, u16)] = &[
            (1280, 720),
            (1280, 720),
            (640, 480),
            (800, 600),
            (1024, 768),
            (1152, 864),
            (1280, 720),
            (1280, 968),
            (1280, 1024),
            (1400, 1050),
            (1600, 1200),
            (1920, 1080),
            (1276, 936),
            (1916, 988),
            (1920, 1200),
            (1280, 800),
            (1360, 768),
            (1366, 768),
            (1440, 900),
            (1536, 864),
            (1600, 900),
            (1680, 1050),
            (2048, 1152),
            (2560, 1080),
            (2560, 1440),
            (3440, 1440),
            (3840, 2160),
        ];
        let resolution = field(10);
        let index = if resolution.is_empty() {
            Some(0)
        } else {
            resolution.parse::<usize>().ok()
        };
        let (width, height) = index
            .and_then(|index| RESOLUTIONS.get(index))
            .copied()
            .ok_or("RDP resolution is unrecognized")?;
        let depth = match field(28) {
            "" | "0" | "4" => 32,
            "2" => 16,
            _ => return Err("RDP color depth is unsupported. Choose 16-bit or 32-bit color"),
        };
        (width, height, depth, domain)
    };
    Ok(RemoteDesktopProfile {
        domain,
        gateway: None,
        width,
        height,
        color_depth,
        audio_enabled: false,
        clipboard_enabled: false,
        vnc_quality: "balanced".into(),
        allow_insecure_vnc: false,
        reconnect_enabled: DEFAULT_REMOTE_DESKTOP_RECONNECT_ENABLED,
        reconnect_attempts: DEFAULT_REMOTE_DESKTOP_RECONNECT_ATTEMPTS,
    })
}

fn import_serial_profile(fields: &[&str]) -> Option<SerialProfile> {
    if fields.iter().skip(3).any(|value| !value.is_empty()) {
        return None;
    }
    let label = *fields.get(1)?;
    let port = label.split_once(" (").map_or(label, |(port, _)| port);
    let device = if port
        .get(..3)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("COM"))
        && port
            .get(3..)
            .and_then(|digits| digits.parse::<u32>().ok())
            .is_some_and(|number| number > 0)
    {
        port.to_ascii_uppercase()
    } else if label.starts_with("/dev/")
        && !label.chars().any(char::is_control)
        && !label.split('/').any(|part| matches!(part, "." | ".."))
    {
        label.into()
    } else {
        return None;
    };
    Some(SerialProfile {
        device,
        baud_rate: fields.get(2)?.parse().ok()?,
        data_bits: "eight".into(),
        stop_bits: "one".into(),
        parity: "none".into(),
        flow_control: "none".into(),
        line_ending: "cr-lf".into(),
    })
}

/// "<default>" means MobaXterm's global default login, which is not exported.
fn clean_user(value: &str) -> Option<String> {
    Some(value.trim())
        .filter(|user| {
            !user.is_empty() && *user != "<default>" && !user.chars().any(char::is_control)
        })
        .map(str::to_owned)
}

fn split_pipe(value: &str) -> Vec<String> {
    if value.is_empty() {
        return Vec::new();
    }
    value
        .split("__PIPE__")
        .map(|part| part.trim().to_owned())
        .collect()
}

fn unescape(value: &str) -> String {
    value
        .replace("__PTVIRG__", ";")
        .replace("__DBLQUO__", "\"")
        .replace("__PIPE__", "|")
        .replace("__PERCENT__", "%")
        .replace("__DIEZE__", "#")
}

/// Windows key paths cannot be used elsewhere; point at the same file name in
/// ~/.ssh, where users copy their keys. PuTTY .ppk keys need converting first.
fn key_auth(path: &str) -> (AuthMethod, Option<String>) {
    let file = path.rsplit(['\\', '/']).next().unwrap_or_default().trim();
    if file.is_empty() || file.chars().any(char::is_control) {
        return (AuthMethod::Agent, None);
    }
    if file.to_ascii_lowercase().ends_with(".ppk") {
        return (
            AuthMethod::Agent,
            Some(format!(
                "MobaXterm used the PuTTY key {file}; convert it with `puttygen {file} -O private-openssh -o ~/.ssh/<name>` and select it, or load it in your SSH agent."
            )),
        );
    }
    (
        AuthMethod::PrivateKey {
            key_ref: format!("~/.ssh/{file}"),
            credential_ref: None,
        },
        Some(format!(
            "Key mapped from {} to ~/.ssh/{file}.",
            path.replace("_CurrentDrive_", "C")
        )),
    )
}

fn session_type_label(kind: &str) -> String {
    match kind {
        "4" => "RDP".into(),
        "5" => "VNC".into(),
        "11" => "Browser".into(),
        other => format!("type {other}"),
    }
}

fn is_bookmark_section(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    name == "bookmarks"
        || name
            .strip_prefix("bookmarks_")
            .is_some_and(|suffix| !suffix.is_empty() && suffix.chars().all(|c| c.is_ascii_digit()))
}

fn folder_from_subrep(value: &str) -> String {
    let parts: Vec<&str> = value
        .split('\\')
        .map(str::trim)
        .filter(|part| !part.is_empty() && !part.chars().any(char::is_control))
        .collect();
    if parts.is_empty() {
        ROOT_FOLDER.to_owned()
    } else {
        parts.join("/")
    }
}

fn find_duplicate(existing: &[SessionRecord], session: &SessionRecord) -> Option<SessionId> {
    existing
        .iter()
        .find(|item| {
            item.protocol == session.protocol
                && (item.protocol != Protocol::Rdp
                    || item.remote_desktop_profile.as_ref().is_some_and(|profile| {
                        profile.gateway.is_none()
                            && Some(&profile.domain)
                                == session
                                    .remote_desktop_profile
                                    .as_ref()
                                    .map(|candidate| &candidate.domain)
                    }))
                && ((item.hostname.eq_ignore_ascii_case(&session.hostname)
                    && item.port == session.port
                    && item.username == session.username
                    && (item.protocol != Protocol::Serial
                        || item.serial_profile == session.serial_profile))
                    || (item.name == session.name && item.folder == session.folder))
        })
        .map(|item| item.id)
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIXTURE: &str = include_str!("../tests/fixtures/sample.mxtsessions");

    #[test]
    fn parses_nested_ssh_bookmarks_and_reports_unsupported() {
        let preview = parse_mobaxterm_sessions(FIXTURE, &[]);
        let names: Vec<_> = preview
            .candidates
            .iter()
            .map(|c| (c.session.folder.clone().unwrap(), c.session.name.clone()))
            .collect();
        assert!(names.contains(&("MobaXterm import".into(), "bastion".into())));
        assert!(names.contains(&("Production/Web".into(), "web 01".into())));
        let web = preview
            .candidates
            .iter()
            .find(|c| c.session.name == "web 01")
            .unwrap();
        assert_eq!(web.session.hostname, "web01.example.test");
        assert_eq!(web.session.port, 2222);
        assert_eq!(web.session.username.as_deref(), Some("deploy"));
        assert!(
            preview
                .skipped
                .iter()
                .any(|s| s.contains("RDP authentication or startup settings are unsupported"))
        );
        assert!(preview.skipped.iter().any(|s| s.contains("invalid port")));
        assert!(
            preview
                .skipped
                .iter()
                .any(|s| s.contains("missing remote host"))
        );
        assert!(preview.warnings.iter().any(|w| w.contains("passwords")));
        // The credential section is named but never parsed into anything.
        let serialized = serde_json::to_string(&preview).unwrap();
        assert!(!serialized.contains("SECRET-SHOULD-NOT-LEAK"));
    }

    #[test]
    fn detects_duplicates_against_existing_sessions() {
        let first = parse_mobaxterm_sessions(FIXTURE, &[]);
        let existing: Vec<_> = first.candidates.iter().map(|c| c.session.clone()).collect();
        let second = parse_mobaxterm_sessions(FIXTURE, &existing);
        assert!(second.candidates.iter().all(|c| c.duplicate_of.is_some()));
    }

    #[test]
    fn skips_bookmarks_that_would_lose_a_required_route() {
        let mut ssh_fields = [""; 27];
        ssh_fields[0] = MOBAXTERM_SSH_TYPE;
        ssh_fields[1] = "127.0.0.1";
        ssh_fields[2] = "22633";
        ssh_fields[3] = "fixture-user";
        ssh_fields[8] = "gateway.one__PIPE__gateway.two";
        ssh_fields[9] = "22__PIPE__invalid";
        ssh_fields[10] = "one__PIPE__two";
        let incomplete = ssh_fields.join("%");
        ssh_fields[8] = "";
        ssh_fields[9] = "";
        ssh_fields[10] = "";
        let direct = ssh_fields.join("%");
        ssh_fields[19] = "3";
        let ssh_proxy = ssh_fields.join("%");
        let sftp_proxy =
            "7%127.0.0.1%22633%fixture-user%%%%%%%5%proxy.example%1080%user%IGNORED-VALUE";
        let preview = parse_mobaxterm_sessions(
            &format!(
                "[Bookmarks]\nBroken=#109#{incomplete}\nSSH proxy=#109#{ssh_proxy}\nSFTP proxy=#121#{sftp_proxy}\nDirect=#109#{direct}\n"
            ),
            &[],
        );
        assert_eq!(preview.candidates.len(), 1);
        assert_eq!(preview.candidates[0].session.name, "Direct");
        assert_eq!(preview.skipped.len(), 3);
        assert!(preview.skipped[0].contains("incomplete SSH gateway settings"));
        assert!(preview.skipped[1].contains("requires a proxy"));
        assert!(preview.skipped[2].contains("requires a proxy"));
        assert!(
            !serde_json::to_string(&preview)
                .unwrap()
                .contains("IGNORED-VALUE")
        );
    }

    #[test]
    fn imports_known_direct_telnet_and_serial_bookmarks() {
        let export = r"[Bookmarks]
SubRep=Lab\Console
Router=#98#1%127.0.0.1%%%%2%%%%%0%0%%1080%#monospace
Console=#131#8%COM3 (USB Serial Port (COM3))%115200#monospace
Proxy=#98#1%127.0.0.1%23%%%2%%%%%0%1%proxy.example%1080%#monospace
Legacy serial=#131#8%-2%100115200%3%0%0%1%2%COM2#monospace";
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("sessions.json");
        let mut store = crate::SessionStore::open(&path).unwrap();
        let preview = store.preview_mobaxterm_bytes(export.as_bytes()).unwrap();
        assert_eq!(preview.candidates.len(), 2);
        let telnet = &preview.candidates[0].session;
        assert_eq!((telnet.protocol, telnet.port), (Protocol::Telnet, 23));
        assert_eq!(telnet.auth, AuthMethod::None);
        assert_eq!(telnet.folder.as_deref(), Some("Lab/Console"));
        assert!(telnet.telnet_profile.is_some());
        let serial = &preview.candidates[1].session;
        let profile = serial.serial_profile.as_ref().unwrap();
        assert_eq!((serial.protocol, serial.port), (Protocol::Serial, 0));
        assert_eq!(
            (profile.device.as_str(), profile.baud_rate),
            ("COM3", 115200)
        );
        assert_eq!(preview.skipped.len(), 2);
        assert!(preview.skipped[0].contains("Telnet options"));
        assert!(preview.skipped[1].contains("serial bookmark"));
        let report = store
            .apply_import(
                preview
                    .candidates
                    .into_iter()
                    .map(|candidate| ImportDecision {
                        session: candidate.session,
                        action: ImportAction::Add,
                        replace_id: None,
                    })
                    .collect(),
            )
            .unwrap();
        assert_eq!(report.imported_count, 2);
        let reopened = crate::SessionStore::open(&path).unwrap();
        let saved = reopened.list();
        assert_eq!(saved[0].protocol, Protocol::Telnet);
        assert_eq!(saved[1].serial_profile.as_ref().unwrap().device, "COM3");
        let second = reopened.preview_mobaxterm_bytes(export.as_bytes()).unwrap();
        assert_eq!(second.candidates[0].duplicate_of, Some(saved[0].id));
        assert_eq!(second.candidates[1].duplicate_of, Some(saved[1].id));
    }

    #[test]
    fn imports_known_direct_desktop_profiles_and_keeps_security_boundaries() {
        let mut rdp = [""; 32];
        rdp[0] = "4";
        rdp[1] = "127.0.0.1";
        rdp[3] = r"LAB\operator";
        rdp[10] = "11";
        rdp[24] = "-1";
        rdp[28] = "2";
        rdp[31] = "100000100000,0,,,0,0";
        let direct_rdp = rdp.join("%");
        rdp[31] = "110000100000,0,,,0,0";
        let restricted = rdp.join("%");
        rdp[31] = "100000100000,2,rdp-gateway.example,,,0";
        let gateway = rdp.join("%");
        let export = format!(
            "[Bookmarks]\nDesktop=#91#{direct_rdp}\nRestricted=#91#{restricted}\nGateway=#91#{gateway}\nDisplay=#128#5%127.0.0.1\nTLS=#128#5%127.0.0.1%5900%-1%0%%%%%-1%-1%-1\nView only=#128#5%127.0.0.1%5900%-1%-1"
        );
        let preview = parse_mobaxterm_sessions(&export, &[]);
        assert_eq!(preview.candidates.len(), 2);
        assert_eq!(preview.skipped.len(), 4);
        assert!(preview.skipped[0].contains("authentication"));
        assert!(preview.skipped[1].contains("gateway"));
        assert!(preview.skipped[2].contains("TLS"));
        assert!(preview.skipped[3].contains("view-only"));
        let rdp = &preview.candidates[0].session;
        let profile = rdp.remote_desktop_profile.as_ref().unwrap();
        assert_eq!((rdp.protocol, rdp.port), (Protocol::Rdp, 3389));
        assert_eq!(rdp.username.as_deref(), Some("operator"));
        assert_eq!(profile.domain.as_deref(), Some("LAB"));
        assert_eq!(
            (profile.width, profile.height, profile.color_depth),
            (1920, 1080, 16)
        );
        assert_eq!(rdp.auth, AuthMethod::None);
        assert!(!profile.clipboard_enabled);
        let vnc = &preview.candidates[1].session;
        assert_eq!((vnc.protocol, vnc.port), (Protocol::Vnc, 5900));
        assert!(
            !vnc.remote_desktop_profile
                .as_ref()
                .unwrap()
                .allow_insecure_vnc
        );
    }

    #[test]
    fn handles_garbage_and_latin1_without_panicking() {
        let preview =
            parse_mobaxterm_sessions("\u{0}\n[Bookmarks]\nnoequals\n=#109#0%h%22%u\n", &[]);
        assert!(preview.candidates.is_empty());
        assert_eq!(preview.skipped.len(), 2);
        let text = decode_mobaxterm_bytes(b"[Bookmarks]\ncaf\xe9=#109#0%h%22%u\n");
        let preview = parse_mobaxterm_sessions(&text, &[]);
        assert_eq!(preview.candidates[0].session.name, "café");
    }

    const WINDOWS_FIXTURE: &[u8] = include_bytes!("../tests/fixtures/windows-cp1252.mxtsessions");

    fn assert_windows_export(preview: &MobaXtermPreview) {
        let rows: Vec<_> = preview
            .candidates
            .iter()
            .map(|c| {
                let s = &c.session;
                (
                    s.name.as_str(),
                    s.folder.as_deref(),
                    s.hostname.as_str(),
                    s.port,
                    s.username.as_deref(),
                )
            })
            .collect();
        assert_eq!(
            rows,
            [
                (
                    "Serveur café",
                    Some("MobaXterm import"),
                    "cafe.example.test",
                    22,
                    Some("opé")
                ),
                (
                    "Facturation €",
                    Some("Clients/Acme/Prod"),
                    "billing.example.test",
                    2222,
                    Some("deploy")
                ),
                (
                    "Ops’ box",
                    Some("Clients/Acme/Prod"),
                    "ops.example.test",
                    22,
                    None
                ),
                (
                    "Files",
                    Some("Clients/Acme/Prod"),
                    "files.example.test",
                    2022,
                    Some("sftpuser")
                ),
                (
                    "Desk",
                    Some("Clients/Acme/Prod"),
                    "desk.example.test",
                    5900,
                    None
                ),
                (
                    "Win",
                    Some("Clients/Acme/Prod"),
                    "win.example.test",
                    3389,
                    Some("admin")
                ),
            ]
        );
        let cafe = &preview.candidates[0].session;
        assert_eq!(
            cafe.auth,
            AuthMethod::PrivateKey {
                key_ref: "~/.ssh/id_ed25519".into(),
                credential_ref: None
            }
        );
        assert_eq!(cafe.startup_command.as_deref(), Some("cd /var/log; ls"));
        assert!(cafe.notes.as_deref().unwrap().contains("Rack #4"));
        let billing = &preview.candidates[1].session;
        assert_eq!(billing.auth, AuthMethod::Agent);
        assert!(
            billing
                .notes
                .as_deref()
                .unwrap()
                .contains("puttygen acme.ppk")
        );
        assert_eq!(billing.jump_hosts, ["bastion.example.test"]);
        let jump = &billing.jump_host_profiles[0];
        assert_eq!(
            (jump.host.as_str(), jump.port, jump.username.as_str()),
            ("bastion.example.test", 2200, "jump")
        );
        assert_eq!(
            jump.auth,
            AuthMethod::PrivateKey {
                key_ref: "~/.ssh/jump_ed25519".into(),
                credential_ref: None
            }
        );
        assert_eq!(preview.candidates[4].session.protocol, Protocol::Vnc);
        assert_eq!(preview.candidates[5].session.protocol, Protocol::Rdp);
        assert!(!format!("{preview:?}").contains("SECRET-SHOULD-NOT-LEAK"));
    }

    #[test]
    fn imports_windows_cp1252_crlf_export() {
        let text = decode_mobaxterm_bytes(WINDOWS_FIXTURE);
        assert_windows_export(&parse_mobaxterm_sessions(&text, &[]));
    }

    #[test]
    fn imports_utf16_exports_with_bom() {
        let text = decode_mobaxterm_bytes(WINDOWS_FIXTURE);
        let mut le = vec![0xFF, 0xFE];
        let mut be = vec![0xFE, 0xFF];
        for unit in text.encode_utf16() {
            le.extend(unit.to_le_bytes());
            be.extend(unit.to_be_bytes());
        }
        for bytes in [le, be] {
            assert_windows_export(&parse_mobaxterm_sessions(
                &decode_mobaxterm_bytes(&bytes),
                &[],
            ));
        }
    }

    #[test]
    fn missing_mapped_keys_fall_back_to_agent() {
        let text = decode_mobaxterm_bytes(WINDOWS_FIXTURE);
        let mut preview = parse_mobaxterm_sessions(&text, &[]);
        use_agent_for_missing_keys(&mut preview, |key| key == "~/.ssh/jump_ed25519");
        let cafe = &preview.candidates[0].session;
        assert_eq!(cafe.auth, AuthMethod::Agent);
        assert!(
            cafe.notes
                .as_deref()
                .unwrap()
                .contains("Not found on this computer: ~/.ssh/id_ed25519")
        );
        assert!(matches!(
            preview.candidates[1].session.jump_host_profiles[0].auth,
            AuthMethod::PrivateKey { .. }
        ));
    }
}
