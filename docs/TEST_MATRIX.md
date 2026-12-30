# Test matrix

Kinds of evidence, from strongest to weakest:

- **Real local** — real protocol traffic against a throwaway server on
  loopback (for example `/usr/sbin/sshd` started by the test with its own
  keys, config and temp home). Cleaned up by the test.
- **Unit / fixture** — pure logic with fixtures; no network.
- **Browser preview** — the real React UI rendered by Vite without the Tauri
  runtime. Layout only; no IPC.
- **Native** — the packaged or debug Tauri app driven on macOS.
- **Native Linux** — the debug Tauri app driven in an Ubuntu 24.04 container
  (WebKitGTK, X11) against servers inside that container.

Nothing simulated is listed as real end-to-end.

Run the localhost suites and cleanup check with `./tools/local-protocol-lab.sh`.
The 2026-11-19 run opened the 14-session group in 558 ms and finished the
shell checks in 870 ms under suite load. No fixture `sshd` remained.

| Area | Evidence | Gaps |
|---|---|---|
| SSH auth (key, agent, password, keyboard-interactive, wrong credentials) | Real local: `authentication.rs`, `local_sshd.rs` | Native UI prompts not re-checked this round |
| SSH PTY shell, resize, startup command, env | Real local | — |
| 14 concurrent SSH sessions (group open) | Real local: 14 sessions, bound 4, connect 209 ms, shells done 496 ms. Native group open reached 14 loopback OpenSSH shells after host trust review on 2026-11-19. | Repeat the final-source picker and retry controls in the native window. |
| Reconnect after server restart | Real local: `interrupted_transport_recovers_after_the_fixture_server_restarts`. A separate OpenSSH regression verifies that a fresh shell retains the startup directory and the startup command writes once across both connections. | An intermittent restarted fixture closed its shell request. See the work log. |
| Handshake timeout / cancel | Real local | — |
| SFTP / SCP transfers, interruption and retry, permissions, links | Real local: `local_sshd.rs`, `sftp_bounds.rs`, `sftp_metadata.rs` | — |
| File selection, batch copies, names in use, SHA-256, dates and permissions, deletion after a change on the server | Unit: `file_copy.rs`, `checksum.rs`, `remote-files.test.mjs`. Native Linux with OpenSSH: 7 files and folders down and up, each choice for names in use, a changed file kept | macOS and Windows |
| Servers without SFTP | Unit: scripts in a real `sh` with and without `stat`. Native Linux with an OpenSSH server without the subsystem: list, folder and file copies, delete, terminal still usable | BusyBox, Dropbear and real devices |
| Two-panel file manager, following the terminal, opening by itself | Unit: OSC 7 and host names, local folders. Native Linux: copies both ways with the keyboard, `cd` with and without OSC 7, second `ssh` not followed, no resize under `vi` | macOS and Windows; drives list on Windows |
| Own editor and dragging out | Unit: `private_files.rs` keeps unsent changes, refuses other paths, reads editor commands. Native Linux with OpenSSH: save, atomic replace, a changed server copy, every save, changes from last time; a file and a folder dropped on a GTK program under Xvfb | macOS and Windows: editors, the native drag; Wayland |
| FTP and FTPS | Unit: list formats and time zones. `crates/mobarust-ftp/tests/servers.rs` against real servers when `MOBARUST_FTP_LAB` names them: vsftpd (FTPS, implicit FTPS, plain, TLS session reuse required), ProFTPD (reuse required, TLS 1.3 only): unknown, trusted and changed certificate, wrong password, fewer connections than wanted, upload, promote, dates, permissions, cancel. Native Linux app: sign-in, two panels, editor conflict, reconnect after the server hung up, forgotten and changed certificate, anonymous FTP | macOS, Windows, FileZilla Server, IIS, printers and other small devices |
| Remote text editing (encodings, conflicts, permissions) | Real local: `remote_editor.rs` | — |
| Tunnels through real OpenSSH | Real local: 256 KiB byte-exact over direct-tcpip, refused target isolated to its channel, remote forward round trip and listener release after cancel. The December native pass carried real traffic in all three modes. | Repeat normal Quit with each forward mode active in the final package. |
| Remote-forward approval/revocation edge cases | In-process russh server: `forwarding.rs` (protocol-level, not OpenSSH) | — |
| Jump hosts (IPv4/IPv6, rekey) | Real local | — |
| X11 forwarding | Real local to a loopback display fixture. Tests check the message when a loopback display has no listener and when a Unix socket is missing. Chromium with a test backend checked the three platform hints and terminal message. | Xvfb test skipped when absent. An installed desktop X server has not been tested in the native Mac app. |
| X11 server detection and access | Native: key check (`x11.rs`), a real OpenSSH server to a display fixture and to Xvfb (`local_sshd.rs`). Linux app with two Xvfb servers: found by name, `xclock` shown, limited and full access, an X server that wants a key, a program without the key refused. | XQuartz, Xorg, XWayland, WSLg and VcXsrv themselves |
| Remote command, root shell, sign-in steps | Native: exec with and without a shell after it on real OpenSSH (`local_sshd.rs`), step order, timeouts and secrets (`sign_in.rs`), the review text (`sign-in.test.mjs`). Linux app: command only, then shell, `su -`, steps with a vault secret, a missing secret, stop after 30 seconds. | Steps on a real router or serial console. macOS and Windows apps |
| Saved logins and password managers | Unit: references, lists, sessions reached by a change. Linux app: new login, refused password replaced, new user name in two sessions, delete warning, real `keepassxc-cli` 2.7.6, a program that answers like `op`. | A real 1Password account. KeePassXC key files. macOS and Windows apps |
| Reconnect after sleep or without a network | Unit: missing network does not use up attempts, a returning network ends the wait. Linux app: a frozen server is replaced after 8 seconds, an ended tab comes back in place, a double click opens one tab. | Real sleep and a real Wi-Fi change |
| Connect an ended tab again | Unit, on the real terminal core: text kept, modes reset (`connect-again.test.mjs`). Not real end-to-end: the built interface in Chromium with a simulated native side, for SSH, Telnet, serial and local tabs, a separate window and a split, 2026-12-30. | The desktop app with real servers and a real serial device |
| Password field hints | Linux app: Caps Lock on and off. The Windows code compiles. | Layout name on macOS and Windows. GTK does not give one |
| Telnet | Native Linux: connect, save and type from the interface on 2026-12-23. Loopback TCP fixture server inside the tests (negotiation, NAWS resize, plaintext round trip, reconnect after peer disconnect) | macOS ships no `telnetd`; the server side is a test fixture, not a real Telnet daemon |
| Output highlighting | Unit: word sets, own rules, wrong rules, costly patterns (`highlight.rs`, `terminal-highlight.test.mjs`). Native Linux: settings page, own rules, program colors kept, wrapped and wide text, full-screen programs, scrolling back, one session, detached window, 200,000 lines in 1.5 s with and without colors. Native macOS: the built-in words in a local shell. 2026-12-23. | Windows not tried |
| Command history | Unit, on the real terminal core: hidden input, questions, completion, recall, late echo, long lines, changing prompts, pagers, pastes, off (`command-history.test.mjs`). Native Linux: bash 5.2, zsh 5.9, fish 3.7, sudo, `read -s`, less, vi, SSH, a detached window, keyboard and mouse. Native macOS: the list of a local zsh. 2026-12-23. | PowerShell and cmd not tried |
| Fonts and color schemes | Unit: contrast of every built-in scheme, imports and damaged files, renamed and deleted schemes (`color-schemes.test.mjs`); fixed-width check, folder limits, scheme validation, reset and import in Rust. Native Linux: installed and folder fonts, a missing file, own scheme from the keyboard, per session, a detached window, restart, 700 px, older data files. The contrast of all visible text was measured in both high-contrast themes. Native macOS: installed and folder fonts, a dark terminal in a light window, both high-contrast themes, import with the system dialog, a detached window. 2026-12-23. | Windows not tried |
| Copies from programs (OSC 52) | Unit: off, never read, size, time since typing, floods (`terminal-clipboard.test.mjs`). Native Linux: the real clipboard with a local shell, tmux 3.4, SSH and a detached window; refused when off, late or longer than 1 MB. Native macOS: the real clipboard with a local shell. 2026-12-23. | Windows not tried |
| Prompt marks | Unit: jumps, repeated prompts, failed commands, last output after clearing and in a full scrollback (`terminal-marks.test.mjs`). Native Linux: the documented lines for bash 5.2, zsh 5.9 and fish 3.7, locally, over SSH and in a detached window. Native macOS: the mark of a failed command in zsh. 2026-12-23. | Windows and fish 4 not tried |
| Links in terminals | Unit: refused addresses in the interface and in Rust, text that names another host, wrapped links (`remote-editor-security.test.mjs`, `external.rs`). Native Linux: real address on hover, click and Ctrl+click, another host, refused kinds, wrapped and bottom lines, SSH and a detached window, with a recorder in place of the browser. 2026-12-23. | Windows not tried |
| ZMODEM (`sz`, `rz`) | Unit: the greeting wherever the output is cut, other output unchanged, names, taken names, cancels from both sides, file contents that must not act as keys (`zmodem_test.rs`, `terminal_transfer_test.rs`, `terminal-transfer.test.mjs`). Native Linux with the real `sz` and `rz`: files with every byte value in both directions over SSH, an SSH link with 240 ms of delay, a real `telnetd` and a pair of pseudo-terminals as a serial line (30 times in a row); refused, cancelled, skipped, taken names, `sz -8`, a killed `rz`, a tab closed during a transfer. 2026-12-23. | No physical serial device. Windows and macOS not tried |
| Outgoing proxies | Unit: SOCKS5 and HTTP bytes, refusals, bounded answers, names that look like options, a real program without a shell (`proxy_test.rs`), OpenSSH commands (`mobarust-store`), the form (`ssh-options.test.mjs`). Native Linux with OpenSSH: microsocks with and without login, tinyproxy with login, `nc` as a program, wrong password, wrong port, proxy before a jump host, import with the first question. 2026-12-23. | `cloudflared` and `aws ssm` not tried. macOS and Windows not tried |
| Tunnels of a session and saved tunnels | Unit: rules and import (`forwards.rs`, `forwards.test.mjs`). Native Linux against OpenSSH, 2026-12-24: local and SOCKS forwards of a tab, again after a lost line, a port in use named before the sign-in, a saved tunnel with a key and with a typed password, a wrong password, cancel, stop, reconnect, start with the app. | Remote forward of a saved tunnel only by its unit tests; macOS and Windows not tried |
| Command on several servers | Unit: order, stop after a problem, groups, differences, export (`run-on-hosts.test.mjs`). Native Linux, three servers, 2026-12-24: one first, then the rest, equal and different output, exit code, time limit, stop, Production asks. | macOS and Windows not tried |
| Network tools | Unit: magic packet on loopback, subnets (`wake.rs`, `subnet.test.mjs`). Native Linux, 2026-12-24: A, AAAA, MX, TXT, PTR, an unknown name and a silent server against a small DNS server; a certificate that signed itself, compared with `openssl`; a port without TLS; a packet to loopback. | No real computer was woken up |
| AI tools | Unit: protocol of both kinds, permissions, hidden characters, secrets, history, socket (`agents/`). Native Linux with a script as the tool, 2026-12-24: accept, allow, approve, refuse, withdraw, stop, a command longer than one call, Production, a changed session, off again. | Claude Code and OpenCode themselves not connected; Windows pipe only compiled |
| Agent forwarding | Native: a pretend server and a pretend agent; refused without the option, bound to the server and marked as forwarded, an agent without the extension, an agent that is gone (`agent_forwarding.rs`). Linux app: off by default, `ssh-add -l` and a second `ssh` with a real OpenSSH server and agent, note in the status bar, dark, light and narrow. macOS and Windows not tried in the app. |
| SSH certificates | Native: Ed25519, ECDSA and RSA keys signed by a disposable authority sign in to a real OpenSSH server that knows only the authority; expired, for another key (`local_sshd.rs`). The text of the form (`ssh-keys.test.mjs`). Native Linux: the note in both forms and a connection. 2026-12-23. | macOS and Windows not tried in the app |
| Old algorithms and compression | Native: real OpenSSH servers with one old algorithm each are refused with the name of the switch and work with it; RSA host keys with SHA-2 need no switch; a changed key still stops; compressed text needs less than half the bytes (`local_sshd.rs`, `algorithms.rs`). Linux app: the four messages, the switches, the notes in the tab and the status bar. | Real old devices. macOS and Windows apps |
| SSH key files | Unit: every new kind opened by `ssh-keygen` with its passphrase, same fingerprints, file modes, no replacement, refused names and comments, PEM, encrypted, lone and mismatched public keys (`key_files_test.rs`); the script that adds a key, in its own home folder (`local_sshd.rs`). Native Linux: the whole window with a real OpenSSH server and agent, dark, light and narrow. 2026-12-23. | macOS and Windows not tried in the app |
| Known hosts | Unit: plain, hashed and `[host]:port` names, fingerprints like `ssh-keygen`, comments and unreadable bytes kept, file mode, a file that changed (`known_hosts.rs`). Native Linux: 400 entries, a name hashed by `ssh-keygen -H`, remove and cancel, dark, light and narrow. 2026-12-23. | macOS and Windows not tried in the app |
| Local shells | Unit: the folders of the Windows installers with made-up files, relative `PATH` entries, a default shell that is missing (`local_shells.rs`). Native Linux: bash, zsh, fish and a stand-in for Nushell found, started from the palette and as the default, also for a saved session. 2026-12-23. | Git Bash, MSYS2, Cygwin and PowerShell 7 were not run. Windows not tried |
| Scrolling | Unit: small touchpad steps, lines and pages (`terminal-wheel.test.mjs`). Native Linux: the bar stays visible, Shift+PageUp and Shift+PageDown, Ctrl+PageUp reaches programs, a selection dragged past the edge, the wheel while a program prints 2,000 lines per second. 2026-12-23. | Touchpads and macOS not tried |
| Terminal type | Unit: the `TERM` entry names the terminal (`mobarust-ssh`), the field reads and writes it (`remote-editor-security.test.mjs`). Native Linux with OpenSSH: the default, vt220, vt100 and a custom name, read back with `$TERM` on the server; saved, edited and removed again; a local shell and Telnet; dark, light and 700 px. 2026-12-23. | The app on macOS and Windows not tried |
| Mark for new output | Unit: one report for each stay in the background (`unseen-output.test.mjs`). Native Linux: local and SSH tabs, a stream of lines, split panes, an own window, tmux; tab widths before and after; no mark after a resize, a new font size or quick switching between tabs on a link with 80 and 250 ms delay; dark, light and 700 px. 2026-12-23. | The app on macOS and Windows not tried |
| Search in a terminal | Unit, on the real terminal core: text, expressions and wrong expressions, wide characters, wrapped lines, new output, lines that drop out during a search, a program with its own screen, clearing (`terminal-search.test.mjs`); each match once, a costly expression and the limit in Rust (`highlight.rs`). Native Linux: real keys in a local shell, in vi, in another tab and in a detached window over SSH; output while the bar is open, a costly expression, 100,000 lines; dark, light and 700 px. 2026-12-23. | The app on macOS and Windows not tried |
| Copy and paste options | Unit: buttons, selection, programs that use the mouse, the menu key, Ctrl+C and Ctrl+V, macOS and other systems (`terminal-copy-paste.test.mjs`). Native Linux: real mouse, keys and both selections in a local shell, over SSH and in a detached window; the system menu on 98 text fields, with Paste used in three of them. macOS: the clipboard read alone, not in the app. 2026-12-23. | The app on macOS and Windows not tried |
| Paste check | Unit: hidden characters, emoji and other scripts left alone, line breaks, text that tries to end its own paste (`paste-review.test.mjs`). Native Linux: real clipboard and keys into a local shell, SSH, two terminals at once and a detached window; edited, cancelled, 2,000 lines, check turned off; dark, light and 700 px. 2026-12-23. | Windows not tried |
| Following output | Native Linux: `clear` and then 60,000 lines, 12 times. The view stayed at the end every time; before the fix it stuck at the top 11 times. 2026-12-23. | Windows not tried |
| Session logs | Unit: names, formats, append, parts, size limit, write failure. Native: text, HTML and raw logs of local and SSH terminals. Native Linux: hidden input stays out, reconnect, detached window, unwritable folder, 700,000 lines in 1.2 s with a log and 0.7 s without. All on 2026-12-23. | Windows not tried |
| Serial | Real local PTY pair: `local_pty.rs`; line endings, busy and missing ports (`lib.rs`), local echo (`serial.rs`), presets (`serial.test.mjs`). Native Linux with a pair of pseudo terminals, 2026-12-24: preset, what the device receives, local echo, BREAK from the menu, a busy port, a missing one, one without rights, unplugged and connected again. | No hardware. A pseudo terminal does not show a BREAK, so its signal on the wire was not seen. Windows not tried |
| Mosh | Unit: the words for the server shell and its answer (`mosh.rs`). Native Linux with Mosh 1.4, 2026-12-24: a terminal, the port range, no key on the command line or in a file, the end of the shell, Mosh missing on either side. | A real change of network and macOS not tried |
| Web pages of devices | Unit: addresses, hosts, certificate rules, download names (`web_page`, `web.rs`, `web-session.test.mjs`). Native Linux with WebKitGTK 2.52, 2026-12-24: unknown, trusted and changed certificate, no way to a command or a local file, links, redirects, new windows, downloads, `F6`, menus and dialogs over the page, split, light and narrow windows, a page only an SSH server can reach. Windows and macOS: compiled. | macOS and Windows on screen, real devices, client certificates |
| VNC | `tools/vnc-helper`: 28 unit + 17 tests against a loopback server written for them. Native Linux with TigerVNC 1.13, 2026-12-24: password, wrong password, certificate review and trust, name and password, a server without encryption, one that encrypts without a certificate (refused), through SSH, new size, typing. | macOS Screen Sharing, Windows servers and the macOS and Windows apps not tried |
| RDP | `tools/rdp-helper`: 34 unit + 2 process tests, 3 against a loopback IronRDP server. Native Linux with xrdp 0.9.24 and a FreeRDP server with Network Level Authentication, 2026-12-24: certificate review and trust, wrong password, saved password, 14 lines of fast typing, new size, cursor, text and files over the clipboard, view only, full screen, light and narrow windows. | No Windows server, RD Gateway, licensing server or GNOME Remote Desktop. macOS and Windows apps, and the hand-over to the app of the system, not tried |
| MobaXterm import | Unit / fixture: Windows-1252 + CRLF export, UTF-16LE/BE with BOM, lowercase sections, nested folders, custom icons, `;  logout` prefix, `<default>` login, escaped login command and comment, SSH gateway, `C:` / `.ppk` key paths, SFTP, VNC/RDP reported, secrets never read. Real local OpenSSH: an imported Windows export connects through its gateway with its mapped key and runs its login command (`windows_mobaxterm_export_connects_through_its_gateway_to_local_sshd`) | No file produced by MobaXterm itself available; fixtures follow the community format study, so field meanings are not vendor-confirmed. Native import clicked through on 2026-11-19: native file picker, Windows-1252 preview (accents, €, gateway, skipped RDP/VNC and Passwords), import into nested folders, kept after relaunch ([screenshot](evidence/native-macos/import-preview.webp)) |
| Open selected sessions in a group | Browser preview with sample sessions: picker ticks 4 of 6, only those 4 attempted (they fail with "requires the desktop runtime" in preview) | Native picker driven: untick one of three, Open 2 ([picker](evidence/native-macos/group-picker.webp), [run](evidence/native-macos/group-run.webp)) |
| Restore tabs on next launch | Browser preview: on → 4 tabs restored after reload with no duplicate shell; off → 1 tab | Native relaunch kept imported sessions; tab restore itself not re-checked natively |
| Pinned groups | Browser preview with 300 sessions: pin, survive reload, counts, picker and Open all from the strip, unpin. Unit-tested parser drops malformed storage | Native not driven |
| Contrast and minimum text size | Browser preview, scripted audit of every view and dialog in dark and light: no text under 4.5:1 or under 10.5px after token fixes | Native rendering not compared |
| `--open-group` parsing and resolution | Unit tests and the packaged Mac app against loopback OpenSSH. See the current-source checks below. | Native window status and retry still need a click-through. |
| Terminal-first layout, focus mode, tab menu | Browser preview at 1440×900 and 1100×680 | Native screenshots blocked (no Screen Recording permission for the shell) |
| Application shortcut modifiers | Unit checks distinguish Command on macOS, Control on Windows/Linux and explicit Control chords. Chromium selected each platform and observed the matching Quick Connect gesture. Mac-mode xterm sent the expected Control-K, W, F and N bytes to the test backend. | Native WebView and Windows/Linux shell shortcuts remain unverified in this pass. |
| Workspace dialog focus and layout | Chromium with a test backend inspected seven workspace views and 12 dialogs in dark and light at 1100×680 and 1440×900, with no horizontal overflow in those captures. Forward and reverse Tab stayed in the open dialog. Escape returned focus, including returning to the remote draft after cancelling discard. | Native WebView focus and window chrome still need a click-through. |
| Desktop managers (PTY, SSH manager, backpressure, shutdown) | 124 tests passed in each protocol run at `8e67018`. | — |
| Native macOS app (release build) | Native: DMG `hdiutil verify` VALID, arm64 ad hoc bundle; window in 370 ms warm / 1.49 s first launch; idle CPU 0.1–0.2 %; 105 MB RSS main plus WebKit helpers; SIGTERM exit about 100 ms with no helpers left (`benchmarks/2026-11-19-native-macos.md`) | Screenshots and clicks in the native window are blocked: no Screen Recording or input-automation access in this session |
| Linux / Windows | At `f805d65`, macOS type-checked the Windows x64 GNU workspace and test targets with the cross-built VNC helper, and the Linux x64 musl core, store, SSH, Telnet, serial and network crates and their test targets. The SSH fixture change at `6b15180` also type-checked for all Linux x64 musl SSH targets. Chromium checked the shell labels for each platform. | Linux Tauri, both native GUIs, shell runtimes and installers still need checks. Quality and Release remain disabled. |

## Persistent macOS lab (2026-12-07)

Real local, Apple Silicon macOS with OpenSSH 10.3p1. The
`node --test tools/dev-lab.test.mjs` smoke test started four distinct
OpenSSH listeners and an HTTP listener on loopback. It connected directly
and through the jump host, checked the disposable shell working directory,
the 200 bookmark records and the large-file fixtures, and moved HTTP traffic
through an SSH forward. A live session stopped echoing during freeze and
resumed on command. Kill closed it, restart restored it, and replacing the
host key caused strict verification to refuse it. A forced port collision
rolled back the partial start without stopping the port owner. Stop removed
the fixture directory and released the recorded listener PIDs and ports.

The CLI also authenticated with the generated Ed25519, ECDSA and RSA keys.
MobaRust's own RSA authentication is covered by
`rsa_keys_authenticate_in_openssh_and_pem_files` against real sshd. Native import and A–I acceptance are tracked
separately in the replacement work log.

## Replacement acceptance on macOS (2026-12-07)

Native, fresh isolated debug app built from the current source with the checked-in
ICNS. `cargo xtask package-check` verified the bundle, VNC helper, checksum and
CLI startup. The generated icon matched the bundle resource byte for byte.
The live app PID had a disposable HOME and an empty SSH-agent socket.
The rebuilt guarded copy refused a direct launch with a mismatched HOME and
a separate launch with a nonempty agent socket. Neither attempt wrote any
portable state. The same copied executable opened a native window through
its launcher with the expected disposable environment.

| Scenario | Observed | Gaps |
|---|---|---|
| A. First ten minutes | Native picker imported 200 bookmarks. The saved file held 20 leaf folders. A single imported profile originally gave no trust action. Group review verified and pinned the generated key, then a live SSH shell printed a native test marker within 109 seconds of launch. Automated tests cover first target-key review and preserving saved trust when a profile changes. | The native pass used group review. Repeat the direct first-connection flow using the new prompt. |
| B. The terminal | Vim opened the known UTF-8 fixture in a real SSH PTY and rendered accented text. Adding a local split kept Vim visible. The split stayed at 50% after attempted mouse drags. | Native split dragging and the rest of the terminal suite need a recheck. |
| C. A working day | Opened ten real SSH connections. The group banner reported 10/10 and a selected shell accepted input. A button labelled “Open all 1” originally attempted all ten. The frontend test covers the corrected set of matching SSH sessions. The packaged app's command-line opener established eight sessions in 4.8 s with two recorded failures. All eight reconnected on new sockets after a freeze and after daemon restart with two-second keepalives. | Recheck the filtered action and failure labels in the window. Idle, real network changes and sleep remain open. |
| D. Files | The native SFTP browser displayed the generated 2,000-entry directory, accented and emoji filenames. Small file upload and download, an upload containing a nested Unicode filename and a 500,000,000-byte download all matched SHA-256. Cancelling a large remote overwrite at 47% preserved the original SHA-256 and removed the partial file. | Folder download, completed large upload and overwrite, interrupted transfer and Finder drag still need this native pass. |
| E. Remote editing | A native one-character edit originally changed both CRLFs to LF. After the fix, repeating it left the server bytes identical except for the inserted character, including both CRLFs, UTF-8 and mode 0640. A concurrent server write was refused and its bytes stayed intact. Killing the server kept the draft visible and a disconnected save explained why it refused. | Windows-1252/Latin-1, Dock Quit and normal Quit with the editor open still need native interaction. |
| F. Tunnels | Native local, remote and SOCKS5 forwards each carried an exact HTTP response and showed a connection and byte count. A duplicate bind reported “Address already in use.” Killing the server released all three ports. After restart, a new local forward opened, and native menu Quit released it and the app PID. | Repeat against the final source and verify the other tunnel modes during normal Quit. |
| G. Security refusals | The command-line group opener did not establish a connection to a loopback daemon after its key changed from the saved pin. The isolated audit recorded both fixture failures. Wire tests distinguish final-target and bastion rejections and require verification before authentication. | Observe the changed-key message in the window and exercise native password and passphrase prompts, Escape and concurrent requests. |
| H. Leaving | Native menu Quit released an active app PID and its local SSH forward. A separate command-line run stopped the packaged app with `SIGKILL` while a session-store temporary file existed. The committed file retained all 200 generated profiles. Relaunch opened a saved loopback profile, and the recorded child PIDs exited. | Quit during a transfer and a full repeat against the final source remain open. |
| I. Endurance | The isolated Mac app at `d09dbb4` opened ten loopback OpenSSH sessions in 4.3 seconds. Each produced 3,720 rounds at 40 lines per second. All ten sockets and shells remained for a further 20 minutes idle. App RSS peaked at 127.3 MiB on startup, with 84.3 MiB median idle and 81.1 MiB at the end. Mean app CPU during idle was 0.22% of one core. Teardown stopped the app, its children and the lab. | Process, socket and fixture measurements. Native input latency during output still needs testing. |

Store recovery evidence for H: the packaged app opened a local shell with a
truncated catalog and again with a newer catalog whose record format differed.
Both original files stayed byte-for-byte unchanged. Stopping each of those
test launches ended its recorded shell. Rust tests verified restoring from a
validated export, the original's exact bytes in a private backup, and refusal
to replace a newer or externally repaired file. The sidebar recovery controls
still need a native click-through.

Concurrent store evidence for H: two isolated app processes authenticated to
separate loopback hosts using the same catalog, and one recency update was
missing at the end. A two-handle store reproduction lost a complete profile
after both imports reported success. After the fix the stale import failed,
the original bytes stayed intact, and reopening before importing left both
profiles present. The store unit suite also checked lock contention and release.
Two native app processes started local shells while an independent process
held the catalog lock. The initial file stayed byte-for-byte identical. The
next launch after releasing the lock saved the default local profile.

A desktop stress repeat found a catalog busy error after a completed
write. Keeping a duplicate of the lock descriptor open reproduced the
failure on macOS. The store now unlocks explicitly when the transaction
ends. The regression verifies that a competing writer remains blocked
during the transaction and can take the lock before the duplicate closes.

Separate profile editor evidence for H: the old save path overwrote a newer
host key and last-used timestamp and restored a profile after deletion. The
store regression checked that saving with a newer last-used timestamp retains
that value. It also checked that a newer key and a deletion survive refused
saves in the reopened catalog. Chromium with a test backend displayed the
refusal in the editor and retained the draft name, notes and color. The saved
profile kept its original color.

Additional evidence for E and H: the Rust shutdown gate refused normal exit
with an open editor and refused opening an editor once exit had begun.
Chromium with a test backend kept the unsaved draft and displayed the quit
notice. A failed save and cancelling the discard confirmation kept the exact
draft. Confirming discard closed the editor and allowed the next quit request.

A native probe using the locked Tauri and Tao versions called AppKit's
`terminate:` method in its own process. Before the fix, AppKit exited directly
while the probe represented an open editor. With MobaRust's delegate hook,
the first request returned to the running app and a second request exited
once the editor was released. An immediate quit also exited when the editor
was already closed. The probe used the desktop's editor gate and observed
its close-editor notice. It also checked that a second request while cleanup
was pending could only exit after the guard was released. The macOS Dock and
menu still need a native click-through with an open draft and during an
active transfer.
[Tauri termination issue](https://github.com/tauri-apps/tauri/issues/9198)

A disconnected remote draft can be saved as a new UTF-8 file. Chromium
simulated the disconnect, then tested cancellation, a refused destination and
a successful local save with a delayed test backend. The bytes sent for the
copy kept the edited Unicode and mixed line endings. The draft stayed in the
editor and keyboard focus returned after the operation. Rust verified exact
bytes and refusal to replace an existing file. The native file picker still
needs a click-through.

Additional native process evidence for C: the command-line group opener
authenticated to two OpenSSH daemons before both were frozen. With the old
policy the unset profile's socket was still open at 68 seconds. With the
15-second default it retired in 59.61 seconds and authenticated on a new socket
after resume. The explicit-zero profile kept its socket throughout. Window
status and scrollback still need a native click-through.

Additional automated evidence for D and G: an invalid numeric IPv6 address
produced a host-resolution error. An OpenSSH test exercised a refused loopback
port, and the SFTP protocol fixture exercised permission refusals. An injected
local disk-full error reported the next step without exposing the private path.
The message display still needs a native click-through.

Additional fixture evidence for A: an invalid second SSH gateway, an SSH proxy
and an SFTP proxy each produced a skip reason in the import preview. The valid
direct bookmark remained importable. The existing SSH integration test opened
a valid imported gateway chain against local OpenSSH.

A mixed fixture saved and reopened a direct Telnet profile and a Windows
serial profile. Its unknown Telnet options and coded serial layout produced
skip reasons. Chromium verified the mixed preview and its saved decisions with
a test backend. The serial import has no physical-device evidence.
Chromium also searched a saved Telnet profile by a partial name, opened it
from its folder and passed its stored host, port, terminal type, encoding and
dimensions to the test backend. The sidebar previously omitted this profile.
Chromium also duplicated a saved SSH profile through its editor. The test
backend received a new ID with the original metadata and an empty last-used
timestamp. Cancelling the first attempt sent no save. The original form's
unsaved text stayed in place after creating the copy.
The bulk editor filtered a 200-profile catalog by parent folder and partial
name in Chromium. A mixed selection moved three profiles and changed SSH
settings on two. A simulated write refusal kept the form and catalog intact.
Rust verified that a missing selected ID and an invalid key abort the whole
batch. Reopening a valid batch retained IDs, recency, trust and other fields,
and moving a profile to Unfiled removed only its folder assignment.

With 200 saved profiles, Chromium also found three names by partial search
and delivered nine Ctrl+C keystrokes to a test backend while another xterm
pane received 200,000 synthetic lines. From the keydown event to the test
IPC handler the largest measured interval was 0.5 ms. Native interruption and
latency still need checking. A repeat at `5addd94` delivered all nine
keystrokes and measured a maximum of 1.2 ms to the test handler.

The xterm export test kept logical line breaks and Unicode when capturing the
active buffer. In Chromium, the tab menu exported a background SSH pane and
the command palette exported the active pane. The Rust writer saved exact
UTF-8 bytes with private Unix permissions and preserved an existing file
when the same name was used again. The native file picker still needs testing.

Chromium also clicked a terminal HTTP link from injected SSH output. Escape
dismissed the prompt before an opener was called. Approving the next click
passed the URL without its trailing period to the test opener.

Chromium changed terminal font and palette independently of the workspace
theme at 1100×680 and 1440×900. The mounted xterm kept its content through the
change. Reload restored both selections, and Follow workspace theme restored
the default palette. The options live in this device's UI preferences.
Chromium also changed the color of an open SSH profile and a saved Telnet
profile. The sidebar, existing SSH tab and new Telnet tab showed the chosen
accents. Reload kept the colors, and resetting the SSH color restored its
folder accent.
With a simulated clipboard provider, Chromium verified opt-in right-click
paste to a single pane and confirmed multiline paste to two selected panes.
Stopping and restarting the same broadcast during the clipboard read
cancelled the old paste. Cancelling confirmation and refusing clipboard
access also produced zero writes. Native clipboard permission and input
remain open.

Additional evidence for B: a mouse drag starting four pixels beside the
one-pixel split divider left the ratio at 50% in Chromium. With the wider
hit area, both directions reached 65% from the same offset and both arrow
keys resized their panes. Native split dragging remains open.

On macOS a controlling PTY discarded the one-shot Fish marker when its
child exited before the reader ran. The Unix shell test now reads the
selected shell's readiness marker, sends input and acknowledges the
reply before the fixture exits. Forty full desktop test runs passed with
fresh disposable homes, including the Bash, Zsh and Fish checks.

Chromium with a test backend held one broadcast write per target, queued
another, then stopped with Escape and re-enabled the same targets. The old
app subsequently sent both queued writes. With the fix, releasing the backend
discarded those writes and delivered new input to both chosen targets. The
input queue test also exercises a new write after cancellation. Native
broadcast input remains open.
An xterm unit test distinguishes user input from emulator data. Broadcast
input and macro recording use that signal.

Chromium with a test backend also checked the broadcast grid with two and ten
terminals in both themes at 1100×680 and 1440×900. Typed input went to the two
selected terminal IDs, and Escape returned to the original 55% split and
restored the SFTP dock. Existing xterm elements stayed mounted. A selected
terminal's reported disconnect stopped the broadcast and required a fresh
selection or reconnection before enabling it again.

The direct desktop fixture mapped RDP username, domain, resolution and color
depth and a direct VNC endpoint. RDP gateway and restricted credential modes
and VNC TLS and view-only settings produced skip reasons. Imported profiles
carried no credentials. Clipboard sharing and non-loopback plaintext VNC
require explicit user choices. Chromium verified both experimental labels.

Additional evidence for G: PuTTYgen 0.85 exported fresh Ed25519 and ECDSA
keys as PPK v2 and v3, with and without passphrases. The decoder recovered
the original key data in every case and refused wrong or missing
passphrases for the encrypted files. The packaged Mac app authenticated
to local OpenSSH with the four clear files. Before the decoder change it
authenticated with the Ed25519 OpenSSH control and refused both clear PPK
files made from that same key. Native vault selection remains open.

The tunnel shutdown checks follow each original local, SOCKS5 and remote
listener through cleanup. Rebinding the same ephemeral address can fail
after a worker releases its listener. A controlled macOS check reproduced
that with a descriptor inherited between fork and exec. The test still
requires the joined workers to close active connections and report their
final byte totals.

OpenSSH still exercises a server-allocated remote port end to end and
refuses an explicit port held by the test. The encrypted forwarding
fixture passes its reserved listener to the peer for the explicit-port
success case, then observes the peer release that original listener.

Additional evidence for D: the packaged app opened SFTP and listed the initial
directory over the same authenticated loopback SSH transport as the shell.
Chromium with a test backend verified the layout in both themes at 1100×680
and 1440×900, width and visibility persistence, keyboard resizing, and drop
routing at 2× scale. A drop in the panel opened upload review. Finder drag
remains open.

## Package and protocol checks at 3c6f54f (2026-12-08)

The source stayed at `3c6f54f` for three consecutive passes of
`cargo xtask check` followed by `./tools/local-protocol-lab.sh`.
Each protocol run passed 123 desktop manager tests and reported no fixture
`sshd` left behind. The routed transfer verified at least 21 key exchanges per
hop on each pass. Separately, `cargo xtask package-check` verified the unsigned
Apple Silicon app, its VNC helper and its checksum manifest.

| Scenario and evidence | Observed |
| --- | --- |
| B. Real local SSH PTY | Vim displayed UTF-8 and saw the SSH terminal resize. Less returned to the shell after Q, top returned after Ctrl+C, and tmux opened a nested PTY and exited. The fixture tmux server and socket stopped. |
| B. Packaged Mac terminal and real local OpenSSH | Two xterm panes answered their own cursor-position queries. One fixture shell sent 200,000 lines before receiving its final reply. The other received all nine replies during that output, with a maximum emulator round trip of 7.48 ms over loopback. Native keyboard latency still needs checking. |
| C. Native process and real local OpenSSH | The packaged app opened eight shells in 2.49 seconds and reported the two expected failures. One profile had a wrong host pin, and one loopback endpoint closed before the handshake. A fresh launch opened ten shells in 2.91 seconds. |
| C. Native process idle | All 91 samples over 30 minutes had ten established sockets. The strict OpenSSH fixture timed out three of the original sockets about 15 minutes in, and the app opened three replacements between samples. See the App Nap comparison below. |
| C. Native process recovery | A frozen OpenSSH transport retired after 60.21 seconds with default keepalives. Resuming the daemon reopened its shell. A second fault stopped the daemon entirely. The shell reopened 10.88 seconds after restart and the other session kept its original socket throughout. The isolated process and lab stopped. |
| D. Real local SFTP | A 500,000,000-byte upload left the original file in place until the completed upload was promoted. After download, the source, committed remote file and local copy all matched SHA-256. The disposable files were removed. |
| G. Native process authentication | The packaged app opened four shells using clear Ed25519 and ECDSA keys from PuTTYgen in PPK v2 and v3. The four generated fixtures were removed after the process stopped. |

The native runs used the packaged app's isolated command-line group entry
point. Native window interaction for the final A–I repeat remains open because
the computer-control tool returned `cgWindowNotFound`. Finder drag, clipboard
and authentication dialogs still need native interaction. Physical sleep,
network changes and reboot remain open alongside Windows and Linux runtime tests.

## Native endurance and App Nap on macOS (2026-12-08)

The earlier native package at `b370636` opened ten loopback OpenSSH sessions
in 4.5 seconds. Each produced 7,200 rounds at 40 lines per second. It held all
ten SSH sessions for another 20 minutes idle and recorded ten successful
connections in total. Main process RSS peaked at 128.3 MiB and had a 66.2 MiB
idle median. Mean idle CPU was 0.26% of one core. The app, its children and
the lab stopped.

The `3c6f54f` package repeated the two hours of generated output on ten
ordinary OpenSSH sessions and held them for another 20 minutes idle. The
audit counted exactly ten successful connections. Main process RSS peaked at
127.7 MiB and ended at 72.2 MiB, with a 75.8 MiB idle median. Mean idle CPU
was 0.24% of one core. The process, its children and all five lab listeners
stopped.

On `3c6f54f`, the timeout recurred with two strict native sessions in a
comparison that sampled individual sockets once a second. The stock
OpenSSH client on the same strict daemon and the app's ordinary session kept
their sockets. A direct MobaRust SSH transport stayed responsive on that
strict daemon after 25 minutes idle. macOS reported the native app as
suppressed while the stock client remained unsuppressed.

The patched app declares a macOS process activity while an SSH session is
open. The activity allows system idle sleep. In the 30-minute comparison,
the original app entered system suppression after 28 seconds and reopened
its two strict connections after a timeout. The patched app kept all three
original sockets. Closing the two strict shells left the ordinary shell and
its activity in place. Closing the last shell restored the app's eligibility
for suppression. The Rust test checks the sleep options and ends a real
activity on a different worker thread.
[Apple's App Nap guidance](https://developer.apple.com/library/archive/documentation/Performance/Conceptual/power_efficiency_guidelines_osx/PrioritizeWorkAtTheAppLevel.html)

In the packaged `d829c3e` repeat, a frozen transport retired after 59.85
seconds. Its shell reopened 1.16 seconds after a daemon restart and the
control socket stayed open. The same package authenticated with Ed25519
and ECDSA keys in PPK v2 and v3. While one shell emitted 200,000 lines,
the other received nine xterm cursor position replies with a 4.29 ms
maximum loopback round trip.

The `d829c3e` package also kept ten strict OpenSSH sessions connected through
7,200 rounds per shell at 40 lines per second and another 20 minutes idle.
It opened the group in 4.95 seconds. macOS reported the process as
unsuppressed at every sample with active SSH sessions. The audit counted ten
successful connections in total. Main process RSS peaked at 121.4 MiB, had a
77.4 MiB idle median and ended at 77.4 MiB. Mean idle CPU was 1.42% of one
core. The app, its children and the lab stopped.

## Package and protocol checks at 8e67018 (2026-12-08)

At `8e67018`, both `cargo xtask check` and `./tools/local-protocol-lab.sh`
passed three times in a row on the same source. Each run passed 124 desktop
manager tests and reported no fixture `sshd` left behind. The package check
verified the unsigned Apple Silicon app, the packaged VNC helper and its
checksum manifest.

The same package opened eight native SSH shells in 3.95 seconds alongside
the expected wrong-host-pin and dropped-handshake failures. A fresh launch
opened ten sessions against the strict loopback OpenSSH fixture in 2.50
seconds and kept the ten original sockets for 30 minutes at idle. macOS
reported the process as unsuppressed at every sample. The audit recorded
exactly ten successful connections, and the main process ended at 95.0 MiB
RSS. The preceding `b383659` package also kept ten original strict OpenSSH
sockets for 30 minutes and ended at 87.7 MiB RSS. Each isolated app and its
lab stopped. The full native window interactions and physical sleep, Wi-Fi
change and reboot checks remain open.

Real local SFTP at `8e67018` exercised two overwrites of an existing file.
The server received 250,019,840 bytes before each fault. Cancelling removed
the part. Killing the owned daemon stopped the upload and reported that its
part could not be removed. Both attempts preserved the original bytes and
mode 0640. After restart with the same host key, a fresh connection removed
the remaining part, completed the overwrite and downloaded the new file.
All 500,000,000 bytes matched SHA-256 at the source, committed destination
and downloaded copy. All five lab listeners stopped. This was an SSH library
check. The corresponding transfer controls still need native interaction.

## Package and protocol checks at 6b15180 (2026-12-08)

At `f805d65`, the desktop download and real OpenSSH upload tests verified
that the cleanup messages identify `.mobarust-` within temporary filenames.
The 500,000,000-byte interrupted overwrite and download check also passed
again on that source. It verified that the remote message guides the user to
reconnect and include hidden files during cleanup.

The packaged `f805d65` app opened eight loopback shells in 2.68 seconds while
reporting the two expected failures. A new launch kept ten original strict
OpenSSH sockets for 30 minutes idle and ended at 91.9 MiB RSS. A separate
run retired a frozen transport after 60.16 seconds, then reopened the shell
1.65 seconds after an owned daemon restart. Its control socket stayed open.
While one native xterm pane received 200,000 lines, another returned nine
cursor-position replies with a maximum loopback round trip of 31.34 ms. This
measured the emulator path. Native keyboard latency remains open.

The third complete check at `f805d65` stopped because an OpenSSH fixture
exited before binding. A separate test reproduced the gap where a second
listener could claim the selected port during configuration. After the
fixture kept the reservation through configuration in `6b15180`, both
`cargo xtask check` and `./tools/local-protocol-lab.sh` passed three consecutive
times on that source. Each protocol pass ran 124 desktop tests and finished
without fixture `sshd` processes. The routed transfer verified at least 21
key exchanges per hop on each pass. The OpenSSH integration suite then passed
eight more runs with a separate temporary home for each run.

`cargo xtask package-check` verified the rebuilt unsigned Apple Silicon app,
its VNC helper and its checksum manifest. It opened eight loopback shells in
4.35 seconds alongside the two expected failures. Another launch connected
all ten strict OpenSSH sessions in 5.03 seconds and kept their original sockets
for 30 minutes idle. The audit logged exactly ten successes. The main process
ended at 97.5 MiB RSS, the app and lab stopped, and all recorded lab ports
were clear. Native window interaction and physical sleep, Wi-Fi change and
reboot remain open.

## Package, protocols and native workflow checks at 75096df (2026-12-08)

`cargo xtask check` and `./tools/local-protocol-lab.sh` passed three times in
sequence from clean `75096df`. Each protocol pass ran 124 desktop tests and
reported no leftover OpenSSH fixture daemon. The routed transfer observed at
least 21 rekeys per hop on each full check. The unsigned Apple Silicon
package passed `cargo xtask package-check`. The native test copy matched the
packaged executable's SHA-256.

| Scenario and evidence | Observed |
| --- | --- |
| A. Native window and real local OpenSSH | From launch with an empty saved profile, the native file chooser imported 200 generated SSH bookmarks in 20 leaf folders. The direct SSH prompt displayed the ordinary fixture key's fingerprint. Approving the independently checked key opened the terminal, and a native keyboard command reached the server at 124.47 seconds from launch. |
| B. Native terminal with real local OpenSSH | Vim displayed UTF-8 while a mouse drag moved the horizontal pane split from 50% to 66%. Less displayed the chosen file. Native window dragging resized the app from 1227×767 to 1399×888 while Top was active. A command ran inside the attached tmux pane before the owned tmux server exited. While a local pane printed 200,000 lines in 15.97 seconds, the remote foreground job handled Ctrl-C 100 ms after the native test requested the key. Htop was unavailable on this Mac. |
| C and G. Native group, failures and retry | After the generated keys were approved, the group reported eight connections and two failures in 2.26 seconds. The failure rows distinguished a changed pinned host key and a refused local port. Restarting the refused endpoint and clicking Retry failed recovered that tab. All eight original socket identities stayed live, and the changed key remained refused. |
| D. Desktop transfer functions and real local OpenSSH | Recursive upload and download each transferred 2,510,024 bytes. The inventories included nested accents, Arabic, emoji, spaces and quotes, a zero-byte file and an empty directory. Each file matched SHA-256 at all three locations. Cancelling upload and download after 4 MiB preserved both existing destination files. A separate daemon interruption after 4 MiB of download also preserved the original and removed its partial file. After reconnect, the 8 MiB download matched SHA-256. |
| E. Native editing and real local OpenSSH | Native menu Quit showed a warning and kept the unsaved draft open. A native save preserved UTF-8, both CRLFs and the original mode. A conflicting server edit stayed intact. The disconnected draft was saved through the native picker with exact UTF-8 and CRLF bytes and mode 0600. A separate Windows-1252 edit preserved the original `e9` byte and both CRLFs. |

The system Dock inspection timed out. Finder drag, the remaining native
terminal and authentication checks and two complete native passes remain open.

## Fast native broadcast with ten saved sessions (2026-12-08)

In the `75096df` package, fast typing in the native ten-pane broadcast grid
filled the per-terminal write backlog. Seven SSH shells started the test
command. Other panes showed incomplete text and the app reported uncertain
delivery. The test stopped the seven owned workloads.

The frontend regression holds an IPC write and queues hundreds of individual
xterm input chunks. It failed before batching and passed with the fix. The
queue still applies its byte limit, respects each target's generation and
leaves paste and macro writes ordered separately. A broadcast with an input
failure pauses its keyboard and paste delivery until the operator stops it.

The rebuilt Apple Silicon app opened ten saved SSH profiles on real local
OpenSSH. The native broadcast picker selected all ten and excluded the local
shell. A 231-character command typed through the app and then submitted with
Return started a separate workload in every selected shell. The app showed
no input failure. Escape stopped broadcast while the ten SSH sockets stayed
open.

## Native files, tunnels and catalog recovery at 3a9bfc4 (2026-12-08)

The unsigned Apple Silicon package passed inspection. `cargo xtask check`
and `./tools/local-protocol-lab.sh` passed three times at `3a9bfc4`. Each
protocol pass ran 124 desktop tests and released its fixture daemons. The
routed transfer saw at least 21 rekeys per hop in each full check.

| Scenario and evidence | Observed |
| --- | --- |
| A. Fresh native profile and local OpenSSH | The native picker imported 200 generated SSH bookmarks in 20 leaf folders. The direct host-key prompt matched the independent fixture fingerprint. A command in the connected terminal reached the server 77.44 seconds after launch. |
| D. Native recursive SFTP with local OpenSSH | The upload and download each transferred 1,255,020 bytes. The local source, remote folder and downloaded folder had identical inventories and SHA-256 hashes, including accented, Arabic, emoji and quoted names, a zero-byte file and an empty directory. |
| D. Native 500 MB SFTP with local OpenSSH | A completed 500,000,000-byte download and a later explicit upload replacement matched SHA-256. Cancelling a download overwrite after 256,704,512 bytes kept the entire original download and removed the partial copy. Stopping the daemon during another overwrite after 250,478,592 bytes preserved the same original hash and removed its partial copy. The transfer row explained that SSH needed reconnecting. |
| F. Native loopback tunnels | Local, remote and SOCKS5 forwarding each carried the same HTTP response. A second local forward on the occupied port was refused while the existing three stayed live. Killing the disposable SSH daemon closed all three listeners. The app showed two stopped tunnels and explained the failed remote forward. Restarting and reconnecting let all three be recreated. |
| H. Native process after forced termination | An isolated packaged app was stopped while its 1,815,833-byte session-store temporary file existed and was then killed with `SIGKILL`. The committed catalog retained the 200 SSH profile IDs. A fresh launch from the same profile opened four observed loopback SSH sockets before the probe stopped it. The recorded child process exited. |

The console locked before the native Quit test with a transfer in flight.
The forced-termination check used the packaged app's command-line entry
point.

## Recursive SFTP download name collisions (2026-12-08)

A loopback encrypted SSH/SFTP fixture exercised the desktop transfer code on
the Mac's default case-insensitive filesystem. The previous code reported
success after replacing the first downloaded file when two names differed
only in case or Unicode normalization. The fixed code reported a destination
name collision and kept the first complete contents for both pairs. A second
case with two equivalent directory names stopped before writing either child
file. Two distinct names transferred all 53 bytes and an eligible existing
destination was still replaced on explicit overwrite.

The focused Rust test checks file and directory identities. The Windows
identity helper type-checked for x86-64 GNU. The collision fixture exercised
the transfer code directly. The full check, the loopback protocol lab and the
unsigned Apple Silicon package check passed. The protocol lab ran 125 desktop
tests and released its fixture daemons.

## Broadcast activation with unfinished input (2026-12-08)

Chromium drove the current workspace with simulated Tauri writes. The
previous UI let a new broadcast start while writes from a stopped one were
still in flight. A late refusal left just one of two selected terminals with
the new input. The fixed dialog stayed open with a message to wait and check
the selected terminal. At 1100×680 the message fit in the viewport. An
explicit retry after both writes finished sent fresh input to both terminals.

A separate check refused a write during an active broadcast. Both panes
showed paused input. The remaining queued keystroke, new typing and paste
sent no further writes. Escape stopped broadcast, and an explicit activation
sent fresh input to both panes. WebKit, using the same simulated Tauri
backend, passed both checks. The frontend unit suite, type check, lint and
build also passed. At `8486dd2`, both full suites passed and the loopback
protocol lab cleaned up after its 125 desktop tests.

## Native exit during an open SSH transfer (2026-12-08)

A native Tauri fixture used the desktop's exact SSH manager, remote editor
exit gate and exit event handler from `8486dd2`. It opened a real OpenSSH
session and carried a loopback HTTP response through a local forward. It
then requested normal exit through Tauri while overwriting a local file with
a 500,000,000-byte SFTP download.

The fixture observed 1,179,648 temporary bytes, received the cancelled
transfer event and exited with code 0. The original bytes were intact and
the temporary file was gone. The forward refused a new connection and the
fixture daemon's child set returned to its original state. A native menu
click during an active transfer remains pending.

## Windows destination names during SFTP downloads (2026-12-08)

The recursive SFTP downloader checks a remote name before joining it to the
local Windows destination. It reports names that Windows interprets specially
or cannot keep as written, and asks the user to rename the remote entry.
[Microsoft's Windows naming rules](https://learn.microsoft.com/en-us/windows/win32/fileio/naming-a-file)

The filename rule test on macOS checked the Windows and Unix decisions for
ordinary Unicode names and examples that only the Windows policy refuses.
The locked Windows x64 GNU workspace and all its test targets type-checked
with a cross-built VNC helper. The desktop executable linked as PE32+ for
x86-64 at `b05c073`. Its imports include `GetFileInformationByHandleEx` and
`WebView2Loader.dll`. Windows runtime verification remains open.

## Native authentication, files and terminal follow-up at 3a9bfc4 (2026-12-08)

The prepared Apple Silicon app resumed native testing when the console
unlocked. All SSH peers and files below were disposable loopback fixtures.

| Scenario | Observed |
| --- | --- |
| B. Paste and scrollback copy | The native multiline confirmation appeared. The fixture received exactly 38 bytes, including UTF-8 accents, a wide character, emoji, box drawing, CR separators and bracketed-paste framing. Native terminal search found one result for a 240-byte logical line spanning wraps. Copying that selection and pasting it back over SSH reproduced all 240 bytes with zero hard newlines. |
| D. Directory browsing and drag | The Files view displayed 2,000 entries in the generated directory. Finder drag attempts into the dock and the full Files view queued no upload. The same drag control also failed to move the disposable file into another Finder folder, leaving native drag delivery unverified. |
| G. SSH authentication | The native secure prompt reported a wrong generated password and handled Escape as cancellation. Two simultaneous loopback sockets were observed for a saved group while its first prompt was open. Escape retired that prompt and revealed the second endpoint's prompt, which independently refused its wrong response. An encrypted fixture key also refused a wrong passphrase retrieved from the isolated encrypted portable vault. The known synthetic password was absent from the two inspected portable JSON or log files. |
| H. Native menu Quit and restart | While replacing a disposable local file with a 500,000,000-byte download, the watcher saw 28,377,088 temporary bytes. Choosing Quit from the native app menu closed the process and all three existing tunnel ports. The original marker file stayed byte-for-byte intact and the temporary file disappeared. The same profile reopened with 203 saved sessions and the app established a new loopback socket from an existing saved SSH profile. |
| I. Endurance | A separate launch kept all ten original OpenSSH sockets through 3,600.07 seconds of generated output at 40 lines per second per session and 1,206.56 seconds idle. All 320 observations saw the original sockets. App RSS was 124.95 MiB at the start, 128.80 MiB at peak and 99.03 MiB at the end. Mean idle app CPU was 0.124% of one core. The console locked, so the isolated endurance process was stopped with SIGTERM. Teardown verified that all 44 recorded fixture processes and the recorded child had exited and all 13 lab ports were clear. |

## macOS OpenSSH PTY scenario isolation (2026-12-08)

The second full check at `b05c073` failed in the standalone IPv6 shell
case. Stock macOS OpenSSH reported a `ttyname` failure just after
`openpty`, the same device lookup failure previously reproduced with
overlapping PTY allocation and release. The real-PTY scenarios in this test
binary now hold a shared guard for their lifetimes on macOS.

`cargo xtask test-ssh` and three more real OpenSSH test runs passed. The
14-session group allocated all PTYs and ran the shells in parallel on each
run. The two-bastion transfer used repeated rekeys on all three hops.

## Package and protocol checks at 22721d3 (2026-12-08)

The exact `22721d3` source passed `cargo xtask check` and
`./tools/local-protocol-lab.sh` three times in a row with disposable home and
state directories. Each protocol pass ran 126 desktop manager tests and
reported zero remaining fixture SSH daemons.

`cargo xtask package-check` built and inspected the unsigned Apple Silicon
bundle and the packaged VNC helper. The app executable SHA-256 was
`54c13460f96bc8e75cd4f028455aa817bd35fc0c9493a913437df76674e908f1`.
The package check measured process launch. The native A–I flows still need
two complete passes on a single build.

## Repeated checks after SFTP drag changes at a2fce63 (2026-12-08)

With isolated homes, a short temporary directory, the local account name and
no SSH agent, `cargo xtask check` and `./tools/local-protocol-lab.sh`
each passed three consecutive times on `a2fce63`. Each protocol pass ran
126 desktop manager tests and reported no fixture SSH processes left.
These checks do not exercise an actual Finder drop.

## Repeated checks after keyboard and picker changes at a101719 (2026-12-08)

With isolated homes, generated keys and no SSH agent, `cargo xtask check`
and `./tools/local-protocol-lab.sh` each passed three consecutive times on
`a101719`. Each protocol pass ran 126 desktop manager tests and reported
no remaining fixture SSH processes. These checks do not exercise Finder drag
or the Mac keyboard through native input.

## Native multi-file upload after source removal at 39ca0cb (2026-12-08)

The unsigned Apple Silicon package imported a generated session catalog and
connected to a disposable local OpenSSH server after its host fingerprint was
checked. Two files were selected in the native upload picker. The first file
was moved away after selection and before the destination was confirmed.
The transfer list showed that file as failed and the second as completed.
The second remote file matched its source and the first remote file was
absent. The fixture lab stopped and its five ports were clear.

This tests an asynchronous transfer failure. An immediate `ssh_upload`
command failure during multi-file setup was tested separately below.

## Native multi-file upload with a rejected destination (2026-12-08)

In the `39ca0cb` Apple Silicon app, two files were selected in the native
picker. The first destination was changed to `/`, which the SSH manager
refused before creating a transfer. The app opened the second file's prompt
and cleared the first error after the second upload started.

The corrected unsigned package, executable SHA-256
`ff2d1001678c945c04d83681bf0fd53a18de174c2cbdb1451fc46e248e7e2507`,
was tested with the same two-file selection and invalid destination against
a fresh local OpenSSH fixture. The app displayed the refusal and the
instruction to reselect the remaining files. It did not open the second
prompt or create the second remote file. The app exited, the lab stopped,
and its five ports were clear.

## Finder drag follow-up at b9444e7 (2026-12-08)

The matching unsigned Mac app connected to a disposable OpenSSH server with
its generated host fingerprint verified. A selected disposable Finder file
was dragged toward the visible SFTP panel. No upload prompt appeared and the
source file remained in place. The computer-control drag did not establish
that the drop reached the app window, so the result remains inconclusive.
The test app exited and all five fixture ports were clear.

## Native upload picker limit at 974ee5c (2026-12-08)

The unsigned Apple Silicon package passed `cargo xtask package-check`.
Its executable SHA-256 was
`8ae6cd0404dd5f1ccb2d59d41e1d4eac44395e53911078327359e2ef1762ab89`.
In an isolated app connected to disposable OpenSSH, the native file picker
selected 17 generated files. It reported the 16-file limit and instructed
the user to split the selection. The transfer count stayed at zero and none
of the 17 files appeared on the server. The app exited, the lab stopped and
its five ports were clear.

A separate native run selected exactly 16 generated files. The picker
accepted them and the first destination prompt appeared. Cancelling there
left the transfer list empty. On a second attempt, the first file was
confirmed and completed. Cancelling the next destination prompt left the
other 15 files absent on the server. The completed file matched its source.
The app exited, the lab stopped and its five ports were clear.

## Native group failure and retry after picker changes (2026-12-08)

The `974ee5c` unsigned Apple Silicon package imported 200 generated
bookmarks. The native group action opened a mixed group of ten loopback
profiles with one fixture server stopped. After verifying and accepting the
two available server fingerprints, Retry failed connected nine profiles and
reported one failure. Restarting the tenth server exposed its first-use key.
After independently checking that fingerprint and accepting it, Retry failed
connected the remaining profile. The app held ten established loopback SSH
sockets at the end. The app exited, the lab stopped and its five ports were
clear.

## Native keyboard focus for a new local shell (2026-12-08)

In the `974ee5c` unsigned Mac package, opening Quick Connect with Cmd+K,
closing it with Escape, then opening a new local terminal with Cmd+N left
focus on the web content. A command typed next did not reach the shell.
In the corrected unsigned package, executable SHA-256
`e1450106110690a150851919108285297b2f985962f5e67786744e50be1431ae`,
the same keyboard sequence focused the new local terminal. A command typed
without a mouse created a marker with the expected bytes in the isolated
home. The app exited. The focus helper's unit checks still cover a later
selection change, another editable field, hidden panes and open dialogs.

On the same executable at `dfebf05`, Cmd+N was also used while the
original local terminal had focus. The new terminal received a typed
command and wrote the expected marker in the isolated home. Opening another
terminal and immediately using Cmd+K left focus in Quick Connect, where a
test address was typed. Escape closed the dialog and the app exited.

## Native keyboard tab switching (2026-12-08)

In the `dfebf05` Mac package, Ctrl+Tab did not switch while the xterm
input had focus. The same shortcut switched tabs from a toolbar control.
An unsigned package with the capture and focus correction, executable
SHA-256 `b0bfb87ee0a86ffd6a88aff4d7314edc86d5d55d767a4bc4c44bcfe79e5cb919`,
switched in both directions from the terminal. Distinct shell variables and
marker files confirmed that subsequent input reached the selected shell.
Quick Connect retained its typed address during Ctrl+Tab. The app exited.
An additional emergency-shortcut guard was added after the native run and
passed the frontend checks.

On `3430c85`, Chromium and WebKit exercised the frontend with a simulated
Tauri backend. From the xterm input, Ctrl+Tab and Ctrl+Shift+Tab selected
the expected tabs, Cmd+F opened terminal search, and Cmd+Shift+Right created
a split with two visible terminals. This is browser UI evidence.

### Native import and Finder drag at 22721d3

The matching Apple Silicon package imported 200 generated MobaXterm-format
bookmarks. The sidebar found an imported SSH profile in its nested folder.
Direct connection presented the first-use SSH key review. The displayed
SHA-256 fingerprint matched the fixture's generated public key. After
approval, a command submitted in the native terminal wrote the expected
marker through the established loopback SSH socket.

A Finder-to-Finder control moved the disposable file into a folder.
Dropping from the tiled Finder window toward the SFTP dock and toward the
full Files view opened no upload prompt. The first attempt moved the
disposable file to Downloads and the file was restored to its fixture
directory. Inter-app delivery to SFTP remains unverified. After the
console locked, the owned app was stopped and all five fixture ports were
verified clear.

## Native macOS click-through (2026-11-19)

Release build of `main` (0.2.0), run as an isolated lab copy (`tools/prepare-macos-ui-lab.mjs`: own HOME, portable data, no SSH agent), driven with real mouse and keyboard events after Screen Recording and Accessibility were granted.

| Flow | Result |
| --- | --- |
| Local shell | `echo native-$((6*7))` printed `native-42` |
| MobaXterm import | Passed (see import row) |
| Group picker and run | Passed (see group rows) |
| Tab rename | Name kept when the shell sends its own title. Bug found: focus did not return to the shell after the dialog; fixed and re-checked natively |
| Move tab | ⌃⇧PageUp moved the focused tab left with focus in the terminal |
| Copy on select | Selecting `moba-select-check` put exactly that text on the clipboard |
| Quit | ⌘Q and the Quit menu both exit in about 1 s and end the shells |
| Group open against real `sshd` | 14 imported sessions against a loopback OpenSSH (`127.0.0.1:22622`, key auth, startup command each). Two bugs found and fixed: (1) only the first startup review was shown and the other sessions failed as "not approved" because concurrent dialogs were refused; reviews are now queued, each still approved on its own; (2) imported sessions had no way to trust a host key (every one refused as unknown). New **Trust host keys…** button: one confirmation per key showing the fingerprint and the sessions, then pins it. After pinning and Retry failed: 14/14 connected, each tab ran its `echo connected-<name>`, and `sessions.json` holds the pinned fingerprint 14 times. See `trust-host-keys.webp` and `group-14-connected.webp` |
| Pin and tab restore | Starred Production/Fleet: it moved to the top of the tree. Turned on "Restore tabs on next launch", quit with ⌘Q (the 14 server sessions ended), relaunched: the pin was kept, both local shells came back and the 14 SSH tabs reopened through their startup reviews; the fixture `sshd` showed 14 live sessions again. See `restore-and-pin.webp` |
| New shell on this connection | Clicked through natively on Apple M2 (release build from `main`, isolated lab, loopback OpenSSH): right-click on a connected SSH tab, **New shell on this connection** opened a new tab with a prompt; `sshd -e` logged no extra `Accepted publickey` (6 for 6 sessions), and a command ran in the new shell. Automated: `shells_sharing_one_transport_survive_each_other` opens a second shell on one OpenSSH connection, closes the first and runs a command in a third; passes in `cargo xtask test-ssh` |


### Native terminal shortcuts on the packaged Mac app (2026-12-08)

The unsigned `fc50c15` Apple Silicon package was launched with a disposable home and no real SSH credentials. Two local shells held different environment values. From the focused terminal, Ctrl+Tab and Ctrl+Shift+Tab selected the other tab and commands written after each switch produced the corresponding `first` and `second` markers. Cmd+F opened and focused terminal search; Cmd+Shift+Right showed two terminal panes and a divider. This checks local shells, not the remaining SSH or full keyboard-only scenarios. A synthetic Cmd+Q did not close the app in this run; the isolated process was stopped by its recorded PID, so this run does not establish a native Quit result.

### Tabs, environments, workspaces and imports (2026-12-24)

Debug build on Ubuntu 24.04 arm64 in a container, driven through the real window, with
three disposable OpenSSH servers on loopback. A folder marked Production put its name on
two panes, tabs and a separate window. Closing, deleting, reconnecting and joining a
broadcast asked first, and the close question had no way to turn itself off. Typing in a
broadcast reached only the marked panes. A pane moved between splits and back to its own
tab while its shell stayed connected. Four sessions opened as one grid, two of them
already open. A workspace came back with its split and no connection, then one tab
connected in place. PuTTY, SecureCRT and CSV files were imported, and the passwords in
them were in no file of the program. Hosts of a separate SSH config file appeared,
followed a change and stayed unwritten. Looked at in dark, light, 700 pixels wide and at
150 %.

Not tested: Windows, including the administrator window, which was only compiled; real
exports of PuTTY and SecureCRT; several monitors; the same screens on macOS.

### New versions, messages, settings and problem reports (2026-12-24)

Debug build on Ubuntu 24.04 arm64 in a container, with a web server on loopback and a key made
only for this test. A file whose note was changed after signing was refused, and a missing file
gave a plain sentence. A signed version was shown with its notes, skipped, and shown again from
the settings. Markup in the notes stayed text. The package was downloaded after a click, the old
AppImage stayed until the window closed and was replaced then. The request carried `accept`,
`host` and `user-agent` and nothing else. An error in the interface left a report without the
text of the error, readable only by the user, which the next start offered and deleted.

The status bar and **Show who and where** named the user, server, port and folder of the pane,
and the keyboard was back in the terminal afterwards. The search in the settings found fields by
name, page and explanation, and each changed setting went back to its usual value alone. Looked
at in dark, light and 640 pixels wide.

Not tested: updates on macOS and Windows, a real release, and a screen reader.

### Languages, checked on 24 December 2026

Debug build on Ubuntu 24.04 arm64 in a container, driven through the real window, dark, light and
narrow. The language was chosen in the settings and used after a restart, in all nine languages.
The run walked through the main window, every page of the settings, a new connection of each
protocol, the session editor, the palette and the panels, and looked for text that stayed English
and for labels that did not fit. In Arabic the window ran from right to left, and terminals, code
and addresses did not.

A test compares the source with the eight files: 2,425 texts, with every plural form and value.

Not tested: the translations by native speakers, languages on macOS and Windows, and a screen
reader.

## Large lists, checked on 24 December 2026

The Linux app had 602 saved sessions in 72 folders, in a container without a graphics card.
Each time is the middle of five, from the action until the page has drawn the result.

| Action | Time |
| --- | --- |
| Search in the session list, open a folder, scroll | 12, 28 and 6 ms |
| Open the command palette, type, move with the arrows | 94, 17 and 5 ms |
| Open **New connection**, type a host | 33 and 24 ms |
| Open the session editor | 75 ms |
| **Run a command on several servers**: open, tick a server, type | 190, 20 and 16 ms |
| Choose what to open in a folder | 34 ms |

Two things were slow before and are fixed. A blurred background made each key in a dialog take 300 to
700 ms without a graphics card. The palette drew every match; it now draws the first 60 and says so.
macOS and Windows were not measured.

## Packages, checked on 24 December 2026

`tools/linux-packages.sh arm64` built the packages of one commit in a container with Ubuntu 22.04.
The checksums matched. Each package then started in a container that had never seen the project.

| Package | What was done |
| --- | --- |
| DEB, Linux ARM64 | Installed on Ubuntu 24.04 with its dependencies, version, window with a working shell, removed without leftovers |
| RPM, Linux ARM64 | Installed on Fedora 43 with its dependencies, version, window with a working shell |
| `tar.gz`, Linux ARM64 | Unpacked and started from any folder. A real RDP and a real VNC server opened with the helpers in the package |
| AppImage, Linux ARM64 | Unpacked by itself and started. Mounting it was not possible in the container |
| AUR recipe | `makepkg` built the package from the real `tar.gz` on Ubuntu. It was not installed on Arch |
| WinGet and Scoop recipes | Valid against the official schemas, filled with sample files |
| Homebrew and Chocolatey recipes | Syntax only |

Not built or tried: the Windows ZIP and installer, the macOS archive of the app, Linux x64 with this
script, and every installation through a package manager. The recipes point to files that a release
must publish first.

## Pull requests 11, 12, 13, 15 and 25, checked on 30 December 2026

**Windows, in the real app.** `tools/windows-ui-check.mjs` drove a build on a GitHub runner with
Windows Server and WebView2 158, where `scrollIntoView()` returns a promise. The OpenSSH server and
agent were those of the runner.

| Scenario | v0.3.1 | With the pull requests |
| --- | --- | --- |
| Palette opens, moves and closes | Crash of the interface | Passes |
| Local terminals, tab switch, command history, search field | Crash of the interface | Passes |
| SSH with a key file, a command, the SFTP list | Crash of the interface | Passes |
| SSH with the Windows OpenSSH agent | Sign-in fails | Passes |
| SSH with the agent of a chosen pipe | Not run | Refused with session binding on, signs in with it off |
| A saved session gets another host, then connects | Not run | Passes |

**macOS, in the real app.** v0.3.1 and the new build ran side by side in isolated copies on macOS 26,
against an OpenSSH server in a container. Both did the same: start, palette, local terminal, approval of
the server key, SSH with a key file, a command, upload and download over SFTP with equal SHA-256, tab
switch, question before quitting, clean end. Only in the new build: folders dragged above and into each
other, another port for a saved session with a new approval, `Cmd+Shift+S`. The new build then opened the
data of v0.3.1, connected without a question, and kept a shortcut that the user had already set to
`Cmd+Shift+S`.

The OpenSSH agent of Windows does not know session binding. MobaRust then stopped with its message and
signed nothing, as ADR 0036 says. An agent on Windows that does know it was not available.

Not tried: Windows 10 and 11 on a real computer, PuTTY's Pageant, folder dragging on Windows, SCP on
macOS by hand, and a jump host in the window.

## Pull requests 14, 16, 17, 18 and 19, checked on 30 December 2026

**macOS 26, in the real app.** An isolated copy of the merged build against a Debian container with
OpenSSH, xrdp on Xvnc, and TigerVNC. The copy kept drawing behind other windows through a small test
library that is not in the app.

| Flow | Result |
| --- | --- |
| Search for `produ`, `backup-s`, `10.0.0.1` | Finds the sessions while the word is incomplete, folders stay visible |
| Fuzzy match | Flat list, best match first |
| `Cmd` with `+` in a terminal, also in one with its own window | Only the text of the terminal grows |
| `Cmd` with `+` in the session search | The whole interface grows, `Cmd+0` puts it back |
| VNC tab to its own window, typing there, back with **Bring back** | Same session, new size on both moves |
| RDP tab to its own window, typing there, closed with the red button | Same desktop, the window stays open while xrdp connects again after the new size |
| VNC through an SSH session, out, back with **Dock**, then closed | The tunnel stays during the moves and ends with the tab |
| Server stopped while the RDP tab has its own window | Says so there, **Connect again** goes back to the main window |

The desktop crate passed its 207 Rust tests on the same Mac.

Found and fixed on the way: the separate RDP window closed itself a few seconds after it opened, and a
tunnel stayed open after a remote desktop had come back.

Not tried: an RDP session on a real Windows computer, files and clipboard from a separate window, and
separate RDP or VNC windows in the Windows and Linux apps.
