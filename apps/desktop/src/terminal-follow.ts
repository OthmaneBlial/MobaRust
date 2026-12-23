import type { Terminal } from "@xterm/xterm";

/**
 * Keeps showing new output after `clear`. The browser then shortens the scroll
 * area and reports a scroll that nobody made; when output keeps coming, xterm
 * takes it for the user going back to the top and stays there.
 */
export function keepFollowing(terminal: Terminal): () => void {
  const root = terminal.element;
  const viewport = root?.querySelector<HTMLElement>(".xterm-viewport");
  if (!root || !viewport) return () => undefined;
  const atEnd = () => terminal.buffer.active.viewportY === terminal.buffer.active.baseY;
  let following = false;
  // The first listener runs before xterm's own, the second one after it.
  const before = () => { following = atEnd() && viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 1; };
  const after = () => { if (following && !atEnd()) terminal.scrollToBottom(); };
  root.addEventListener("scroll", before, true);
  viewport.addEventListener("scroll", after);
  return () => {
    root.removeEventListener("scroll", before, true);
    viewport.removeEventListener("scroll", after);
  };
}
