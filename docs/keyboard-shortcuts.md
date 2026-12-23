# Keyboard shortcuts

MobaRust keeps shortcuts in the typed, secret-free application settings. They
can be edited in **Settings → Keyboard shortcuts**, imported/exported with the
settings document, and reset to the defaults without affecting sessions or the
credential vault.

## Defaults

| Action | Default |
| --- | --- |
| New terminal | `Mod+N` |
| New connection (SSH or another protocol) | `Mod+K` |
| Command palette | `Mod+Shift+P` |
| Close tab | `Mod+W` |
| Next tab | `Ctrl+Tab` |
| Previous tab | `Ctrl+Shift+Tab` |
| Split right | `Mod+Shift+ArrowRight` |
| Split down | `Mod+Shift+ArrowDown` |
| Focus pane | `Mod+1` |
| Search terminal | `Mod+F` |
| Toggle sidebar | `Mod+Shift+B` |
| Open macros | `Mod+Shift+M` |
| Disable broadcast | `Escape` |

These work everywhere, including at a terminal prompt, and are fixed:

| Action | macOS | Windows and Linux |
| --- | --- | --- |
| Go to tab 1–9 | `Ctrl+1`–`9` | `Alt+1`–`9` |
| Move tab left / right | `Ctrl+Shift+PageUp` / `PageDown` | same |
| Rename tab | `Cmd+Shift+R` | `Ctrl+Shift+R` |
| Reopen closed tab | `Cmd+Shift+T` | `Ctrl+Shift+T` |
| Move between panes | `Cmd+Option+Arrow` | `Alt+Arrow` |
| Resize pane | `Cmd+Ctrl+Arrow` | `Alt+Shift+Arrow` |
| Swap with next pane | `Cmd+Shift+X` | `Ctrl+Shift+X` |
| Broadcast input | `Cmd+Shift+D` | `Ctrl+Shift+D` |
| Command history | `Cmd+Shift+H` | `Ctrl+Shift+H` |
| Focus mode | `Cmd+Shift+Enter` | `Ctrl+Shift+Enter` |
| Previous / next prompt ([shell setup](shell-integration.md)) | `Cmd+Up` / `Cmd+Down` | `Ctrl+Up` / `Ctrl+Down` |
| Open a link in a terminal | `Cmd`+click | `Ctrl`+click |
| Copy / paste in a terminal | `Cmd+C` / `Cmd+V` | `Ctrl+Shift+C` / `Ctrl+Shift+V` |

On Windows and Linux, plain `Ctrl+letter` keys typed at a prompt belong to the
shell. Add Shift there to reach the app shortcut: `Ctrl+Shift+N` opens a
terminal, `Ctrl+Shift+W` closes it, `Ctrl+Shift+K` opens a new connection and
`Ctrl+Shift+F` searches.

In the broadcast dialog, the arrow keys move, Space chooses a terminal and
Enter starts. The pane keys apply only while the view is split.

In the box at the top of the window, type `user@host` and press Enter to connect
without saving. In **New connection**, the **Host** field takes the same text:
Enter fills in the user and port, and a second Enter connects.

While a terminal has focus, standard zoom keys remain available even though
xterm uses an internal editable element: `Mod+=` or `Mod++` increases the font,
`Mod+-` decreases it, and `Mod+0` resets it to 13 px. `Ctrl` (or `Cmd` on macOS)
with the mouse wheel does the same. The value is bounded to
8–32 px and persisted as an ordinary non-secret appearance setting.

`Mod` means Command on macOS and Control on Windows/Linux. Settings shows the
real key for your system and accepts it. Changing tabs uses `Ctrl+Tab` on every
system because macOS keeps `Cmd+Tab` for switching applications. The other tokens
are explicit: `Ctrl`, `Alt`, `Shift`, `Tab`, `Escape`, `Enter`, `Backspace`,
`Delete`, `Space`, `ArrowUp`, `ArrowDown`, `ArrowLeft`, `ArrowRight`, or one
ASCII letter/digit. Tokens are separated with `+`, for example
`Mod+Shift+ArrowRight`.

MobaRust rejects malformed shortcuts, repeated modifiers, contradictory
`Mod+Ctrl` combinations, and effective collisions. Modifier order and letter
case do not create a second usable shortcut, so those forms are also treated
as collisions.

Shortcuts do not intercept typing in inputs, textareas, selects, or editable
content. The command palette remains searchable with the keyboard, and the
Help screen renders the current values rather than stale hard-coded hints.

Escape is always retained as a safety action: it closes transient overlays and
cancels macro recording/runs or broadcast input when active. A custom
**Disable broadcast** shortcut can be configured as an additional emergency
action; it never sends data to a terminal.

Shortcut handling is UI-only. It does not expose credentials, shell access, or
remote protocol bytes to the frontend. Settings migration supplies these
defaults when an older settings document has no keyboard section.
