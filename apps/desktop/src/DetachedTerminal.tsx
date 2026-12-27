import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { ArrowLeftToLine } from "lucide-react";
import { attachTerminalHighlighter } from "./terminal-highlighter";
import { DETACH_STORAGE_PREFIX, TERMINAL_LOOK_EVENT, type DetachedInfo, type TerminalLook } from "./detached-info";

function readInfo(key: string): DetachedInfo | null {
  try {
    const raw = window.localStorage.getItem(DETACH_STORAGE_PREFIX + key);
    return raw ? (JSON.parse(raw) as DetachedInfo) : null;
  } catch {
    return null;
  }
}

const commandFor = (protocol: DetachedInfo["protocol"], action: "write" | "resize") =>
  protocol === "ssh" ? `ssh_${action}` : protocol === "telnet" ? `telnet_${action}` : protocol === "serial" && action === "write" ? "serial_write" : `terminal_${action}`;

/** A second window onto a running terminal. It never starts or closes the session. */
export default function DetachedTerminal({ detachedKey }: { detachedKey: string }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [info] = useState(() => readInfo(detachedKey));
  const [ended, setEnded] = useState(false);

  useEffect(() => {
    if (info) document.title = info.title;
  }, [info]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || !info) return;
    const terminal = new Terminal({ theme: info.theme, fontFamily: info.fontFamily, fontSize: info.fontSize, cursorBlink: info.cursorBlink, scrollback: info.scrollback, allowProposedApi: true });
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminal.open(host);
    const highlighter = attachTerminalHighlighter(terminal, info.highlight);
    if (info.seed) terminal.write(info.seed.replace(/\r?\n/g, "\r\n") + "\r\n");
    const fit = () => {
      try {
        fitAddon.fit();
        void invoke(commandFor(info.protocol, "resize"), { terminalId: info.nativeId, cols: terminal.cols, rows: terminal.rows }).catch(() => undefined);
      } catch { /* the window is still laying out */ }
    };
    const observer = new ResizeObserver(fit);
    observer.observe(host);
    const input = terminal.onData((data) => {
      void invoke(commandFor(info.protocol, "write"), { terminalId: info.nativeId, data }).catch(() => undefined);
    });
    const outputEvent = info.protocol ? `${info.protocol}://output` : "terminal://output";
    const closedEvent = info.protocol ? `${info.protocol}://closed` : "terminal://closed";
    const unlisteners: UnlistenFn[] = [];
    let disposed = false;
    void (async () => {
      const output = await listen<{ terminalId: string; data: string }>(outputEvent, (event) => {
        if (event.payload.terminalId === info.nativeId) terminal.write(event.payload.data);
      });
      const closed = await listen<{ terminalId: string }>(closedEvent, (event) => {
        if (event.payload.terminalId !== info.nativeId) return;
        terminal.writeln("\r\n\x1b[2mSession ended.\x1b[0m");
        setEnded(true);
      });
      const look = await listen<TerminalLook>(TERMINAL_LOOK_EVENT, ({ payload: { highlight, ...options } }) => {
        terminal.options = options;
        highlighter.configure(highlight);
        fit();
      });
      if (disposed) { output(); closed(); look(); return; }
      unlisteners.push(output, closed, look);
      fit();
      terminal.focus();
    })();
    return () => {
      disposed = true;
      observer.disconnect();
      input.dispose();
      highlighter.dispose();
      unlisteners.forEach((stop) => stop());
      terminal.dispose();
    };
  }, [info]);

  const reattach = () => {
    if (info) void invoke("terminal_reattach", { terminalId: info.nativeId }).catch(() => undefined);
  };

  if (!info) return <main className="detached-shell"><p className="detached-missing">This terminal is no longer available. Close this window.</p></main>;
  return (
    <main className="detached-shell">
      <header className="detached-bar">
        <strong>{info.title}</strong>
        <span className="detached-note">{ended ? "Session ended" : "Moved to its own window — drag it to any monitor"}</span>
        <button type="button" onClick={reattach}><ArrowLeftToLine size={14} /> Reattach to main window</button>
      </header>
      <div className="detached-terminal" ref={hostRef} />
    </main>
  );
}
