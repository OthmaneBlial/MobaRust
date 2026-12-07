# Replace MobaXterm

## Now

- Run the initial local checks and exercise an isolated Mac build against the persistent SSH lab. Record the first A–H pass by scenario in [the test matrix](TEST_MATRIX.md).

## Queue

1. Finish baseline checks and the first native session, terminal, group, file, editor, tunnel, authentication and quit checks.
2. Fix data loss, crashes and resource leaks first. Then fix reconnect and keep-alive behavior, actionable failures, and durable session writes and recovery.
3. Dock SFTP beside the terminal. Verify and extend bookmark import and check PuTTY key support. Finish multi-execution, bulk session editing, search, quick connect, terminal comfort and X11 guidance.
4. Verify dark and light layouts, keyboard use and responsiveness at 200 sessions. Review Windows and Linux code and update the install and migration guidance.
5. Run native A–I twice at the same commit, including the timed import, hours-long group and endurance checks. Run both baseline commands three times in a row and audit the README and migration guide.

## Done

- Verified the v0.2.0 preview assets and disabled GitHub workflows at baseline source `60c6e0d`.
- Added the persistent OpenSSH lab, 200 bookmarks, file fixtures and a lifecycle smoke test in this commit (`test(lab): add persistent macOS SSH fixtures`). See [the lab guide](testing/ssh-lab.md#persistent-macos-lab-for-the-desktop-app).

## Blocked

- Code signing awaits the maintainer's credentials. Windows and Linux hand-testing requires those machines.
- OpenSSH password checks require system account authentication. Use the existing in-process test server for native password and keyboard-interactive checks.
