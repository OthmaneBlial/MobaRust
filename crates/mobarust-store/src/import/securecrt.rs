//! SecureCRT sessions: the folder of `.ini` files, or an XML export.

use std::collections::BTreeMap;

use mobarust_core::Protocol;

use super::{Found, Reading, serial_profile};

type Values = BTreeMap<String, String>;

pub(super) fn is_ini(text: &str) -> bool {
    text.lines()
        .any(|line| line.trim_start().starts_with("S:\"Protocol Name\"="))
        || text.trim_start().starts_with("S:\"Folder List\"=")
}

pub(super) fn read_ini(path: &str, text: &str, reading: &mut Reading) {
    let mut values = Values::new();
    let mut lines = text.lines();
    while let Some(line) = lines.next() {
        let Some((kind, rest)) = line.split_once(":\"") else {
            continue;
        };
        let Some((key, value)) = rest.split_once("\"=") else {
            continue;
        };
        let value = match kind.trim() {
            "D" => u32::from_str_radix(value.trim(), 16)
                .unwrap_or_default()
                .to_string(),
            // A list: the number of lines, then the lines.
            "Z" => {
                let count = usize::from_str_radix(value.trim(), 16).unwrap_or_default();
                let items: Vec<_> = lines.by_ref().take(count).map(str::trim).collect();
                items.join("\n")
            }
            _ => value.trim_end().to_owned(),
        };
        values.insert(key.to_owned(), value);
    }
    let mut folders: Vec<&str> = path.split('/').collect();
    let name = folders.pop().unwrap_or_default();
    let name = name.strip_suffix(".ini").unwrap_or(name);
    if name.starts_with("__") || name == "Default" {
        return;
    }
    // The folder of the program has all sessions in a folder of this name.
    if let Some(place) = folders.iter().position(|folder| *folder == "Sessions") {
        folders.drain(..=place);
    }
    add(folders.join("/"), name, &values, reading);
}

pub(super) fn read_xml(text: &str, reading: &mut Reading) {
    // DTDs are refused, so the file cannot define its own entities.
    let document = match roxmltree::Document::parse(text) {
        Ok(document) => document,
        Err(error) => {
            reading
                .warnings
                .insert(format!("The XML file cannot be read: {error}"));
            return;
        }
    };
    let name_of = |node: roxmltree::Node| node.attribute("name").unwrap_or_default().to_owned();
    let mut waiting: Vec<(roxmltree::Node, Vec<String>)> = document
        .root_element()
        .children()
        .filter(|node| node.has_tag_name("key") && name_of(*node) == "Sessions")
        .map(|node| (node, Vec::new()))
        .collect();
    while let Some((node, folders)) = waiting.pop() {
        for child in node.children().filter(|node| node.has_tag_name("key")) {
            let name = name_of(child);
            let mut values = Values::new();
            for value in child.children().filter(roxmltree::Node::is_element) {
                let text = match value.tag_name().name() {
                    "string" | "dword" => value.text().unwrap_or_default().to_owned(),
                    "array" => value
                        .children()
                        .filter_map(|line| line.text())
                        .map(str::trim)
                        .filter(|line| !line.is_empty())
                        .collect::<Vec<_>>()
                        .join("\n"),
                    _ => continue,
                };
                values.insert(name_of(value), text);
            }
            if values.contains_key("Protocol Name") {
                if name != "Default" {
                    add(folders.join("/"), &name, &values, reading);
                }
            } else {
                let mut folders = folders.clone();
                folders.push(name.replace('/', "-"));
                waiting.push((child, folders));
            }
        }
    }
}

fn add(folder: String, name: &str, values: &Values, reading: &mut Reading) {
    let text = |key: &str| values.get(key).map(String::as_str).unwrap_or_default();
    let number = |key: &str| text(key).trim().parse::<u32>().unwrap_or_default();
    if ["Password", "Password V2"]
        .iter()
        .any(|key| !text(key).trim().is_empty())
    {
        reading.passwords += 1;
    }
    let mut found = Found {
        folder,
        name: name.into(),
        host: text("Hostname").trim().into(),
        user: text("Username").into(),
        // A path and the kind of key, such as `C:\key.pem::rawkey`.
        key: text("Identity Filename V2")
            .split("::")
            .next()
            .unwrap_or_default()
            .into(),
        ..Default::default()
    };
    if !text("Description").trim().is_empty() {
        found.notes.push(text("Description").trim().into());
    }
    let port = |key: &str| u16::try_from(number(key)).ok().filter(|port| *port > 0);
    found.protocol = match text("Protocol Name") {
        "SSH2" => {
            found.port = port("[SSH2] Port");
            Some(Protocol::Ssh)
        }
        "Telnet" => {
            found.port = port("Port");
            Some(Protocol::Telnet)
        }
        "RDP" => {
            found.port = port("[RDP] Port").or_else(|| port("Port"));
            Some(Protocol::Rdp)
        }
        "Serial" => {
            let device = [text("Com Port"), text("Port")]
                .into_iter()
                .find(|device| !device.trim().is_empty())
                .unwrap_or_default();
            found.serial = Some(serial_profile(device, number("Baud Rate")));
            found
                .notes
                .push("Check the line settings before connecting.".into());
            Some(Protocol::Serial)
        }
        other => {
            reading.skip(name, &format!("“{other}” sessions are not supported"));
            return;
        }
    };
    match text("Firewall Name").trim() {
        "" | "None" => {}
        firewall => match firewall.strip_prefix("Session:") {
            Some(path) => found.through = Some(path.trim_matches('\\').replace('\\', "/")),
            None => {
                reading.skip(
                    name,
                    &format!(
                        "it uses the firewall “{firewall}”, whose address is not in this file"
                    ),
                );
                return;
            }
        },
    }
    reading.found.push(found);
}
