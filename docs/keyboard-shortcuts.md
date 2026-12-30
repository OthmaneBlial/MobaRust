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
| Search sessions | `Mod+Shift+S`, or another free key when a saved setting already uses it |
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
| Show who and where | `Cmd+Shift+L` | `Ctrl+Shift+L` |
| Focus mode | `Cmd+Shift+Enter` | `Ctrl+Shift+Enter` |
| Full screen | `Ctrl+Cmd+F` | `F11` |
| Two-panel file manager | `Cmd+Shift+E` | `Ctrl+Shift+E` |
| Previous / next prompt ([shell setup](shell-integration.md)) | `Cmd+Up` / `Cmd+Down` | `Ctrl+Up` / `Ctrl+Down` |
| Open a link in a terminal | `Cmd`+click | `Ctrl`+click |
| Copy / paste in a terminal | `Cmd+C` / `Cmd+V` | `Ctrl+Shift+C` / `Ctrl+Shift+V`, or `Ctrl+Insert` / `Shift+Insert` |

On Windows and Linux, plain `Ctrl+letter` keys typed at a prompt belong to the
shell. Add Shift there to reach the app shortcut: `Ctrl+Shift+N` opens a
terminal, `Ctrl+Shift+W` closes it, `Ctrl+Shift+K` opens a new connection and
`Ctrl+Shift+F` searches.

## Copy and paste

**Settings → Terminal** has these choices for every terminal:

- **Copy on select** copies text as soon as you select it in a terminal.
- **Right-click paste** pastes with the right button. If text is selected and
  copy on select is off, it copies that text instead. Without this choice a right
  click opens the menu, which has Copy and Paste too. The menu key always opens it.
- **Middle-click paste** is on for Linux, where it pastes the text you selected
  last in any window. On macOS and Windows it is off and pastes the clipboard.
- **Ctrl+C copies, Ctrl+V pastes** is for Windows and Linux and is off. `Ctrl+C`
  still stops a program when no text is selected. `Ctrl+V` then no longer reaches
  the shell.

A program that uses the mouse, such as vim, tmux or mc, gets the right and middle
clicks. Hold Shift to paste there. Text with several lines or hidden characters is
shown before it is sent, whichever way you paste it.

The wheel, the scrollbar, `Shift+PageUp` and `Shift+PageDown` move through older
output, also while a program prints. `Ctrl+PageUp` and `Ctrl+PageDown` go to the program
in the terminal. To change tabs with them instead, enter them under **Settings →
Keyboard**.

When a server wants to send files with `sz`, or waits for them with `rz`, a bar above
the terminal asks. `Ctrl+C` refuses, and cancels a transfer that runs. **Go to the
file transfer** in the terminal menu and in the command palette leads to its buttons,
and Escape leads back.

In text fields the menu of your system has Cut, Copy and Paste. On Windows and
Linux `Ctrl+Insert`, `Shift+Insert` and `Shift+Delete` copy, paste and cut there.
In a terminal `Shift+Delete` goes to the program.

## Find in a terminal

The **Search terminal** key opens a bar above the terminal, also in a terminal
with its own window. It searches everything the terminal still holds, marks every
match and shows which one you are at, for example `3/12`. New output is searched
while the bar is open.

`Enter` goes to the next match, `Shift+Enter` to the previous one and `Escape`
closes the bar. The current match is selected, so you can copy it.

- **Aa** tells capital and small letters apart.
- **.\*** reads the text as a regular expression, for example `error|failed` or
  `^\d+ `. `^` and `$` are the start and end of a line, also of a long line that
  takes several rows. If an expression is wrong, the bar says why.
  Look-around and references to earlier groups are not supported: without them
  no expression can freeze the window.

A search keeps the newest 100,000 matches. The count then ends with `+`.

## Dialogs and text size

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

Outside a terminal, the same keys change the size of the whole interface, from 100 to 200 %,
and `Mod+0` goes back to 100 %. A remote desktop keeps these keys for itself.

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

## File lists

A click chooses a file. `Cmd` click (`Ctrl` click on Windows and Linux) adds or
removes one, and `Shift` click takes everything in between.

| Keys | Action |
| --- | --- |
| Arrows, `PageUp`, `PageDown`, `Home`, `End` | Move; with `Shift` choose a range |
| `Space` | Add or remove the current file |
| `Cmd+A` / `Ctrl+A` | Choose all |
| `Enter` | Open a folder or edit a file |
| `Backspace` | Parent folder |
| `F2` | Rename |
| `F5` | Copy to the other side of the two-panel file manager |
| `F6` | Go to the other side |
| `Delete`, or `Cmd+Backspace` on a Mac | Delete on the server, after a question |
| `Shift+F10` | Menu of the chosen files |
| Letters | Go to the next name that starts with them |

## Web pages of devices

| Keys | Action |
| --- | --- |
| `F6` | From the page to its address, and back |
| `Enter` in the address | Open it |

## Remote desktops

A click into the screen sends the keyboard there. `Tab`, `Escape` and the shortcuts of
MobaRust go to the remote computer too.

| Key | What it does |
| --- | --- |
| `Ctrl+F6` | Leave the screen for its toolbar |
| Copy key (`Cmd+C`, or `Ctrl+C`) | Copy there, and bring the text here when the clipboard is shared |

On a Mac, `Cmd` with a letter becomes `Ctrl` on a Windows or Linux computer. **Send keys** in
the toolbar has `Ctrl+Alt+Delete`, the Windows key and others that the system keeps for itself.
