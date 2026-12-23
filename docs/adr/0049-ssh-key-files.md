# ADR 0049: SSH keys and known hosts of this computer

## Status

Accepted and implemented on 2026-12-23.

## Decision

**Tools > SSH keys and known hosts** shows the keys in `~/.ssh`, creates new ones, shows what the SSH
agent holds and adds a public key to a connected server.

- **Listing** reads each file of the folder up to 64 KiB and shows only the public half:
  type, size, SHA-256 and MD5 fingerprints, comment, whether there is a passphrase, and
  the certificate. The passphrase is never asked for. Private key bytes never reach the
  interface. A `.pub` file that belongs to another key is not used.
- **Creating** happens inside MobaRust, not through `ssh-keygen`, so that a passphrase
  never stands on a command line. Ed25519, ECDSA and RSA with 3072 or 4096 bits. AWS-LC
  makes the RSA keys (ADR 0034). Files are opened with "create new" and mode `0600`: an
  existing file is never replaced. Names are limited to plain letters, digits and
  `. - _ @`, and names such as `config` are refused.
- **The agent** is asked only when the user presses the button.
- **Adding to a server** works only through a session that is connected, so its host key
  is already checked. A fixed script adds one line to `~/.ssh/authorized_keys` with
  `>>`. It adds a missing line end first, does nothing when the key is there, and never
  rewrites the file.

**Known hosts** lists `~/.ssh/known_hosts` and the files that saved sessions name; no
other path is accepted. Hashed names stay hidden: they are found only by the exact name,
as with `ssh-keygen -F`. Removing a server asks first. The file is written again to a
temporary file next to it and renamed, with its permissions, and every other line keeps
its bytes. If the file changed since it was shown, nothing is written. MobaRust does not
add or edit lines here: a new key is confirmed when you connect.

## Consequences

Deleting, renaming and changing the passphrase of a key stay with the user's own tools.
Servers that are not Unix, or that keep authorized keys somewhere else, get a message
and no change. On Windows new files inherit the permissions of the user's folder.
