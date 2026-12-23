import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";

export type DialogSection = { id: string; label: string; content: ReactNode };

/** A long form split into named pages, with the page list on the side. */
export function DialogSections({ label, sections, initial }: { label: string; sections: DialogSection[]; initial?: string }) {
  const [current, setCurrent] = useState(initial ?? sections[0].id);
  const shown = sections.some((section) => section.id === current) ? current : sections[0].id;
  const showingInvalid = useRef(false);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    const index = sections.findIndex((section) => section.id === shown);
    const next = event.key === "Home" ? 0 : event.key === "End" ? sections.length - 1 : step ? (index + step + sections.length) % sections.length : -1;
    if (next < 0) return;
    event.preventDefault();
    setCurrent(sections[next].id);
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  };

  return <div className="dialog-sections" onInvalidCapture={(event) => {
    // The browser can only point at a field that is on the visible page.
    const page = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-section]")?.dataset.section : undefined;
    if (!page || showingInvalid.current) return;
    showingInvalid.current = true;
    window.setTimeout(() => { showingInvalid.current = false; });
    if (page !== shown) flushSync(() => setCurrent(page));
  }}>
    <div className="dialog-sections-list" role="tablist" aria-label={label} aria-orientation="vertical" onKeyDown={onKeyDown}>
      {sections.map((section) => <button key={section.id} type="button" role="tab" id={`section-tab-${section.id}`} aria-controls={`section-${section.id}`} aria-selected={section.id === shown} tabIndex={section.id === shown ? 0 : -1} onClick={() => setCurrent(section.id)}>{section.label}</button>)}
    </div>
    <div className="dialog-sections-pages">
      {sections.map((section) => <div key={section.id} id={`section-${section.id}`} data-section={section.id} role="tabpanel" aria-labelledby={`section-tab-${section.id}`} hidden={section.id !== shown}>{section.content}</div>)}
    </div>
  </div>;
}

/** A number box that can be empty while the user types. */
export function NumberInput({ value, onChange, min, max }: { value: number; onChange: (value: number) => void; min: number; max: number }) {
  const [text, setText] = useState(String(value));
  const [known, setKnown] = useState(value);
  if (value !== known) {
    setKnown(value);
    if (Number(text) !== value) setText(String(value));
  }
  return <input type="number" required min={min} max={max} value={text} onChange={(event) => {
    setText(event.target.value);
    const next = event.target.valueAsNumber;
    if (Number.isFinite(next)) onChange(next);
  }} />;
}
