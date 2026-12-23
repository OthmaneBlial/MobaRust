import { invoke } from "@tauri-apps/api/core";
import type { Highlighting, HighlightSpan } from "./terminal-highlight";

/** What the user chose about terminals. The same in the main window and in separate ones. */
export type TerminalBehavior = {
  copyOnSelect: boolean;
  rightClickPaste: boolean;
  confirmMultilinePaste: boolean;
  highlighting: Highlighting;
};

export const matchHighlights = (highlighting: Highlighting, lines: string[]) =>
  invoke<HighlightSpan[][]>("highlight_lines", { ...highlighting, lines });
