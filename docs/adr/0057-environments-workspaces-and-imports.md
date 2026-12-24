# ADR 0057: Environments, workspaces and session lists

Status: accepted, 24 December 2026

## Context

With many tabs open, the wrong command in the wrong terminal is the most expensive
mistake the program can help with. An accent color did not say what it stood for and
stopped nothing. Splits belonged to the window, so showing another tab took them apart.
Sessions could come only from MobaXterm and OpenSSH.

## Decision

- An **environment** is a name, a color and two switches, for a session or a folder. A
  session uses its own, otherwise that of the closest folder. The name is always
  written: on the pane, the tab, the list and the separate window. Color only helps.
- An environment can be **guarded**, and Production is by default. Then every paste is
  reviewed, and macros, broadcast, reconnecting, closing, deleting and replacing files
  ask once more. These guards are against mistakes. They are not an access control:
  the server decides what a user may do, and anyone who can edit the session can remove
  the mark. Local sessions do not inherit marks from folders.
- **Broadcast** has a list of receivers. A pane that is not on it says so and why, and
  typing there goes only to that pane. New, joined and guarded panes are never added by
  the program, "Select all servers" included.
- A tab is one terminal. A **split** is a group of tabs; the window shows one group and
  keeps the others as they are. Moving a pane changes the group and never the
  connection. Up to nine sessions can open as one grid.
- A **workspace** is saved in the settings: tab names, colors, splits, the ids of saved
  sessions, and the shell and folder of plain local tabs. It holds no addresses, keys,
  passwords or commands. A tab that is not a saved session is left out and named. It
  opens with all tabs waiting, or connects them, with new host keys reviewed once for
  all. The tabs of the last run use the same form.
- **Imports** find the format from the text of the file. PuTTY, SecureCRT and CSV end
  in the preview that MobaXterm files had. Password fields are counted and dropped
  before anything reaches the interface. Links inside a chosen folder are not followed,
  and size, depth and number of files have limits.
- The **SSH config group** shows the hosts of one file the user names. It is off by
  default. The file is read when the window becomes active, and is never written.
- Closing a tab with a live connection asks, and so does quitting. The question can be
  turned off, except for guarded sessions.
- The administrator window on Windows is started by the system after its own question.
  MobaRust runs without those rights, so it cannot show that shell in a tab or control
  it.

## Consequences

- `settings.json` has new optional fields. Files of older versions load unchanged. An
  older version refuses settings with fields it does not know, as before.
- A session reached through the SSH config group has no saved host key. MobaRust asks
  about it once for each start, until the host is saved as a session.
- SecureCRT tunnels, and the scripts and terminal colors of SecureCRT and PuTTY, are not
  imported. The preview names what was left out.
