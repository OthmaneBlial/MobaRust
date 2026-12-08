# Replace MobaXterm

## Now

- The package, repeat full suites and native endurance runs are recorded in [the test matrix](TEST_MATRIX.md). Resume the final native interaction pass when the Mac window is observable.

## Queue

1. Finish the first native terminal, transfer, authentication and Quit checks. Verify the direct trust flow and the group failure and retry controls.
2. Fix any data loss, crash or resource leak found in those checks before continuing.
3. Use a file written by MobaXterm for the migration check. Repeat broadcast, bulk editing and keyboard-only use in the native window.
4. Run native A–I twice on one commit, including a timed first import, physical sleep and wake, network changes and reboot.
5. Hand-test the Windows and Linux builds on those platforms and verify a signed Mac build when signing is available.

## Done

- Verified the v0.2.0 preview assets and disabled GitHub workflows at baseline source `60c6e0d`.
- Added the persistent OpenSSH lab, 200 bookmarks, file fixtures and a lifecycle smoke test in `3fe182f`. The smoke test and `cargo xtask test-ssh` passed. See [the lab guide](testing/ssh-lab.md#persistent-macos-lab-for-the-desktop-app).
- Fixed clean-checkout macOS bundling by including the generated ICNS for the existing icon in `8fe295b`. `cargo xtask package-check`, workspace checking, and frontend unit tests, type checking, lint and build passed.
- The initial `cargo xtask check` passed. The first protocol run failed in the OpenSSH restart case. A second full run passed SSH, Telnet, serial, network and desktop manager tests with no fixture process left. A synthetic failure verified that the runner now retains the panic reason in `727bfdb`. The restart case also passed 24 isolated runs at `0c71f88`.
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
- SSH distinguishes resolution errors before the socket opens and explains common connection, key and transfer failures in `277c262`. The SSH suite verified the error type for a malformed IPv6 address and checked that a local disk-full error excludes raw path details. The full check and protocol lab passed.
- The loopback rekey suite now verifies repeated key exchanges during the full payload on all three hops in `8fc2ae2`. With the 1 MiB fixture threshold the focused run counted 22 exchanges per server. The 60-second deadline stayed in place.
- The packaged Mac app listed SFTP entries after opening a shell on the same connection in `8b8165f`. Chromium checked both themes and viewport sizes, keyboard resizing, remembered visibility and drop routing. The full check and protocol lab passed.
- Recorded ten live SSH sessions in `998ba35`. The app at `d09dbb4` sustained 62 minutes of generated output and 20 minutes of idle, then stopped with its children and the lab. [Recorded measurements](TEST_MATRIX.md).
- The import preview now skips malformed SSH gateway chains and SSH or SFTP proxies it cannot use in `69a996b`. The isolated parser reproduction previously returned direct profiles for all three cases.
- Quick Connect accepts `user@host:port` and bracketed IPv6 addresses in `d350152`. Chromium checked the keyboard flow and the target sent to the test backend. Malformed input and inline passwords did not send a connection request.
- Direct Telnet and basic serial bookmarks now import with their folders in `636a212`. A fixture exercised preview, save, reopen, duplicate identification and skip reasons. Chromium checked the protocol labels and import decisions with a test backend.
- The importer previews direct RDP and VNC endpoints in `d6babcc`. Fixtures checked RDP domain, resolution and depth, the skip reasons for incompatible gateway and security options, and that VNC requires the existing plaintext opt-in outside loopback. Full checks and the protocol lab passed.
- Terminal split dividers are easier to grab in `efccd8b`. Chromium reproduced a missed drag near the visible line, then resized both orientations by mouse and keyboard.
- The packaged Mac app authenticated with Ed25519 and ECDSA keys from PuTTYgen 0.85 in both clear PPK versions in `b370636`. The previous app refused both Ed25519 files. The decoder also verified encrypted v2 and v3 files, and the importer maps available PPK paths.
- Escape and the stop button cancel pending broadcast input in `dfe12e4`. With a test backend holding two writes, Chromium reproduced stale input after stopping and re-enabling. The fixed UI discarded both stale writes and delivered fresh input to the chosen targets.
- Terminal protocol replies stay with their own session and out of macro recordings in `a03ea99`. A test using the locked xterm verifies the input-origin signal.
- Broadcast shows the selected terminals together in `f651a9b`. Chromium checked two and ten panes, explicit recipient labels, Escape, disconnect and restoration of the previous split and Files dock in both themes and viewport sizes.
- Saved Telnet profiles appear in their folders and search results in `16fb2b9`. A Chromium fixture previously counted its saved profile without showing it. The fixed UI sent its saved terminal settings to the test backend. The full check and protocol lab passed.
- Normal Quit waits for the remote editor to close in `57befdb`. Chromium kept the draft after the quit request and a failed save. The native gate test checked that exiting blocks new editors and that closing the editor releases Quit. The full check and protocol lab passed.
- Session editing can duplicate the saved profile in `2bb74a5`. Chromium checked the new identity, retained key and trust references, empty recency and preservation of edits still open on the original.
- Bulk editing moves chosen profiles and changes usernames and private-key references on selected SSH profiles in `23771f7`. Rust verified rollback and preservation of current metadata. Chromium exercised a mixed selection from a catalog of 200 profiles, including retry after a refused write. The full check and protocol lab passed.
- Terminal text can be saved on request from its tab menu or the command palette in `3a438db`. xterm and Chromium tests checked wrapped Unicode and blank lines. Rust checked exact bytes, file permissions and refusal to overwrite.
- Terminal font and palette can change in place in `ca9d658`. Chromium kept the same xterm instance, verified a dark high-contrast terminal in a light workspace, and recovered the selection after reload.
- A saved profile can mark its sidebar row and open tabs with a color in `63f7fd8`. Chromium checked live SSH and Telnet accents, reload and reset. The accent is stored on the current device.
- Right-click paste is available as an opt-in in `63c8554`. Chromium checked the disabled default, the existing multiline confirmation, cancelled delivery across a retired broadcast and the denied-clipboard message.
- X11 failures explain how to start and configure a local display in `653dbd1`. Rust exercised both kinds of missing display. Chromium checked the text and Quick Connect's experimental RDP and VNC labels. The full check and protocol lab passed.
- Saving a profile keeps its recent-use timestamp and refuses to replace a newer saved change or restore a deleted profile in `d953bdb`. Rust reproduced all three issues in the old path. The editor keeps the draft after refusal.
- Shortcut matching now uses Command on macOS and Control on Windows/Linux in `0c71f88`. Chromium verified the platform mappings and checked that Control-K, Control-W, Control-F and Control-N reached the Mac test terminal as control characters.
- Workspace dialogs keep keyboard focus inside the current dialog and give it back on close in `1e21cef`. Chromium checked forward and reverse Tab, Escape, returning to the opener and retaining a remote draft after the discard prompt was cancelled.
- The sidebar ignores older session-list replies in `5926393`. Chromium delayed the first of two favorite updates and verified that both stayed visible when the older reply arrived last.
- The local tab and session brief use the chosen shell name where available in `e6ed8f9`. Chromium checked the default and explicit zsh, PowerShell and bash views with platform settings for macOS, Windows and Linux.
- Quick Connect keeps its main action visible while the fields scroll in `5addd94`. Chromium checked the action at 1100×680 and 1440×900, applied SSH shorthand, filled an advanced option and reached the saved-profile prompt. Both full checks passed.
- The remote editor can save a local UTF-8 draft even after disconnect in `064cbad`. Chromium checked cancellation, refusal, mixed newline bytes and keyboard focus after the picker action. The native writer test confirmed that an existing file stays intact.
- The migration guide distinguishes v0.2.0 downloads from current source features in `3c6f54f`. It covers install, import, first trust, workspace use and recovery.
- On the exact `3c6f54f` source, the package check passed and both full suites passed three times in a row. The packaged app reopened a frozen and a restarted loopback session, and it connected with four PPK formats. The real SFTP round trip matched all 500,000,000 bytes. See [the package and protocol checks](TEST_MATRIX.md#package-and-protocol-checks-at-3c6f54f-2026-12-08).
- In the same package, two native terminal panes each returned their own xterm cursor reports over SSH. Nine replies reached the control shell while the other fixture shell sent 200,000 lines.
- The native package at `b370636` kept ten sessions open through two hours of generated output and 20 minutes idle. It recorded ten successful connections in total and released the fixture processes.
- The strict OpenSSH timeouts recurred when macOS suppressed the original native app. In `d829c3e`, each active SSH session holds a macOS activity that allows system idle sleep. The patched app kept the original sockets for 30 minutes and released the activity after the last shell exited.
- The session store explicitly unlocks at the end of a write in `42fc8d6`. A duplicated descriptor reproduced a false busy response after the old guard closed. The regression still checks that a second writer is refused while the transaction is active.
- Tunnel shutdown tests check the original listeners and their connection workers directly in `519f517`. A forked child could temporarily keep an ephemeral address busy as the old check tried to claim it.
- The Unix shell test waits for output before it lets the child exit in `b383659`. A controlling PTY reproduced the missing Fish marker after an early exit. Bash, Zsh and Fish passed in 40 consecutive desktop test runs.
- The forwarding fixtures retain their reserved sockets through the assertion in `8e67018`. Real OpenSSH refused an occupied explicit port and kept its transport. The encrypted peer tests still verify explicit-port success and cancellation.
- At `8e67018`, the Apple Silicon package passed inspection and both full suites passed three times in a row. The packaged app opened eight loopback shells with two expected failures. A fresh launch held ten original strict OpenSSH sockets for 30 minutes idle, as did the `b383659` package. Both labs stopped. See [the recorded checks](TEST_MATRIX.md#package-and-protocol-checks-at-8e67018-2026-12-08).
- On the same source, a cancelled SFTP upload and a daemon killed halfway through a second upload preserved the existing file. Reconnecting allowed explicit part cleanup and a full 500,000,000-byte retry with a matching SHA-256 round trip.
- At `8e67018`, cross-target checking passed for the Windows x64 GNU workspace and the six Linux x64 musl crates listed in the matrix.
- SFTP and SCP cleanup errors explain how to identify remaining temporary files in `f805d65`. The desktop and real OpenSSH tests reproduced the old misleading messages.
- The third complete pass at `f805d65` stopped before the two-bastion test because a fixture daemon exited before binding. A separate regression reproduced the released-port window. In `6b15180`, the fixture keeps its loopback reservation through configuration and selects ports outside the default ephemeral ranges.
- The Apple Silicon package passed inspection at `6b15180`. Both full suites passed three times there, and the package kept ten strict SSH connections idle for 30 minutes. The `f805d65` package also held ten strict connections and recovered a frozen and restarted daemon. [Package checks](TEST_MATRIX.md#package-and-protocol-checks-at-6b15180-2026-12-08)
- The `3c6f54f` ordinary OpenSSH run and the `d829c3e` strict OpenSSH run both held ten native sessions through two hours of output and 20 minutes idle. All recorded lab ports were clear after teardown. [Endurance measurements](TEST_MATRIX.md#native-endurance-and-app-nap-on-macos-2026-12-08)
- Cocoa termination requests now consult the same editor gate as menu Quit in `4dda66a`. An isolated native Tauri probe reproduced the direct exit and verified cancellation while the editor was open, followed by a clean exit when it closed. The Mac console is locked, so the Dock and menu still need click-throughs.
- The OpenSSH group scenario now holds all 14 PTYs before its shells run, resize and exit concurrently. A separate macOS PTY probe reproduced the lost device-name lookup without SSH. The focused SSH suite and eight additional full OpenSSH runs passed with allocation and teardown separated.

## Blocked

- Code signing awaits the maintainer's credentials. Windows and Linux hand-testing requires those machines.
- OpenSSH password checks require system account authentication. Use the existing in-process test server for native password and keyboard-interactive checks.
- macOS computer control reports `cgWindowNotFound` while the isolated process opens real SSH connections. Resume mouse and keyboard checks when the window is observable.
- Physical sleep, Wi-Fi changes and reboot need a Mac that can undergo those tests. Loopback daemon faults exercise SSH recovery independently.
- Migration verification still needs a file written by MobaXterm. The lab exports were generated from the documented format study.
