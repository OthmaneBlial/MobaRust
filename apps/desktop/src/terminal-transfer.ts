import { formatBytes } from "./format.ts";
import type { MenuItem } from "./Menu.tsx";
import { t, tn } from "./i18n.ts";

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

export const folderName = (path: string | null): string => path?.split(/[\\/]/).filter(Boolean).pop() ?? path ?? t("Downloads");

const files = (count: number) => count === 1 ? "1 file" : t("{count} files", { count });

/** What the transfer bar says, and the part of it that changes all the time. */
export function describeTransfer({ direction, stage, name, bytes, size, done, renamed, skipped, folder, error }: TerminalTransfer): { message: string; detail: string } {
  const receiving = direction === "receive";
  switch (stage) {
    case "asked":
      return { message: receiving ? t("The server wants to send files.") : t("The server waits for files."), detail: "" };
    case "running": {
      const progress = !name ? "" : size === null ? formatBytes(bytes) : t("{bytes} of {size}", { bytes: formatBytes(bytes), size: formatBytes(size) });
      return {
        message: !name ? t("Starting the transfer…") : receiving ? t("Receiving {name}", { name }) : t("Sending {name}", { name }),
        detail: [progress, done && t("{done} done", { done: files(done) })].filter(Boolean).join(" · "),
      };
    }
    case "completed": {
      const refused = skipped && t("The server did not take {what}. The names may be in use there.", { what: skipped === 1 && !done ? name : files(skipped) });
      if (!done) return { message: refused || t("The server had no files to send."), detail: "" };
      const what = done === 1 && !skipped ? name : files(done);
      const other = renamed && (done === 1 ? t("The original name was taken.") : t("{renamed} got a new name because the original one was taken.", { renamed: files(renamed) }));
      return { message: receiving ? t("Received {what} in {folder}.", { what, folder: folderName(folder) }) : t("Sent {what}.", { what }), detail: [other, refused].filter(Boolean).join(" ") };
    }
    case "cancelled":
      return { message: receiving ? t("Transfer cancelled. Received {done} before that.", { done: files(done) }) : t("Transfer cancelled. Sent {done} before that.", { done: files(done) }), detail: "" };
    case "failed":
      return {
        message: [receiving ? (name ? t("{name} was not received.", { name }) : t("The files were not received.")) : name ? t("{name} was not sent.", { name }) : t("The files were not sent."), error].filter(Boolean).join(" "),
        detail: done ? tn(done, "{done} before it is complete.", "{done} before it are complete.", { done: files(done) }) : "",
      };
  }
}

export const transferBarId = (terminalId: string) => `transfer-${terminalId}`;

/** The way to the buttons of a transfer without a mouse. Tab belongs to the terminal. */
export function transferItems(terminalId: string | undefined): MenuItem[] {
  const bar = () => document.getElementById(transferBarId(terminalId ?? ""));
  // Later, because the menu gives the focus back to the terminal.
  return bar() ? [{ label: t("Go to the file transfer"), onSelect: () => window.setTimeout(() => bar()?.querySelector("button")?.focus()) }] : [];
}
