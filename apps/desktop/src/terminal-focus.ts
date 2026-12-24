/** Focus a rendered pane only while it still owns the ready selection. */
export function focusConnectedTerminal(terminal: { element?: HTMLElement; focus(): void }, stillSelected: () => boolean): void {
  window.requestAnimationFrame(() => {
    const host = terminal.element;
    const active = document.activeElement;
    if (!stillSelected() || !host?.isConnected || host.closest('[hidden], [aria-hidden="true"]')) return;
    if (document.querySelector('dialog[open], [aria-modal="true"], [role="menu"]')) return;
    if (active?.matches('input, textarea, select, [contenteditable]:not([contenteditable="false"])') && !active.closest(".xterm")) return;
    terminal.focus();
  });
}

export function wrapDialogTab(event: Pick<KeyboardEvent, "key" | "shiftKey" | "ctrlKey" | "metaKey" | "altKey" | "defaultPrevented" | "preventDefault">, dialog: HTMLDialogElement): void {
  if (event.key !== "Tab" || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  const stops = [...dialog.querySelectorAll<HTMLElement>("button, input, select, textarea, a[href], summary, [tabindex]")]
    .filter((element) => element.tabIndex >= 0 && !element.matches(":disabled") && element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible");
  const first = stops[0];
  const last = stops.at(-1);
  const edge = event.shiftKey ? first : last;
  const active = document.activeElement;
  if (active !== edge && active !== dialog) return;
  const destination = event.shiftKey ? last : first;
  if (!destination) return;
  event.preventDefault();
  destination.focus();
}
