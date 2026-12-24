import type { IDisposable, Terminal } from "@xterm/xterm";
import { t } from "./i18n.ts";

const MAX_PENDING_INPUT_BYTES = 1024 * 1024;
const MAX_PENDING_INPUT_WRITES = 128;

type TerminalInputScope = {
  workspaceId: string;
  generation: number;
  broadcast?: readonly string[];
};

type PendingInput = { data: string; bytes: number };

type TerminalInputEntry = {
  tail: Promise<unknown>;
  bytes: number;
  count: number;
  failure?: unknown;
  batch?: { input: PendingInput; scope: TerminalInputScope; write: Promise<unknown> };
};

export function listenTerminalInput(terminal: Terminal, onInput: (data: string, fromUser: boolean | undefined) => void): IDisposable {
  // shortcut: the pinned xterm only exposes the input origin internally, use the public signal when available.
  const { _core } = terminal as unknown as { _core?: { coreService?: { onUserInput?: (listener: () => void) => IDisposable } } };
  let fromUser = false;
  const userInput = _core?.coreService?.onUserInput?.(() => { fromUser = true; });
  const dataInput = terminal.onData((data) => {
    const origin = userInput ? fromUser : undefined;
    fromUser = false;
    onInput(data, origin);
  });
  return { dispose() { userInput?.dispose(); dataInput.dispose(); } };
}

/** Keep one IPC write in flight per native terminal, including paste and macros. */
export class TerminalInputQueue {
  private pending = new Map<string, TerminalInputEntry>();

  hasPendingWrites(terminalId: string): boolean {
    return this.pending.has(terminalId);
  }

  enqueue(terminalId: string, data: string, send: (data: string) => Promise<unknown>, canDispatch?: () => boolean, scope?: TerminalInputScope): Promise<unknown> {
    const bytes = new TextEncoder().encode(data).byteLength;
    const entry: TerminalInputEntry = this.pending.get(terminalId) ?? { tail: Promise.resolve(), bytes: 0, count: 0 };
    if (entry.failure !== undefined) return Promise.reject(entry.failure);
    const previous = entry.batch;
    const batch = previous && scope && previous.scope.workspaceId === scope.workspaceId
      && previous.scope.generation === scope.generation && previous.scope.broadcast === scope.broadcast ? previous : undefined;
    if (entry.bytes + bytes > MAX_PENDING_INPUT_BYTES || (!batch && entry.count >= MAX_PENDING_INPUT_WRITES)) {
      // Stop queued actions too: silently dropping part of a command is unsafe.
      entry.failure = new Error(t("Terminal input backlog is full. Pending input was cancelled; check the terminal before retrying."));
      return Promise.reject(entry.failure);
    }
    entry.bytes += bytes;
    if (batch) {
      batch.input.data += data;
      batch.input.bytes += bytes;
      return batch.write;
    }
    const input = { data, bytes };
    entry.count += 1;
    this.pending.set(terminalId, entry);
    const write = entry.tail.then(() => {
      if (entry.batch?.input === input) entry.batch = undefined;
      if (entry.failure) throw entry.failure;
      if (canDispatch?.() === false) return;
      return send(input.data);
    }).catch((error: unknown) => {
      entry.failure = error;
      throw error;
    }).finally(() => {
      entry.bytes -= input.bytes;
      entry.count -= 1;
      if (entry.count === 0) this.pending.delete(terminalId);
    });
    entry.batch = scope ? { input, scope, write } : undefined;
    entry.tail = write;
    return write;
  }
}

/** Wait for every selected terminal write before reporting an uncertain delivery. */
export async function settleTerminalWrites(writes: Promise<unknown>[]): Promise<void> {
  const results = await Promise.allSettled(writes);
  const failed = results.find((result) => result.status === "rejected");
  if (failed) throw failed.reason;
}

const PASTE_ENDS = ["\x1b[201~", "\x9b201~"];

/** Match xterm paste framing for each broadcast target's negotiated mode. */
export function prepareTerminalPaste(data: string, bracketed: boolean): string {
  let text = data.replace(/\r?\n/g, "\r");
  // Pasted text must not end the paste itself and have the rest taken as typing.
  while (bracketed && PASTE_ENDS.some((end) => text.includes(end))) for (const end of PASTE_ENDS) text = text.replaceAll(end, "");
  return bracketed ? `\x1b[200~${text}\x1b[201~` : text;
}

/** Snapshot exact destinations before approval; no rerouting after the wait. */
export async function approveTerminalPaste(
  currentTargets: () => ReadonlyMap<string, string> | null,
  approve: () => Promise<boolean>,
): Promise<ReadonlyMap<string, string> | null> {
  const current = currentTargets();
  if (!current?.size) return null;
  const pinned = new Map(current);
  if (!await approve()) return null;
  const latest = currentTargets();
  return latest?.size === pinned.size && [...pinned].every(([id, nativeId]) => latest.get(id) === nativeId) ? pinned : null;
}

/** Sends text in order with one message in flight; text that arrives meanwhile is joined. */
export function createOrderedSender(send: (data: string) => Promise<unknown>): (data: string) => void {
  let waiting = "";
  let sending = false;
  const next = async () => {
    sending = true;
    while (waiting) {
      const data = waiting;
      waiting = "";
      // A closed window cannot receive; its text is still in the main window.
      await send(data).catch(() => undefined);
    }
    sending = false;
  };
  return (data) => {
    waiting += data;
    if (!sending) void next();
  };
}
