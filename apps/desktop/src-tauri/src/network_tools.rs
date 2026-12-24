//! The commands of the network tools that need no session.

use std::net::IpAddr;
use std::time::Duration;

use mobarust_network::DnsRecord;
use mobarust_tls::TlsReport;

const LIMIT: Duration = Duration::from_secs(8);

#[tauri::command]
pub async fn network_wake(mac: String, address: IpAddr, port: u16) -> Result<(), String> {
    mobarust_network::wake(&mac, address, port)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn network_dns_records(
    name: String,
    kind: String,
    server: Option<IpAddr>,
) -> Result<Vec<DnsRecord>, String> {
    mobarust_network::lookup_records(&name, &kind, server, LIMIT)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn network_certificates(
    host: String,
    port: u16,
    name: Option<String>,
) -> Result<TlsReport, String> {
    mobarust_tls::inspect(&host, port, name.as_deref(), LIMIT)
        .await
        .map_err(|error| error.to_string())
}
