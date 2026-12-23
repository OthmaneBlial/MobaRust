import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Terminal, type ITheme } from "@xterm/xterm";
import { readClipboardText, terminalRightClick } from "./clipboard";
import type { DesktopProtocol, RemoteDesktopConnectRequest } from "./connection-requests";
import { usesMacShortcuts } from "./keyboard-shortcuts";
import { IS_TAURI } from "./runtime";
import { matchHighlights, type TerminalBehavior } from "./terminal-behavior";
import { keepFollowing } from "./terminal-follow";
import { createHighlighter, type Highlighter } from "./terminal-highlight";
import { listenTerminalInput } from "./terminal-input";
import { createTerminalHttpLinkProvider } from "./terminal-links";
import { remoteSessionCloseError, remoteSessionCloseStatus, remoteSessionStateError, sanitizeTerminalErrorDetail } from "./terminal-session-close";
import { createWheelZoom } from "./terminal-zoom";
import { confirmAction } from "./text-prompt";
import type { DetachedSize, LocalTerminalTarget, TerminalStatus } from "./workspace-terminal";

type TerminalOutputEvent = {
  terminalId: string;
  data: string;
};

type TerminalClosedEvent = {
  terminalId: string;
  reason?: string;
};

type SshSessionEvent = {
  terminalId: string;
  state: "reconnecting" | "connected" | "failed" | "disconnected";
  attempt: number;
  error?: string | null;
};

type SshX11Event = {
  terminalId: string;
  state: "failed" | "disconnected";
  error?: string | null;
};

type TelnetSessionEvent = {
  terminalId: string;
  state: "connected" | "reconnecting" | "disconnected" | "failed";
  error?: string | null;
};

type SerialSessionEvent = {
  terminalId: string;
  state: "connected" | "reconnecting" | "disconnected" | "failed";
  error?: string | null;
};

export type TerminalPasteSource = string | (() => Promise<string>);

type TerminalViewportProps = {
  label: string;
  theme: ITheme;
  workspaceId: string;
  instanceKey: number;
  remoteSessionId: string | null;
  remoteProtocol: "ssh" | "telnet" | "serial" | DesktopProtocol | null;
  localTarget: LocalTerminalTarget;
  remoteDesktopRequest?: RemoteDesktopConnectRequest | null;
  fontSize: number;
  fontFamily: string;
  scrollbackLines: number;
  cursorBlink: boolean;
  behavior: TerminalBehavior;
  detachedSize?: DetachedSize;
  onZoom: (action: "increase" | "decrease") => void;
  onStatusChange: (workspaceId: string, status: TerminalStatus) => void;
  onNativeTerminalId: (workspaceId: string, terminalId: string | null) => void;
  /** Awaited once, before the first output arrives. */
  onBeforeOutput: (workspaceId: string, terminalId: string, size: DetachedSize) => Promise<void>;
  onInput: (workspaceId: string, terminalId: string, data: string, fromUser: boolean | undefined) => void;
  onTerminalPaste: (workspaceId: string, nativeId: string | null, data: TerminalPasteSource, confirmationEnabled: boolean) => Promise<boolean>;
  onTerminalReady: (workspaceId: string, terminal: Terminal, searchAddon: SearchAddon) => void;
  onTerminalDisposed: (workspaceId: string) => void;
  onSearchResults: (workspaceId: string, resultIndex: number, resultCount: number) => void;
  onTitleChange: (workspaceId: string, title: string) => void;
  onBell: (workspaceId: string) => void;
};

export function TerminalViewport({ label, theme, workspaceId, instanceKey, remoteSessionId, remoteProtocol, localTarget, fontSize, fontFamily, scrollbackLines, cursorBlink, behavior, detachedSize, onZoom, onStatusChange, onNativeTerminalId, onBeforeOutput, onInput, onTerminalPaste, onTerminalReady, onTerminalDisposed, onSearchResults, onTitleChange, onBell }: TerminalViewportProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const terminalIdRef = useRef<string | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const terminalOptionsRef = useRef({ fontSize, fontFamily, scrollbackLines, cursorBlink, theme });
  const fitTerminalRef = useRef<(() => void) | null>(null);
  const behaviorRef = useRef(behavior);
  const highlighterRef = useRef<Highlighter | null>(null);
  const detachedSizeRef = useRef(detachedSize);
  useEffect(() => {
    behaviorRef.current = behavior;
    highlighterRef.current?.update(behavior.highlighting, theme);
  }, [behavior, theme]);
  useEffect(() => {
    detachedSizeRef.current = detachedSize;
    fitTerminalRef.current?.();
  }, [detachedSize]);

  useEffect(() => {
    const previous = terminalOptionsRef.current;
    terminalOptionsRef.current = { fontSize, fontFamily, scrollbackLines, cursorBlink, theme };
    const terminal = terminalRef.current;
    if (terminal) {
      terminal.options = { fontSize, fontFamily, cursorBlink, theme, scrollback: scrollbackLines };
      if (fontSize !== previous.fontSize || fontFamily !== previous.fontFamily) {
        const frame = window.requestAnimationFrame(() => fitTerminalRef.current?.());
        return () => window.cancelAnimationFrame(frame);
      }
    }
  }, [cursorBlink, fontFamily, fontSize, scrollbackLines, theme]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let disposed = false;
    let unlistenOutput: UnlistenFn | undefined;
    let unlistenClosed: UnlistenFn | undefined;
    let unlistenState: UnlistenFn | undefined;
    let unlistenX11: UnlistenFn | undefined;
    let hasReportedRemoteError = false;
    let terminalClosed = false;
    const releaseListeners = () => {
      unlistenOutput?.();
      unlistenClosed?.();
      unlistenState?.();
      unlistenX11?.();
      unlistenOutput = undefined;
      unlistenClosed = undefined;
      unlistenState = undefined;
      unlistenX11 = undefined;
    };
    const terminal = new Terminal({
      allowProposedApi: true,
      convertEol: false,
      cursorBlink: terminalOptionsRef.current.cursorBlink,
      cursorStyle: "bar",
      fontFamily: terminalOptionsRef.current.fontFamily,
      fontSize: terminalOptionsRef.current.fontSize,
      lineHeight: 1.35,
      scrollback: terminalOptionsRef.current.scrollbackLines,
      theme: terminalOptionsRef.current.theme,
    });
    terminalRef.current = terminal;
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    const searchAddon = new SearchAddon({ highlightLimit: 1000 });
    terminal.loadAddon(searchAddon);
    terminal.open(host);
    const stopFollowing = keepFollowing(terminal);
    const title = terminal.onTitleChange((value) => onTitleChange(workspaceId, value));
    const bell = terminal.onBell(() => onBell(workspaceId));
    const selectionCopy = terminal.onSelectionChange(() => {
      const selection = terminal.getSelection();
      if (behaviorRef.current.copyOnSelect && selection) void navigator.clipboard?.writeText(selection).catch(() => undefined);
    });
    const searchResults = searchAddon.onDidChangeResults((event) => onSearchResults(workspaceId, event.resultIndex, event.resultCount));
    const terminalLinks = terminal.registerLinkProvider(createTerminalHttpLinkProvider(
      (bufferLineNumber) => terminal.buffer.active.getLine(bufferLineNumber),
      async (url) => {
        if (await confirmAction(`Open this external URL?\n\n${url}`) && !disposed) window.open(url, "_blank", "noopener,noreferrer");
      },
    ));
    const highlighter = IS_TAURI ? createHighlighter(terminal, matchHighlights) : null;
    highlighterRef.current = highlighter;
    highlighter?.update(behaviorRef.current.highlighting, terminalOptionsRef.current.theme);
    onTerminalReady(workspaceId, terminal, searchAddon);

    const fit = () => {
      const detached = detachedSizeRef.current;
      if (detached) terminal.resize(detached.cols, detached.rows);
      else if (host.clientWidth > 0 && host.clientHeight > 0) fitAddon.fit();
      const terminalId = terminalIdRef.current;
      if (IS_TAURI && terminalId && remoteProtocol !== "serial") {
        const resizeCommand = remoteProtocol === "ssh" ? "ssh_resize" : remoteProtocol === "telnet" ? "telnet_resize" : "terminal_resize";
        void invoke(resizeCommand, {
          terminalId,
          cols: terminal.cols,
          rows: terminal.rows,
        }).catch(() => undefined);
      }
    };

    const resizeObserver = new ResizeObserver(fit);
    fitTerminalRef.current = fit;
    resizeObserver.observe(host);
    const initialFitFrame = window.requestAnimationFrame(fit);

    const input = listenTerminalInput(terminal, (data, fromUser) => {
      const terminalId = terminalIdRef.current;
      if (!IS_TAURI) {
        if (fromUser) terminal.write(data.replace(/\r/g, "\r\n"));
        return;
      }
      onInput(workspaceId, terminalId ?? "", data, fromUser);
    });

    const onPaste = (event: ClipboardEvent) => {
      const data = event.clipboardData?.getData("text/plain");
      if (data === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      const nativeId = terminalIdRef.current;
      void onTerminalPaste(workspaceId, nativeId, data, behaviorRef.current.confirmMultilinePaste).then((handled) => {
        // Only the browser preview falls back to xterm paste. A native paste is
        // sent to the exact destinations pinned before asynchronous approval.
        if (!handled && !disposed && terminalIdRef.current === nativeId) terminal.paste(data);
      }).catch(() => {
        if (!disposed) terminal.writeln("\r\nPaste could not be completed. Check the terminal before retrying.");
      });
    };
    host.addEventListener("paste", onPaste, true);
    const onContextMenu = (event: MouseEvent) => {
      if (!IS_TAURI || !behaviorRef.current.rightClickPaste) return;
      event.preventDefault();
      event.stopPropagation();
      if (terminalRightClick(terminal, behaviorRef.current.copyOnSelect) === "copied") return;
      void onTerminalPaste(workspaceId, terminalIdRef.current, readClipboardText, behaviorRef.current.confirmMultilinePaste);
    };
    host.addEventListener("contextmenu", onContextMenu, true);
    const onWheel = createWheelZoom(usesMacShortcuts(), onZoom);
    host.addEventListener("wheel", onWheel, { capture: true, passive: false });

    const boot = async () => {
      onStatusChange(workspaceId, "starting");
      if (!IS_TAURI) {
        terminal.writeln("MobaRust browser preview");
        terminal.writeln("The real PTY is enabled in the desktop runtime.");
        terminal.writeln("\x1b[38;5;179m$\x1b[0m preview --ready");
        onStatusChange(workspaceId, "connected");
        return;
      }

      try {
        const reportStateError = (state: "reconnecting" | "failed", reason: string | null | undefined) => {
          const error = remoteSessionStateError(remoteProtocol, state, reason);
          if (!error) return;
          terminal.writeln(`\r\n\x1b[38;5;203m${error}\x1b[0m`);
          hasReportedRemoteError = true;
        };
        const updateRemoteState = (terminalId: string, state: SshSessionEvent["state"], error?: string | null) => {
          if (terminalId !== terminalIdRef.current) return;
          if (state === "connected") {
            hasReportedRemoteError = false;
            onStatusChange(workspaceId, "connected");
          } else if (state === "reconnecting") {
            reportStateError("reconnecting", error);
            if (!error) hasReportedRemoteError = false;
            onStatusChange(workspaceId, "reconnecting");
          } else if (state === "failed") {
            reportStateError("failed", error);
            onStatusChange(workspaceId, "error");
          } else if (state === "disconnected") onStatusChange(workspaceId, remoteSessionCloseStatus(remoteProtocol, error));
        };
        const outputEvent = remoteProtocol === "ssh" ? "ssh://output" : remoteProtocol === "telnet" ? "telnet://output" : remoteProtocol === "serial" ? "serial://output" : "terminal://output";
        const closedEvent = remoteProtocol === "ssh" ? "ssh://closed" : remoteProtocol === "telnet" ? "telnet://closed" : remoteProtocol === "serial" ? "serial://closed" : "terminal://closed";
        unlistenOutput = await listen<TerminalOutputEvent>(outputEvent, (event) => {
          if (event.payload.terminalId === terminalIdRef.current) terminal.write(event.payload.data);
        });
        unlistenClosed = await listen<TerminalClosedEvent>(closedEvent, (event) => {
          if (event.payload.terminalId !== terminalIdRef.current) return;
          terminalClosed = true;
          const error = remoteSessionCloseError(remoteProtocol, event.payload.reason);
          if (error && !hasReportedRemoteError) terminal.writeln(`\r\n\x1b[38;5;203m${error}\x1b[0m`);
          onStatusChange(workspaceId, remoteSessionCloseStatus(remoteProtocol, event.payload.reason));
        });
        if (remoteProtocol === "ssh") {
          unlistenState = await listen<SshSessionEvent>("ssh://state", (event) => {
            updateRemoteState(event.payload.terminalId, event.payload.state, event.payload.error);
          });
          unlistenX11 = await listen<SshX11Event>("ssh://x11", (event) => {
            if (event.payload.terminalId !== terminalIdRef.current) return;
            if (event.payload.state === "failed") {
              const error = sanitizeTerminalErrorDetail(event.payload.error) ?? "The X11 display is unavailable. Check your local X server.";
              terminal.writeln(`\r\n\x1b[38;5;203m${error}\x1b[0m`);
            }
          });
        }
        if (remoteProtocol === "telnet") {
          unlistenState = await listen<TelnetSessionEvent>("telnet://state", (event) => {
            updateRemoteState(event.payload.terminalId, event.payload.state, event.payload.error);
          });
        }
        if (remoteProtocol === "serial") {
          unlistenState = await listen<SerialSessionEvent>("serial://state", (event) => {
            updateRemoteState(event.payload.terminalId, event.payload.state, event.payload.error);
          });
        }
        if (disposed) {
          releaseListeners();
          return;
        }
        if (remoteSessionId) {
          terminalIdRef.current = remoteSessionId;
          onNativeTerminalId(workspaceId, remoteSessionId);
          const attachCommand = remoteProtocol === "ssh" ? "ssh_attach" : remoteProtocol === "telnet" ? "telnet_attach" : "serial_attach";
          const closeCommand = remoteProtocol === "ssh" ? "ssh_close" : remoteProtocol === "telnet" ? "telnet_close" : "serial_close";
          await onBeforeOutput(workspaceId, remoteSessionId, { cols: terminal.cols, rows: terminal.rows });
          await invoke(attachCommand, { terminalId: remoteSessionId });
          if (disposed) {
            void invoke(closeCommand, { terminalId: remoteSessionId }).catch(() => undefined);
            return;
          }
          // A close event may arrive before attachment's IPC reply.
          if (terminalClosed) return;
          onStatusChange(workspaceId, "connected");
          fit();
          return;
        }
        const terminalId = await invoke<string>("terminal_spawn", {
          cols: terminal.cols,
          rows: terminal.rows,
          target: localTarget,
        });
        if (disposed) {
          void invoke("terminal_close", { terminalId }).catch(() => undefined);
          return;
        }
        terminalIdRef.current = terminalId;
        onNativeTerminalId(workspaceId, terminalId);
        fit();
        await onBeforeOutput(workspaceId, terminalId, { cols: terminal.cols, rows: terminal.rows });
        await invoke("terminal_attach", { terminalId });
        if (!disposed && !terminalClosed) onStatusChange(workspaceId, "connected");
      } catch {
        if (disposed) {
          releaseListeners();
          return;
        }
        if (!remoteProtocol && terminalIdRef.current) {
          const terminalId = terminalIdRef.current;
          terminalIdRef.current = null;
          onNativeTerminalId(workspaceId, null);
          void invoke("terminal_close", { terminalId }).catch(() => undefined);
        }
        onStatusChange(workspaceId, "error");
        const message = remoteProtocol
          ? `Unable to initialize the ${remoteProtocol.toUpperCase()} terminal session.`
          : "Unable to start the local PTY. Close this pane and retry; check the saved shell and startup settings.";
        terminal.writeln(`\r\n\x1b[38;5;203m${message}\x1b[0m`);
      }
    };
    void boot();

    return () => {
      disposed = true;
      input.dispose();
      title.dispose();
      bell.dispose();
      selectionCopy.dispose();
      searchResults.dispose();
      terminalLinks.dispose();
      highlighter?.dispose();
      stopFollowing();
      host.removeEventListener("paste", onPaste, true);
      host.removeEventListener("contextmenu", onContextMenu, true);
      host.removeEventListener("wheel", onWheel, true);
      resizeObserver.disconnect();
      fitTerminalRef.current = null;
      window.cancelAnimationFrame(initialFitFrame);
      releaseListeners();
      const terminalId = terminalIdRef.current;
      onNativeTerminalId(workspaceId, null);
      if (IS_TAURI && terminalId) {
        const closeCommand = remoteProtocol === "ssh" ? "ssh_close" : remoteProtocol === "telnet" ? "telnet_close" : remoteProtocol === "serial" ? "serial_close" : "terminal_close";
        void invoke(closeCommand, { terminalId }).catch(() => undefined);
      }
      terminalIdRef.current = null;
      terminalRef.current = null;
      onTerminalDisposed(workspaceId);
      terminal.dispose();
    };
  }, [instanceKey, localTarget, onBeforeOutput, onBell, onTerminalPaste, onInput, onNativeTerminalId, onSearchResults, onStatusChange, onTerminalDisposed, onTerminalReady, onTitleChange, onZoom, remoteProtocol, remoteSessionId, workspaceId]);

  useEffect(() => {
    // Renaming a pane updates its input name without restarting its session.
    terminalRef.current?.textarea?.setAttribute("aria-label", `${label} terminal input`);
  }, [label, instanceKey, localTarget, remoteProtocol, remoteSessionId]);

  return <div className="terminal-host" ref={hostRef} role="group" aria-label={`${label} · ${remoteProtocol ? remoteProtocol.toUpperCase() : "local"} terminal`} />;
}
