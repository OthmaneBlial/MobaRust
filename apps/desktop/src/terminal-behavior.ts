import { invoke } from "@tauri-apps/api/core";
import type { Highlighting, HighlightSpan } from "./terminal-highlight";

/** What the user chose about terminals. The same in the main window and in separate ones. */
export type TerminalBehavior = {
  copyOnSelect: boolean;
  rightClickPaste: boolean;
  middleClickPaste: boolean;
  ctrlCopyPaste: boolean;
  confirmMultilinePaste: boolean;
  /** Set by the environment of the session; every paste asks. */
  confirmEveryPaste?: boolean;
  highlighting: Highlighting;
};

/** Without a choice, the middle button pastes on Linux only, as people expect there. */
export const middleClickPastes = (choice: boolean | undefined) => choice ?? navigator.platform.includes("Linux");

export const matchHighlights = (highlighting: Highlighting, lines: string[]) =>
  invoke<HighlightSpan[][]>("highlight_lines", { ...highlighting, lines });
