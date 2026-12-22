# ADR 0038: Use Bitwarden through its command-line tool, and show passwords natively

## Status

Accepted and implemented for reading. MobaRust never writes to a Bitwarden vault.

## Decision

A session can use a password stored in Bitwarden or a self-hosted Vaultwarden.
MobaRust runs the official `bw` command instead of speaking the HTTP API. The
API returns encrypted items, so using it would mean maintaining Bitwarden's key
derivation, sign-in, two-factor and organization cryptography here. The command
already does this and also covers self-hosted servers.

The person signs in once with `bw login` in a terminal, including any
two-factor step. MobaRust only asks for the master password to unlock.

- The password reaches `bw` in the child's environment, never in its arguments.
- The session key `bw unlock` returns stays in native memory until **Lock** or
  exit. It is not written to disk by MobaRust.
- React receives item names, usernames, folders and references. The native
  layer drops the passwords from the list `bw` prints.
- A session stores `bitwarden.<item id>`. The password is fetched when
  connecting, and is not cached.
- Each command stops after 60 seconds. A locked vault stops the connection with
  a message that says where to unlock it. No other store is tried.

**Show password** displays one saved password in a system dialog drawn by the
native side. The page can ask for it but never receives it. On Linux the dialog
uses GTK directly, because the file-dialog library would pass the text to
another program as an argument.

Sharing stays in Bitwarden. Items shared through an organization appear in the
list, marked as shared, and work like any other.

## Consequences

`bw` must be installed. Connecting takes about a second longer, because the
command starts for each lookup. Programs running as the same user can read a
child's environment while it runs; this is the same boundary as in ADR 0004.
A password on screen can be seen or captured by anyone looking at it.

## Verification

Unit tests cover references, listing without passwords, error text and the
locked state. The desktop application was used on Debian with a
disposable Vaultwarden and generated accounts: a wrong and a right master
password, a personal item, an item shared through an organization, showing a
password, signing in over SSH with both items, a locked vault, and unlocking
again after a restart. Master and item passwords did not appear in any process
arguments. macOS and Windows were not checked by hand.
