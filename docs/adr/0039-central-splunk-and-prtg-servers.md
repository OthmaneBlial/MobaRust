# ADR 0039: Read central Splunk and PRTG servers in the monitor

## Status

Accepted.

## Context

Nagios, Icinga and Netdata keep results on the machine a user signs in to.
Splunk and PRTG keep their alerts on a central server with its own login, so an
SSH connection alone cannot show them (issue #6).

## Decision

The Monitor tab has a list of monitoring servers. Each has a type, an `https`
address and an API key. It is read when the tab opens, on Refresh, and at most
once a minute in Live mode. Nothing is contacted before a user adds a server.

- Splunk: triggered alerts from `/services/alerts/fired_alerts/-`, one line per
  alert. Splunk lists only alerts with the "Add to Triggered Alerts" action.
- PRTG: sensors from `/api/table.json` that are not up or paused.

The system's `curl` makes the request, which adds no second TLS library and uses
the certificates this computer trusts. It ignores the user's `.curlrc`, accepts
only `https`, follows no redirect, and is limited in time. An answer over 8 MiB
is refused. The key goes to `curl` on standard input, never in its arguments.

The key is in the platform credential store as `monitoring.<server id>`. The
native side derives that name, so a settings file can never point a server at
another saved password. Settings hold only the id, type and address. The page
handles the key once, when it is typed. Removing a server removes its key.

## Consequences

- A server with a self-signed certificate, which is Splunk's default on port
  8089, must have its certificate authority installed first. There is no switch
  to skip the check, because the key would go to whoever answers.
- The Monitor tab still needs one open SSH connection to appear.
- A computer needs `curl`; macOS and Windows include it.
- Somebody who can change an exported settings file and get it imported can
  redirect the key of a server in that file. Import only your own files.

## Verification

Unit tests cover both formats, the address rules and a key that tries to add
`curl` options. In the desktop application on Debian, disposable HTTPS servers
that answer in both formats were added, read, removed and read again after a
restart. A wrong key and an untrusted certificate were refused, and the key was
not in any process arguments. No real Splunk or PRTG server was available, and
macOS and Windows were not checked by hand.
