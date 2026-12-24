//! Tables from spreadsheets, and the table MobaRust writes.

use mobarust_core::{Protocol, SessionRecord};

use super::{Found, Reading, serial_profile};

const COLUMNS: [&str; 8] = [
    "name", "protocol", "host", "port", "username", "folder", "tags", "notes",
];

pub(super) struct Table {
    /// Which of `COLUMNS` each column is.
    columns: Vec<Option<&'static str>>,
    password: Option<usize>,
    rows: Vec<Vec<String>>,
}

fn column(header: &str) -> Option<&'static str> {
    Some(match header.trim().to_lowercase().as_str() {
        "name" | "label" | "session" | "session name" | "title" => "name",
        "protocol" | "type" => "protocol",
        "host" | "hostname" | "host name" | "address" | "ip" | "ip address" | "server" => "host",
        "port" => "port",
        "username" | "user" | "user name" | "login" => "username",
        "folder" | "group" | "path" => "folder",
        "tags" | "labels" => "tags",
        "notes" | "note" | "comment" | "comments" | "description" => "notes",
        _ => return None,
    })
}

impl Table {
    /// `None` when the first line does not name a host column.
    pub(super) fn read(text: &str) -> Option<Self> {
        let first = text.lines().find(|line| !line.trim().is_empty())?;
        let separator = [',', ';', '\t']
            .into_iter()
            .max_by_key(|separator| first.matches(*separator).count())?;
        let mut rows = split(text, separator).into_iter();
        let header = rows.next()?;
        let columns: Vec<_> = header.iter().map(|name| column(name)).collect();
        columns.contains(&Some("host")).then_some(())?;
        Some(Self {
            password: header
                .iter()
                .position(|name| name.trim().to_lowercase().contains("pass")),
            columns,
            rows: rows.collect(),
        })
    }

    pub(super) fn sessions(self, reading: &mut Reading) {
        for (index, row) in self.rows.iter().enumerate() {
            if row.iter().all(|cell| cell.trim().is_empty()) {
                continue;
            }
            let cell = |name: &str| {
                let place = self.columns.iter().position(|column| *column == Some(name));
                let text = place
                    .and_then(|place| row.get(place))
                    .map_or("", |cell| cell.trim());
                // The mark that keeps a spreadsheet from running a cell.
                match text.strip_prefix('\'') {
                    Some(rest) if rest.starts_with(FORMULA) => rest,
                    _ => text,
                }
            };
            if self
                .password
                .and_then(|place| row.get(place))
                .is_some_and(|cell| !cell.trim().is_empty())
            {
                reading.passwords += 1;
            }
            let mut host = cell("host");
            let mut port = cell("port");
            // host:port, but not a bare IPv6 address.
            if port.is_empty()
                && let Some((before, after)) = host.rsplit_once(':')
                && !before.contains(':')
            {
                (host, port) = (before, after);
            }
            let name = if cell("name").is_empty() {
                host
            } else {
                cell("name")
            };
            let label = if name.is_empty() {
                format!("row {}", index + 2)
            } else {
                name.to_owned()
            };
            let protocol = match cell("protocol").to_lowercase().as_str() {
                "" | "ssh" | "ssh2" | "sftp" => Protocol::Ssh,
                "telnet" => Protocol::Telnet,
                "ftp" | "ftps" => Protocol::Ftp,
                "http" | "https" | "web" => Protocol::Web,
                "rdp" => Protocol::Rdp,
                "vnc" => Protocol::Vnc,
                "serial" => Protocol::Serial,
                "local" => Protocol::Local,
                other => {
                    reading.skip(&label, &format!("“{other}” sessions are not supported"));
                    continue;
                }
            };
            let number = port.parse::<u32>().ok().filter(|number| *number > 0);
            if !port.is_empty() && port != "0" && number.is_none() {
                reading.skip(&label, "its port is not a number");
                continue;
            }
            let Ok(small) = number.map(u16::try_from).transpose() else {
                if protocol != Protocol::Serial {
                    reading.skip(&label, "its port is too large");
                    continue;
                }
                reading.found.push(serial(name, host, number, &cell));
                continue;
            };
            if protocol == Protocol::Serial {
                reading.found.push(serial(name, host, number, &cell));
                continue;
            }
            let address;
            if protocol == Protocol::Web && !host.contains("://") {
                let scheme = if cell("protocol").eq_ignore_ascii_case("http") {
                    "http"
                } else {
                    "https"
                };
                let port = small.map(|port| format!(":{port}")).unwrap_or_default();
                address = format!("{scheme}://{host}{port}/");
                host = &address;
            }
            reading.found.push(Found {
                protocol: Some(protocol),
                host: host.into(),
                port: small,
                user: cell("username").into(),
                ..described(name, &cell)
            });
        }
    }
}

fn described<'a>(name: &str, cell: &impl Fn(&str) -> &'a str) -> Found {
    Found {
        name: name.into(),
        folder: cell("folder").replace('\\', "/"),
        tags: cell("tags")
            .split([',', ';'])
            .map(str::trim)
            .filter(|tag| !tag.is_empty())
            .map(str::to_owned)
            .collect(),
        notes: Some(cell("notes").to_owned())
            .filter(|notes| !notes.is_empty())
            .into_iter()
            .collect(),
        ..Default::default()
    }
}

/// The host of a serial session is its device, and the port its speed.
fn serial<'a>(
    name: &str,
    device: &str,
    speed: Option<u32>,
    cell: &impl Fn(&str) -> &'a str,
) -> Found {
    Found {
        protocol: Some(Protocol::Serial),
        serial: Some(serial_profile(device, speed.unwrap_or(9600))),
        ..described(name, cell)
    }
}

/// Cells can be quoted; a quote in one is written twice.
fn split(text: &str, separator: char) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut cell = String::new();
    let mut quoted = false;
    let mut characters = text.chars().peekable();
    while let Some(character) = characters.next() {
        match character {
            '"' if quoted && characters.peek() == Some(&'"') => {
                characters.next();
                cell.push('"');
            }
            '"' if quoted => quoted = false,
            '"' if cell.is_empty() => quoted = true,
            _ if quoted => cell.push(character),
            '\r' if characters.peek() == Some(&'\n') => {}
            '\n' => {
                row.push(std::mem::take(&mut cell));
                rows.push(std::mem::take(&mut row));
            }
            _ if character == separator => row.push(std::mem::take(&mut cell)),
            _ => cell.push(character),
        }
    }
    if !cell.is_empty() || !row.is_empty() {
        row.push(cell);
        rows.push(row);
    }
    rows
}

/// A spreadsheet takes a cell with one of these first for a formula.
const FORMULA: [char; 6] = ['=', '+', '-', '@', '\t', '\r'];

/// All sessions with an address, without passwords, keys or options.
pub fn export_csv(sessions: &[SessionRecord]) -> String {
    let mut text = COLUMNS.join(",") + "\r\n";
    for session in sessions {
        let port = session
            .serial_profile
            .as_ref()
            .map_or(u32::from(session.port), |serial| serial.baud_rate);
        let cells = [
            session.name.clone(),
            format!("{:?}", session.protocol).to_lowercase(),
            session
                .options
                .web
                .as_ref()
                .map_or(&session.hostname, |web| &web.address)
                .clone(),
            port.to_string(),
            session.username.clone().unwrap_or_default(),
            session.folder.clone().unwrap_or_default(),
            session.tags.join(", "),
            session.notes.clone().unwrap_or_default(),
        ];
        let cells = cells.map(|cell| {
            let guard = if cell.starts_with(FORMULA) { "'" } else { "" };
            if guard.is_empty() && !cell.contains([',', ';', '"', '\n', '\r', '\'']) {
                cell
            } else {
                format!("\"{guard}{}\"", cell.replace('"', "\"\""))
            }
        });
        text += &cells.join(",");
        text += "\r\n";
    }
    text
}
