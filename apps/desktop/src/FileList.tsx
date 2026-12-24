import { memo, useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { FileText, Folder } from "lucide-react";
import { keepShown, pick, pickAll, rowForKey, type Selection } from "./file-selection";
import { MenuPopup, type MenuItem } from "./Menu";
import type { FileEntry } from "./remote-files";
import { t } from "./i18n.ts";

type RowEvents = {
  click: (event: MouseEvent, entry: FileEntry) => void;
  open: (entry: FileEntry) => void;
  menu: (event: MouseEvent, entry: FileEntry) => void;
  drag: (event: DragEvent, entry: FileEntry) => void;
};

const Row = memo(function Row({ entry, detail, hint, chosen, reachable, actions, events }: { entry: FileEntry; detail: string; hint: string; chosen: boolean; reachable: boolean; actions?: (entry: FileEntry) => ReactNode; events: RowEvents }) {
  return <div role="row" aria-selected={chosen} className={`remote-file-row ${entry.isDirectory ? "directory" : ""}`} draggable onDragStart={(event) => events.drag(event, entry)} onContextMenu={(event) => events.menu(event, entry)}>
    <div role="gridcell" className="remote-file-cell">
      <button type="button" className="remote-file-main" data-path={entry.path} tabIndex={reachable ? 0 : -1} aria-label={entry.isDirectory ? t("{name}, folder", { name: entry.name }) : entry.name}
        title={hint}
        onClick={(event) => events.click(event, entry)} onDoubleClick={() => events.open(entry)}>
        <span className="remote-file-icon">{entry.isDirectory ? <Folder size={15} /> : <FileText size={15} />}</span><span>{entry.name}</span><small>{detail}</small>
      </button>
    </div>
    {actions?.(entry)}
  </div>;
});

/** A list of files with the usual ways to choose several: Cmd/Ctrl, Shift, the keyboard and Select all. */
export function FileList({ label, entries, selection, onSelect, onOpen, onParent, parentDisabled, onDelete, onRename, onCopy, onDragOut, detail, hint, menu, actions, children }: {
  label: string;
  /** In the order shown. */
  entries: FileEntry[];
  selection: Selection;
  onSelect: (selection: Selection) => void;
  onOpen: (entry: FileEntry) => void;
  onParent: () => void;
  parentDisabled: boolean;
  onDelete?: (entries: FileEntry[]) => void;
  onRename?: (entry: FileEntry) => void;
  /** F5: to the other side. */
  onCopy?: (entries: FileEntry[]) => void;
  /** The user drags files towards another program. */
  onDragOut: (entries: FileEntry[]) => void;
  detail: (entry: FileEntry) => string;
  /** Shown while the pointer rests on a row. */
  hint: (entry: FileEntry) => string;
  menu: (entries: FileEntry[]) => MenuItem[];
  actions?: (entry: FileEntry) => ReactNode;
  children?: ReactNode;
}) {
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const [popup, setPopup] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const order = useMemo(() => entries.map((entry) => entry.path), [entries]);
  const shown = useMemo(() => keepShown(order, selection), [order, selection]);
  useEffect(() => { if (shown !== selection) onSelect(shown); }, [onSelect, selection, shown]);
  const chosen = (from: Selection) => entries.filter((entry) => from.paths.has(entry.path));

  const focusRow = (path: string) => {
    const rows = list.current?.querySelectorAll<HTMLElement>("[data-path]") ?? [];
    Array.from(rows).find((row) => row.dataset.path === path)?.focus();
  };
  const showMenu = (path: string, x: number, y: number) => {
    const next = shown.paths.has(path) ? shown : pick(order, shown, path);
    onSelect(next);
    setPopup({ x, y, items: menu(chosen(next)) });
  };

  const latest = useRef<RowEvents | null>(null);
  latest.current = {
    click: (event, entry) => onSelect(pick(order, shown, entry.path, { toggle: event.metaKey || event.ctrlKey, extend: event.shiftKey })),
    open: onOpen,
    menu: (event, entry) => { event.preventDefault(); showMenu(entry.path, event.clientX, event.clientY); },
    drag: (event, entry) => {
      // The system takes over with real files.
      event.preventDefault();
      const next = shown.paths.has(entry.path) ? shown : pick(order, shown, entry.path);
      onSelect(next);
      onDragOut(chosen(next));
    },
  };
  // Rows keep their events, so choosing one row does not draw all others again.
  const events = useMemo<RowEvents>(() => ({
    click: (event, entry) => latest.current?.click(event, entry),
    open: (entry) => latest.current?.open(entry),
    menu: (event, entry) => latest.current?.menu(event, entry),
    drag: (event, entry) => latest.current?.drag(event, entry),
  }), []);
  const latestActions = useRef(actions);
  latestActions.current = actions;
  const rowActions = useCallback((entry: FileEntry) => latestActions.current?.(entry), []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const row = event.target;
    if (!(row instanceof HTMLElement) || row.dataset.path === undefined || event.altKey) return;
    const primary = event.metaKey || event.ctrlKey;
    const current = shown.current ?? order[0] ?? null;
    const files = chosen(shown);
    const act = (action: () => void) => { event.preventDefault(); event.stopPropagation(); action(); };
    if (primary && event.key.toLowerCase() === "a") return act(() => onSelect(pickAll(order, shown)));
    const target = primary ? null : rowForKey(order, current, event.key, 10);
    if (target !== null) return act(() => { onSelect(pick(order, shown, target, { extend: event.shiftKey })); focusRow(target); });
    if (event.key === " " && current) return act(() => onSelect(pick(order, shown, current, { toggle: true })));
    if (event.key === "Enter") return act(() => { const entry = entries.find((candidate) => candidate.path === current); if (entry) onOpen(entry); });
    if (event.key === "Backspace" && !primary) return act(onParent);
    if ((event.key === "Delete" || event.key === "Backspace") && files.length > 0 && onDelete) return act(() => onDelete(files));
    if (event.key === "F2" && files.length === 1 && onRename) return act(() => onRename(files[0]));
    if (event.key === "F5" && files.length > 0 && onCopy) return act(() => onCopy(files));
    if ((event.key === "ContextMenu" || event.key === "F10" && event.shiftKey) && current) {
      const box = row.getBoundingClientRect();
      return act(() => showMenu(current, box.left + 24, box.bottom));
    }
    if (primary || event.key.length !== 1) return;
    // Typing goes to the next name that starts with it.
    const now = Date.now();
    typed.current = { text: (now - typed.current.at < 800 ? typed.current.text : "") + event.key.toLowerCase(), at: now };
    const { text } = typed.current;
    const from = entries.findIndex((entry) => entry.path === current) + (text.length === 1 ? 1 : 0);
    const next = [...entries.slice(from), ...entries.slice(0, from)].find((entry) => entry.name.toLowerCase().startsWith(text));
    if (next) act(() => { onSelect(pick(order, shown, next.path)); focusRow(next.path); });
  };

  const reachable = shown.current ?? order[0];
  return <div className="remote-files-list" ref={list} role="grid" aria-label={label} aria-multiselectable="true" onKeyDown={onKeyDown}>
    <div role="row" className="remote-file-row parent"><div role="gridcell" className="remote-file-cell"><button type="button" className="remote-file-main" aria-label={t("Parent directory")} title={t("Parent directory")} onClick={onParent} disabled={parentDisabled}><span className="remote-file-icon"><Folder size={15} /></span><span>..</span><small>{t("parent directory")}</small></button></div></div>
    {entries.map((entry) => <Row key={entry.path} entry={entry} detail={detail(entry)} hint={hint(entry)} chosen={shown.paths.has(entry.path)} reachable={entry.path === reachable} actions={actions && rowActions} events={events} />)}
    {children}
    {popup && <MenuPopup label={label} {...popup} onClose={() => setPopup(null)} />}
  </div>;
}
