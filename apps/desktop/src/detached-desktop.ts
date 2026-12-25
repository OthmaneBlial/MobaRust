import { Channel, invoke } from "@tauri-apps/api/core";
import { emitTo } from "@tauri-apps/api/event";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { RemoteDesktopConnectRequest } from "./connection-requests";
import type { DesktopOptions } from "./desktop-session";
import type { Environment } from "./marks";
import type { Look } from "./theme.ts";

// A detached remote desktop keeps its helper session in Rust (`RemoteDesktopManager`)
// and swaps the active event channel directly to its own window (`desktop-detached-<sessionId>`).
// Detached-to-main messages travel through a Rust-authenticated IPC channel
// (`remote_desktop_window_message` -> `remote_desktop_register_main_sink`),
// never spoofable JS events.

export const DESKTOP_LABEL_PREFIX = "desktop-detached-";
export const DETACHED_DESKTOP_INIT = "detached-desktop://init";
export const DETACHED_DESKTOP_OPTIONS = "detached-desktop://options";

export type DetachedDesktopOptions = {
  label: string;
  look: Look;
  environment?: Environment;
  place: string;
  /** Never includes passwords; credentials remain owned by the main window. */
  request: RemoteDesktopConnectRequest;
  desktopOptions: DesktopOptions;
};

export type DetachedDesktopInit = {
  workspaceId: string;
  sessionId: string;
  options: DetachedDesktopOptions;
};

export type DetachedDesktopMessage =
  | { kind: "ready" }
  | { kind: "attach" }
  | { kind: "sendFiles" }
  | { kind: "saveFiles" }
  | { kind: "cancelFiles" }
  | { kind: "openOutside" }
  | { kind: "needsMainWindow" }
  | { kind: "notice"; message: string };

type Entry = {
  sessionId: string;
  window: WebviewWindow;
  init: DetachedDesktopInit;
  sentOptions?: string;
};

/** Runs in the main window: tracks one separate window per detached RDP/VNC session. */
export class DetachedDesktopWindows {
  private windows = new Map<string, Entry>();
  private disposed = false;
  private ready: Promise<void>;

  constructor(private handlers: {
    onMessage: (workspaceId: string, sessionId: string, message: Exclude<DetachedDesktopMessage, { kind: "ready" } | { kind: "attach" }>) => void;
    onAttach: (workspaceId: string, sessionId: string) => void;
    onError: (workspaceId: string, message: string) => void;
  }) {
    const channel = new Channel<DetachedDesktopMessage & { sessionId: string }>((payload) => {
      if (this.disposed) return;
      const entry = [...this.windows.values()].find((item) => item.sessionId === payload.sessionId);
      if (!entry) return;
      if (payload.kind === "ready") {
        entry.sentOptions = JSON.stringify(entry.init.options);
        void emitTo(DESKTOP_LABEL_PREFIX + entry.sessionId, DETACHED_DESKTOP_INIT, entry.init);
      } else if (payload.kind === "attach") {
        this.close(entry.init.workspaceId);
      } else {
        this.handlers.onMessage(entry.init.workspaceId, payload.sessionId, payload);
      }
    });
    this.ready = invoke("remote_desktop_register_main_sink", { onMessage: channel }).then(() => undefined, () => undefined);
  }

  open(workspaceId: string, sessionId: string, options: DetachedDesktopOptions): void {
    const existing = this.windows.get(workspaceId);
    if (existing) {
      if (existing.sessionId === sessionId) {
        void existing.window.setFocus().catch(() => undefined);
        return;
      }
      this.close(workspaceId);
    }
    const init: DetachedDesktopInit = { workspaceId, sessionId, options };
    const openWindow = () => {
      if (this.disposed) return;
      const current = this.windows.get(workspaceId);
      if (current && current.sessionId === sessionId) {
        void current.window.setFocus().catch(() => undefined);
        return;
      }
      const label = DESKTOP_LABEL_PREFIX + sessionId;
      const window = new WebviewWindow(label, {
        url: `index.html?detachedDesktop=${encodeURIComponent(sessionId)}`,
        title: options.label,
        width: 1280,
        height: 800,
      });
      this.windows.set(workspaceId, { sessionId, window, init });
      void window.once("tauri://destroyed", () => this.forget(workspaceId, sessionId));
      void window.once<string>("tauri://error", ({ payload }) => {
        this.forget(workspaceId, sessionId);
        this.handlers.onError(workspaceId, payload);
      });
    };
    void this.ready.then(openWindow);
  }

  close(workspaceId: string, notifyAttach = true): void {
    const entry = this.windows.get(workspaceId);
    if (!entry) return;
    this.forget(workspaceId, entry.sessionId, notifyAttach);
    void entry.window.destroy().catch(() => undefined);
  }

  update(workspaceId: string, options: DetachedDesktopOptions): void {
    const entry = this.windows.get(workspaceId);
    if (!entry) return;
    entry.init = { ...entry.init, options };
    const text = JSON.stringify(options);
    if (entry.sentOptions === text) return;
    entry.sentOptions = text;
    void emitTo(DESKTOP_LABEL_PREFIX + entry.sessionId, DETACHED_DESKTOP_OPTIONS, options);
    void entry.window.setTitle(options.label).catch(() => undefined);
  }

  /** Closes detached desktop windows whose tab no longer exists in the main window. */
  keepOnly(ids: ReadonlySet<string>): void {
    for (const workspaceId of [...this.windows.keys()]) {
      if (!ids.has(workspaceId)) this.close(workspaceId, false);
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const workspaceId of [...this.windows.keys()]) this.close(workspaceId, false);
  }

  private forget(workspaceId: string, sessionId: string, notifyAttach = true): void {
    const entry = this.windows.get(workspaceId);
    if (!entry || entry.sessionId !== sessionId) return;
    this.windows.delete(workspaceId);
    if (notifyAttach) this.handlers.onAttach(workspaceId, sessionId);
  }
}
