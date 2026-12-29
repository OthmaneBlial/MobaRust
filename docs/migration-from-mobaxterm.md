# Migrate from MobaXterm

This guide is for version 0.3.1.

## Install and keep a copy of your export

1. Download the installer for your operating system and processor. The download
   notes explain installation, SHA-256 checks and the security prompts you may
   see with a preview build. [Install MobaRust v0.3.1](release/preview-notes.md#downloads)
2. In MobaXterm, right-click the sessions folder and choose **Export sessions
   from this folder**. Keep the `.mxtsessions` file and the original private
   keys you use. [MobaXterm export documentation](https://mobaxterm.mobatek.net/documentation.html)
3. In MobaRust, choose **Import sessions** in the session sidebar, or **Manage →
   Import from MobaXterm, PuTTY, SecureCRT or CSV**. Pick your `.mxtsessions` export, a single-session `.moba` file or
   `MobaXterm.ini` up to 1 MiB. Review the folders, targets and skipped entries before
   clicking **Import**. For a duplicate, choose **Skip**, **Keep both** or
   **Replace**. The importer accepts Windows-1252, UTF-8 and UTF-16 with a BOM.

SSH and SFTP bookmarks keep their folders, connection settings, login command,
SSH gateways and comments where the bookmark supplies them. A Windows key path
maps to the same file name under `~/.ssh` on this computer. When the importer
cannot find the file, the profile uses the SSH agent and its notes identify
the missing key. Add passwords or passphrases separately through **Credential
vault**, or choose them from Bitwarden or Vaultwarden there. Host trust and terminal preferences are set separately.

The import preview also offers direct Telnet, basic serial,
direct RDP and direct VNC bookmarks. Telnet is unencrypted. Imported serial profiles use
8 data bits, no parity, 1 stop bit and no flow control. Check the device path
and settings on the current machine. RDP keeps a supported resolution, color depth, username
and domain, and asks for the password when you connect. Bookmarks with gateways or security
options that MobaRust does not have are reported with a reason.

The import tests use generated files based on the community format study.
An imported gateway was used to connect to a real local OpenSSH server.
A file produced by MobaXterm itself still needs to be checked.
[MobaXterm format study](https://gist.github.com/Ruzgfpegk/ab597838e4abbe8de30d7224afd062ea) · [Test matrix](TEST_MATRIX.md)

## Open a session

1. Type part of a name in the sidebar and open the saved profile. To open a
   subset of a folder, use its group picker and select the hosts you need.
2. On the first connection, compare the displayed SHA-256 host fingerprint
   with the one supplied through a trusted channel by your server administrator,
   then choose **Trust and connect**. When you open a folder, MobaRust asks once
   for all of its new servers.
3. Once connected, open **Files** to browse the SSH server via SFTP. An SSH
   tab also shows a resizable Files panel beside the terminal. The panel
   remembers its width and whether it is open.

The box at the top of the window connects to `user@host:port` or
`user@[IPv6 address]:port` without saving. **New connection** has all the
options; give the connection a name there to save it. Right-click the server
list to create folders, and drag sessions to arrange them. Right-click a tab to
move its terminal to its own window.

For a PuTTY key, choose **Private key
path** and enter the path to the `.ppk`. PPK v2 and v3 are supported. MobaRust asks
for the passphrase of an encrypted file when it connects.
If a key exceeds the app's resource limit, use PuTTYgen to export it in
OpenSSH format. RSA, Ed25519 and ECDSA keys work, including `.pem` files from cloud providers.
[PPK decoder details](../vendor/ssh-key/MOBARUST_PATCH.md)

## Organize and use a workspace

- Open a profile editor to duplicate the saved settings or
  mark its row and tabs with a color on this device. Choose **Edit saved
  sessions** in the sidebar to move selected profiles or update their SSH
  username or private-key reference together.
- Split the window and choose **Broadcast** in the terminal bar. The marked panes get what you
  type, and Escape stops it.
- Open the terminal tab menu to **Save terminal output…**, or turn on **Settings → Session logs**
  to write a log of every terminal. One session can have its own choice in its editor.
- Fonts, colors and what a right click does are under **Settings**.
  [Keyboard shortcuts](keyboard-shortcuts.md)
- Mark a folder as production, so MobaRust asks before a broadcast or a command there.
  Save the open tabs as a workspace. Run one command on several servers.

## Troubleshoot a connection

| What you see | What to check |
| --- | --- |
| The host name cannot be resolved, or the connection is refused | Check the host, port and required network access. The **Diagnostics** view can run a DNS lookup or check a specific TCP port. |
| The SSH host key changed | Check the new fingerprint with the server administrator. Once you can verify it, make a fresh connection with the confirmed fingerprint and replace the old profile if appropriate. |
| A key or passphrase was refused | Check the private-key path, username and vault reference. A Windows path in an exported bookmark needs to point to a key on the current computer. |
| A silent SSH session stops responding | MobaRust sends a probe every 15 seconds when the profile leaves the keepalive interval blank. An explicit `0` disables the probes. Automatic reconnect keeps the current tab and its scrollback. |
| The remote file changed during an edit | Keep a copy of the draft, then use **Reload from server** to review the current file before overwriting it. There is also a **Save local draft…** action that writes a new UTF-8 file even when the SSH connection is unavailable. |
| The saved profile changed while its editor was open | Copy the edits you want to keep, then reopen the profile to work from the latest settings. |

### Programs with windows from a server (X11)

MobaXterm brings its own X server. MobaRust uses one that you install: XQuartz on macOS, VcXsrv or
WSLg on Windows, and the one of your desktop on Linux. Turn on **X11 forwarding** in the session.
MobaRust finds the display. If it does not, enter the address, such as `tcp://127.0.0.1:6000`, or a
`unix://` path on macOS and Linux. Programs on the server get limited access to your screen unless
you allow more. [XQuartz](https://www.xquartz.org/)

### Unix commands on Windows (newer)

MobaXterm brings `ls`, `grep`, `sed`, `awk` and more. In MobaRust, choose **Unix commands** in the
list beside the tabs. The first time, MobaRust downloads BusyBox (0.7 MB) from the site of its author,
then the terminal opens. Drives are `C:/` there, not `/drives/c`. Terminals with cmd and PowerShell
find most of the commands too, but PowerShell keeps its own `ls`, `cat` and a few more. There, `ls.exe`
runs the new one. With the data folder on a stick with exFAT or FAT32, only the Unix terminal has them.
**Settings → Terminal** updates and removes the commands.

BusyBox has no Bash, `rsync` or `apt-get`. WSL has all three. MSYS2 has the first two, and `pacman` for
packages. When they are installed, MSYS2 is in the same list, and **New WSL terminal** is beside
**New connection**.

### Where things are

| MobaXterm | MobaRust |
| --- | --- |
| MultiExec | **Broadcast**, or **Tools → Run a command on several servers** (newer) |
| MobaSSHTunnel | **Tunnels** at the top of the window |
| Local terminal with Unix commands | **Unix commands** in the list beside the tabs (newer) |
| Session, Settings, Macros | Right click on a session, **Settings**, **Tools → Macros** |
| Remote monitoring bar | **Monitor** at the top of the window |
| Network tools | **Tools → Network diagnostics** |
| Portable edition | `mobarust -p <folder>`, or a folder `portable-data` next to the program (newer) |
| Follow terminal folder | The same choice in the menu of the file panel (newer) |
| Browser, Mosh and FTP sessions | **New connection → Protocol** (newer) |

## Import an OpenSSH configuration

Choose **Import OpenSSH config** in the sidebar and enter an explicit config
path. The importer supports host aliases, host names, users, ports, identity
file references, keepalive intervals and port forwards. An imported forward that other
computers could reach does not start by itself. A `ProxyCommand` that needs no shell
comes along too and asks before it runs. A `ProxyJump` alias needs a matching
saved SSH profile for each hop. Review any skipped hosts and unsupported
directives after import.

## Back up or restore saved sessions

Choose **Export MobaRust sessions** in the sidebar and save the exported JSON
from the clipboard. Keep referenced private keys and vault entries separately.

If MobaRust reports a damaged session file, choose **Restore export** in the
sidebar and paste the saved JSON. MobaRust validates the export first and
shows the path to the preserved original after restoring your sessions. If
the catalog is from a newer release, open it with a compatible version.

## From PuTTY, SecureCRT or a spreadsheet

The same preview shows what will be imported,
finds duplicates and counts passwords without reading them.

| From | What to choose |
| --- | --- |
| PuTTY on Windows | A `.reg` export of `HKEY_CURRENT_USER\Software\SimonTatham\PuTTY\Sessions` |
| PuTTY on Linux or macOS | The folder `~/.putty/sessions` |
| SecureCRT | **Tools → Export Settings** as `.xml`, or the folder `Config/Sessions` |
| A spreadsheet | A `.csv` file whose first line names the columns: `name`, `host`, and if you like `protocol`, `port`, `username`, `folder`, `tags`, `notes` |

PuTTY keys in the `.ppk` format work as they are. Port forwards of PuTTY sessions come
along. SecureCRT port forwards, scripts, colors and fonts are not imported. **Manage → Export as CSV** writes the list back for a spreadsheet,
without passwords.

To see the hosts of `~/.ssh/config` without importing them, choose **Manage → Show the
hosts of an SSH config**. The group follows the file, and MobaRust never writes to it.
