import { useLayoutEffect, useRef, type ReactNode } from "react";
import { wrapDialogTab } from "./terminal-focus";

export function Modal({ label, labelledBy, onClose, children }: { label?: string; labelledBy?: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
    return () => dialog.close();
  }, []);

  return (
    <dialog ref={ref} className="palette-backdrop" aria-label={label} aria-labelledby={labelledBy}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onKeyDown={(event) => wrapDialogTab(event, event.currentTarget)}
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      {children}
    </dialog>
  );
}
