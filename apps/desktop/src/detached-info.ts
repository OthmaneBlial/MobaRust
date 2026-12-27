import type { ITheme } from "@xterm/xterm";
import type { HighlightSettings } from "./terminal-syntax";

/** What Settings change in a terminal. Sent to terminals in their own window as it changes. */
export type TerminalLook = {
  theme: ITheme;
  fontFamily: string;
  fontSize: number;
  cursorBlink: boolean;
  scrollback: number;
  highlight: HighlightSettings;
};

export const TERMINAL_LOOK_EVENT = "terminal://look";

export type DetachedInfo = TerminalLook & {
  nativeId: string;
  protocol: "ssh" | "telnet" | "serial" | null;
  title: string;
  seed: string;
};

export const DETACH_STORAGE_PREFIX = "mobarust.detach.";

/** Same filter the native side uses to build the window label. */
export function detachKey(terminalId: string): string {
  return terminalId.replace(/[^A-Za-z0-9_-]/g, "");
}
