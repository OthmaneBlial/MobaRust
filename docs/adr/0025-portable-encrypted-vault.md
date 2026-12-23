# ADR 0025: Gate portable mode and encrypt its credential vault

## Status

Accepted and implemented for the native backend, marker-gated data directory,
explicit unlock/lock commands, and credential lookup integration. Signed
portable packaging and cross-platform distribution evidence remain pending.

## Decision

The data directory is the first of these (issue #9):

1. The folder given with `-p <path>`, created when missing. An unusable path
   stops the start instead of falling back to other data.
2. `portable-data` beside the application, when that folder exists or a regular
   `portable.flag` file asks for it. "Beside" means next to the executable, the
   macOS `.app`, or the AppImage. Symbolic links are rejected so a portable
   launch cannot redirect its data root through an unexpected target.
3. The normal Tauri application-data directory.

In the first two cases, interface preferences such as folders, order, colors and
font are kept in `ui.json` there instead of the web view's storage. Approvals of
startup commands stay on each computer. The web view's cache and passwords in
the platform credential store also stay on the computer; the encrypted vault
below travels with the data.

The encrypted vault does not depend on portable mode. Any user can turn it on in
**Settings → Encrypted password vault**. The file is `vault.bin` in the active
data directory, so it sits beside the other application data unless the marker
is present. Until it is unlocked, and for references it does not hold,
credential lookup keeps using the platform keyring.

Portable credentials are stored in that separate `vault.bin` file. The file uses
Argon2id to derive a 256-bit key from an explicit passphrase and AES-256-GCM
for authenticated encryption with a random salt and nonce. The passphrase is
never persisted. The unlocked native vault retains only the derived key and
zeroizing secret wrappers; lock drops the entire native vault state.

Mutations use a private temporary file, `sync_all`, and atomic replacement. On
Unix, the temporary vault file is created with owner-only mode `0600` before
replacement. On Windows, the final replacement uses the OS replace-existing
move primitive with write-through semantics instead of deleting `vault.bin`
first. The backend refuses oversized files, oversized secrets, invalid credential IDs,
unknown payload fields, unsupported schema versions, and tampered ciphertext.
React receives only status, opaque IDs, and actionable errors. It does not
receive a vault listing's secret values or a get-secret command. **Show
password** draws one secret in a native dialog instead (ADR 0038).

On Unix, vault reads also open with no-follow and nonblocking flags so a local
path swap cannot redirect the read through a symlink or leave the native
operation waiting on a special file. Other platforms retain the regular-file
check and bounded read path while using their native file-opening semantics.

## Changed after 0.3.0

The vault commands used to be refused without `portable.flag`, and the settings
page told people to enable something it had no control for (issue #6). The
marker now selects only the data directory. Nothing about the file format, the
passphrase rules or the unlock boundary changed.

An existing `portable-data` folder now activates portable mode by itself, and
copies that used `portable.flag` start with default interface preferences once.

## Consequences

Portable operation works without silently replacing the platform keyring, but
it requires an explicit passphrase and careful user lock/unlock behavior. A
portable vault protects data at rest from ordinary file disclosure; it cannot
protect an unlocked process or a malicious local process with equivalent user
privileges. Packaging must ship the marker deliberately and must not create it
implicitly.

## Verification

Repository tests create temporary vault files only. They verify encrypted
round-trips, absence of fixture passphrases and secrets in the file, wrong
passphrase rejection, tamper rejection, delete semantics, atomic writes, and
the native SSH credential lookup boundary. No platform keychain, personal
filesystem, SSH key, or real host is used by the tests.
