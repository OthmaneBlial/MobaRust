# ADR 0048: Sign in with the certificate next to a key

## Status

Accepted and implemented on 2026-12-23. Checked with Ed25519, ECDSA and RSA keys
against a real OpenSSH server.

## Decision

When `<key>-cert.pub` exists next to the private key of a session, MobaRust offers the
certificate first and the plain key second, as OpenSSH does. There is no setting: the
file next to the key says enough. Certificates that an agent holds already worked.

- A certificate that belongs to another key, or that names a server, is not offered.
- An outdated certificate is still offered, because the clock of the server decides. If
  the server refuses, the message says that the certificate is out of date.
- The connection form shows the user names and the end date. Reading them opens only
  the certificate and `<key>.pub`, never the private key.
- RSA certificates are signed with SHA-2 through AWS-LC, like RSA keys (ADR 0034).

## Consequences

`CertificateFile` in an OpenSSH configuration is not read; a certificate at another
place needs a copy or a link next to the key. Certificates of servers
(`@cert-authority` in `known_hosts`) are not checked: the key of the server must be
known, as before.
