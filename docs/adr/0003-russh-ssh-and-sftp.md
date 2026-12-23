# ADR 0003: native russh transport for SSH/SFTP

## Status

Accepted for the SSH foundation; the UI adapter and jump-host layer remain follow-up work.

## Decision

Use the actively maintained `russh` transport and `russh-sftp` subsystem from a dedicated `mobarust-ssh` crate. Rust owns TCP connection setup, host-key verification, authentication, PTY channel setup, SFTP I/O, lifecycle state, and timeout handling.

SSH session environment is an explicit, bounded list of `NAME=value` entries.
The native layer validates names, rejects control characters and duplicates,
and sends the requests with the SSH channel `env` operation before starting
the shell. Environment values are session configuration rather than vault
material: they are never included in `Debug` output or logs, and users are
warned not to place passwords or tokens in this field.

A `TERM` entry in that list is the terminal type. It goes into the request for
the terminal, as in OpenSSH, because servers rarely accept `TERM` as a plain
variable. Without it the type is `xterm-256color`. The terminal type field of a
session reads and writes this entry, so there is one place that holds it.

Saved SSH profiles may also define a startup directory and one startup
command. The native layer bounds both values, quotes the directory as a
single shell argument, and sends `cd -- <directory> && <command>` only after
the authenticated PTY shell has been opened. This is an explicit profile
feature and is visibly documented as automatic execution; snippets remain a
separate manual-review workflow.

An explicitly supplied host-key policy reads OpenSSH `known_hosts` and rejects unknown keys. A pinned SHA-256 fingerprint is an explicit alternative for a user-confirmed key. With neither option, MobaRust rejects the observed key without reading `~/.ssh/known_hosts`; there is no silent trust-on-first-use path. Unknown keys return the observed fingerprint so the UI can build a deliberate confirmation flow later.

SFTP file movement uses `tokio::io::copy` between async readers and writers. The API never reads a complete remote file into a `Vec<u8>`. Dropping a cancelled future releases the in-flight operation; a transfer manager will add visible cancellation and bounded concurrency above this primitive.

Connection setup maps common transport causes into typed, redacted errors: DNS failure, refusal, unreachable host, timeout, generic network failure, or handshake failure. Raw hostnames, socket details, and library error text are not propagated to the user-facing error by default; host-key rejection remains a separate, explicit result with only the observed fingerprint. Authentication, channel, SFTP, SCP, and local I/O errors likewise use concise category messages instead of displaying library or OS detail.

SFTP status responses are classified at the native boundary into missing remote
path, permission denied, connection lost, protocol failure, server limit, and
timeout categories. Async file I/O is classified separately so a remote path,
socket, or server-provided diagnostic string cannot escape through an error
display or debug payload.

The opt-in X11 bridge applies the same boundary to local-display I/O. It accepts only the configured loopback TCP or absolute Unix-socket target and reports categorized display errors without returning raw socket paths or operating-system error text.

## Rejected alternatives

- shelling out to the system `ssh` client: it would make lifecycle, PTY, host-key UX, and transfer cancellation harder to own consistently;
- accepting every server key: it violates the threat model and makes a man-in-the-middle indistinguishable from first contact;
- putting passwords in the session model: it would duplicate secret material and cross the React boundary.

## Evidence

`crates/mobarust-ssh/tests/local_sshd.rs` starts a temporary OpenSSH server, proves an unknown host key is rejected, authenticates using a generated Ed25519 key, opens an interactive PTY, and streams an SFTP upload/download without using a whole-file buffer.
