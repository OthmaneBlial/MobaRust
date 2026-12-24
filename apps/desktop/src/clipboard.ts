import { invoke } from "@tauri-apps/api/core";
import { t } from "./i18n.ts";

const native = () => "__TAURI_INTERNALS__" in window;

/** Reads the clipboard after the user asked to paste. `selection` is what the middle button pastes on Linux. */
export async function readClipboardText(selection = false): Promise<string> {
  try {
    return native() ? await invoke<string>("clipboard_read_text", { selection }) : await navigator.clipboard.readText();
  } catch {
    throw new Error(t("Clipboard text is unavailable. Use the keyboard paste shortcut."));
  }
}

export async function copyText(text: string): Promise<void> {
  if (native()) await invoke("clipboard_write_text", { text });
  else await navigator.clipboard.writeText(text);
}
