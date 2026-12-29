import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { ChevronDown, Columns2, List, Pin, Plus, X } from "lucide-react";
import { EnvironmentLabel } from "./EnvironmentField";
import { formatBytes } from "./format";
import { localShells, shellName, useLocalShells } from "./local-shells";
import type { Environment } from "./marks";
import { MenuPopup, type MenuItem } from "./Menu";
import { startTabDrag, type TabDrop } from "./tab-drag";
import { NEW_TAB_CHOICES, TAB_WIDTHS, type TabOptions } from "./tab-options";
import type { LocalShellChoice, WorkspaceTerminal } from "./workspace-terminal";
import { STATE_WORDS } from "./where";
import { t } from "./i18n.ts";

export type TabLook = { hue?: string; notes: string[]; meta: string | null; environment?: Environment; /** Names of the tabs that share the area with it. */ splitWith: string[] };

export function TabStrip({ tabs, selectedId, unseen, options, lookOf, recent, onOptions, onShow, onClose, onMenu, onDrop, onNew, onNewShell, onNewConnection }: {
  tabs: WorkspaceTerminal[];
  selectedId: string;
  unseen: ReadonlySet<string>;
  options: TabOptions;
  lookOf: (tab: WorkspaceTerminal) => TabLook;
  recent: Array<{ label: string; run: () => void }>;
  onOptions: (options: TabOptions) => void;
  onShow: (id: string) => void;
  onClose: (id: string) => void;
  onMenu: (id: string, x: number, y: number) => void;
  onDrop: (id: string, drop: TabDrop) => void;
  onNew: () => void;
  onNewShell: (shell: LocalShellChoice) => void;
  onNewConnection: () => void;
}) {
  const stripRef = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);
  const [menu, setMenu] = useState<{ kind: "new" | "plus" | "width" | "all"; x: number; y: number; trigger: HTMLElement } | null>(null);
  const { shells, unixCommands } = useLocalShells();
  useLayoutEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const measure = () => setOverflows(strip.scrollWidth > strip.clientWidth + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [options.width, tabs]);

  const open = (kind: "new" | "all", trigger: HTMLElement) => {
    // A shell can come or go while MobaRust runs.
    if (kind === "new") void localShells.look().catch(() => undefined);
    const { left, bottom } = trigger.getBoundingClientRect();
    setMenu((current) => current?.kind === kind ? null : { kind, x: left, y: bottom + 4, trigger });
  };
  const items = (): MenuItem[] => {
    if (!menu) return [];
    if (menu.kind === "all") return tabs.map((tab) => ({ label: tab.label, id: tab.id, hint: lookOf(tab).environment?.label ?? (tab.cold ? t("waiting") : tab.status === "connected" ? undefined : STATE_WORDS[tab.status]), checked: tab.id === selectedId, onSelect: () => onShow(tab.id) }));
    if (menu.kind === "plus") return Object.entries(NEW_TAB_CHOICES).map(([id, label]) => ({ label, checked: options.plus === id, onSelect: () => onOptions({ ...options, plus: id as TabOptions["plus"] }) }));
    if (menu.kind === "width") return Object.entries(TAB_WIDTHS).map(([id, label]) => ({ label, checked: options.width === id, onSelect: () => onOptions({ ...options, width: id as TabOptions["width"] }) }));
    return [
      ...shells.map(({ shell, path, download = 0 }) => ({ label: shellName(shell), hint: path === null ? formatBytes(download) : t("local"), disabled: path === null && unixCommands !== null, onSelect: () => onNewShell(shell) })),
      { label: t("New connection…"), separated: true, onSelect: onNewConnection },
      ...recent.map(({ label, run }, index) => ({ label, id: `recent-${index}`, separated: index === 0, onSelect: run })),
      { label: t("What + opens…"), separated: true, onSelect: () => setMenu({ ...menu, kind: "plus" }) },
      { label: t("Width of the tabs…"), onSelect: () => setMenu({ ...menu, kind: "width" }) },
    ];
  };

  return <>
    <div ref={stripRef} className={`terminal-tab-strip tabs-${options.width}`} role="group" aria-label={t("Terminal sessions")} onPointerDown={(event: ReactPointerEvent<HTMLElement>) => startTabDrag(event, onDrop)} onWheel={(event) => { if (!event.deltaX) event.currentTarget.scrollLeft += event.deltaY; }}>{tabs.map((tab) => {
      const selected = tab.id === selectedId;
      const isUnseen = unseen.has(tab.id);
      const { hue, notes, meta, environment, splitWith } = lookOf(tab);
      const title = [tab.label, environment?.label, tab.remoteHost, ...notes, splitWith.length > 0 && t("Beside {splitWith}", { splitWith: splitWith.join(", ") }), tab.pinned && t("Pinned"), isUnseen && t("New output")].filter(Boolean).join(" · ");
      return <div key={tab.id} data-tab-id={tab.id} className={`terminal-tab ${selected ? "selected" : ""} ${isUnseen ? "unseen" : ""}`} style={hue ? { "--tab-hue": hue } as CSSProperties : undefined} title={title}
        onAuxClick={(event) => { if (event.button === 1) { event.preventDefault(); if (!tab.pinned) onClose(tab.id); } }}
        onContextMenu={(event) => { event.preventDefault(); onMenu(tab.id, event.clientX, event.clientY); }}>
        <button type="button" className="terminal-tab-select" aria-pressed={selected} onClick={() => onShow(tab.id)}>
          <span className={`terminal-tab-dot terminal-tab-dot-${tab.status}`} />
          <span className="terminal-tab-label">{tab.label}</span>
          {environment && <EnvironmentLabel environment={environment} short={options.width === "compact"} />}
          {splitWith.length > 0 && <Columns2 size={11} className="terminal-tab-split" aria-label={t("Beside {splitWith}", { splitWith: splitWith.join(", ") })} />}
          <span className="terminal-tab-meta">{meta}</span>
          {isUnseen && <span className="visually-hidden">{t("New output")}</span>}
        </button>
        {tab.pinned ? <span className="terminal-tab-pin"><Pin size={12} role="img" aria-label={t("Pinned")} /></span> : <button type="button" className="terminal-tab-close" aria-label={t("Close {label}", { label: tab.label })} title={t("Close {label}", { label: tab.label })} onClick={() => onClose(tab.id)}><X size={13} /></button>}
      </div>;
    })}</div>
    <div className="terminal-tab-tools">
      {overflows && <button type="button" aria-label={t("All {count} tabs", { count: tabs.length })} title={t("All {count} tabs", { count: tabs.length })} aria-haspopup="menu" aria-expanded={menu?.kind === "all"} onClick={(event) => open("all", event.currentTarget)}><List size={14} /></button>}
      <button type="button" className="terminal-new-tab" aria-label={t("New terminal tab")} title={options.plus === "shell" ? t("New terminal tab") : t("New tab: {value}", { value: NEW_TAB_CHOICES[options.plus] })} onClick={onNew}><Plus size={14} /></button>
      <button type="button" className="terminal-new-menu" aria-label={t("Choose what to open")} title={t("Choose what to open")} aria-haspopup="menu" aria-expanded={menu !== null && menu.kind !== "all"} onClick={(event) => open("new", event.currentTarget)}><ChevronDown size={12} /></button>
    </div>
    {menu && <MenuPopup key={menu.kind} label={menu.kind === "all" ? t("All tabs") : t("New tab")} x={menu.x} y={menu.y} items={items()} trigger={menu.trigger} onClose={() => setMenu(null)} />}
  </>;
}
