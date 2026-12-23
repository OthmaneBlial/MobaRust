import { formatBytes } from "./format.ts";
import type { MenuItem } from "./Menu.tsx";

/** A ZMODEM transfer as `terminal_transfer.rs` reports it. */
export type TerminalTransfer = {
  direction: "receive" | "send";
  stage: "asked" | "running" | "completed" | "cancelled" | "failed";
  name: string | null;
  bytes: number;
  size: number | null;
  done: number;
  renamed: number;
  skipped: number;
  folder: string | null;
  error: string | null;
};

export const folderName = (path: string | null): string => path?.split(/[\\/]/).filter(Boolean).pop() ?? path ?? "Downloads";

const files = (count: number) => count === 1 ? "1 file" : `${count} files`;

/** What the transfer bar says, and the part of it that changes all the time. */
export function describeTransfer({ direction, stage, name, bytes, size, done, renamed, skipped, folder, error }: TerminalTransfer): { message: string; detail: string } {
  const receiving = direction === "receive";
  const verb = receiving ? "Received" : "Sent";
  switch (stage) {
    case "asked":
      return { message: receiving ? "The server wants to send files." : "The server waits for files.", detail: "" };
    case "running": {
      const progress = !name ? "" : size === null ? formatBytes(bytes) : `${formatBytes(bytes)} of ${formatBytes(size)}`;
      return {
        message: name ? `${receiving ? "Receiving" : "Sending"} ${name}` : "Starting the transfer…",
        detail: [progress, done && `${files(done)} done`].filter(Boolean).join(" · "),
      };
    }
    case "completed": {
      const refused = skipped && `The server did not take ${skipped === 1 && !done ? name : files(skipped)}. It may have ${skipped === 1 ? "a file with that name" : "files with those names"}.`;
      if (!done) return { message: refused || "The server had no files to send.", detail: "" };
      const what = done === 1 && !skipped ? name : files(done);
      const other = renamed && (done === 1 ? "The original name was taken." : `${files(renamed)} got a new name because the original one was taken.`);
      return { message: `${verb} ${what}${receiving ? ` in ${folderName(folder)}` : ""}.`, detail: [other, refused].filter(Boolean).join(" ") };
    }
    case "cancelled":
      return { message: `Transfer cancelled. ${verb} ${files(done)} before that.`, detail: "" };
    case "failed":
      return {
        message: `${name ?? "The files"} ${name ? "was" : "were"} not ${verb.toLowerCase()}. ${error ?? ""}`.trim(),
        detail: done ? `${files(done)} before it ${done === 1 ? "is" : "are"} complete.` : "",
      };
  }
}

export const transferBarId = (terminalId: string) => `transfer-${terminalId}`;

/** The way to the buttons of a transfer without a mouse. Tab belongs to the terminal. */
export function transferItems(terminalId: string | undefined): MenuItem[] {
  const bar = () => document.getElementById(transferBarId(terminalId ?? ""));
  // Later, because the menu gives the focus back to the terminal.
  return bar() ? [{ label: "Go to the file transfer", onSelect: () => window.setTimeout(() => bar()?.querySelector("button")?.focus()) }] : [];
}
