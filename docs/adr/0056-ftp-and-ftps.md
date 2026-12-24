# ADR 0056: FTP and FTPS

Status: accepted, 24 December 2026

## Context

Some servers, printers, cameras and web hosts offer files only over FTP. The file
manager worked with SSH servers alone. FTP itself has no encryption: the user name,
the password and the files cross the network in readable form. FTPS adds TLS, but
many FTP servers use a certificate that no authority has signed.

## Decision

- The new crate `mobarust-ftp` holds the protocol: sign-in, lists, copies and
  certificates. It uses `suppaftp` (MIT or Apache-2.0) for the FTP commands and the
  TLS library the program already uses. It knows nothing about windows or sessions.
- A session chooses its encryption. **FTPS is the default.** With it the program asks
  for TLS before it sends the user name. A server that refuses is an error; the
  program never continues without encryption by itself. FTP without encryption must be
  chosen by hand, and the form, the session list and the file manager say so.
- Certificates are checked by the trust store of the operating system. One it does not
  trust is shown with its SHA-256 fingerprint and the reason, **before the program asks
  for a password**. When the user trusts it, only that certificate is accepted for the
  session, and the server must still prove that it owns the key. A different
  certificate later stops the connection without an offer to continue. The user can
  forget the old one in the session editor.
- The control connection asks for TLS 1.2 first, and for TLS 1.3 when a server has only
  that. Many servers accept a data connection only when it continues the TLS session of
  the control connection. TLS 1.2 can continue a session any number of times; a TLS 1.3
  ticket works once and servers hand out two. The TLS 1.2 suites in use all have forward
  secrecy and authenticated encryption.
- Data connections use passive mode and always go to the address of the control
  connection, whatever address the server names.
- The password comes from the vault, or is typed. A typed one stays in memory, wiped
  when the session closes, because an FTP session opens up to three connections and
  servers close idle ones after minutes.
- An FTP session is a tab with the file manager and no terminal. It shares the transfer
  queue, the two panels, the editors and the conflict questions with SSH sessions. The
  code for files takes a `FileServer`, which is an SSH connection or an FTP server.
- FTP has no checksums. A copy is compared by size, and the transfer list says so. Dates
  are kept when the server has `MFMT`, permissions when it has `SITE CHMOD`; the list
  names files that lost one of them.
- The built-in editor now also works on servers without SFTP. It reads up to 4 MiB,
  writes under a temporary name and looks at the old text again before it replaces it.

## Consequences

- Between that last look and the rename another program can still change the file. FTP
  has no way to lock it.
- `LIST` says neither the year of recent files nor the time zone of the server. The
  program finds the difference with `MDTM`, and shows `MLSD` times when a server has it.
- Active mode, client certificates and proxies for FTP are not offered.
