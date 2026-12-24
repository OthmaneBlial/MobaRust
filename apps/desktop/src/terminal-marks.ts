import type { IMarker, Terminal } from "@xterm/xterm";
import { matchesShortcut } from "./keyboard-shortcuts.ts";
import { terminalBufferText } from "./terminal-output.ts";
import { t } from "./i18n.ts";

const MAX_PROMPTS = 1000;
export const NO_PROMPT_MARKS = t("This shell does not mark its prompts. “Shell integration” in the MobaRust documentation shows the lines to add.");

interface Position { marker: IMarker; column: number }
interface PromptMarks {
  /** Shows the nearest prompt above (-1) or below (1) the top of the view. False when the shell marks none. */
  jump(direction: -1 | 1): boolean;
  /** What the last command printed so far, or null when the shell does not mark its commands. */
  lastOutput(): string | null;
}

const marksOf = new WeakMap<Terminal, PromptMarks>();
export const promptMarks = (terminal: Terminal | undefined) => terminal && marksOf.get(terminal);

/**
 * Remembers where prompts and command output begin. Shells that are set up for
 * it say so with OSC 133: A before a prompt, C when a command starts and
 * D;<exit code> when it ends. See docs/shell-integration.md.
 */
export function addPromptMarks(terminal: Terminal): () => void {
  let prompts: IMarker[] = [];
  let waiting: IMarker | undefined; // The prompt where nothing was run yet.
  let run: { prompt: IMarker; start: Position; end?: Position } | undefined;

  const normal = terminal.buffer.normal;
  const here = (): Position => ({ marker: terminal.registerMarker(0), column: normal.cursorX });
  const addPrompt = (offset: number) => {
    const marker = terminal.registerMarker(offset);
    prompts = [...prompts.filter((prompt) => !prompt.isDisposed), marker];
    if (prompts.length > MAX_PROMPTS) prompts.shift()?.dispose();
    return marker;
  };
  const showFailure = (marker: IMarker, code: number) => {
    terminal.registerDecoration({ marker })?.onRender((element) => {
      if (element.firstChild) return;
      element.classList.add("terminal-mark");
      const sign = document.createElement("span");
      sign.title = t("Exit code {code}", { code });
      element.append(sign);
    });
  };

  const osc = terminal.parser.registerOscHandler(133, (data) => {
    if (terminal.buffer.active.type !== "normal") return true;
    const [kind, detail] = data.split(";");
    if (kind === "A") {
      // A prompt that is only drawn again stays one prompt.
      if (!waiting || waiting.isDisposed || waiting.line !== normal.baseY + normal.cursorY) waiting = addPrompt(0);
    } else if (kind === "C") {
      run?.start.marker.dispose();
      run?.end?.marker.dispose();
      // Clearing the screen also clears the mark of the prompt that stays.
      run = { prompt: waiting && !waiting.isDisposed ? waiting : addPrompt(normal.cursorY ? -1 : 0), start: here() };
      waiting = undefined;
    } else if (kind === "D" && run && !run.end) {
      run.end = here();
      const code = Number.parseInt(detail, 10);
      if (code) showFailure(run.prompt, code);
    }
    return true;
  });

  const marks: PromptMarks = {
    jump(direction) {
      const lines = prompts.map(({ line }) => line).filter((line) => line >= 0);
      const target = direction < 0 ? lines.filter((line) => line < normal.viewportY).at(-1) : lines.find((line) => line > normal.viewportY);
      if (target !== undefined) terminal.scrollToLine(target);
      return lines.length > 0;
    },
    lastOutput() {
      if (!run || run.end?.marker.isDisposed) return run ? "" : null;
      const { start, end } = run;
      // The beginning can be gone because of long output, or because the command cleared the screen.
      const full = normal.length >= terminal.rows + (terminal.options.scrollback ?? 0);
      const from = start.marker.isDisposed ? { line: full ? 0 : normal.baseY, column: 0 } : { line: start.marker.line, column: start.column };
      const to = end ? { line: end.marker.line, column: end.column } : { line: normal.baseY + normal.cursorY, column: normal.cursorX };
      return terminalBufferText(normal, from, to).replace(/\n$/, "");
    },
  };
  marksOf.set(terminal, marks);

  const onKeyDown = (event: KeyboardEvent) => {
    const direction = matchesShortcut(event, "Mod+ArrowUp") ? -1 : matchesShortcut(event, "Mod+ArrowDown") ? 1 : 0;
    if (!direction || terminal.buffer.active.type !== "normal" || !marks.jump(direction)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  terminal.element?.addEventListener("keydown", onKeyDown, true);
  return () => { osc.dispose(); terminal.element?.removeEventListener("keydown", onKeyDown, true); };
}
