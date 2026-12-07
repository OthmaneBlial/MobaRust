# Replace MobaXterm

## Now

- Continue the first native A–H pass in [the test matrix](TEST_MATRIX.md). A imported 200 profiles, and C opened ten SSH sessions. Direct first-use trust and filtered opens exposed defects. A direct automation relaunch skipped the isolated environment and was stopped. Use the guarded build for the rest of the pass.
- Investigate an intermittent OpenSSH restart-test failure at the recovered shell open. The first protocol run dropped the error detail. Direct re-execution of the whole OpenSSH test binary passed on the same transport source. The protocol runner now preserves the panic reason and surrounding lines.

## Queue

1. Finish baseline checks and the first native session, terminal, group, file, editor, tunnel, authentication and quit checks.
2. Fix data loss, crashes and resource leaks first. Review missing direct host-key approval for imported profiles and mismatched counts when opening filtered groups. Then fix reconnect and keep-alive behavior, actionable failures, and durable session writes and recovery.
3. Dock SFTP beside the terminal. Verify and extend bookmark import and check PuTTY key support. Finish multi-execution, bulk session editing, search, quick connect, terminal comfort and X11 guidance.
4. Verify dark and light layouts, keyboard use and responsiveness at 200 sessions. Review Windows and Linux code and update the install and migration guidance.
5. Run native A–I twice at the same commit, including the timed import, hours-long group and endurance checks. Run both baseline commands three times in a row and audit the README and migration guide.

## Done

- Verified the v0.2.0 preview assets and disabled GitHub workflows at baseline source `60c6e0d`.
- Added the persistent OpenSSH lab, 200 bookmarks, file fixtures and a lifecycle smoke test in `3fe182f`. The smoke test and `cargo xtask test-ssh` passed. See [the lab guide](testing/ssh-lab.md#persistent-macos-lab-for-the-desktop-app).
- Fixed clean-checkout macOS bundling by including the generated ICNS for the existing icon in `8fe295b`. `cargo xtask package-check`, workspace checking, and frontend unit tests, type checking, lint and build passed.
- The initial `cargo xtask check` passed. The first protocol run failed in the OpenSSH restart case. A second full run passed SSH, Telnet, serial, network and desktop manager tests with no fixture process left. A synthetic failure verified that the runner now retains the panic reason in `727bfdb`.
- The current-source Mac UI lab refuses direct activation with the wrong environment (`fix(test): prevent unsafe macOS lab relaunches`). Verified both refusal paths on the built app, followed by isolated native startup, 118 desktop tests, Clippy and the package check.

## Blocked

- Code signing awaits the maintainer's credentials. Windows and Linux hand-testing requires those machines.
- OpenSSH password checks require system account authentication. Use the existing in-process test server for native password and keyboard-interactive checks.
