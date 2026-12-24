# ADR 0063: Looking for new versions, and local problem reports

Status: accepted, 24 December 2026.

## Context

People stay on old versions because nothing tells them about a new one. A program that holds
connections to servers must not install something it cannot prove, must not say who uses it, and
must not interrupt work. The same is true for a report about a crash.

## Decision

### Update information

- A release carries one file, `update.json`. It holds the version, the notes, and the address and
  signature of each package. MobaRust reads it from the latest GitHub release at most once a day.
  The request has no identifier, no version and no cookie. GitHub sees the address of the
  computer, as with any download. The setting **Look for a new version once a day** turns it off.
- The whole file is signed, not only the packages. The field `information` holds the text that was
  signed and `proof` its signature. All other fields must say the same. A forged note or an old
  version under a new number is not shown.
- The key pair is an Ed25519 key in the minisign format. The public half is part of the program.
  The private half is in the macOS Keychain of the maintainer under `mobarust-update-key`. It is
  not in the repository, in a log or in a workflow.
- The version is part of each package signature, so an older signed package cannot pass as new.

### Installing

- The user chooses: install when MobaRust closes, skip this version, or later. Nothing is
  downloaded before that choice and nothing is replaced while sessions are open.
- MobaRust replaces itself only where it owns its files: the macOS app, an AppImage, and the
  Windows setup. A package manager owns the others, so the notice shows its command: Homebrew,
  Scoop, apt or dnf. A portable folder gets a link to the download page.
- `tauri-plugin-updater` does the download, the check of the package and the replacement.

### Problem reports

- A panic in the native part and an error in the interface write a report of at most 64 KiB into
  the data folder. The next start offers it. The user reads, copies or deletes it. No code sends it.
- A report holds the version, the system, the time, the place in the source and the names of the
  functions. The text of an error can hold a host, a path or a password. Only texts that are part
  of the program itself are kept. The others are replaced by a note.

## Consequences

- Without the private key no signed update can be made. A new key needs one release that users
  install by hand. The maintainer must keep a copy of the key in a safe place.
- A crash inside a system library, such as the web view, leaves no report.
- The names of functions in a report help less in a release build, where some are inlined.
- Nobody outside the project has tested an update on Windows.
