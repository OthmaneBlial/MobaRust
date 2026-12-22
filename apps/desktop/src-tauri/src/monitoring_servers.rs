//! Reads what a central Splunk or PRTG server already knows, over its web API.
//!
//! The system's own `curl` makes the request, so certificates are checked
//! against this computer's trusted ones. The API key reaches it on standard
//! input, never in its arguments, and goes only to the server it was saved for.

use std::{collections::BTreeMap, process::Stdio, time::Duration};

use mobarust_core::{MonitoringServer, MonitoringServerKind};
use mobarust_ssh::{MonitoringProblem, MonitoringSource, MonitoringState, monitoring_text};
use mobarust_vault::{CredentialId, SecretMaterial, VaultError};
use serde::{Deserialize, Deserializer};
use tokio::io::AsyncWriteExt;
use uuid::Uuid;
use zeroize::Zeroizing;

const REQUEST_SECONDS: u8 = 20;
const MAX_ANSWER_BYTES: usize = 8 * 1024 * 1024;
const MAX_PROBLEMS: usize = 100;

/// The one saved key a server may use. A settings file names servers, so it
/// must not be able to name somebody's SSH password as well.
pub fn credential_id(server: Uuid) -> Result<CredentialId, VaultError> {
    CredentialId::new(format!("monitoring.{server}"))
}

pub async fn read(
    server: &MonitoringServer,
    key: SecretMaterial,
) -> Result<MonitoringSource, String> {
    let path = match server.kind {
        MonitoringServerKind::Splunk => {
            "/services/alerts/fired_alerts/-?output_mode=json&count=1000&sort_key=trigger_time&sort_dir=desc"
        }
        // Everything that is not Up or paused.
        MonitoringServerKind::Prtg => {
            "/api/table.json?content=sensors&columns=device,sensor,status,message&count=1000&filter_status=1&filter_status=4&filter_status=5&filter_status=6&filter_status=10&filter_status=13&filter_status=14"
        }
    };
    let url = format!("{}{path}", server.url.trim_end_matches('/'));
    let answer = request(&url, key).await?;
    match server.kind {
        MonitoringServerKind::Splunk => splunk_alerts(&answer),
        MonitoringServerKind::Prtg => prtg_sensors(&answer),
    }
    .map_err(|_| "This server's answer is not the expected Splunk or PRTG format. Check the address and the port.".to_owned())
}

fn curl_config(url: &str, key: &str) -> Result<Zeroizing<String>, String> {
    // A quote or line break would start another curl option.
    if key.is_empty()
        || !key.bytes().all(|byte| byte.is_ascii_graphic())
        || key.contains(['"', '\\'])
    {
        return Err("The saved API key contains characters that keys do not have.".into());
    }
    Ok(Zeroizing::new(format!(
        "url = \"{url}\"\nheader = \"Authorization: Bearer {key}\"\nproto = \"=https\"\nmax-time = {REQUEST_SECONDS}\nsilent\nshow-error\nfail\ngloboff\n"
    )))
}

async fn request(url: &str, key: SecretMaterial) -> Result<Vec<u8>, String> {
    let config = curl_config(url, key.as_str())?;
    let mut command = tokio::process::Command::new("curl");
    // -q must come first: it ignores the user's own curl settings.
    command
        .args(["-q", "--config", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let mut child = command
        .spawn()
        .map_err(|_| "Reading a monitoring server needs the curl program.".to_owned())?;
    let mut stdin = child.stdin.take().ok_or("curl did not start.")?;
    let work = async {
        stdin.write_all(config.as_bytes()).await?;
        drop(stdin);
        child.wait_with_output().await
    };
    let output = tokio::time::timeout(Duration::from_secs(u64::from(REQUEST_SECONDS) + 5), work)
        .await
        .map_err(|_| "The server did not answer in time.".to_owned())?
        .map_err(|error| format!("curl could not run: {error}"))?;
    if !output.status.success() {
        return Err(failure(
            output.status.code(),
            &String::from_utf8_lossy(&output.stderr),
        ));
    }
    if output.stdout.len() > MAX_ANSWER_BYTES {
        return Err("The server's answer is too large.".into());
    }
    Ok(output.stdout)
}

fn failure(code: Option<i32>, stderr: &str) -> String {
    match code {
        Some(22) if stderr.contains(": 401") || stderr.contains(": 403") => {
            "The server did not accept the API key.".into()
        }
        Some(28) => "The server did not answer in time.".into(),
        Some(35 | 51 | 60) => "This computer does not trust the server's certificate. Install its certificate authority in the system, then try again.".into(),
        _ => monitoring_text(stderr.trim_start_matches("curl: ")),
    }
}

#[derive(Deserialize)]
struct SplunkAnswer {
    entry: Vec<SplunkEntry>,
}

#[derive(Deserialize)]
struct SplunkEntry {
    content: SplunkAlert,
}

#[derive(Deserialize)]
struct SplunkAlert {
    savedsearch_name: String,
    #[serde(default, deserialize_with = "number")]
    severity: Option<u64>,
    #[serde(default)]
    trigger_time_rendered: String,
}

/// One line per alert, although Splunk lists every time it was triggered.
fn splunk_alerts(answer: &[u8]) -> serde_json::Result<MonitoringSource> {
    let mut alerts: BTreeMap<String, (u32, SplunkAlert)> = BTreeMap::new();
    for SplunkEntry { content } in serde_json::from_slice::<SplunkAnswer>(answer)?.entry {
        // The newest comes first and stays.
        alerts
            .entry(content.savedsearch_name.clone())
            .or_insert((0, content))
            .0 += 1;
    }
    Ok(source(
        "Splunk alerts",
        alerts.into_values().map(|(times, alert)| {
            // 1 debug, 2 info, 3 warning, 4 error, 5 severe, 6 fatal.
            let state = match alert.severity {
                Some(4..) => MonitoringState::Critical,
                _ => MonitoringState::Warning,
            };
            let output = match times {
                1 => format!("Triggered {}", alert.trigger_time_rendered),
                _ => format!(
                    "Triggered {times} times, last {}",
                    alert.trigger_time_rendered
                ),
            };
            problem(state, "", &alert.savedsearch_name, &output)
        }),
    ))
}

#[derive(Deserialize)]
struct PrtgAnswer {
    sensors: Vec<PrtgSensor>,
}

#[derive(Deserialize)]
struct PrtgSensor {
    device: String,
    sensor: String,
    #[serde(default)]
    status: String,
    #[serde(default, deserialize_with = "number")]
    status_raw: Option<u64>,
    #[serde(default)]
    message_raw: String,
}

fn prtg_sensors(answer: &[u8]) -> serde_json::Result<MonitoringSource> {
    let sensors = serde_json::from_slice::<PrtgAnswer>(answer)?.sensors;
    Ok(source(
        "PRTG sensors",
        sensors.into_iter().map(|sensor| {
            let state = match sensor.status_raw {
                Some(5 | 14) => MonitoringState::Critical,
                // Warning, Unusual, and Down but acknowledged by somebody.
                Some(4 | 10 | 13) => MonitoringState::Warning,
                _ => MonitoringState::Unknown,
            };
            let output = format!("{} {}", sensor.status, sensor.message_raw);
            problem(state, &sensor.device, &sensor.sensor, &output)
        }),
    ))
}

fn problem(state: MonitoringState, host: &str, name: &str, output: &str) -> MonitoringProblem {
    MonitoringProblem {
        state,
        host: monitoring_text(host),
        name: monitoring_text(name),
        output: monitoring_text(output),
    }
}

fn source(tool: &str, problems: impl Iterator<Item = MonitoringProblem>) -> MonitoringSource {
    let mut source = MonitoringSource {
        tool: tool.into(),
        problems: problems.collect(),
        ..MonitoringSource::default()
    };
    for index in 0..source.problems.len() {
        source.count(source.problems[index].state);
    }
    source.problems.sort_by_key(|problem| problem.state);
    source.problems.truncate(MAX_PROBLEMS);
    source
}

/// Both products write some numbers as text.
fn number<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Option<u64>, D::Error> {
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(value
        .as_u64()
        .or_else(|| value.as_str().and_then(|text| text.trim().parse().ok())))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeated_splunk_alerts_become_one_problem() {
        let read = splunk_alerts(
            br#"{"entry":[
              {"name":"a","content":{"savedsearch_name":"Disk full","severity":"5","trigger_time_rendered":"today 10:05"}},
              {"name":"b","content":{"savedsearch_name":"Failed logins","severity":3,"trigger_time_rendered":"today 10:02"}},
              {"name":"c","content":{"savedsearch_name":"Disk full","severity":5,"trigger_time_rendered":"today 09:00"}}]}"#,
        )
        .unwrap();
        assert_eq!((read.critical, read.warning), (1, 1));
        assert_eq!(read.problems[0].name, "Disk full");
        assert_eq!(
            read.problems[0].output,
            "Triggered 2 times, last today 10:05"
        );
        assert!(splunk_alerts(b"<html>").is_err());
    }

    #[test]
    fn prtg_states_follow_its_status_numbers() {
        let read = prtg_sensors(
            br#"{"treesize":3,"sensors":[
              {"device":"web1","sensor":"Ping","status":"Warning","status_raw":4,"message":"<div>slow</div>","message_raw":"slow"},
              {"device":"web1","sensor":"HTTP","status":"Down","status_raw":"5","message_raw":"No answer"},
              {"device":"db1","sensor":"Disk","status":"Unknown","status_raw":1,"message_raw":""}]}"#,
        )
        .unwrap();
        assert_eq!((read.critical, read.warning, read.unknown), (1, 1, 1));
        assert_eq!(read.problems[0].output, "Down No answer");
        assert_eq!(read.ok, None);
    }

    #[test]
    fn a_key_cannot_add_curl_options() {
        assert!(curl_config("https://a", "abc-123_=.~").is_ok());
        for key in ["", "a\"\noutput = \"/tmp/x", "a\\", "a b"] {
            assert!(curl_config("https://a", key).is_err());
        }
    }
}
