import type { Terminal } from "@xterm/xterm";
import { t } from "./i18n.ts";

const TYPED_WITHIN_MS = 5000;
const MAX_ENCODED_LENGTH = 1_400_000; // About 1 MB of text.

const typedAt = new WeakMap<Terminal, number>();

/** Remembers when the user last typed in a terminal, also when it is in its own window. */
export function noteTyping(terminal: Terminal | undefined, data: string): void {
  // Moving the mouse over a program that follows it is not typing.
  // eslint-disable-next-line no-control-regex
  if (terminal && !/^\x1b\[<(?:3[2-9]|[4-9]\d|\d{3});/.test(data)) typedAt.set(terminal, performance.now());
}

/**
 * Lets programs put text on the clipboard (OSC 52) when the user allowed that
 * and just typed in the same terminal. Requests to read it are never answered.
 */
export function addRemoteCopy(terminal: Terminal, allowed: () => boolean, write: (text: string) => Promise<unknown>, onRefused: (reason: string) => void): void {
  let next: string | null = null;
  let writing = false;
  const flush = async () => {
    if (writing) return;
    writing = true;
    for (let text = next; text !== null; text = next) {
      next = null;
      await write(text).catch((error: unknown) => onRefused(String(error)));
    }
    writing = false;
  };
  terminal.parser.registerOscHandler(52, (data) => {
    const encoded = data.slice(data.indexOf(";") + 1);
    if (!allowed() || !data.includes(";") || !encoded || encoded === "?") return true;
    if (encoded.length > MAX_ENCODED_LENGTH) onRefused(t("The text is longer than 1 MB."));
    else if (performance.now() - (typedAt.get(terminal) ?? -Infinity) > TYPED_WITHIN_MS) onRefused(t("You had not typed there in the last 5 seconds."));
    else {
      try {
        next = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0)));
      } catch {
        return true; // Not text.
      }
      void flush();
    }
    return true;
  });
}
