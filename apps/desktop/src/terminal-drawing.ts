import type { Terminal } from "@xterm/xterm";

type Decorations = { marker: { line: number } }[];

/**
 * When a program clears the screen, xterm 5 loses the place of some colored
 * parts before it can remove them. They stay in its sorted list for good: every
 * drawing gets slower and the search in that list can miss others.
 */
export function dropLostDecorations(terminal: Terminal): () => void {
  const { _core } = terminal as unknown as { _core?: { _decorationService?: { _decorations?: { _array?: Decorations } } } };
  const listener = terminal.onWriteParsed(() => {
    const decorations = _core?._decorationService?._decorations?._array;
    if (!decorations?.some(({ marker }) => marker.line < 0)) return;
    const kept = decorations.filter(({ marker }) => marker.line >= 0).sort((a, b) => a.marker.line - b.marker.line);
    decorations.length = 0;
    for (const decoration of kept) decorations.push(decoration);
  });
  return () => listener.dispose();
}

/** When the selection is out of view, xterm 5 draws its box on the first row and hides the text there. */
export function hideSelectionOutOfView(terminal: Terminal): () => void {
  const box = terminal.element?.querySelector<HTMLElement>(".xterm-selection");
  if (!box) return () => undefined;
  const update = () => {
    const selection = terminal.getSelectionPosition();
    const { viewportY } = terminal.buffer.active;
    box.hidden = !!selection && (selection.end.y < viewportY || selection.start.y >= viewportY + terminal.rows);
  };
  const listeners = [terminal.onRender(update), terminal.onSelectionChange(update)];
  return () => listeners.forEach((listener) => listener.dispose());
}
