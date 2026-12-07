# Replace MobaXterm

## Now

- Continue the first native A–H pass in [the test matrix](TEST_MATRIX.md). A imported 200 profiles, C opened ten SSH sessions, D browsed the large directory, E verified the newline correction and F carried real tunnel traffic. Next check the remaining transfer, authentication, terminal and shutdown cases.
- Recheck the SSH suite with the original transport. [The diagnostic runs](testing/routed-ipv6-streams.md#openssh-packet-size-check-on-2026-12-07) measured excess OpenSSH key exchanges but narrowing the packet size did not make the gate reliable. The intermittent restart-case failure remains unclassified.

## Queue

1. Finish baseline checks and the first native session, terminal, group, file, editor, tunnel, authentication and quit checks.
2. Fix data loss, crashes and resource leaks first. Fix missing direct host-key approval for imported profiles and ambiguous key errors from jump hosts. Then fix reconnect and keep-alive behavior, actionable failures, and durable session writes and recovery.
3. Dock SFTP beside the terminal. Verify and extend bookmark import and check PuTTY key support. Finish multi-execution, bulk session editing, search, quick connect, terminal comfort and X11 guidance.
4. Verify dark and light layouts, keyboard use and responsiveness at 200 sessions. Review Windows and Linux code and update the install and migration guidance.
5. Run native A–I twice at the same commit, including the timed import, hours-long group and endurance checks. Run both baseline commands three times in a row and audit the README and migration guide.

## Done

- Verified the v0.2.0 preview assets and disabled GitHub workflows at baseline source `60c6e0d`.
- Added the persistent OpenSSH lab, 200 bookmarks, file fixtures and a lifecycle smoke test in `3fe182f`. The smoke test and `cargo xtask test-ssh` passed. See [the lab guide](testing/ssh-lab.md#persistent-macos-lab-for-the-desktop-app).
- Fixed clean-checkout macOS bundling by including the generated ICNS for the existing icon in `8fe295b`. `cargo xtask package-check`, workspace checking, and frontend unit tests, type checking, lint and build passed.
- The initial `cargo xtask check` passed. The first protocol run failed in the OpenSSH restart case. A second full run passed SSH, Telnet, serial, network and desktop manager tests with no fixture process left. A synthetic failure verified that the runner now retains the panic reason in `727bfdb`.
- The current-source Mac UI lab refuses direct activation with the wrong environment in `eee64c7`. Verified both refusal paths on the built app, followed by isolated native startup, 118 desktop tests, Clippy and the package check.
- Remote editing preserves CRLF, LF and mixed line endings in `4e813cb`. Frontend and package checks passed. Native bytes, permissions, conflict refusal and draft preservation on disconnect were verified.
- Group and pinned-group actions use the same filtered SSH sessions as their displayed counts (`fix(groups): respect active session filters`). The workspace regression, frontend checks and unsigned Mac package check passed.

## Blocked

- Code signing awaits the maintainer's credentials. Windows and Linux hand-testing requires those machines.
- OpenSSH password checks require system account authentication. Use the existing in-process test server for native password and keyboard-interactive checks.
- After the folder download picker became unavailable, macOS computer control returned `cgWindowNotFound` for the isolated window, including after a clean restart. Resume native checks when the window is observable.
