import { emitTo, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { SerializeAddon } from "@xterm/addon-serialize";
import type { ITerminalOptions, Terminal } from "@xterm/xterm";
import type { SessionEnd } from "./connect-again";
import type { Environment } from "./marks";
import type { TerminalBehavior } from "./terminal-behavior.ts";
import type { Look } from "./theme.ts";
import { createOrderedSender } from "./terminal-input.ts";

// A detached terminal keeps its session, scrollback and safety checks in the
// main window. Its own window shows a copy and sends back what the user does.

export type DetachedOptions = {
  label: string;
  look: Look;
  /** What the user chose. A font from the fonts folder is loaded in each window. */
  font: string;
  terminal: Pick<ITerminalOptions, "fontSize" | "fontFamily" | "cursorBlink" | "scrollback" | "theme" | "minimumContrastRatio">;
  behavior: TerminalBehavior;
  /** The shortcut that opens the search. */
  findKeys: string;
  /** The session whose file transfers the window shows. */
  transferId: string | null;
  /** Shown in a strip, with the server of the terminal. */
  environment?: Environment;
  place: string;
  /** Set when the session is over. */
  ended?: SessionEnd;
};
export type DetachedInit = { options: DetachedOptions; screen: string; cols: number; rows: number };
export type DetachedMessage =
  | { kind: "ready" }
  | { kind: "attach" }
  | { kind: "input"; data: string }
  | { kind: "paste"; text: string }
  | { kind: "resize"; cols: number; rows: number }
  | { kind: "zoom"; action: "increase" | "decrease" | "reset" }
  | { kind: "reconnect" };

const LABEL_PREFIX = "detached-";
export const DETACHED_MESSAGE = "detached://message";
export const DETACHED_INIT = "detached://init";
export const DETACHED_OUTPUT = "detached://output";
export const DETACHED_OPTIONS = "detached://options";

type Mirror = { window: WebviewWindow; stop?: () => void; sentOptions?: string };

/** Runs in the main window: one entry per terminal shown in its own window. */
export class DetachedWindows {
  private mirrors = new Map<string, Mirror>();
  private unlisten: Promise<UnlistenFn>;

  constructor(private handlers: {
    source: (id: string) => { terminal: Terminal; options: DetachedOptions } | null;
    onMessage: (id: string, message: Exclude<DetachedMessage, { kind: "ready" } | { kind: "attach" }>) => void;
    onAttach: (id: string) => void;
    onError: (id: string, message: string) => void;
  }) {
    this.unlisten = listen<DetachedMessage & { id: string }>(DETACHED_MESSAGE, ({ payload }) => {
      if (!this.mirrors.has(payload.id)) return;
      if (payload.kind === "ready") this.start(payload.id);
      else if (payload.kind === "attach") this.close(payload.id);
      else this.handlers.onMessage(payload.id, payload);
    });
  }

  open(id: string, title: string): void {
    const existing = this.mirrors.get(id);
    if (existing) {
      void existing.window.setFocus().catch(() => undefined);
      return;
    }
    const window = new WebviewWindow(LABEL_PREFIX + id, { url: `index.html?detached=${encodeURIComponent(id)}`, title, width: 900, height: 560 });
    this.mirrors.set(id, { window });
    void window.once("tauri://destroyed", () => this.forget(id));
    void window.once<string>("tauri://error", ({ payload }) => {
      this.forget(id);
      this.handlers.onError(id, payload);
    });
  }

  close(id: string): void {
    const mirror = this.mirrors.get(id);
    if (!mirror) return;
    this.forget(id);
    void mirror.window.destroy().catch(() => undefined);
  }

  update(id: string, options: DetachedOptions): void {
    const mirror = this.mirrors.get(id);
    const text = JSON.stringify(options);
    if (!mirror?.stop || mirror.sentOptions === text) return;
    mirror.sentOptions = text;
    void emitTo(LABEL_PREFIX + id, DETACHED_OPTIONS, options);
    void mirror.window.setTitle(options.label).catch(() => undefined);
  }

  /** Closes the windows of terminals that no longer exist. */
  keepOnly(ids: ReadonlySet<string>): void {
    for (const id of [...this.mirrors.keys()]) if (!ids.has(id)) this.close(id);
  }

  dispose(): void {
    for (const id of [...this.mirrors.keys()]) this.close(id);
    void this.unlisten.then((stop) => stop());
  }

  private forget(id: string): void {
    const mirror = this.mirrors.get(id);
    if (!mirror) return;
    this.mirrors.delete(id);
    mirror.stop?.();
    this.handlers.onAttach(id);
  }

  private start(id: string): void {
    const mirror = this.mirrors.get(id);
    const source = this.handlers.source(id);
    if (!mirror || !source) return;
    mirror.stop?.();
    const { terminal, options } = source;
    mirror.sentOptions = JSON.stringify(options);
    const target = LABEL_PREFIX + id;
    const send = createOrderedSender((data) => emitTo(target, DETACHED_OUTPUT, data));
    // Text written before the marker is part of the copied screen; text written
    // after it is held back, then sent, so nothing is lost or shown twice.
    let held: string | null = "";
    mirror.stop = mirrorOutput(terminal, (data) => {
      if (held === null) send(data);
      else held += data;
    }, () => {
      const serializer = new SerializeAddon();
      terminal.loadAddon(serializer);
      const init: DetachedInit = { options, screen: serializer.serialize(), cols: terminal.cols, rows: terminal.rows };
      serializer.dispose();
      void emitTo(target, DETACHED_INIT, init).then(() => {
        const waiting = held;
        held = null;
        if (waiting) send(waiting);
      });
    });
  }
}

/** Copies everything written to `terminal`; `onMarker` runs once older text is on screen. */
export function mirrorOutput(terminal: Terminal, onData: (data: string) => void, onMarker: () => void): () => void {
  const decoder = new TextDecoder();
  const text = (data: string | Uint8Array) => typeof data === "string" ? data : decoder.decode(data, { stream: true });
  const { write, writeln } = terminal;
  let active = true;
  write.call(terminal, "", () => { if (active) onMarker(); });
  terminal.write = (data, callback) => {
    onData(text(data));
    write.call(terminal, data, callback);
  };
  terminal.writeln = (data, callback) => {
    onData(`${text(data)}\r\n`);
    writeln.call(terminal, data, callback);
  };
  return () => {
    active = false;
    terminal.write = write;
    terminal.writeln = writeln;
  };
}
