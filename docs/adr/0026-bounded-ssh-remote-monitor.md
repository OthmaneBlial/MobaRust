# ADR 0026: Use a bounded fixed query for SSH remote monitoring

## Status

Accepted and implemented for the one-shot SSH monitor surface.

## Decision

MobaRust collects a remote system snapshot only through a fixed, native-owned
read-only query. The frontend sends a terminal identifier, never shell text.
The query emits a small set of tagged fields for hostname, kernel, uptime,
load, CPU use, memory, root filesystem usage, and process count where the host
exposes the required standard capability. It also tests a fixed list of paths
and names the monitoring tools it finds, such as Nagios, Icinga, Zabbix or
Netdata. It does not read their data.

CPU use compares two readings of `/proc/stat` taken one second apart. Hosts
without it use the process total from `ps` divided by the number of cores.

The native SSH layer bounds combined stdout and stderr to 64 KiB and bounds the
whole operation to six seconds. A non-zero command status is reported as a
typed monitor error without forwarding arbitrary stderr to the renderer.
Missing `/proc`, `sysctl`, `df`, or `ps` data becomes an unavailable metric.
The UI requests one snapshot when opened and refreshes only on an explicit
button press by default. An operator may explicitly enable live refresh at a
bounded 15-, 30-, or 60-second interval. The scheduler waits for each native
request to finish before scheduling the next one, so requests cannot overlap;
leaving the monitor view cancels the next scheduled refresh.

The view compares every open SSH connection, as a table or as gauges, or shows
the selected one alone. It reads at most four connections at the same time.
Readings live only while the view is open. Selecting a value opens the terminal
it belongs to. A reading always describes the server the tab is connected to:
an `ssh` started inside that terminal is not followed.

## Why

The monitor is useful for ordinary administration without requiring an agent,
but an unrestricted remote-exec IPC command would materially widen the attack
surface. A fixed query also makes command construction auditable and keeps
credentials, private keys, and arbitrary remote output outside the React state
model.

## Consequences

Linux hosts expose the most complete set of fields. BSD, macOS, appliances, and
minimal shells may expose only identity or a subset of metrics. This is an
intentional graceful-degradation behavior, not a claim of universal GNU/Linux
compatibility. Process-detail views remain future work and must preserve the
same bounded/cancellable boundary. Live refresh is intentionally a
low-frequency dashboard, not a high-rate process monitor.

## Verification

Parser tests cover login-banner noise, optional fields, memory conversion,
malformed values, and the unsupported-host result. The SSH integration fixture
continues to use a temporary local server, generated fixture keys, and
loopback-only networking; no personal SSH configuration, key, agent, hardware,
or external host is accessed.
