import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { emitTo, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { copyText, readClipboardText } from "./clipboard";
import { DETACHED_INIT, DETACHED_MESSAGE, DETACHED_OPTIONS, DETACHED_OUTPUT, type DetachedInit, type DetachedMessage, type DetachedOptions } from "./detached-windows";
import { clipboardShortcut, formatShortcut, fullScreenShortcut, matchesShortcut, matchesTerminalShortcut, terminalShortcut, usesMacShortcuts } from "./keyboard-shortcuts";
import { MenuPopup, type MenuItem } from "./Menu";
import { matchHighlights } from "./terminal-behavior";
import { addCopyAndPaste, type TerminalPasteSource } from "./terminal-copy-paste";
import { addTerminalFeatures } from "./terminal-features";
import { loadFont } from "./terminal-fonts";
import { createHighlighter } from "./terminal-highlight";
import { createOrderedSender, listenTerminalInput } from "./terminal-input";
import { reviewPaste } from "./paste-review";
import { shouldConfirmTerminalPaste } from "./terminal-paste";
import { EnvironmentStrip } from "./PaneStrip";
import type { SearchQuery } from "./terminal-search";
import { TerminalSearchBar } from "./TerminalSearchBar";
import { TransferBar } from "./TransferBar";
import { transferItems } from "./terminal-transfer";
import { createWheelZoom } from "./terminal-zoom";
import { lookClass, showLook, terminalPaneStyle } from "./theme";
import { t } from "./i18n.ts";

/** The whole content of a window that shows one terminal of the main window. */
export function DetachedTerminal({ id }: { id: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal>(undefined);
  const [options, setOptions] = useState<DetachedOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState<SearchQuery>({ text: "", regex: false, caseSensitive: false });
  const getTerminal = useCallback(() => terminalRef.current, []);
  const closeSearch = () => {
    setSearchOpen(false);
    // Later, so that the terminal does not get the Escape key as well.
    window.requestAnimationFrame(() => terminalRef.current?.focus());
  };

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    let current: DetachedOptions | null = null;
    let drawn = false;
    let optionsFitFrame: number | null = null;
    const stops: UnlistenFn[] = [];
    const mac = usesMacShortcuts();
    const send = (message: DetachedMessage) => emitTo("main", DETACHED_MESSAGE, { ...message, id });
    const terminal = new Terminal({ allowProposedApi: true, cursorStyle: "bar", lineHeight: 1.35 });
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminal.open(host);
    terminalRef.current = terminal;
    const removeFeatures = addTerminalFeatures(terminal);
    const highlighter = createHighlighter(terminal, matchHighlights);

    const apply = (next: DetachedOptions) => {
      current = next;
      const { fontFamily, ...options } = next.terminal;
      terminal.options = options;
      // The size of the characters is measured when the font is set, so it must be there.
      void loadFont(next.font).catch(() => undefined).then(() => {
        if (disposed || current !== next) return;
        terminal.options.fontFamily = fontFamily;
        fit();
      });
      highlighter.update(next.behavior.highlighting, next.terminal.theme ?? {});
      showLook(next.look);
      setOptions(next);
    };
    const fit = () => {
      if (disposed || !drawn || !host.isConnected || !host.clientWidth || !host.clientHeight) return;
      fitAddon.fit();
      void send({ kind: "resize", cols: terminal.cols, rows: terminal.rows });
    };
    const observer = new ResizeObserver(fit);
    const type = createOrderedSender((data) => send({ kind: "input", data }));
    // The main window answers what programs ask the terminal; only typing is sent from here.
    const input = listenTerminalInput(terminal, (data, fromUser) => { if (fromUser !== false) type(data); });

    const paste = async (source: TerminalPasteSource) => {
      try {
        let text: string | null = typeof source === "string" ? source : await source();
        if (!text || disposed) return;
        if (current?.behavior.confirmEveryPaste || shouldConfirmTerminalPaste(text, current?.behavior.confirmMultilinePaste ?? true)) text = await reviewPaste(text, [current?.label ?? t("this terminal")]);
        if (!text || disposed) return;
        await send({ kind: "paste", text });
        if (!disposed) setError(null);
      } catch (reason) {
        if (!disposed) setError(reason instanceof Error ? reason.message : String(reason));
      } finally {
        if (!disposed) terminal.focus();
      }
    };
    const copy = async () => {
      try {
        await copyText(terminal.getSelection());
        if (!disposed) setError(null);
      } catch {
        if (!disposed) setError(t("The selection could not be copied."));
      }
    };
    const removeCopyAndPaste = addCopyAndPaste(terminal, host, { behavior: () => current?.behavior, paste: (source) => void paste(source), copy: () => void copy() });
    const onContextMenu = (event: MouseEvent) => {
      // The search field keeps the menu of a text field.
      if (event.target instanceof HTMLInputElement) return;
      event.preventDefault();
      setMenu({ x: event.clientX, y: event.clientY, items: [
        { label: t("Copy"), hint: clipboardShortcut("C"), disabled: !terminal.hasSelection(), onSelect: () => void copy() },
        { label: t("Paste"), hint: clipboardShortcut("V"), onSelect: () => void paste(readClipboardText) },
        { label: t("Find in terminal"), hint: formatShortcut(terminalShortcut(current?.findKeys ?? "")), onSelect: () => setSearchOpen(true) },
        ...transferItems(current?.transferId ?? undefined),
        { label: t("Bring back to the main window"), separated: true, onSelect: () => void send({ kind: "attach" }) },
      ] });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      // Reloading would drop the copied screen. The shell still gets the key.
      if (event.key === "F5" || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "r")) event.preventDefault();
      if (!mac && matchesShortcut(event, "Ctrl+Shift+C")) {
        event.preventDefault();
        event.stopPropagation();
        if (terminal.hasSelection()) void copy();
        return;
      }
      if (!mac && matchesShortcut(event, fullScreenShortcut())) {
        event.preventDefault();
        event.stopPropagation();
        void invoke("window_toggle_full_screen");
        return;
      }
      const inTerminal = event.target instanceof Node && host.contains(event.target);
      if (current && (matchesTerminalShortcut(event, current.findKeys) || (!inTerminal && matchesShortcut(event, current.findKeys)))) {
        event.preventDefault();
        event.stopPropagation();
        setSearchOpen(true);
        document.querySelector<HTMLInputElement>(".terminal-search-bar input")?.focus();
        return;
      }
      const zooms = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      const action = !zooms || event.altKey ? null : event.key === "=" || event.key === "+" ? "increase" : event.key === "-" ? "decrease" : event.key === "0" ? "reset" : null;
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      void send({ kind: "zoom", action });
    };
    const onWheel = createWheelZoom(mac, (action) => void send({ kind: "zoom", action }));
    host.addEventListener("wheel", onWheel, { capture: true, passive: false });
    window.addEventListener("contextmenu", onContextMenu);
    window.addEventListener("keydown", onKeyDown, true);

    void (async () => {
      try {
        stops.push(
          await listen<DetachedInit>(DETACHED_INIT, ({ payload }) => {
            if (disposed) return;
            apply(payload.options);
            terminal.reset();
            // The copied screen was laid out at this size; resize only after it is drawn.
            terminal.resize(payload.cols, payload.rows);
            terminal.write(payload.screen, () => {
              if (disposed) return;
              drawn = true;
              observer.observe(host);
              fit();
              terminal.focus();
            });
          }),
          await listen<string>(DETACHED_OUTPUT, ({ payload }) => {
            if (!disposed) terminal.write(payload);
          }),
          await listen<DetachedOptions>(DETACHED_OPTIONS, ({ payload }) => {
            if (disposed) return;
            apply(payload);
            if (optionsFitFrame !== null) window.cancelAnimationFrame(optionsFitFrame);
            optionsFitFrame = window.requestAnimationFrame(() => {
              optionsFitFrame = null;
              fit();
            });
          }),
        );
        if (disposed) stops.forEach((stop) => stop());
        else await send({ kind: "ready" });
      } catch (reason) {
        if (!disposed) setError(String(reason));
      }
    })();

    return () => {
      disposed = true;
      if (optionsFitFrame !== null) window.cancelAnimationFrame(optionsFitFrame);
      stops.forEach((stop) => stop());
      observer.disconnect();
      input.dispose();
      removeCopyAndPaste();
      removeFeatures();
      highlighter.dispose();
      host.removeEventListener("wheel", onWheel, true);
      window.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("keydown", onKeyDown, true);
      terminalRef.current = undefined;
      terminal.dispose();
    };
  }, [id]);

  return <main className={`app-shell detached-window ${lookClass(options?.look ?? { colorTheme: "dark", highContrast: false })}`}>
    <header className="detached-bar">
      <strong>{options?.label ?? t("Terminal")}</strong>
      {error && <span role="alert">{error}</span>}
      <button type="button" className="outline-button" title={t("Return this terminal to the main window. The session keeps running.")} onClick={() => void emitTo("main", DETACHED_MESSAGE, { kind: "attach", id })}>{t("Bring back")}</button>
    </header>
    {options?.environment && <EnvironmentStrip environment={options.environment} place={options.place} />}
    {searchOpen && <TerminalSearchBar getTerminal={getTerminal} query={query} onQuery={setQuery} onClose={closeSearch} />}
    {options?.transferId && <TransferBar terminalId={options.transferId} onDone={() => terminalRef.current?.focus()} />}
    <div className="detached-host" style={terminalPaneStyle(options?.terminal.theme ?? {})} ref={hostRef} role="group" aria-label={t("{label} terminal", { label: options?.label ?? t("Terminal") })} />
    {menu && <MenuPopup label={t("Terminal")} {...menu} onClose={() => setMenu(null)} />}
  </main>;
}
