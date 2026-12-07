# Replace MobaXterm

## Now

- Continue the first native A–H pass in [the test matrix](TEST_MATRIX.md). A imported 200 profiles, C opened ten SSH sessions, D browsed the large directory, E verified the newline correction and F carried real tunnel traffic. Next check the remaining transfer, authentication, terminal and shutdown cases.
- Recheck OpenSSH startup and frequent rekeying. [The diagnostic runs](testing/routed-ipv6-streams.md#openssh-packet-size-check-on-2026-12-07) measured excess key exchanges with narrow rekey limits. A competing listener reproduced the weakness of the TCP-only readiness probe. The separate intermittent shell closure after restart still needs a cause.
- Dock SFTP beside the terminal. The native command-line opener authenticated without requesting a directory listing in the current standalone Files design.

## Queue

1. Finish baseline checks and the first native session, terminal, group, file, editor, tunnel, authentication and quit checks.
2. Fix data loss, crashes and resource leaks first. Improve error messages and finish the transfer and connection recovery cases.
3. Dock SFTP beside the terminal. Extend bookmark import and verify PuTTY keys. Unencrypted ECDSA v2 and v3 authenticated in the native loopback test. Both Ed25519 variants failed with valid 33-byte positive MPINT padding, which the bundled parser counts against the 32-byte seed width. Encrypted keys remain open. Finish multi-execution, bulk session editing, search, quick connect, terminal comfort and X11 guidance.
4. Verify dark and light layouts, keyboard use and responsiveness at 200 sessions. Review Windows and Linux code and update the install and migration guidance.
5. Run native A–I twice at the same commit, including the timed import, hours-long group and endurance checks. Run both baseline commands three times in a row and audit the README and migration guide.

## Done

- Verified the v0.2.0 preview assets and disabled GitHub workflows at baseline source `60c6e0d`.
- Added the persistent OpenSSH lab, 200 bookmarks, file fixtures and a lifecycle smoke test in `3fe182f`. The smoke test and `cargo xtask test-ssh` passed. See [the lab guide](testing/ssh-lab.md#persistent-macos-lab-for-the-desktop-app).
- Fixed clean-checkout macOS bundling by including the generated ICNS for the existing icon in `8fe295b`. `cargo xtask package-check`, workspace checking, and frontend unit tests, type checking, lint and build passed.
- The initial `cargo xtask check` passed. The first protocol run failed in the OpenSSH restart case. A second full run passed SSH, Telnet, serial, network and desktop manager tests with no fixture process left. A synthetic failure verified that the runner now retains the panic reason in `727bfdb`.
- The current-source Mac UI lab refuses direct activation with the wrong environment in `eee64c7`. Verified both refusal paths on the built app, followed by isolated native startup, 118 desktop tests, Clippy and the package check.
- Remote editing preserves CRLF, LF and mixed line endings in `4e813cb`. Frontend and package checks passed. Native bytes, permissions, conflict refusal and draft preservation on disconnect were verified.
- Group and pinned-group actions use the same filtered SSH sessions as their displayed counts in `d09dbb4`. The workspace regression, frontend checks and unsigned Mac package check passed.
- Direct saved connections can review the first key explicitly in `19f0ce7`. The app identifies rejected jump hosts and offers pinning only for a first rejection from the final destination. Pinning keeps current session settings and refuses to replace established trust. The full local check and protocol lab passed.
- The native app's command-line group entry point established eight of ten loopback sessions with two recorded failures, then reconnected all eight after a freeze and a daemon restart. MobaRust refused the changed target key. See the matrix for verification limits.
- Automatic reconnect opens the configured startup directory and leaves commands for explicit user action in `9b59a73`. The OpenSSH regression recorded two writes before the fix and one after it. The SSH suite passed with the fixture readiness correction.
- Disposable OpenSSH fixtures now wait for their own daemon to bind in `478bb6a`. A competing listener caused startup to fail as expected, and the focused SSH suite passed.
- After forced exit tests, a process sample caught AppKit waiting on its crash-recovery alert. The disposable launcher now requests fresh macOS window state in `3cd007c`. An isolated process launched with the option established two real SSH connections. The launcher regression verifies argument forwarding.
- The packaged Mac app opened a local shell with both a truncated catalog and a newer catalog, and both files stayed byte-for-byte unchanged in `94e232d`. Store tests recovered a validated export, checked the private backup and refused overwriting a file repaired outside the app. Full checks and the protocol lab passed.
- The Mac app now defaults to 15-second SSH keepalives in `07e23bd`. It retired the old socket after 59.61 seconds and authenticated again after the daemon resumed. A profile configured with zero kept its original socket. The full check and protocol lab passed.
- Two isolated native instances reproduced a lost recency update. Two store handles then reproduced lost session data with two reported import successes. A per-file lock and revision check now refuse the stale writer in `2f48102`. Both imports were present after reopening and applying the second change. Two packaged app processes also started local shells with the catalog locked and preserved its bytes.
- SSH distinguishes resolution errors before the socket opens and explains common connection, key and transfer failures (`fix(ssh): explain connection and file failures`). The SSH suite verified the error type for a malformed IPv6 address and checked that a local disk-full error excludes raw path details.
- The loopback rekey suite now verifies repeated key exchanges during the full payload on all three hops (`test(ssh): verify rekeys during routed transfers`). With the 1 MiB fixture threshold the focused run counted 22 exchanges per server. The 60-second deadline stayed in place.

## Blocked

- Code signing awaits the maintainer's credentials. Windows and Linux hand-testing requires those machines.
- OpenSSH password checks require system account authentication. Use the existing in-process test server for native password and keyboard-interactive checks.
- macOS computer control reports `cgWindowNotFound` even when the isolated process opens two real SSH connections. The browser access host is also unavailable. Resume mouse and keyboard checks when the window is observable.
