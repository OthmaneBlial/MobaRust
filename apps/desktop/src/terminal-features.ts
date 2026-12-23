import type { Terminal } from "@xterm/xterm";
import { keepFollowing } from "./terminal-follow";
import { addLinks } from "./terminal-link-opener";
import { addPromptMarks } from "./terminal-marks";

/** What every open terminal offers, in the main window and in a window of its own. */
export function addTerminalFeatures(terminal: Terminal): () => void {
  const stop = [keepFollowing(terminal), addLinks(terminal), addPromptMarks(terminal)];
  return () => stop.forEach((end) => end());
}
