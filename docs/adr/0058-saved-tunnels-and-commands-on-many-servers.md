# ADR 0058: Saved tunnels, commands on many servers, network tools

Status: accepted, 24 December 2026

## Context

Tunnels had to be typed again for each connection, and one connection could hold only
one remote forward. Running the same command on several servers meant broadcast typing,
which shows no result per server. The diagnostics view could look up an address and
nothing else.

## Decision

**Tunnels**

- A saved session can carry forwards. They start with the tab, use its connection and
  end with it. After an automatic reconnect they start again.
- A **saved tunnel** stands on its own: a forward plus the id of a saved SSH session. It
  opens its own connection without a shell. It holds no address, key or password.
- The port on this computer is taken before the sign-in. A port that is in use is named
  at once, and nobody is asked for a password for a tunnel that cannot work. The port
  stays taken while the tunnel reconnects.
- A tunnel reconnects five times by default and ten at most. Zero turns it off. A sign-in
  question appears in the row of the tunnel. Cancelling it stops the tunnel.
- A tunnel never adds or replaces a host key. A server without a trusted key, or with
  another key, stops it, also when it starts with the app.
- New tunnels listen on 127.0.0.1. Any other address shows who can reach the port. An
  imported forward starts by itself only when it listens on the loopback address.

**Commands on many servers**

- The exact command and every server are shown first. Enter does nothing there. One
  server can go first, and the rest wait for a decision.
- Each server gets its own connection and one `exec` channel without a terminal. Saved
  passwords, keys and the agent work. Anything that would need a question fails that
  server: an unknown or changed host key, a password that is not saved, a one-time code.
- Output is limited to 1 MB for each server and read as text. Time, number at a time and
  stopping after the first problem are settings of the run.
- Servers marked with a guarded environment need a tick of their own.
- The audit history gets one line for each server: which session and when. It never holds
  the command or the output, since both can contain secrets.

**Network tools**

- Nothing is sent before a button is pressed. The tools use no session or password.
- The certificate viewer finishes a TLS handshake with any certificate, reads it and
  closes. It sends nothing after that, trusts nothing and saves nothing. The check of
  FTPS moved to `mobarust-tls`, so both give the same reasons.
- Two libraries were added. `hickory-resolver` finds the DNS servers of each system and
  reads the answers. `x509-parser` reads certificates. Both have MIT and Apache-2.0
  licenses and are maintained. Their optional features are off.

## Consequences

- `settings.json` has a new optional list, and a session has one too. Older files load
  unchanged. An older version refuses files with these lists, as before.
- Closing the program ends a run and all tunnels.
- Differences between outputs are shown by line. Above 1,000 lines the outputs are only
  grouped, without the differences.
