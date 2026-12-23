import type { Terminal } from "@xterm/xterm";
import { keepFollowing } from "./terminal-follow";
import { addFolderReports } from "./terminal-folder";
import { addLinks } from "./terminal-link-opener";
import { dropLostDecorations, hideSelectionOutOfView } from "./terminal-drawing";
import { addPromptMarks } from "./terminal-marks";
import { addTerminalSearch } from "./terminal-search";
import { scrollWithWheel } from "./terminal-wheel";

/** What every open terminal offers, in the main window and in a window of its own. */
export function addTerminalFeatures(terminal: Terminal): () => void {
  const stop = [keepFollowing(terminal), dropLostDecorations(terminal), hideSelectionOutOfView(terminal), addLinks(terminal), addPromptMarks(terminal), addFolderReports(terminal), addTerminalSearch(terminal), scrollWithWheel(terminal)];
  return () => stop.forEach((end) => end());
}
