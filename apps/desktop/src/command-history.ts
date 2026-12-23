import type { IBuffer, Terminal } from "@xterm/xterm";
import { readUiPref, writeUiPref } from "./workspace-layout.ts";

const MAX_COMMANDS = 500;
const MAX_COMMAND_LENGTH = 4096;
const MAX_ROWS = 64; // Of one long line.
// "Password:", "Continue? [Y/n]". What follows is an answer, which may be secret, and no command.
const QUESTION = /[:?\uff1a\uff1f]\s*(?:[[(][^\])]*[\])]\s*)?$/;

export interface PastCommand { text: string; where: string; at: number }

// Commands can hold secrets, so they stay in memory and are gone when MobaRust quits.
let commands: readonly PastCommand[] = [];
const listeners = new Set<() => void>();
const replace = (next: readonly PastCommand[]) => { commands = next; listeners.forEach((listener) => listener()); };

export const commandHistory = {
  /** Newest first. */
  all: () => commands,
  subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  remove(text: string) { replace(commands.filter((command) => command.text !== text)); },
  clear() { replace([]); },
  enabled: () => readUiPref("commandHistory") !== "0",
  enable(on: boolean) { writeUiPref("commandHistory", on ? "1" : "0"); if (!on) this.clear(); },
};

interface Line {
  /** What stands before the text the user types, or null when nothing did and the output went on. */
  prompt: string | null;
  /** What was typed after it, or null after a key such as Tab or an arrow. */
  typed: string | null;
  where: string;
  /** What was on the screen at Enter: the text up to the cursor, the rows below it, and whether there was any text. */
  entered?: { text: string; below: string; echoed: boolean };
}
const states = new WeakMap<Terminal, { line?: Line; lastPrompt?: string }>();

/** A line that may take several rows, up to a column in its last row. */
function lineText(buffer: IBuffer, last: number, end?: number): string {
  let first = last;
  while (last - first < MAX_ROWS && buffer.getLine(first)?.isWrapped) first -= 1;
  let text = "";
  for (let row = first; row <= last; row += 1) text += buffer.getLine(row)?.translateToString(row < last || end === undefined, 0, row === last ? end : undefined) ?? "";
  return text;
}

/**
 * Follows what the user types or pastes in a terminal. The command itself is
 * read from the screen when its line ends. That covers completion and recalled
 * commands, and text that is typed without echo is never there to be read.
 */
export function followTyping(terminal: Terminal, data: string, where: string): void {
  if (!commandHistory.enabled()) return;
  let state = states.get(terminal);
  if (!state) {
    const created: { line?: Line; lastPrompt?: string } = state = {};
    states.set(terminal, state);
    terminal.onLineFeed(() => {
      const line = created.line;
      if (!line || terminal.buffer.active.type !== "normal") return;
      if (!line.entered) { if (!line.prompt?.trim()) line.prompt = null; return; }
      created.line = undefined;
      const text = finishedCommand(terminal, line);
      if (!text) return;
      created.lastPrompt = line.prompt!;
      replace([{ text, where: line.where, at: Date.now() }, ...commands.filter((command) => command.text !== text)].slice(0, MAX_COMMANDS));
    });
  }
  // Keys for a full-screen program, and Ctrl+C, Ctrl+D and Ctrl+Z.
  if (terminal.buffer.active.type !== "normal" || /^[\x03\x04\x1a]$/.test(data)) { state.line = undefined; return; } // eslint-disable-line no-control-regex
  // Reports about the mouse and the focus.
  if (/^\x1b\[(?:[IO]$|[<M])/.test(data)) return; // eslint-disable-line no-control-regex
  const buffer = terminal.buffer.normal;
  const row = buffer.baseY + buffer.cursorY;
  const before = lineText(buffer, row, buffer.cursorX);
  let line = state.line;
  if (!line || line.prompt === null || !before.startsWith(line.prompt)) {
    // Another line. A shell shows text that was typed early again, after its prompt.
    const early = line?.typed && before.endsWith(line.typed) ? line.typed : "";
    const prompt = state.lastPrompt && before.startsWith(state.lastPrompt) ? state.lastPrompt : before.slice(0, before.length - early.length);
    line = state.line = { prompt, typed: before === prompt + early ? early : null, where };
  }
  if (line.entered) return;
  // Shells take a bracketed paste as text, with the line breaks in it.
  const end = data.startsWith("\x1b[200~") ? -1 : data.search(/[\r\n]/);
  const text = end < 0 ? data : data.slice(0, end);
  line.typed = line.typed === null || /\p{Cc}/u.test(text) ? null : line.typed + text;
  if (end < 0) return;
  let below = "";
  for (let next = row + 1; next - row < MAX_ROWS && buffer.getLine(next)?.isWrapped; next += 1) below += buffer.getLine(next)!.translateToString(true);
  const echoed = (lineText(buffer, row) + below).trimEnd().length > line.prompt!.trimEnd().length;
  line.entered = { text: before.slice(line.prompt!.length), below, echoed };
}

function finishedCommand(terminal: Terminal, { prompt, typed, entered }: Line): string | null {
  if (!prompt?.trim() || QUESTION.test(prompt)) return null;
  const buffer = terminal.buffer.normal;
  const last = buffer.baseY + buffer.cursorY - 1;
  const line = lineText(buffer, last);
  // Some shells shorten the prompt of a finished line.
  let text = line.startsWith(prompt) ? line.slice(prompt.length)
    : entered!.text.trim() && line.trimEnd().endsWith(entered!.text.trimEnd()) ? entered!.text : "";
  // With the cursor in an upper row, the shell first moves down through the rest of the command.
  const under = buffer.getLine(last + 1)?.translateToString(true);
  if (under && entered!.below.startsWith(under)) text += entered!.below;
  // A prompt on the right side is still there, after a gap and up to the edge.
  else if (buffer.getLine(last)?.translateToString(true, terminal.cols - 2).trim()) text = text.slice(0, entered!.text.length) + text.slice(entered!.text.length).replace(/\s{3,}\S.*$/su, "");
  text = text.trimEnd();
  // Without echo before Enter, only the very text that was typed counts. Anything else is output.
  if (!entered!.echoed && text !== typed?.trimEnd()) return null;
  // Shells keep commands that start with a space out of their history too.
  return !text || text.length > MAX_COMMAND_LENGTH || /^\s|^[*\u2022\u25cf]+$/u.test(text) ? null : text;
}
