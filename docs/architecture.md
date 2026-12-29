# Architecture overview

```text
React / TypeScript / xterm.js (apps/desktop/src)
                  ↓ typed Tauri commands and events
Rust desktop managers (apps/desktop/src-tauri/src)
                  ↓ native transport and persistence APIs
Workspace crates / isolated protocol helpers
                  ↓
SSH / SFTP / SCP / PTY / tunnels / serial / Telnet / diagnostics
```

React owns interaction, layout, terminal rendering, and transient editor
content. Rust owns connections, filesystem changes, credential lookup, child
processes, cancellation, persistence, and lifecycle state. The browser preview
uses synthetic state; a working preview alone does not prove native behavior.

## Where a contribution belongs

| Location | Responsibility |
| --- | --- |
| `crates/mobarust-core` | Secret-free session/settings/snippet/macro/audit models; connection/transfer state transitions; terminal batching |
| `crates/mobarust-ssh` | russh transport, per-hop trust/authentication, PTY channels, SFTP/SCP, files through a shell where SFTP is missing, SHA-256 on the server, forwarding, bounded remote editing/monitoring, X11 channels |
| `crates/mobarust-store` | Versioned atomic persistence; OpenSSH and profile import/export; validation and corruption refusal |
| `crates/mobarust-vault` | Native OS credential store and separate Argon2id/AES-GCM portable vault; zeroizing secret material |
| `crates/mobarust-network` | Bounded DNS/TCP/scan/ping/traceroute primitives, DNS records, Wake-on-LAN |
| `crates/mobarust-tls` | Certificate check with the system trust store or a trusted fingerprint, certificate viewer |
| `crates/mobarust-telnet` | Plaintext Telnet negotiation, transport, and lifecycle |
| `crates/mobarust-ftp` | FTP and FTPS: sign-in, checked certificates, lists, copies and a small pool of connections |
| `crates/mobarust-serial` | Serial configuration, transport, and recoverable device loss |
| `crates/mobarust-remote-desktop` | Versioned bounded helper frames, capability validation, credentials/control separation, process supervision |
| `apps/desktop/src-tauri/src/main.rs` | Tauri command registration, app stores/vaults, sanitized diagnostics, native pickers |
| `apps/desktop/src-tauri/src/{ssh,terminal,network,serial,telnet,remote_desktop}.rs` | Session/job managers, typed request validation, cancellation, event routing, cleanup |
| `apps/desktop/src-tauri/src/mosh.rs` | Starts `mosh-server` over SSH, then the installed `mosh-client` in a local terminal ([ADR 0060](adr/0060-mosh-through-the-installed-client.md)) |
| `apps/desktop/src-tauri/src/unix_commands.rs` | Downloads, checks and removes the Unix commands for Windows, and adds them to the `PATH` of terminals ([ADR 0065](adr/0065-unix-commands-on-windows.md)) |
| `apps/desktop/src-tauri/src/web_page/` | Web pages of devices in system views without the command bridge, with their own certificate, host and download rules ([ADR 0061](adr/0061-isolated-web-pages.md)) |
| `apps/desktop/src-tauri/src/agents/` | AI tools: `mobarust mcp` on standard input and output, the private socket or pipe, permissions, questions and their history ([ADR 0059](adr/0059-ai-tools-through-a-local-mcp-server.md)) |
| `apps/desktop/src/App.tsx` and focused `.ts` modules | Operator UI and interaction policies, including macro targets, paste confirmation, remote paths, and saved-session requests |
| `apps/desktop/src/{i18n,languages}.ts`, `src/locales/` | The texts of the interface in nine languages, by their English text ([ADR 0064](adr/0064-interface-languages.md)) |
| `apps/desktop/src-tauri/src/desktop_client.rs` | Hands a remote desktop to the app of the system, without a password |
| `tools/{rdp-helper,vnc-helper}` | The RDP and VNC engines, one process each, with loopback fixtures. Both are packaged ([ADR 0062](adr/0062-remote-desktops-in-tabs.md)) |
| `xtask` | Sanitized developer validation, helper staging, packaging/checksum/layout audits, benchmarks |
| `benchmarks`, `fuzz` | Synthetic in-memory probes and isolated fuzz targets |
| `site`, `tools/release-assets.mjs` | Static project presentation and installer/version/checksum validation |

The two helper tools have separate Cargo workspaces/lockfiles. This keeps their
crypto and picture decoders away from the SSH and portable-vault boundaries.

## Follow an SSH workflow

A saved profile contains host metadata, trust configuration, and opaque vault
references. The renderer creates a typed request. The native SSH manager
validates it and retrieves credentials inside Rust, then calls
`SshConnection::connect` or `connect_with_jump_chain`. Every hop verifies its
own key before authentication. The resulting connection opens PTY/SFTP or
forwarding channels. Bounded events route output/progress to the matching
terminal/transfer in the renderer.

SSH, Telnet and serial attachment replay retained startup output through the
same event stream as live text, under the session lock before live publication
is enabled. The frontend registers its listener before requesting attachment;
it does not replay a separate IPC response. [Ordering checks and limits](testing/terminal-attachment.md).

Terminal keyboard, paste and macro input shares a bounded FIFO per native ID.
Local PTY writes reserve one writer before running on a blocking worker;
queued actions recheck lifecycle bindings before dispatch. [Input recovery and
validation scope](testing/terminal-input.md).

A tab is one terminal. `tab-layouts.ts` keeps the split that is shown and the ones
that wait; terminals stay mounted, so moving a pane never touches its connection.
`marks.ts` answers which environment and icon a session has, and `guardOf` in
`App.tsx` is the one place that says whether an action has to ask first. Workspaces
and folder marks are part of the settings. Files of other programs are read in
`mobarust-store/src/import`. [Decision](adr/0057-environments-workspaces-and-imports.md).

Session closure uses a separate cancellation signal, observes in-flight
setup/reconnect work, and cleans up owned transfers/tunnels. EOF on a shell
does not discard a later exit status; normal shell exits and transport loss
follow different manager paths. Setup deadlines do not expire a healthy quiet
connection.

Remote files, terminal output, and helper messages remain untrusted. Editing
uses bounded reads and revision checks before complete-file promotion with
rollback attempts. See the [threat model](security/threat-model.md),
[SSH lab](testing/ssh-lab.md), and individual [decision records](adr/).

RDP/VNC interoperability, hardware serial behavior, signing, and full platform
runtime coverage are tracked separately in the [roadmap](../ROADMAP.md) and
[evidence matrix](testing/hardware-interoperability.md).
