//! What AI tools asked for and what the user answered. Each line holds the
//! hash of the line before it, so a changed or missing line shows.
//!
//! shortcut: whoever can write the file can also write a whole new chain.
//! Sign it with a key from the keychain if it must hold against that.

use std::io::{self, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

const MAX_BYTES: u64 = 4 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Entry {
    /// Milliseconds since 1970.
    pub time: u64,
    pub tool: String,
    pub action: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub server: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub detail: String,
    pub previous: String,
    #[serde(default)]
    pub hash: String,
}

#[derive(Debug, Serialize)]
pub struct Reading {
    pub entries: Vec<Entry>,
    /// False when a line was changed, removed or cannot be read.
    pub intact: bool,
}

pub struct Journal(PathBuf);

fn hash_of(entry: &Entry) -> io::Result<String> {
    let mut plain = entry.clone();
    plain.hash.clear();
    Ok(Sha256::digest(serde_json::to_vec(&plain)?)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

fn read_or_empty(path: &Path) -> io::Result<String> {
    match std::fs::read_to_string(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(String::new()),
        result => result,
    }
}

impl Journal {
    pub fn new(data_dir: &Path) -> Self {
        Self(data_dir.join("agents.jsonl"))
    }

    fn older(&self) -> PathBuf {
        self.0.with_extension("1.jsonl")
    }

    pub fn append(&self, mut entry: Entry) -> io::Result<()> {
        let text = read_or_empty(&self.0)?;
        if !text.is_empty() && !text.ends_with('\n') {
            return Err(io::Error::other("the last line of the history is damaged"));
        }
        // The first line of a new file follows the last one of the older file.
        let last = |text: &str| -> io::Result<Option<String>> {
            text.lines()
                .last()
                .map(|line| Ok(serde_json::from_str::<Entry>(line)?.hash))
                .transpose()
        };
        entry.previous = match last(&text)? {
            Some(hash) => hash,
            None => last(&read_or_empty(&self.older())?)?.unwrap_or_default(),
        };
        entry.hash = hash_of(&entry)?;
        if text.len() as u64 > MAX_BYTES {
            std::fs::rename(&self.0, self.older())?;
        }
        let mut options = std::fs::OpenOptions::new();
        options.create(true).append(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut line = serde_json::to_vec(&entry)?;
        line.push(b'\n');
        let mut file = options.open(&self.0)?;
        file.write_all(&line)?;
        file.sync_data()
    }

    pub fn read(&self) -> io::Result<Reading> {
        let mut text = read_or_empty(&self.older())?;
        let mut before = text.is_empty().then(String::new);
        text.push_str(&read_or_empty(&self.0)?);
        let mut reading = Reading {
            entries: Vec::new(),
            intact: true,
        };
        for line in text.lines() {
            let Ok(entry) = serde_json::from_str::<Entry>(line) else {
                reading.intact = false;
                before = None;
                continue;
            };
            reading.intact &= before.as_ref().is_none_or(|hash| *hash == entry.previous)
                && hash_of(&entry)? == entry.hash;
            before = Some(entry.hash.clone());
            reading.entries.push(entry);
        }
        Ok(reading)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(detail: &str) -> Entry {
        Entry {
            time: 1,
            tool: "tool".into(),
            action: "asked".into(),
            server: String::new(),
            detail: detail.into(),
            previous: String::new(),
            hash: String::new(),
        }
    }

    #[test]
    fn a_changed_or_missing_line_shows() {
        let folder = std::env::temp_dir().join(format!("mobarust-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&folder).unwrap();
        let journal = Journal::new(&folder);
        assert!(journal.read().unwrap().intact);
        for detail in ["one", "two", "three"] {
            journal.append(entry(detail)).unwrap();
        }
        let good = std::fs::read_to_string(&journal.0).unwrap();
        let reading = journal.read().unwrap();
        assert!(reading.intact);
        assert_eq!(reading.entries.len(), 3);

        std::fs::write(&journal.0, good.replace("two", "2")).unwrap();
        assert!(!journal.read().unwrap().intact);
        let lines: Vec<_> = good.lines().collect();
        std::fs::write(&journal.0, format!("{}\n{}\n", lines[0], lines[2])).unwrap();
        assert!(!journal.read().unwrap().intact);
        std::fs::write(&journal.0, format!("{}\n{}\n", lines[1], lines[2])).unwrap();
        assert!(!journal.read().unwrap().intact);

        // A new file goes on where the older one ends.
        std::fs::write(journal.older(), &good).unwrap();
        std::fs::remove_file(&journal.0).unwrap();
        journal.append(entry("four")).unwrap();
        let reading = journal.read().unwrap();
        assert!(reading.intact);
        assert_eq!(reading.entries.len(), 4);

        // A half-written line stops new entries instead of hiding it.
        std::fs::write(&journal.0, "{\"time\":1").unwrap();
        assert!(journal.append(entry("five")).is_err());
        assert!(!journal.read().unwrap().intact);
        std::fs::remove_dir_all(folder).unwrap();
    }
}
