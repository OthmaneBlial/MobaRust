import type { Terminal } from "@xterm/xterm";
import { copyText, readClipboardText } from "./clipboard.ts";
import { usesMacShortcuts } from "./keyboard-shortcuts.ts";
import type { TerminalBehavior } from "./terminal-behavior.ts";

/** Text, or how to get it once the paste is known to be possible. */
export type TerminalPasteSource = string | (() => Promise<string>);

/** Copying and pasting with the mouse and the keyboard, for a terminal in any window. */
export function addCopyAndPaste(terminal: Terminal, host: HTMLElement, { behavior, paste, copy = () => void copyText(terminal.getSelection()).catch(() => undefined) }: {
  behavior: () => Pick<TerminalBehavior, "copyOnSelect" | "rightClickPaste" | "middleClickPaste" | "ctrlCopyPaste"> | undefined;
  paste: (source: TerminalPasteSource) => void;
  copy?: () => void;
}): () => void {
  const mac = usesMacShortcuts();
  // The pressed button that copies or pastes here, instead of going to the program or opening the menu.
  let pressed: number | null = null;
  const consume = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };

  const onMouseDown = (event: MouseEvent) => {
    const button = mac && event.button === 0 && event.ctrlKey ? 2 : event.button;
    const wanted = button === 1 ? behavior()?.middleClickPaste : button === 2 && behavior()?.rightClickPaste;
    // A program that uses the mouse gets the click, unless Shift is held.
    pressed = wanted && (event.shiftKey || terminal.modes.mouseTrackingMode === "none") ? button : null;
    if (pressed === null) return;
    consume(event);
    terminal.focus();
  };
  const onMouseUp = (event: MouseEvent) => {
    if (event.button !== 1) return;
    // WebKitGTK would paste too.
    event.preventDefault();
    if (pressed !== 1) return;
    pressed = null;
    event.stopPropagation();
    paste(() => readClipboardText(true));
  };
  const onContextMenu = (event: MouseEvent) => {
    // Opened with the menu key, or not ours: the menu shows.
    if (pressed !== 2) return;
    pressed = null;
    consume(event);
    // With copy on select the text is already copied, so a right click always pastes.
    if (behavior()?.copyOnSelect || !terminal.hasSelection()) return paste(() => readClipboardText());
    copy();
    terminal.clearSelection();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    pressed = null;
    if (mac || !behavior()?.ctrlCopyPaste || !event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return;
    const key = event.key.toLowerCase();
    if (key === "c" && terminal.hasSelection()) {
      consume(event);
      copy();
      terminal.clearSelection();
    } else if (key === "v") {
      // The web view pastes when xterm does not send the key to the shell.
      event.stopPropagation();
    }
  };
  const onPaste = (event: ClipboardEvent) => {
    const text = event.clipboardData?.getData("text/plain");
    if (text === undefined) return;
    consume(event);
    paste(text);
  };
  // xterm would move its hidden text box under the mouse, for the web view's own paste.
  const onAuxClick = (event: MouseEvent) => { if (event.button === 1) event.stopPropagation(); };
  // Matches selected by a search are not copied.
  const selection = terminal.onSelectionChange(() => { if (behavior()?.copyOnSelect && terminal.hasSelection() && host.contains(document.activeElement)) copy(); });

  const listeners = { mousedown: onMouseDown, mouseup: onMouseUp, auxclick: onAuxClick, contextmenu: onContextMenu, keydown: onKeyDown, paste: onPaste };
  for (const [type, listener] of Object.entries(listeners)) host.addEventListener(type, listener as EventListener, true);
  return () => {
    selection.dispose();
    for (const [type, listener] of Object.entries(listeners)) host.removeEventListener(type, listener as EventListener, { capture: true });
  };
}
