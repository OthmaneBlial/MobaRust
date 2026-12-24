//! DNS records, from the servers of this computer or from one the user names.

use std::net::IpAddr;
use std::str::FromStr;
use std::time::Duration;

use hickory_resolver::Resolver;
use hickory_resolver::config::{NameServerConfig, ResolverConfig};
use hickory_resolver::net::runtime::TokioRuntimeProvider;
use hickory_resolver::proto::rr::{Name, RecordType};
use serde::Serialize;

use crate::NetworkDiagnosticError;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DnsRecord {
    pub name: String,
    pub ttl: u32,
    pub kind: String,
    pub value: String,
}

/// The records of `kind` for `name`. An address with the kind PTR is turned
/// into its reverse name.
pub async fn lookup_records(
    name: &str,
    kind: &str,
    server: Option<IpAddr>,
    limit: Duration,
) -> Result<Vec<DnsRecord>, NetworkDiagnosticError> {
    let invalid = || NetworkDiagnosticError::InvalidTarget;
    let kind = RecordType::from_str(kind).map_err(|_| invalid())?;
    let name = name.trim();
    let mut asked = match IpAddr::from_str(name) {
        Ok(address) => Name::from(address),
        Err(_) => Name::from_utf8(name).map_err(|_| invalid())?,
    };
    // No search list: the answer is for the name that is on screen.
    asked.set_fqdn(true);
    let provider = TokioRuntimeProvider::default();
    let failed = |error: &dyn std::fmt::Display| NetworkDiagnosticError::Lookup(error.to_string());
    let mut builder = match server {
        Some(server) => Resolver::builder_with_config(
            ResolverConfig::from_parts(
                None,
                Vec::new(),
                vec![NameServerConfig::udp_and_tcp(server)],
            ),
            provider,
        ),
        None => Resolver::builder(provider).map_err(|error| failed(&error))?,
    };
    let options = builder.options_mut();
    options.timeout = limit;
    options.attempts = 1;
    options.cache_size = 0;
    let resolver = builder.build().map_err(|error| failed(&error))?;
    let answer = tokio::time::timeout(limit, resolver.lookup(asked, kind))
        .await
        .map_err(|_| NetworkDiagnosticError::Timeout)?;
    match answer {
        Ok(answer) => Ok(answer
            .answers()
            .iter()
            .map(|record| DnsRecord {
                name: record.name.to_utf8(),
                ttl: record.ttl,
                kind: record.record_type().to_string(),
                value: record.data.to_string(),
            })
            .collect()),
        Err(error) if error.is_no_records_found() => Ok(Vec::new()),
        Err(error) => Err(failed(&error)),
    }
}
