import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type ITheme } from "@xterm/xterm";
import { startAgain } from "./connect-again";
import { usesMacShortcuts } from "./keyboard-shortcuts";
import { IS_TAURI } from "./runtime";
import { matchHighlights, type TerminalBehavior } from "./terminal-behavior";
import { addCopyAndPaste, type TerminalPasteSource } from "./terminal-copy-paste";
import { addTerminalFeatures } from "./terminal-features";
import { createHighlighter, type Highlighter } from "./terminal-highlight";
import { listenTerminalInput } from "./terminal-input";
import { remoteSessionCloseError, remoteSessionCloseStatus, remoteSessionDropStatus, remoteSessionStateError, sanitizeTerminalErrorDetail } from "./terminal-session-close";
import { createWheelZoom } from "./terminal-zoom";
import { nativeTerminal, type DetachedSize, type LocalTerminalTarget, type TerminalStatus, type WorkspaceTerminal } from "./workspace-terminal";
import { t } from "./i18n.ts";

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

type TerminalViewportProps = {
  label: string;
  theme: ITheme;
  minimumContrastRatio: number;
  workspaceId: string;
  instanceKey: number;
  remoteSessionId: string | null;
  remoteProtocol: WorkspaceTerminal["remoteProtocol"];
  localTarget: LocalTerminalTarget;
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
  onTerminalReady: (workspaceId: string, terminal: Terminal) => void;
  onTerminalDisposed: (workspaceId: string) => void;
  onOutput: (workspaceId: string) => void;
  onTitleChange: (workspaceId: string, title: string) => void;
  onBell: (workspaceId: string) => void;
};

export function TerminalViewport({ label, theme, minimumContrastRatio, workspaceId, instanceKey, remoteSessionId, remoteProtocol, localTarget, fontSize, fontFamily, scrollbackLines, cursorBlink, behavior, detachedSize, onZoom, onStatusChange, onNativeTerminalId, onBeforeOutput, onInput, onOutput, onTerminalPaste, onTerminalReady, onTerminalDisposed, onTitleChange, onBell }: TerminalViewportProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const terminalIdRef = useRef<string | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const terminalOptionsRef = useRef({ fontSize, fontFamily, scrollbackLines, cursorBlink, theme, minimumContrastRatio });
  const fitTerminalRef = useRef<(() => void) | null>(null);
  const behaviorRef = useRef(behavior);
  const highlighterRef = useRef<Highlighter | null>(null);
  const detachedSizeRef = useRef(detachedSize);
  const resizedAtRef = useRef(-Infinity);
  /** The terminal that already had a session. */
  const usedTerminalRef = useRef<Terminal | null>(null);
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
    terminalOptionsRef.current = { fontSize, fontFamily, scrollbackLines, cursorBlink, theme, minimumContrastRatio };
    const terminal = terminalRef.current;
    if (terminal) {
      terminal.options = { fontSize, fontFamily, cursorBlink, theme, minimumContrastRatio, scrollback: scrollbackLines };
      if (fontSize !== previous.fontSize || fontFamily !== previous.fontFamily) {
        const frame = window.requestAnimationFrame(() => fitTerminalRef.current?.());
        return () => window.cancelAnimationFrame(frame);
      }
    }
  }, [cursorBlink, fontFamily, fontSize, minimumContrastRatio, scrollbackLines, theme]);

  // The terminal lives as long as its tab. Its session is below, so a tab can
  // connect again and keep its text, its marks and its place in another window.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let disposed = false;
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
      minimumContrastRatio: terminalOptionsRef.current.minimumContrastRatio,
    });
    terminalRef.current = terminal;
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminal.open(host);
    const removeFeatures = addTerminalFeatures(terminal);
    const title = terminal.onTitleChange((value) => onTitleChange(workspaceId, value));
    const bell = terminal.onBell(() => onBell(workspaceId));
    terminal.onResize(() => { resizedAtRef.current = performance.now(); });
    const highlighter = IS_TAURI ? createHighlighter(terminal, matchHighlights) : null;
    highlighterRef.current = highlighter;
    highlighter?.update(behaviorRef.current.highlighting, terminalOptionsRef.current.theme);
    onTerminalReady(workspaceId, terminal);

    const fit = () => {
      const detached = detachedSizeRef.current;
      if (detached) terminal.resize(detached.cols, detached.rows);
      else if (host.clientWidth > 0 && host.clientHeight > 0) fitAddon.fit();
      const terminalId = terminalIdRef.current;
      if (IS_TAURI && terminalId && remoteProtocol !== "serial") {
        const resizeCommand = `${nativeTerminal(remoteProtocol)}_resize`;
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

    const removeCopyAndPaste = addCopyAndPaste(terminal, host, {
      behavior: () => behaviorRef.current,
      paste: (source) => {
        const nativeId = terminalIdRef.current;
        void onTerminalPaste(workspaceId, nativeId, source, behaviorRef.current.confirmMultilinePaste).then((handled) => {
          // Only the browser preview falls back to xterm paste. A native paste is
          // sent to the exact destinations pinned before asynchronous approval.
          if (!handled && typeof source === "string" && !disposed && terminalIdRef.current === nativeId) terminal.paste(source);
        }).catch(() => {
          if (!disposed) terminal.writeln(t("\r\nPaste could not be completed. Check the terminal before retrying."));
        });
      },
    });
    const onWheel = createWheelZoom(usesMacShortcuts(), onZoom);
    host.addEventListener("wheel", onWheel, { capture: true, passive: false });

    return () => {
      disposed = true;
      input.dispose();
      title.dispose();
      bell.dispose();
      removeFeatures();
      removeCopyAndPaste();
      highlighter?.dispose();
      host.removeEventListener("wheel", onWheel, true);
      resizeObserver.disconnect();
      fitTerminalRef.current = null;
      window.cancelAnimationFrame(initialFitFrame);
      terminalRef.current = null;
      onTerminalDisposed(workspaceId);
      terminal.dispose();
    };
  }, [onBell, onInput, onTerminalDisposed, onTerminalPaste, onTerminalReady, onTitleChange, onZoom, remoteProtocol, workspaceId]);

  // What runs in the terminal. Each connection of the tab has its own instance key.
  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal) return;

    let disposed = false;
    let unlistenOutput: UnlistenFn | undefined;
    let unlistenClosed: UnlistenFn | undefined;
    let unlistenState: UnlistenFn | undefined;
    let unlistenX11: UnlistenFn | undefined;
    let unlistenSignIn: UnlistenFn | undefined;
    let hasReportedRemoteError = false;
    let terminalClosed = false;
    let asked = false;
    const releaseListeners = () => {
      unlistenOutput?.();
      unlistenClosed?.();
      unlistenState?.();
      unlistenX11?.();
      unlistenSignIn?.();
      unlistenOutput = undefined;
      unlistenClosed = undefined;
      unlistenState = undefined;
      unlistenX11 = undefined;
      unlistenSignIn = undefined;
    };
    if (usedTerminalRef.current === terminal) startAgain(terminal, terminalOptionsRef.current.cursorBlink);
    usedTerminalRef.current = terminal;

    const boot = async () => {
      onStatusChange(workspaceId, "starting");
      if (!IS_TAURI) {
        terminal.writeln(t("MobaRust browser preview"));
        terminal.writeln(t("The real PTY is enabled in the desktop runtime."));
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
            if (asked) startAgain(terminal, terminalOptionsRef.current.cursorBlink);
            asked = false;
            onStatusChange(workspaceId, "connected");
          } else if (state === "reconnecting") {
            reportStateError("reconnecting", error);
            // Without a reason nothing broke: the user asked for it.
            asked = !error;
            if (!error) hasReportedRemoteError = false;
            onStatusChange(workspaceId, remoteSessionDropStatus(remoteProtocol, error));
          } else if (state === "failed") {
            reportStateError("failed", error);
            onStatusChange(workspaceId, "error");
          } else if (state === "disconnected") onStatusChange(workspaceId, remoteSessionCloseStatus(remoteProtocol, error));
        };
        const outputEvent = `${nativeTerminal(remoteProtocol)}://output`;
        const closedEvent = `${nativeTerminal(remoteProtocol)}://closed`;
        unlistenOutput = await listen<TerminalOutputEvent>(outputEvent, (event) => {
          if (event.payload.terminalId !== terminalIdRef.current) return;
          terminal.write(event.payload.data);
          // A shell draws its prompt again after a resize, which is nothing new.
          // shortcut: other output in that second does not mark the tab, tell them apart if that hides a result.
          if (performance.now() - resizedAtRef.current > 1000) onOutput(workspaceId);
        });
        unlistenClosed = await listen<TerminalClosedEvent>(closedEvent, (event) => {
          if (event.payload.terminalId !== terminalIdRef.current) return;
          terminalClosed = true;
          const error = remoteSessionCloseError(remoteProtocol, event.payload.reason);
          if (error && !hasReportedRemoteError) terminal.writeln(`\r\n\x1b[38;5;203m${error}\x1b[0m`);
          onStatusChange(workspaceId, remoteSessionCloseStatus(remoteProtocol, event.payload.reason));
        });
        if (remoteProtocol) {
          unlistenSignIn = await listen<{ terminalId: string; message: string }>("terminal://sign-in", ({ payload }) => {
            if (payload.terminalId === terminalIdRef.current) terminal.writeln(`\r\n\x1b[38;5;203m${sanitizeTerminalErrorDetail(payload.message) ?? ""}\x1b[0m`);
          });
        }
        if (remoteProtocol === "ssh") {
          unlistenState = await listen<SshSessionEvent>("ssh://state", (event) => {
            updateRemoteState(event.payload.terminalId, event.payload.state, event.payload.error);
          });
          unlistenX11 = await listen<SshX11Event>("ssh://x11", (event) => {
            if (event.payload.terminalId !== terminalIdRef.current) return;
            if (event.payload.state === "failed") {
              const error = sanitizeTerminalErrorDetail(event.payload.error) ?? t("The X11 display is unavailable. Check your local X server.");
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
          const attachCommand = `${nativeTerminal(remoteProtocol)}_attach`;
          const closeCommand = `${nativeTerminal(remoteProtocol)}_close`;
          await onBeforeOutput(workspaceId, remoteSessionId, { cols: terminal.cols, rows: terminal.rows });
          await invoke(attachCommand, { terminalId: remoteSessionId });
          if (disposed) {
            void invoke(closeCommand, { terminalId: remoteSessionId }).catch(() => undefined);
            return;
          }
          // A close event may arrive before attachment's IPC reply.
          if (terminalClosed) return;
          onStatusChange(workspaceId, "connected");
          fitTerminalRef.current?.();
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
        fitTerminalRef.current?.();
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
          ? t("Unable to initialize the {value} terminal session.", { value: remoteProtocol.toUpperCase() })
          : t("Unable to start the local PTY. Close this pane and retry; check the saved shell and startup settings.");
        terminal.writeln(`\r\n\x1b[38;5;203m${message}\x1b[0m`);
      }
    };
    void boot();

    return () => {
      disposed = true;
      releaseListeners();
      const terminalId = terminalIdRef.current;
      onNativeTerminalId(workspaceId, null);
      if (IS_TAURI && terminalId) {
        const closeCommand = `${nativeTerminal(remoteProtocol)}_close`;
        void invoke(closeCommand, { terminalId }).catch(() => undefined);
      }
      terminalIdRef.current = null;
    };
  }, [instanceKey, localTarget, onBeforeOutput, onNativeTerminalId, onOutput, onStatusChange, remoteProtocol, remoteSessionId, workspaceId]);

  useEffect(() => {
    // Renaming a pane updates its input name without restarting its session.
    terminalRef.current?.textarea?.setAttribute("aria-label", t("{label} terminal input", { label }));
  }, [label, instanceKey, localTarget, remoteProtocol, remoteSessionId]);

  return <div className="terminal-host" ref={hostRef} role="group" aria-label={t("{label} · {what} terminal", { label, what: remoteProtocol ? remoteProtocol.toUpperCase() : t("local") })} />;
}
