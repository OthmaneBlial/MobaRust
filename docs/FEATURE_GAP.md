# Feature gap: MobaXterm workflows and MobaRust

**Updated 29 December 2026**, for `main`. MobaXterm behaviour comes from its public documentation,
not from running it. How each part was checked is in the [test matrix](TEST_MATRIX.md).

## Works in MobaRust

| MobaXterm workflow | In MobaRust |
| --- | --- |
| Tabs, splits, detached tabs | Tabs with rename, colors, pins and drag. Panes from any tab, moved, swapped and resized with keys. A terminal in its own window. Workspaces keep a set of tabs. |
| Session tree | Nested folders with drag and drop, tags, icons, colors, environments, favorites and recent sessions |
| Open a whole folder | Four at a time, with progress, cancel and retry, or only the ones you choose |
| Import of MobaXterm sessions | `.mxtsessions`, `.moba` and `MobaXterm.ini` with a preview. Also PuTTY, SecureCRT, CSV and OpenSSH |
| MultiExec | Broadcast to panes you choose, with a warning for production. A command on several servers with grouped results |
| SFTP browser beside the terminal | Beside the terminal or in two panels, follows the folder of the terminal, checked and resumable copies, drag in and out, your own editor |
| FTP | FTP and FTPS |
| SSH tunnels | Local, remote and SOCKS5, in a session or on their own, with a manager |
| SSH gateways and proxies | Jump hosts, SOCKS5, HTTP and proxy programs |
| Passwords and keys | System keychain or encrypted vault, saved logins, Bitwarden, 1Password, KeePassXC, PuTTY keys, certificates, agent and agent forwarding |
| Syntax highlighting | Sets for logs and network devices, and your own rules |
| Terminal logs | Text, HTML or raw, with file names and a size limit |
| Macros | Recorded or written, with a question before each run. Snippets with variables |
| X11 forwarding | To an X server that you install. MobaRust finds it |
| RDP and VNC | In a tab, also through SSH, with size, clipboard, files and full screen |
| Mosh, Telnet, serial | Mosh with the client you install. Telnet. Serial with BREAK and presets |
| Browser sessions | Web pages of devices in isolated tabs |
| Unix commands on Windows | BusyBox as a small download on request: a shell with `ls`, `grep`, `sed`, `awk` and about 170 more commands. Tried once on a Windows computer |
| Network tools | Ping, traceroute, port scan, DNS, certificates, Wake-on-LAN, subnets |
| Remote monitoring | For one server or many, with alarms of Prometheus, Zabbix, Checkmk and others |
| Portable edition | A folder next to the program |

## Missing

| MobaXterm workflow | State |
| --- | --- |
| A built-in X server | MobaRust uses one that you install, such as VcXsrv or XQuartz |
| Bash, `rsync` and `apt-get` on Windows | Use WSL, or MSYS2 with its own `pacman`. MobaRust offers both as terminals when they are installed |
| Sound, printers and drives in RDP | Files go over the clipboard only |
| Servers such as TFTP, HTTP or FTP inside the app | Not planned |
| Passwords of a MobaXterm export | Left out on purpose. They are encrypted for one computer |
| SecureCRT scripts | Not imported |

MobaRust has things MobaXterm does not describe: macOS and Linux versions, review of pasted text,
approval of the commands of AI tools, and signed updates without an account.
