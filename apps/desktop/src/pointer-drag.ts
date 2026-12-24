type Press = { clientX: number; clientY: number };

/**
 * Follows the pointer from a press until it is released. HTML drag and drop is
 * not used because the desktop runtime keeps it for files dropped from the system.
 * `move` marks the place under the pointer and returns it; `null` is no place.
 */
export function followPointer<T>({ clientX, clientY }: Press, { start, move, end, drop }: { start: () => void; move: (event: PointerEvent) => T | null; end: () => void; drop: (target: T) => void }): void {
  let dragging = false;
  let target: T | null = null;
  const onMove = (event: PointerEvent) => {
    if (!dragging && Math.hypot(event.clientX - clientX, event.clientY - clientY) < 6) return;
    if (!dragging) {
      dragging = true;
      start();
    }
    event.preventDefault();
    target = move(event);
  };
  const finish = () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", finish);
    window.removeEventListener("keydown", cancel, true);
    if (!dragging) return;
    end();
    // Releasing the button also clicks what was pressed, which would open it.
    const swallow = (click: MouseEvent) => { click.preventDefault(); click.stopPropagation(); };
    window.addEventListener("click", swallow, { capture: true, once: true });
    window.setTimeout(() => window.removeEventListener("click", swallow, true));
  };
  const onUp = () => {
    finish();
    if (dragging && target) drop(target);
  };
  const cancel = (key: KeyboardEvent) => {
    if (key.key !== "Escape" || !dragging) return;
    key.preventDefault();
    key.stopPropagation();
    target = null;
    finish();
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", finish);
  window.addEventListener("keydown", cancel, true);
}
