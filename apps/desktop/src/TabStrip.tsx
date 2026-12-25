import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Columns2, ExternalLink, List, Pin, Plus, X } from "lucide-react";
import { EnvironmentLabel } from "./EnvironmentField";
import { shellName, useInstalledShells } from "./local-shells";
import type { Environment } from "./marks";
import { MenuPopup, type MenuItem } from "./Menu";
import { startTabDrag, type TabDrop } from "./tab-drag";
import { NEW_TAB_CHOICES, TAB_WIDTHS, type TabOptions } from "./tab-options";
import { isDetachedTab, type LocalShellChoice, type WorkspaceTerminal } from "./workspace-terminal";
import { STATE_WORDS } from "./where";
import { t, tn } from "./i18n.ts";

export type TabLook = { hue?: string; notes: string[]; meta: string | null; environment?: Environment; /** Names of the tabs that share the area with it. */ splitWith: string[] };

function PoppedOutPopover({ items, trigger, x, y, onFocusWindow, onAttach, onCloseSession, onClose }: {
  items: WorkspaceTerminal[];
  trigger: HTMLElement | null;
  x: number;
  y: number;
  onFocusWindow: (id: string) => void;
  onAttach: (id: string) => void;
  onCloseSession: (id: string) => void;
  onClose: (refocus: boolean) => void;
}) {
  const close = (refocus: boolean) => {
    onClose(refocus);
  };
  return createPortal(
    <div
      className="popped-popover"
      role="dialog"
      aria-label={t("Popped-out windows")}
      ref={(el) => {
        if (!el) return;
        el.style.left = `${Math.max(8, Math.min(x - el.offsetWidth, window.innerWidth - el.offsetWidth - 8))}px`;
        el.style.top = `${Math.max(8, Math.min(y, window.innerHeight - el.offsetHeight - 8))}px`;
      }}
      tabIndex={-1}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget) && (!trigger || event.relatedTarget !== trigger)) close(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          close(true);
        }
      }}
    >
      <div className="popped-popover-title">{t("Popped-out windows")}</div>
      {items.map((tab) => (
        <div key={tab.id} className="popped-popover-row">
          <button
            type="button"
            className="popped-popover-focus"
            title={t("Show window")}
            onClick={() => { close(false); onFocusWindow(tab.id); }}
          >
            <span className={`terminal-tab-dot terminal-tab-dot-${tab.status}`} />
            <span className="popped-popover-label">{tab.label}</span>
            <span className="popped-popover-kind">{tab.remoteProtocol?.toUpperCase() ?? t("local")}</span>
          </button>
          <button
            type="button"
            className="popped-popover-dock"
            title={t("Bring back to this window")}
            onClick={() => { onAttach(tab.id); if (items.length <= 1) close(false); }}
          >{t("Dock")}</button>
          <button
            type="button"
            className="popped-popover-close"
            aria-label={t("Close {label}", { label: tab.label })}
            title={t("Close session")}
            onClick={() => { close(false); onCloseSession(tab.id); }}
          ><X size={13} /></button>
        </div>
      ))}
    </div>,
    document.fullscreenElement ?? document.querySelector(".app-shell") ?? document.body,
  );
}

export function TabStrip({ tabs, selectedId, unseen, options, lookOf, recent, onOptions, onShow, onClose, onMenu, onDrop, onNew, onNewShell, onNewConnection, onFocusDetached, onAttachDetached }: {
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
  onFocusDetached: (id: string) => void;
  onAttachDetached: (id: string) => void;
}) {
  const attachedTabs = tabs.filter((tab) => !isDetachedTab(tab));
  const detachedTabs = tabs.filter(isDetachedTab);
  const stripRef = useRef<HTMLDivElement>(null);
  const poppedBtnRef = useRef<HTMLButtonElement>(null);
  const [overflows, setOverflows] = useState(false);
  const [menu, setMenu] = useState<{ kind: "new" | "plus" | "width" | "all"; x: number; y: number; trigger: HTMLElement } | null>(null);
  const [poppedPos, setPoppedPos] = useState<{ x: number; y: number } | null>(null);
  const shells = useInstalledShells();
  useLayoutEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const measure = () => setOverflows(strip.scrollWidth > strip.clientWidth + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [options.width, attachedTabs.length]);

  const open = (kind: "new" | "all", trigger: HTMLElement) => {
    const { left, bottom } = trigger.getBoundingClientRect();
    setPoppedPos(null);
    setMenu((current) => current?.kind === kind ? null : { kind, x: left, y: bottom + 4, trigger });
  };
  const items = (): MenuItem[] => {
    if (!menu) return [];
    if (menu.kind === "all") return tabs.map((tab) => ({
      label: tab.label,
      id: tab.id,
      hint: isDetachedTab(tab) ? t("In own window") : (lookOf(tab).environment?.label ?? (tab.cold ? t("waiting") : tab.status === "connected" ? undefined : STATE_WORDS[tab.status])),
      checked: !isDetachedTab(tab) && tab.id === selectedId,
      onSelect: () => onShow(tab.id),
    }));
    if (menu.kind === "plus") return Object.entries(NEW_TAB_CHOICES).map(([id, label]) => ({ label, checked: options.plus === id, onSelect: () => onOptions({ ...options, plus: id as TabOptions["plus"] }) }));
    if (menu.kind === "width") return Object.entries(TAB_WIDTHS).map(([id, label]) => ({ label, checked: options.width === id, onSelect: () => onOptions({ ...options, width: id as TabOptions["width"] }) }));
    return [
      ...shells.map(({ shell }) => ({ label: shellName(shell), hint: t("local"), onSelect: () => onNewShell(shell) })),
      { label: t("New connection…"), separated: true, onSelect: onNewConnection },
      ...recent.map(({ label, run }, index) => ({ label, id: `recent-${index}`, separated: index === 0, onSelect: run })),
      { label: t("What + opens…"), separated: true, onSelect: () => setMenu({ ...menu, kind: "plus" }) },
      { label: t("Width of the tabs…"), onSelect: () => setMenu({ ...menu, kind: "width" }) },
    ];
  };

  return <>
    <div ref={stripRef} className={`terminal-tab-strip tabs-${options.width}`} role="group" aria-label={t("Terminal sessions")} onPointerDown={(event: ReactPointerEvent<HTMLElement>) => startTabDrag(event, onDrop)} onWheel={(event) => { if (!event.deltaX) event.currentTarget.scrollLeft += event.deltaY; }}>{attachedTabs.map((tab) => {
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
      {detachedTabs.length > 0 && (() => {
        const poppedLabel = tn(detachedTabs.length, "{n} popped out", "{n} popped out");
        return <button
          ref={poppedBtnRef}
          type="button"
          className="terminal-popped-pill"
          aria-label={poppedLabel}
          aria-haspopup="dialog"
          aria-expanded={poppedPos !== null}
          title={poppedLabel}
          onClick={() => {
            const bounds = poppedBtnRef.current?.getBoundingClientRect();
            setMenu(null);
            setPoppedPos((current) => current || !bounds ? null : { x: bounds.right, y: bounds.bottom + 4 });
          }}
        >
          <ExternalLink size={12} aria-hidden="true" />
          <span>{detachedTabs.length}</span>
        </button>;
      })()}
      {overflows && <button type="button" aria-label={t("All {count} tabs", { count: tabs.length })} title={t("All {count} tabs", { count: tabs.length })} aria-haspopup="menu" aria-expanded={menu?.kind === "all"} onClick={(event) => open("all", event.currentTarget)}><List size={14} /></button>}
      <button type="button" className="terminal-new-tab" aria-label={t("New terminal tab")} title={options.plus === "shell" ? t("New terminal tab") : t("New tab: {value}", { value: NEW_TAB_CHOICES[options.plus] })} onClick={onNew}><Plus size={14} /></button>
      <button type="button" className="terminal-new-menu" aria-label={t("Choose what to open")} title={t("Choose what to open")} aria-haspopup="menu" aria-expanded={menu !== null && menu.kind !== "all"} onClick={(event) => open("new", event.currentTarget)}><ChevronDown size={12} /></button>
    </div>
    {menu && <MenuPopup key={menu.kind} label={menu.kind === "all" ? t("All tabs") : t("New tab")} x={menu.x} y={menu.y} items={items()} trigger={menu.trigger} onClose={() => setMenu(null)} />}
    {poppedPos && detachedTabs.length > 0 && (
      <PoppedOutPopover
        items={detachedTabs}
        trigger={poppedBtnRef.current}
        {...poppedPos}
        onFocusWindow={onFocusDetached}
        onAttach={onAttachDetached}
        onCloseSession={onClose}
        onClose={(refocus) => { setPoppedPos(null); if (refocus) poppedBtnRef.current?.focus(); }}
      />
    )}
  </>;
}
