import { invoke } from "@tauri-apps/api/core";
import type { Terminal } from "@xterm/xterm";

export async function readClipboardText(): Promise<string> {
  try {
    // WebKitGTK denies clipboard reads, so Linux reads it natively.
    if ("__TAURI_INTERNALS__" in window && navigator.platform.includes("Linux")) return await invoke<string>("clipboard_read_text");
    return await navigator.clipboard.readText();
  } catch {
    throw new Error("Clipboard text is unavailable. Use the keyboard paste shortcut.");
  }
}

/** With right-click paste on, a right click copies selected text and otherwise pastes.
 * With copy on select, the text is already copied, so a right click always pastes. */
export function terminalRightClick(terminal: Terminal, copyOnSelect: boolean): "copied" | "paste" {
  if (copyOnSelect || !terminal.hasSelection()) return "paste";
  void navigator.clipboard.writeText(terminal.getSelection()).catch(() => undefined);
  terminal.clearSelection();
  return "copied";
}
