export const TERMINAL_MIN_FONT_SIZE = 8;
export const TERMINAL_MAX_FONT_SIZE = 32;
export const TERMINAL_DEFAULT_FONT_SIZE = 13;

export const INTERFACE_SIZES = [100, 110, 125, 150, 175, 200] as const;
export const DEFAULT_INTERFACE_SIZE = 100;

export type TerminalZoomAction = "increase" | "decrease" | "reset";

export function interfaceSizeAfterZoom(current: number | undefined, action: TerminalZoomAction): number {
  const min = INTERFACE_SIZES[0];
  const max = INTERFACE_SIZES[INTERFACE_SIZES.length - 1];
  const bounded = typeof current === "number" && Number.isFinite(current)
    ? Math.min(max, Math.max(min, current))
    : DEFAULT_INTERFACE_SIZE;
  if (action === "reset") return DEFAULT_INTERFACE_SIZE;
  if (action === "increase") return INTERFACE_SIZES.find((size) => size > bounded) ?? max;
  for (let index = INTERFACE_SIZES.length - 1; index >= 0; index -= 1) {
    if (INTERFACE_SIZES[index] < bounded) return INTERFACE_SIZES[index];
  }
  return min;
}

export function terminalFontSizeAfterZoom(current: number, action: TerminalZoomAction): number {
  const bounded = Number.isFinite(current)
    ? Math.min(TERMINAL_MAX_FONT_SIZE, Math.max(TERMINAL_MIN_FONT_SIZE, Math.round(current)))
    : TERMINAL_DEFAULT_FONT_SIZE;
  if (action === "reset") return TERMINAL_DEFAULT_FONT_SIZE;
  const next = bounded + (action === "increase" ? 1 : -1);
  return Math.min(TERMINAL_MAX_FONT_SIZE, Math.max(TERMINAL_MIN_FONT_SIZE, next));
}

/** Turns Ctrl+scroll (Cmd+scroll too on a Mac) and trackpad pinches into zoom steps. */
export function createWheelZoom(mac: boolean, onZoom: (action: "increase" | "decrease") => void): (event: WheelEvent) => void {
  let travelled = 0;
  return (event) => {
    if (!event.ctrlKey && !(mac && event.metaKey)) return;
    event.preventDefault();
    event.stopPropagation();
    if (Math.sign(event.deltaY) !== Math.sign(travelled)) travelled = 0;
    // One wheel notch is about 100 pixels or 3 lines; a trackpad sends many small moves.
    travelled += event.deltaMode === 0 ? event.deltaY : event.deltaY * 33;
    if (Math.abs(travelled) < 50) return;
    onZoom(travelled < 0 ? "increase" : "decrease");
    travelled = 0;
  };
}
