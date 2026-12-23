# ADR 0047: Outgoing proxies for SSH

## Status

Accepted.

## Context

Some servers can only be reached through a proxy of the network, or through a helper
program such as `cloudflared` or `aws ssm`. OpenSSH runs such a program with
`ProxyCommand`, which passes its text to a shell.

## Decision

- An SSH session can name one way out: a SOCKS5 proxy, an HTTP proxy with `CONNECT`,
  or a program. It carries the first connection only, so it comes before the jump
  hosts. If the session has none, the one of its first saved jump host is used.
- The proxy never replaces the check of the host key. The key is compared with the
  name of the server, not with the proxy.
- The proxy gets the name of the server and resolves it.
- The password of a proxy lives in the vault. The session keeps only its reference.
  Rust reads it when it connects. SOCKS5 and HTTP proxies receive it without
  encryption; the form says so.
- **A program starts without a shell**, from a list of arguments. `%h`, `%p`, `%r` and
  `%%` are filled in inside the arguments, so a name cannot add another one. A server
  or user name that starts with `-` is refused, because a program would take it for an
  option.
- The program must be a full path, a path from the home folder, or a name found in the
  absolute folders of the search path. It ends with the connection. Its last line of
  error output, without control characters, explains a failure.
- **A saved session asks before it runs its program for the first time**, and again when
  the command changes. An import could name any program. A command typed in the session
  editor counts as approved. The approval stays on this computer and does not travel
  with a portable folder.
- Answers of a proxy are bounded: 16 KiB for HTTP, fixed sizes for SOCKS5.

## Import from OpenSSH

- `ssh -W %h:%p jump` becomes a jump host, with its user and port.
- Any other `ProxyCommand` that needs no shell becomes a program. `%n` is replaced by
  the alias.
- A host whose command has pipes, variables, redirections or several commands is
  skipped, and the report says why.
- `ProxyJump` wins over `ProxyCommand` when a host has both.

## Consequences

- Proxies for SSH only. Telnet, RDP and VNC still connect directly.
- No automatic use of the proxy settings of the system or of `HTTPS_PROXY`.
- No proxy that needs NTLM, Kerberos or TLS to the proxy itself. A program can do it.
