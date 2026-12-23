# ADR 0051: Find the X server and limit forwarded programs

Status: accepted, December 2026. Changes parts of
[ADR 0031](0031-explicit-x11-forwarding.md).

## Context

ADR 0031 asked for an exact display address and never looked at the desktop.
On macOS that address changes at every login. MobaRust also passed its random
key on to the X server, so forwarding only worked with an X server that checks
nothing, and it did not check the key itself.

## Decision

- X11 stays off until a session turns it on. A session may then say "find it":
  MobaRust looks for the X server when a program opens a window. It uses
  `$DISPLAY` if that names this computer, then the sockets in `/tmp/.X11-unix`,
  and on Windows the loopback ports 6000 to 6009. A display on another
  computer is never used. An address typed by hand still works.
- The server gets a random key per connection. Every program must show it.
  MobaRust reads the first message, compares the key and closes the channel if
  it is wrong. This happens before the X server is contacted.
- The key of the X server replaces it. It comes from `xauth`, never goes on a
  command line, to the server, to the interface or to a log.
- New sessions use limited access: `xauth generate … untrusted`. Such programs
  cannot read other windows or the keyboard. If the X server cannot do that,
  MobaRust refuses and names the other choice. It does not fall back by itself.
- Full access is a choice with a warning. Sessions saved before this choice
  existed keep it, because that is what they had.

## Limits

- An X server without any access control gives every program full access. The
  limited choice refuses there.
- Some programs do not run with limited access. That is a property of X11.
- MobaRust still has no X server of its own.

## Verification

Unit tests cover the key check with both byte orders, wrong, missing and cut
keys, and the display names of XQuartz. `forwards_x11_setup_to_a_disposable_xvfb_server…`
goes through a real OpenSSH server. The Linux app was tried with two Xvfb
servers, one with a key: `xclock` appeared, limited programs saw no XTEST or
SECURITY extension, a program without the key was refused.
