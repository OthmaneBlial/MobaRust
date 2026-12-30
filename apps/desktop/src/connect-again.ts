import type { Terminal } from "@xterm/xterm";
import type { WorkspaceTerminal } from "./workspace-terminal";
import { t } from "./i18n.ts";

/** A terminal tab where nothing runs. `busy` while it connects again because the user asked. */
export type SessionEnd = { failed: boolean; busy: boolean };

export function endOf({ status, remoteProtocol, connectingAgain }: Pick<WorkspaceTerminal, "status" | "remoteProtocol" | "connectingAgain">): SessionEnd | undefined {
  // Only SSH also connects again by itself. Nobody has to press anything then.
  const busy = Boolean(connectingAgain) || (status === "reconnecting" && remoteProtocol !== "ssh");
  return busy || status === "closed" || status === "error" ? { failed: status === "error", busy } : undefined;
}

/** The same tab with its next session. Its terminal stays, and so does what the user chose for it. */
export function connectedAgain({ id, label, pinnedLabel, pinned, color, highlight, detached }: WorkspaceTerminal, next: WorkspaceTerminal): WorkspaceTerminal {
  return { ...next, id, pinned, color, highlight, detached, ...(pinnedLabel ? { label, pinnedLabel } : {}) };
}

/**
 * Prepares a terminal for its next session. The text stays. What the last
 * program switched on goes, because that program can no longer switch it off:
 * its own screen, the mouse, a hidden cursor, colors and key modes.
 */
export function startAgain(terminal: Terminal, cursorBlinks: boolean): void {
  terminal.write([
    "\x18", // Drops a sequence that was cut off, such as half a title.
    // Outside a full-screen program this one would move the cursor into the old text.
    terminal.buffer.active.type === "alternate" ? "\x1b[?1049l" : "",
    "\x1b[?1000;1006l",
    "\x1b[!p",
    `\x1b[${cursorBlinks ? 5 : 6} q`,
    "\x1b]104\x07\x1b]110\x07\x1b]111\x07\x1b]112\x07",
    "\x1b[J",
    `\r\n\x1b[2m${t("Reconnected.")}\x1b[0m\r\n`,
  ].join(""));
}
