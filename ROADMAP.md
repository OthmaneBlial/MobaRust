# MobaRust roadmap

**Positioning:** always keep **Free, open-source MobaXterm alternative built with Rust**.

What works today is in the [README](README.md). This page lists what is missing, in the order it will
be done, and what each part needs before it is finished. It has no dates on purpose.

| | Missing | Main thing it needs |
| --- | --- | --- |
| 1 | [Signed installers](#1-signed-installers) | Certificates that only the maintainer can get |
| 2 | [Tries on real computers](#2-tries-on-real-computers) | People with Windows, Linux and real servers |
| 3 | [Sound from a remote desktop](#3-sound-from-a-remote-desktop) | Code in the RDP helper |
| 4 | [Unix commands on Windows](#4-unix-commands-on-windows) | More tries on real Windows computers |
| 5 | [A built-in X server](#5-a-built-in-x-server) | A separate server program for Windows |
| 6 | [Package managers](#6-package-managers) | Signed installers, then a submission to each store |

## 1. Signed installers

**Today:** Windows shows SmartScreen and macOS blocks the first start, because no installer carries
the signature of a known publisher. Every release has SHA-256 checksums. `update.json` is signed, but
that protects updates inside the app and not the first download.

### Mac

- [ ] Maintainer: join the Apple Developer Program and create a **Developer ID Application** certificate
- [ ] Maintainer: create an App Store Connect API key for notarization
- [ ] Sign both remote desktop helpers, then the app, with the hardened runtime
- [ ] Add only the entitlements that a test shows to be necessary
- [ ] Notarize the app and the DMG for both kinds of Mac, and staple the tickets
- [ ] Sign the `.app.tar.gz` of the update the same way

**Finished when** a downloaded DMG opens on a Mac that never had MobaRust, without a detour through
System Settings, `spctl --assess` accepts the app, and RDP and VNC still open in the signed app.

### Windows

- [ ] Maintainer: choose where the certificate comes from

  | Way | Good to know |
  | --- | --- |
  | [SignPath Foundation](https://signpath.org/terms) | Free for open source. The publisher shown is SignPath Foundation. It needs an automatic build from this repository, and it refuses tools that look for security holes, so ask first about the port check in the network tools. |
  | [Azure Artifact Signing](https://learn.microsoft.com/azure/artifact-signing/quickstart) | Paid every month. Open to organizations in a list of countries, and to single developers only in the United States and Canada. |
  | A certificate from a certificate authority | Paid every year. The key stays on a hardware token or in a cloud service. |

- [ ] Sign `mobarust.exe`, both helpers, the setup and the uninstaller, with a timestamp
- [ ] Put the same signed files into the portable ZIP

**Finished when** Windows shows the name of the publisher for each of these files and `signtool verify`
accepts them. SmartScreen can still warn at first: it
[learns to trust a publisher](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation)
from downloads, and no certificate skips that.

### Linux

- [ ] Maintainer: create a release key and publish its public half on the website and in this repository
- [ ] Sign the RPMs, the AppImages and the checksum files with it

**Finished when** `rpm -K` accepts the RPMs, and the install page shows how to check the other files.

### All systems

- [ ] Keep every certificate and key out of the repository, the logs and the packages
- [ ] Make the release stop when a signature is missing
- [ ] Remove "not signed" from the README, the website and the release notes

## 2. Tries on real computers

**Today:** most work was tried in the Linux app in a container and on a Mac. On Windows the newest
parts were compiled, and the app was only started to show its version.

- [ ] **Windows:** install, open PowerShell, cmd, WSL and SSH, get and remove the Unix commands, copy files, open a remote desktop, update, uninstall
- [ ] **Linux:** the same on Ubuntu and Fedora, with Wayland and X11, and with the native file dialogs
- [ ] **Mac:** the same on Apple silicon and Intel
- [ ] **Remote desktops:** Windows, RD Gateway, GNOME Remote Desktop, macOS Screen Sharing
- [ ] **Devices:** switches and routers with old algorithms or only an RSA host key, BusyBox, Dropbear, serial adapters
- [ ] **File servers:** FileZilla Server, IIS, printers with FTP, and copies of hundreds of gigabytes
- [ ] **Imports:** files that MobaXterm, SecureCRT and PuTTY wrote themselves, not files made for the tests
- [ ] **Password managers and proxies:** 1Password, `cloudflared` and `aws ssm` with real accounts
- [ ] **AI tools:** each client in the [guide](docs/ai-tools.md)
- [ ] **Comfort:** several monitors, a screen reader, sleep and wake, weeks of daily use
- [ ] **Languages:** a native speaker reads each translation

**Finished when** each line has a result with system and version in the
[test matrix](docs/TEST_MATRIX.md). You can help: try one line and
[open an issue](https://github.com/OthmaneBlial/MobaRust/issues) with what happened.

## 3. Sound from a remote desktop

**Today:** RDP opens in a tab with picture, keyboard, mouse, clipboard and files. Sound is refused. The
RDP library that MobaRust uses can already receive it.

- [ ] Turn on the sound channel in the RDP helper and play the sound there, on Windows, Mac and Linux
- [ ] Leave the microphone out. The same part of the library brings it, and it needs its own decision
- [ ] Check the license and the known problems of the audio library that this adds
- [ ] Add a switch per session, off by default, and a mute button in the tab
- [ ] Keep only a short piece of sound in memory, so a slow line skips instead of falling behind
- [ ] Keep the desktop running when the computer has no sound device or it disappears
- [ ] Test with a disposable xrdp server, then with a real Windows server

**Finished when** a video on a Windows server plays with sound in the tab on all three systems, and mute,
reconnect and a removed headset do not disturb the picture.

VNC stays silent: the protocol has no common way to send sound.

## 4. Unix commands on Windows

**Today:** the code is there and was tried once on a Windows computer. One click downloads
BusyBox and opens its shell. Without it, MobaRust offers WSL, Git Bash, MSYS2 and Cygwin when they are
installed.

- [x] Take a maintained set with a free license as the base: [BusyBox for Windows](https://frippery.org/busybox/).
      Why it is not Coreutils for Windows from Microsoft is in [ADR 0065](docs/adr/0065-unix-commands-on-windows.md)
- [x] Find the parts it lacks and decide for each one. The shell, `sed`, `awk` and `less` are in it. Bash
      and `rsync` are left out, because WSL and MSYS2 have them
- [ ] Offer the set as an optional download, checked by its hash, so the installer stays small
- [ ] Put the commands on the `PATH` of MobaRust terminals only, and leave Windows as it is
- [ ] Add **Unix commands** to the list of terminals, and a button that updates or removes the set
- [x] List the licenses in the [notices](NOTICE)

**Finished when** a new Windows computer without WSL gets a terminal in which
`ls -la | grep log | sort` works after one click, and removing the set leaves nothing behind.

## 5. A built-in X server

**Today:** X11 forwarding works with a server that you install: VcXsrv on Windows, XQuartz on a Mac, and
the one that Linux already has.

- [ ] Windows: offer VcXsrv as an optional download. It has the GPL 3 license, so it stays a separate
      program with its own license and a link to its source
- [ ] Mac: XQuartz has its own installer, so guide people to it and find it after the installation
- [ ] Start the server with the first session that needs it, and stop it with the last one
- [ ] Give each start its own access cookie and accept connections from this computer only
- [ ] Share the clipboard only after a yes, and draw sharply on screens with scaling
- [ ] Say clearly what is wrong when the server is missing, busy or has crashed
- [ ] Write down the decision, as [ADR 0031](docs/adr/0031-explicit-x11-forwarding.md) asks

**Finished when** `xclock`, a terminal and a large program such as an IDE open from a Linux server on a
new Windows computer after one click, and no server keeps running after MobaRust closes.

## 6. Package managers

**Today:** recipes for Homebrew, Scoop, WinGet, Chocolatey and the Arch User Repository are ready. None
was submitted.

- [ ] Sign the installers first. The main Homebrew list takes only notarized apps
- [ ] Fill in the recipes from the release and run the check of each store, as in the
      [packaging guide](docs/release/packaging.md)
- [ ] Maintainer: submit them with an account at each store

**Finished when** `brew`, `winget`, `scoop`, `choco` and an AUR helper install MobaRust, and the
[README](README.md) shows the five commands.

## Smaller things

- Printers and drives in a remote desktop. Files go through the clipboard today.
- Edit the host and port of a saved session, and keep the old output when a terminal connects again.
- XMODEM and YMODEM, once a maintained library with a free license exists.
- Terminals that keep running after the window closes.

Not planned: TFTP, HTTP or FTP servers inside the app, and reading the passwords in a MobaXterm export.

## Rules

- A box is ticked after somebody saw it work. Compiled is not tested.
- Run `cargo xtask check` and `cargo xtask pre-push-check` on your computer before a push.
- The GitHub workflows stay disabled. Enable "Release installers" only for an authorized tag, then
  disable it again.
- Tests use disposable servers on this computer, never personal SSH settings, keys or agents.
