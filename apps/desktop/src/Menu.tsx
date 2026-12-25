import { useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Check } from "lucide-react";

/** `checked` makes the item a switch; `separated` starts a new group. */
export type MenuItem = { /** Needed when two items can have the same label. */ id?: string; label: string; hint?: string; disabled?: boolean; checked?: boolean; separated?: boolean; keepOpen?: boolean; onSelect: () => void };

export function MenuPopup({ label, items, x, y, trigger, onClose }: { label: string; items: MenuItem[]; x: number; y: number; trigger?: HTMLElement | null; onClose: (refocus: boolean) => void }) {
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const close = () => {
    opener?.focus();
    onClose(true);
  };
  return createPortal(<div className="tab-context-menu" role="menu" aria-label={label} ref={(menu) => {
    if (!menu) return;
    menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8))}px`;
  }}
    onContextMenu={(event) => event.preventDefault()}
    // Keep focus, so pressing an item does not close the menu before the click.
    onMouseDown={(event) => event.preventDefault()}
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget) && (!trigger || event.relatedTarget !== trigger)) onClose(false); }}
    onKeyDown={(event) => {
      if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); event.stopPropagation(); close(); return; }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      const enabled = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
      const index = enabled.indexOf(document.activeElement as HTMLButtonElement);
      enabled[(index + (event.key === "ArrowDown" ? 1 : enabled.length - 1)) % enabled.length]?.focus();
    }}>
    {items.map((item, index) => <button key={item.id ?? item.label} type="button" className={item.separated && index > 0 ? "menu-separated" : undefined} role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"} aria-checked={item.checked} autoFocus={index === items.findIndex((entry) => !entry.disabled)} disabled={item.disabled} onClick={() => { if (!item.keepOpen) close(); item.onSelect(); }}><span>{item.checked && <Check size={13} />}{item.label}</span>{item.hint && <kbd>{item.hint}</kbd>}</button>)}
  </div>, document.fullscreenElement ?? document.querySelector(".app-shell") ?? document.body);
}

export function MenuButton({ label, items, className, buttonRef, children }: { label: string; items: MenuItem[]; className?: string; buttonRef?: RefObject<HTMLButtonElement | null>; children: ReactNode }) {
  const ownRef = useRef<HTMLButtonElement>(null);
  const ref = buttonRef ?? ownRef;
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  return <>
    <button ref={ref} type="button" className={className} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={position !== null} onClick={() => {
      const bounds = ref.current?.getBoundingClientRect();
      setPosition((current) => current || !bounds ? null : { x: bounds.left, y: bounds.bottom + 4 });
    }}>{children}</button>
    {position && <MenuPopup label={label} items={items} {...position} trigger={ref.current} onClose={(refocus) => { setPosition(null); if (refocus) ref.current?.focus(); }} />}
  </>;
}
