# RDP helper of MobaRust

A process of its own that shows one Remote Desktop. MobaRust starts it, talks to it over its
standard input and output, and stops it with the tab. It is a separate Cargo workspace, so the
RDP and Windows sign-in libraries stay away from the SSH code and the vault.

- The command line has the address, the user name and the options. Passwords arrive in a frame
  on standard input and are wiped from memory after use.
- It reads no file and no key of the user, and refuses `SSLKEYLOGFILE`, `SSL_CERT_FILE` and
  `SSL_CERT_DIR`.
- TLS is always on. The certificate is checked before the password is sent. An unknown one ends
  the attempt with its fingerprint, and only `--trusted-certificate` accepts exactly that one.
- `--tunnel-port` connects through a port of this computer. The certificate is still checked
  against `--host`.
- Pictures arrive as changed areas. Text, files, cursors and errors are events of
  `mobarust-remote-desktop`.

[ADR 0062](../../docs/adr/0062-remote-desktops-in-tabs.md) has the decisions and the limits.

```text
cargo xtask check-rdp-helper    # format, lints and tests
cargo xtask check-rdp-fixture   # against a server on the loopback address
cargo xtask stage-helpers       # build both helpers for the app
```
