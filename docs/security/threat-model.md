# MobaRust threat model

This document describes the security boundary for the first vertical slice and the constraints future protocol work must preserve.

## Assets

- passwords, private-key passphrases, agent handles, and future vault entries;
- session configuration, host fingerprints, jump-host topology, and imported profiles;
- terminal output, remote filenames, transfer content, and diagnostic exports;
- local PTY processes and the user's clipboard.

## Trust boundaries

1. **Rust/native boundary** — owns PTYs, network connections, credential access, process lifecycle, and future vault integrations.
2. **React/webview boundary** — receives display-safe state and terminal output only; it is not a secret store and has no general shell/filesystem command.
3. **Remote host boundary** — terminal output and filenames are untrusted input. They must never become HTML or an implicit command.
4. **Local OS boundary** — malicious local processes, crash reporters, backups, and clipboard managers may observe data outside MobaRust's control.

## Threats and mitigations

| Threat | Current policy / planned control |
| --- | --- |
| Unbounded SSH operation workers | On main after v0.1.29, admission reaps completed entries and limits each session to 32 workers shared by finite file/monitor operations and active/waiting transfers. Excess actions receive a static busy error; excess transfers fail explicitly before their worker starts and release their controls. Terminal input and independent resize remain available. The 64-entry command queue and three-transfer global execution limit are separate bounds; this does not bound all IPC producers or total process memory. [Checks and remaining gates](../testing/transfer-lifecycle.md#bounded-session-operation-admission-after-v0129--2026-10-03). |
| Actions waiting outside the SSH queue | On main after v0.1.29, finite file/monitor actions and transfer/tunnel starts use immediate reservation of the existing 64 command slots. Full queues refuse explicitly; controls are registered after reservation and sent without another await. Local/SOCKS provisional listeners drop on refusal. Terminal writes retain backpressure; IPC deserialization, listener binding, many-session workloads and total memory remain separate concerns. [Regression and scope](../testing/transfer-lifecycle.md#immediate-command-queue-admission-after-v0129--2026-10-03). |
| Detached SSH tunnel jobs | On main after v0.1.29, local/SOCKS/remote jobs share the existing 32-worker session owner with finite operations and transfers. Refusal emits Failed and releases queued listeners/controls; cancellation alone does not free a live worker slot. Session drain joins the runners before transport cleanup. Concurrent listener binding, native sustained traffic, real remote listener revocation and total process memory remain separate gates. [Admission and wire checks](../testing/tunnel-lifecycle.md). |
| Unconfirmed remote listeners | On main after v0.1.29, dropping a polled SDK forward request, its 12-second deadline, malformed allocation or unconfirmed revocation retires that SSH transport through an owned packet-task abort handle. Confirmed approval/refusal and successful revocation preserve it. All operations on the retired connection are affected; a noncompliant server can retain listeners outside its connection lifecycle. Native/routed/wider-server recovery remains pending. [Contract and loopback evidence](../testing/tunnel-lifecycle.md#uncertain-remote-forwarding-retires-its-transport--2026-10-03). |
| Plaintext password exposure | Stored SSH secrets remain opaque vault references. The ask-each-challenge mode necessarily accepts transient password/OTP input in the WebView and sends it through bounded IPC to zeroizing native buffers; it does not persist responses or include them in audits/diagnostics. Dialogues mask and clear input, but JavaScript strings and third-party packet buffers do not provide a whole-process zeroization guarantee. Static vault-response retrieval remains native. |
| Authentication prompt confusion/replay | Host-key verification precedes challenge delivery. The UI distinguishes the configured hop address/username from plain-text server labels. Non-echo prompts, text, prompt/round counts and responses are bounded. One-shot native IDs bind answers to the pending challenge; late/duplicate/closing-session answers fail closed. On main after v0.1.19, one active SSH challenge and at most 31 queued challenges share the dialogue; closed/expired queued requests are removed immediately and page shutdown aborts them all. Queue time counts toward the unchanged authentication deadline. Cancelling a reconnect challenge stops its retries; dropping/expiring/shutting down a waiter closes the dialogue. [Checks and limits](../testing/ssh-lab.md#ask-each-challenge-on-main). |
| Private-key exposure | Keys are referenced by path and never copied into session metadata. Native SSH loading bounds the selected file and reads it through a zeroizing byte buffer before handing text to the third-party parser. Passwords and passphrases move from the native vault into zeroizing SSH buffers without an extra plaintext clone; the parser's loaded-key memory hygiene remains a release-review gate. |
| Session environment exposure | Environment entries are bounded, validated, and treated as potentially sensitive configuration. They are applied natively to the SSH channel, excluded from `Debug` output/logs, and the UI warns that passwords/tokens belong in the vault instead. |
| Oversized or malformed SFTP responses | In the v0.1.23 Mac preview and on main, both SFTP readers enforce a 256 KiB packet payload limit before allocation, reject impossible sequence counts before visitor reservation and reject DATA exceeding the requested read length. Invalid frames stop the SFTP workers and settle pending requests without closing the authenticated SSH transport. [Patch, regression evidence and installer limits](../../vendor/russh-sftp/MOBARUST_PATCH.md). This per-packet boundary does not bound a whole transfer or certify server compatibility. |
| Oversized or never-ending SFTP directory listings | On main after v0.1.25, the shared browser/recursive-planning reader caps each directory at 10,000 displayed entries, 10,002 wire entries including filtered dots, and 16 MiB cumulative decoded text/action paths. One 12-second deadline bounds READDIR; setup, OPENDIR, mutex waiting and CLOSE are separate. Refusal awaits CLOSE and retains the first listing error. [Loopback baseline, recovery and limits](../adr/0008-sftp-transfer-pipeline.md#bounded-directory-listings--2026-10-03). This is not a whole-process memory or whole-tree time bound. Published installers do not include this newer guard; native/external acceptance remains open. |
| Reused SFTP handles after shutdown | Source after v0.1.24 retires handle operations on the first shutdown poll and prevents duplicate CLOSE on cancellation/drop or completed retry. Metadata mutation, fsync/flush, nonempty I/O and end-seek refuse before another packet; a failed shutdown cannot become retry success. [Memory wire checks and limits](dependency-audit.md#sftp-handle-retirement-after-v0124--2026-10-03) reproduce extra requests but do not claim a real server reused a handle. Lost/failed close replies remain uncertain server outcomes; the v0.1.25 Mac previews include the correction, while native acceptance and Windows/Linux alignment remain pending. |
| Malicious local process | Documented as an OS limitation; minimize plaintext lifetime and never claim protection from a process with equivalent user privileges. |
| Compromised application database | The current session store contains metadata and opaque references only. Native session, settings, snippet, macro, and audit files are bounded before parsing. Platform vault entries are separate; portable credentials use a separate encrypted vault file and remain unavailable while locked. |
| Logs and crash dumps | Native `tracing` is structured, defaults to `WARN`, writes to stderr only, and uses redacted fields for credential boundaries. Passwords, key material, tokens, and sensitive environment values are forbidden in logs. Native helper credentials and clipboard commands are not cloneable, reducing accidental in-memory duplication. MobaRust does not submit crash dumps; an OS crash reporter or debugger may still capture process memory and is outside the app boundary. The optional audit file is a separate bounded lifecycle journal, not a terminal transcript. The explicit diagnostic export contains only stable runtime metadata and excludes sessions, targets, paths, environment values, logs, and credentials. |
| Files offered by a server in the terminal (ZMODEM) | Nothing is saved or sent without an answer in MobaRust's own bar. A server gives a name without folders, never replaces a file, and leaves no partial file. Control characters in sent files are escaped, so a shell that takes over a broken transfer gets no Enter. See [ADR 0046](../adr/0046-zmodem-in-the-terminal.md). |
| Clipboard exposure | Paste is explicit; MobaRust reads the clipboard only after a paste key, a paste click or Paste in a menu. A program that uses the mouse gets the click instead of the text. MobaRust shows text with several lines or hidden characters before it is sent, names those characters and can remove them. Pasted text cannot end the bracketed paste it is sent in, so it cannot pass for typing. The command history is read from the screen and kept in memory only, so hidden input cannot get into it. Programs may put text on the clipboard (OSC 52) only when the user allowed it and typed in that terminal within 5 seconds, and can never read it. RDP and VNC clipboard input are disabled by default and opt-in per profile; RDP's native backend is Windows-only, while VNC uses its bounded negotiated text channel. The VNC transport defaults to loopback-only and its remote unencrypted-TCP mode requires a separate explicit opt-in and connection confirmation. The parent and helper both reject non-requested clipboard input, and a loopback fixture verifies that no RFB `ClientCutText` is sent without opt-in. Remote content is never copied into the Mac clipboard automatically. |
| Exported profiles | Export configuration and secret references separately. Never include secret values by default; warn before exporting sensitive references. Settings export is a separate non-secret schema and cannot include sessions or vault material. |
| Portable mode | Portable mode is marker-gated by `portable.flag`; credentials use a separate Argon2id + AES-256-GCM vault file, atomic private writes, and explicit native unlock/lock. The vault path must be a regular file and symlinks/directories are rejected. It is not a plaintext JSON exception. |
| Application backups | Backups may contain session metadata and, when the portable data directory is included, the encrypted vault ciphertext. Treat backup locations as sensitive, keep the vault passphrase separate, and never treat a backup as a secret-free export. Recovery is explicit and schema-validated; the app does not silently replace corrupt state. |
| Host impersonation | SSH adapters must verify known_hosts/fingerprints and must never silently accept unknown keys. Unknown/changed keys are distinct from an unreadable trust file or a transport failure after key observation; those failures must not become key-approval prompts. |
| Transfer cancellation | Local commits and remote upload promotion recheck queued cancellation before changing the final path. Remote promotion becomes non-cancellable at its first rename so completion/rollback can preserve the original; failed cleanup remains explicit. SSH-session closure cancels and drains dispatched transfer workers before disconnecting. Normal application exit uses an all-session drain and rejects new SSH work; macOS ARM64 menu/window exit checks preserve originals and remove single-file parts, while OS-originated Quit and other-platform acceptance remain pending. Native SSH queues are retired on session loss/closure; queued input and mutations are not replayed after reconnect, and queued transfers/tunnels receive terminal events. Already-dispatched work is separate. [Queue checks and limits](../testing/queued-ssh-commands.md). Recursive cancellation does not undo earlier completed files. [Promotion boundary](../testing/transfer-cancellation.md), [native lifecycle checks and limits](../testing/transfer-lifecycle.md). |
| File names as commands on servers without SFTP | Constant scripts read, rename and delete there. Paths are validated and quoted for the shell, answers count only with their mark, and names with line breaks are left out. Deletion reads each entry again and keeps one that changed; links are never followed (ADR 0054) |
| Server files opened or left on this computer | Private copies sit in folders only the user can open and are deleted when MobaRust closes, except changes that were never uploaded. They open in a text editor started without a shell, never through the file type, so a script from a server does not run. Commands accept only paths of this run (ADR 0055) |
| FTP password sent in readable form, or to the wrong server | FTPS is the default and never falls back to FTP. The certificate is checked before the password is asked for; an unknown one needs a review of its SHA-256 fingerprint, a changed one always stops. Plain FTP is a choice by hand and is marked wherever the session shows (ADR 0056) |
| Misleading folder reports from a terminal | A folder from OSC 7 counts only with the server's own host name. It can only change which folder the file panel shows |
| Remote content execution | Terminal output and PTY titles are rendered as bounded terminal/display text only; SFTP entry names must be single safe path components before action paths are constructed, and malformed or replacement-decoded names fail closed. URL detection accepts bounded HTTP(S) links without embedded credentials, and opening one requires explicit user confirmation. No remote text becomes HTML or an automatic navigation. |
| Saved startup command execution | Startup commands are optional, bounded session configuration and validated natively. On main, both SSH and saved local profiles require UI approval of the full command and destination before opening the session. SSH approval names automatic reconnect repetition when enabled and holds a snapshot of the reviewed request/settings. Stopped/replaced macro ownership is rechecked after approval. On main after v0.1.28, uncertain startup-write delivery stops further automatic reconnect attempts; the user must inspect the remote session before explicitly reconnecting. Earlier successful startup input can still run again on a later approved reconnect. [Retry decision and limits](../testing/ssh-reconnect.md#uncertain-startup-delivery-stops-reconnect-retries-on-main--2026-10-03). These are UI controls, not an authorization boundary against a compromised renderer. [Checks and installer limits](../testing/text-input-dialogs.md#saved-startup-command-review-on-main). |
| Misleading links in terminal output | Pointing at a link shows its real address. MobaRust asks when the text names another host, and opens only `http` and `https` addresses without login data. Rust checks this again and starts the system's opener without a shell. |
| Font and color files | Besides installed fonts, MobaRust reads only `.ttf` and `.otf` files in the `fonts` folder next to its data, at most 64 of at most 32 MB, and a parser without unsafe code checks each one before the web view gets its bytes. Imported color files are limited to 4 MB; only names and colors are taken, and Rust checks them again before they are saved. |
| Webview script injection | The Tauri CSP disallows `unsafe-eval`, objects, and framing; remote output is escaped before any non-terminal rendering. |
| Remote-editor data loss or temporary exposure | On main after v0.1.24, Save/Save as check bounded original-byte revisions independently of output encoding and share exclusive temporary creation requesting mode `0600`. Failed creation does not truncate or remove an unowned file/link; replacement restores the original mode after uploading. New Save as files retain the private mode. SFTP servers must honor creation attributes; path swaps, lost create replies, final rename races and a malicious server remain limitations. The v0.1.25 Mac previews include the correction; Windows/Linux alignment remains pending. [Regression evidence and recovery boundaries](../adr/0022-bounded-remote-text-editor.md). |
| Upload destination type or link confusion | On main after v0.1.24, exact POSIX type checks and shared `LSTAT` preflights refuse real directories, special files and missing types before promotion. Explicit overwrite replaces a final-path symlink itself without opening its target or inheriting link permissions; ordinary files retain their mode. Revalidation precedes fallback backup creation. Concurrent path swaps, dishonest metadata and lost replies remain limitations; the v0.1.25 Mac previews include the correction, while native workflows and Windows/Linux alignment remain pending. [Regression evidence](../adr/0008-sftp-transfer-pipeline.md#upload-destination-regressions--2026-10-03). |
| Delete target confusion | On main after v0.1.24, Delete uses `LSTAT` to choose `RMDIR` for real empty directories and `REMOVE` for other entries, including dangling/directory symlinks. Confirmation names links and the empty-directory limit; named-entry validation refuses root/dot aliases and strips trailing slashes before no-follow inspection. Deletion is nonrecursive. [Owned loopback checks](../adr/0008-sftp-transfer-pipeline.md#named-mutations-and-explicit-permission-targets--2026-10-03) preserve target bytes/modes, including directory-link slash suffixes. Separate metadata/removal requests cannot prevent concurrent path swaps or dishonest server behavior. The v0.1.25 Mac previews include the correction; native and other-platform acceptance and Windows/Linux alignment remain pending. |
| Permission changes through links or ambiguous paths | Native rename, Delete, mkdir and chmod share named-final-entry validation before session lookup. Library chmod and Delete also enforce it. Chmod performs live `LSTAT`, refuses final symlinks and unknown/missing types, and retains known special-entry/mode-000 repair without OPEN. The UI directs link users to select their target explicitly. [Mutation and permission evidence](../adr/0008-sftp-transfer-pipeline.md#named-mutations-and-explicit-permission-targets--2026-10-03) covers no-request refusals and preserved targets. This is not a server filesystem sandbox: ancestor aliases, concurrent swaps between LSTAT/SETSTAT and dishonest metadata remain limitations. The v0.1.25 Mac previews include the correction; native/other-platform acceptance and Windows/Linux alignment remain pending. |
| Download source confusion or unacknowledged file shutdown | On main after v0.1.24, SFTP file copies require regular STAT/FSTAT metadata before READ; source rejection precedes OPEN, while regular file-link targets remain readable. Copy/metadata failures await file CLOSE and post-close cancellation refuses success. SDK shutdown retires failed WRITE replies and awaits CLOSE before returning its first error. Direct upload checks queued cancellation before CREATE/TRUNCATE but retains its non-atomic write semantics. Native downloads attempt session close on every result, preserving committed data outcomes. [Wire, SDK and OpenSSH checks](../adr/0008-sftp-transfer-pipeline.md#guarded-downloads-and-acknowledged-shutdown--2026-10-03) do not certify native/other-platform workflows. Swaps before OPEN, changing source bytes, missing/dishonest metadata and lost replies remain limits; the v0.1.25 Mac previews include the correction, while Windows/Linux alignment remains pending. |
| Transfer part disclosure or unowned cleanup | On main after v0.1.24, SFTP/editor parts request exclusive mode-`0600` creation; SCP reserves that part before its legacy `C0600` stream. Unix download parts use create-new mode `0600`; Windows ACLs remain inherited/unverified. Failed creation never grants cleanup ownership. Owned copy/close/cancellation failures clean the part before promotion, with structured SDK statuses mapped to redacted errors. Server noncompliance, lost replies, path swaps and legacy SCP pathname reopening remain limitations. The v0.1.25 Mac previews include the correction; Windows/Linux alignment remains pending. [Mode, ownership and fault evidence](../adr/0008-sftp-transfer-pipeline.md#private-transfer-parts-and-close-acknowledgements--2026-10-03). |
| IPC abuse | Use typed, narrow commands with validation. Do not expose `execute_anything(command: String)`. Native PTY/WSL, persistence, and vault errors keep underlying paths and raw OS/backend details out of their user-facing display text. |
| Misclassified committed editor save | On main after v0.1.24, acknowledged promotion returns the written buffer/revision without rereading a later writer's file. Backup cleanup trouble is a successful result with an explicit inspection warning, preserving a usable revision for subsequent conflict checks. Fresh server mtime is unknown in this receipt. Lost promotion replies and final rename races still require recovery inspection; the v0.1.25 Mac previews include the correction, while native warning acceptance and Windows/Linux alignment remain pending. [Fault-injection evidence](../adr/0022-bounded-remote-text-editor.md#committed-save-receipt-regressions--2026-10-03). |
| X11 display/cookie exposure | X11 is off until a session turns it on. A program must show the random key of its connection before the X server is contacted; the key of the X server is put in natively and never leaves this computer. New sessions limit programs with the SECURITY extension and refuse when that is not possible (ADR 0051). Display bytes stay native and channels are capped. |
| Sign-in steps send a secret to the wrong prompt | Steps are reviewed before the first run and after changes, run once and in order, and stop after 30 seconds or Ctrl+C. Secrets are vault references, read natively and never shown (ADR 0052). |
| Password manager command lines | `bw`, `op` and `keepassxc-cli` get no password as an argument. References are checked, so they cannot be read as options. The KeePassXC master password is only in memory (ADR 0038, ADR 0053). |
| An imported session names a program as its proxy | No shell, one list of arguments, no names that look like options, a question before the first run and after every change (ADR 0047) |
| Key files are exposed, replaced or lost | Only public halves reach the interface; new files are created with mode `0600` and never replace another file; `authorized_keys` on a server is only appended to; `known_hosts` is replaced in one step and only without the chosen lines (ADR 0049) |

## Audit history boundary

The optional local audit history is capped at 1,000 events and stored separately
from sessions, settings, and the vault. Its schema permits only a timestamp,
event kind, opaque session ID, and protocol. It intentionally has no fields for
terminal input, remote paths, hostnames, usernames, error text, or credentials.
The UI provides an explicit clear action. Audit history is not part of session
import/export, and a corrupt or unknown-schema audit file is rejected rather
than silently replaced.

## Marked environments

The questions for sessions marked as production protect against mistakes of the
person at the keyboard: a paste, a broadcast, a macro or a close in the wrong tab.
They run in the interface and are no permission system. Someone who controls the
interface or the account of the user can answer them or remove the mark.

Workspaces, folder marks and CSV exports hold names, folders and, for CSV, addresses
and user names. They never hold passwords or keys.

The administrator window on Windows belongs to the system. MobaRust passes a fixed
command to it, never text from a session, and cannot type into it afterwards.

## Tunnels and commands without a terminal

A saved tunnel can start with the app, so nobody may be watching. It uses only a host
key that is already trusted and stops at any other. It listens on the loopback address
unless the user chose another one, and the form says who can reach the port. Every
program of every user on this computer can use a loopback port; MobaRust adds no
password to it.

A command for many servers never asks anything while it runs. What needs an answer
fails. The output comes from servers and is shown as plain text, limited in size, and
kept only until the dialog closes. An export is a file the user chooses to write.

The certificate viewer accepts every certificate to be able to show it. It uses its own
connection, which carries no data. No other part of the program uses that check.

## Mosh

SSH checks the host key and signs in before Mosh starts. The one-time key of Mosh goes to the
client through its environment. Programs of the same user can read it there while the client
runs. It is not logged, saved or shown. The server opens a UDP port of the range in the session.

## Web pages of devices

A page and everything on it is untrusted. Details are in [ADR 0061](../adr/0061-isolated-web-pages.md).

| Threat | What stands against it |
| --- | --- |
| The page calls commands of MobaRust | Its view is made without the command bridge. Tested with the addresses and messages the interface uses |
| Someone sits between the user and the device | An unknown certificate stops the page before anything is sent. A trusted one is pinned; another one stops the page |
| A link or redirect leads to another server or drops the encryption | It waits for the user, who sees the full address |
| The page keeps or takes data | Its storage ends with the tab. Clipboard, camera, microphone and location are off |
| A download replaces a file or runs | It gets a safe, free name in Downloads and is not opened |
| Another program uses the proxy of a page behind SSH | Possible for programs of this computer while the tab is open, as with each dynamic forward |

## Remote desktops

- A picture from a server is read in a process of its own. That process gets one address, one
  password over its pipe, and no other secret.
- The certificate decides before the password is sent. Unknown and changed certificates stop
  the connection ([ADR 0062](../adr/0062-remote-desktops-in-tabs.md)).
- VNC without encryption shows everything to the network. MobaRust asks for each session, sends
  no password before the answer, and marks the tab as not encrypted.
- A remote computer sees the clipboard only when it is shared, and only what the user pastes.
  It cannot put text into the clipboard of this computer without a copy key.
- Names of remote files cannot leave the folder the user picked, and replace nothing.
- While the tab is open, other programs of this computer can use the port of its SSH tunnel.
  They still need the sign-in of the desktop.

## AI tools

An AI tool runs as the user and can read what it is given: web pages, files, logs. Text in
there can tell it to do harm. MobaRust therefore treats each request as one of a stranger.

| Threat | What stands against it |
| --- | --- |
| Another user or computer connects | A socket or pipe for this user only, the user of the caller is checked on Unix, no network port |
| Another program of the same user pretends to be the tool | It can ask, as the id is not a secret. It still needs a server the user allowed, and the user sees each command |
| A command that looks harmless | The exact text is shown. Invisible, control and direction characters are refused |
| A click or key that was meant for something else | The question never takes the keyboard, its button waits a moment, and Enter does not press it |
| A permission is used for another computer | It is bound to the address, user, proxy, jump hosts and host keys, and checked again right before the connection |
| The mark of a production server is removed | The name still counts, and a server without an environment is refused |
| Secrets in the output | The secrets of the sign-in, those of an unlocked portable vault and private keys are taken out. Others are not recognized |
| Text from a server gives the tool orders | The tool is told that output is data. That is advice, not a barrier; the next command is shown to the user as well |
| The history is changed | Each line holds the hash of the one before. This does not stop someone who writes a new file as the user |

Windows named pipes were compiled but not tried yet.

## New versions and problem reports

- The update check reads one file from GitHub, at most once a day, without an identifier. It can
  be turned off. The information and each package carry a signature of the project, and the signed
  information contains the version, so a replaced file, a forged note and an old package with a
  new number are refused.
- Nothing is downloaded before the user asks, and MobaRust is not replaced while it runs. A
  portable folder and an installation of a package manager are never changed.
- Whoever has the private update key can publish code to all users. It is in one Keychain and in
  no repository, log or workflow.
- A problem report stays in the data folder. It leaves out the text of errors, because that can
  hold hosts, paths or passwords. MobaRust has no code that sends it.

## Unix commands for Windows

- BusyBox is code of somebody else that runs as the user. MobaRust gets it over HTTPS after a click,
  and only a file with a SHA-256 from its own code is used
  ([ADR 0065](../adr/0065-unix-commands-on-windows.md)). A file that was changed on the website or on
  the way never starts.
- The hash of the program on the disk is compared again before each local terminal, but not each time
  cmd or PowerShell runs one of its names. Another program of the same user could replace those names,
  like everything else that belongs to the user.
- The names are the last ones on the `PATH`, so they never take the place of another program. Empty
  entries are left out of the `PATH`. BusyBox would read them as the current folder, and without Git
  on the computer `git` could run a `git.exe` that lies among downloads.
- The set can also open ports and change rights, for example with `httpd` and `nc`. MobaRust starts
  none of that by itself, and those names are only in the Unix terminal.
- What the user types in the Unix terminal stays in a file of the data folder, also a password in a
  command. With a data folder on a stick, whoever has the stick can read it.

## Backup and recovery boundary

MobaRust does not silently synchronize its session store or vault to a cloud
service. A normal session/settings export is intentionally secret-free, but a
filesystem backup can still include profile metadata, application state, or
the encrypted portable vault file. Operators must protect those backups with
the same care as the device and must keep the portable-vault passphrase out of
the backup set.

Restoring a backup is not an implicit startup action. The store and settings
loaders validate their schema and reject corrupt or unknown data rather than
overwriting it with defaults. Import remains explicit, and importing session
definitions never imports password or private-key material.

## Non-goals

MobaRust cannot protect secrets from a fully compromised operating system, an attacker with equivalent local-user access, or a user who explicitly exports or pastes the secret. These limitations must remain visible in security documentation and UI copy.

## Release gates

The credential-backed SSH slice has local coverage for redaction, malformed
imports, host-key mismatch, cancellation, explicit host trust, and secret
separation. Promotion to a broadly supported production release still requires
the cross-platform runtime, packaging/signing, and external interoperability
evidence listed in `ROADMAP.md`. Run dependency audits locally and review every
new native capability against this boundary.
