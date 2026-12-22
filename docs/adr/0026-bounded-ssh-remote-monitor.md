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
Netdata.

A second fixed script then reads the results those tools already have, limited
to what the signed-in user may read. It never uses `sudo` or a stored login:

- the status file of Nagios, Naemon, Icinga 1 and Checkmk's Nagios core;
- the state file of Icinga 2, which normally only root can read;
- the raised alarms of a Netdata running on the server;
- the checks listed for the Nagios NRPE agent. These are run, as the agent
  does. Only absolute paths to `check_` plugins without shell characters or
  `$ARG` placeholders are accepted, from files that only root or the signed-in
  user can change. Each stops after five seconds.

The script is sent on standard input to `sh`, takes no input from the frontend,
and is bounded to 512 KiB and 25 seconds. A live refresh repeats it at most
once per minute. Splunk, PRTG, Zabbix, Datadog and others keep results on a
central server with its own login, so MobaRust only names them.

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
loopback-only networking. The checks script was run against real Nagios 4,
Icinga 2, Netdata and NRPE configurations in a disposable machine, where the
counts matched the tools' own files, and lines with shell characters, other
programs or loosely protected files were not run. Checkmk, Naemon and Icinga 1
were not available there; no personal SSH configuration, key, agent, hardware,
or external host is accessed.

## A second `ssh` in the terminal, Splunk and PRTG

When the terminal of a connection shows another `ssh`, the monitor reads that
second server too and lists it under the first. A fixed script finds the
foreground `ssh` of the same connection through Linux's `/proc` and runs it
again with the same destination and sign-in options, without forwards or the
remote command. `BatchMode` and strict host key checking stop it from asking a
question or trusting a new key. A server that needs a typed password is named
but not read. Only one level is followed, a first server without `/proc` is
not supported, and monitoring tools on the second server are not read.

Splunk's results come from `health.log`, which covers the health of Splunk
itself, not the searches and alerts kept on its server. PRTG keeps its results
on its own Windows server, which ADR 0039 covers, so here the monitor runs the sensor scripts it finds in
`/var/prtg`, under the same ownership rule as the NRPE checks.

Following a second `ssh` was checked in the desktop application between two
disposable Linux servers, with a key, with a password, and after leaving.
Splunk and PRTG were checked with sample files in their documented formats, not
with the products.
