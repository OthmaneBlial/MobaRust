# ADR 0053: Saved logins, 1Password and KeePassXC

Status: accepted, December 2026. Extends ADR 0038.

## Context

A password was stored under a free text reference, and each session repeated
the user name. A new company password meant many edits. Bitwarden was the only
password manager.

## Decision

**Saved logins.** The settings keep a name and a user name. The password is in
the platform store or the encrypted vault under `login.<id>`.

- Sessions use the existing credential reference, so older versions still read
  them.
- A new password applies to every session at once. A new user name is written
  into the sessions that sign in with the login.
- The list names the sessions that use a login. Deleting asks first and names
  them again.
- When a server refuses a saved password, MobaRust asks for the new one, stores
  it under the same reference and connects again. The host key is checked
  before any of this. It asks only for a session the user opened, not in group
  opens, and not with jump hosts, because the refused password may be another
  one.

**1Password and KeePassXC.** MobaRust runs `op` and `keepassxc-cli`, with the
rules of ADR 0038: read only, no password in arguments, logs or the interface,
one line of an error, 60 seconds at most.

- 1Password unlocks itself through its own app. The reference holds the vault
  id and the item id. Both must be 26 letters or digits.
- KeePassXC gets the master password on standard input. MobaRust keeps it in
  memory until the user locks the file or closes the app. The paths of the file
  and the key file are interface preferences.
- `keepassxc-cli` does not list entry ids, so the reference is a hash of the
  entry's path. A moved or renamed entry must be chosen again, and MobaRust
  says so. Entries in the recycle bin are left out.

## Limits

- Replacing a refused password overwrites the old one before the server has
  accepted the new one.
- KeePassXC files that need a hardware key are not supported.

## Verification

Unit tests cover references, lists, the locked file and the sessions that a
change reaches. The Linux app used the real `keepassxc-cli` 2.7.6 with a
throwaway file. 1Password was tested with a program that answers like `op`,
not with an account.
