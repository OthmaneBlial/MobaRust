# ADR 0037: Show a terminal in its own window without moving its session

## Status

Accepted and implemented for local, SSH, Telnet and serial terminals, and
extended to live RDP and VNC remote desktop tabs using direct per-session
channel re-binding.

## Decision

The main window keeps the terminal, its scrollback and its session. A separate
window is a second screen for it: it receives a copy of the current contents,
then every piece of output the main terminal writes, and sends back typed text,
approved pastes, its size and the wish to connect an ended session again. That
happens in the main window, which comes to the front when it has to ask
something. The main terminal takes the size of the separate one, so programs
such as `top` see the real window.

Live RDP and VNC tabs use a distinct window prefix (`desktop-detached-<sessionId>`)
and capability file (`capabilities/detached-desktop.json`, limited to
`core:event:default`). Rather than mirroring RGBA pixels through the main
window, `RemoteDesktopManager` swaps the active IPC event `Channel` between the
main window and the detached window via `remote_desktop_detach` /
`remote_desktop_attach`, replays cached non-secret state (`capabilities`,
`state`, `cursor`, `clipboard`, `files`, `fileProgress`), and forces a full
framebuffer snapshot with a bumped generation. Because `build.rs` does not
define a Tauri app command manifest, every `remote_desktop_*` command checks
`window.label()` via `authorize_remote_desktop_caller()` so a detached desktop
window may only access its single UUID `session_id` and may not call
`start`, `stop`, `offer_files`, `save_files`, or `system_client`. File pickers
and external-client actions are proxied to `main` via events. Certificate and
sign-in prompts, and **Connect again**, reattach back to `main`. A connection the
helper restores by itself stays in the separate window: xrdp drops the connection
at every change of size, so coming back would close the window right after it opened.

Closing the separate window brings the terminal back. It never closes the
session. Closing the tab closes the separate window, and closing the main window
exits the application.

Text typed in a separate window goes only to its own terminal, even while a
broadcast runs. A broadcast from the main window still reaches a detached
terminal that was chosen for it.

The window has its own capability file, limited to events. It cannot open
windows or read sessions, settings or credentials through a plugin command.

## Why

Session ownership, reconnects, logging, search and broadcast all live in the
main window. Moving a session between windows would need a second copy of that
logic and could lose output during the move.

## Consequences

Output reaches a separate window through the main one. If the main window is
busy, both are delayed. Detached windows are not restored on the next launch;
their terminals reopen as tabs when tab restore is on.

## Verification

Checked in the real application on Debian with Wayland against a loopback SSH
server: scrollback copy, typing, resizing, zoom, the multi-line paste warning,
broadcast into a detached terminal, closing the separate window, its tab and the
main window. An isolated macOS copy covered opening, typing, size and bringing a
local terminal back. Windows was not checked by hand.
