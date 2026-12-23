import type { Terminal } from "@xterm/xterm";
import { keepFollowing } from "./terminal-follow";
import { addLinks } from "./terminal-link-opener";
import { dropLostDecorations, hideSelectionOutOfView } from "./terminal-drawing";
import { addPromptMarks } from "./terminal-marks";
import { addTerminalSearch } from "./terminal-search";

/** What every open terminal offers, in the main window and in a window of its own. */
export function addTerminalFeatures(terminal: Terminal): () => void {
  const stop = [keepFollowing(terminal), dropLostDecorations(terminal), hideSelectionOutOfView(terminal), addLinks(terminal), addPromptMarks(terminal), addTerminalSearch(terminal)];
  return () => stop.forEach((end) => end());
}
