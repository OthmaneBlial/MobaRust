import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { DesktopPane } from "./DesktopPane";
import {
  DETACHED_DESKTOP_INIT,
  DETACHED_DESKTOP_OPTIONS,
  type DetachedDesktopInit,
  type DetachedDesktopMessage,
  type DetachedDesktopOptions,
} from "./detached-desktop";
import { EnvironmentStrip } from "./PaneStrip";
import { lookClass, showLook } from "./theme";
import { t } from "./i18n.ts";

const noop = () => undefined;
const noTunnel = async () => 0;

/** The whole content of a window showing one live RDP or VNC session. */
export function DetachedDesktop({ sessionId }: { sessionId: string }) {
  const [init, setInit] = useState<DetachedDesktopInit | null>(null);
  const [options, setOptions] = useState<DetachedDesktopOptions | null>(null);
  const [error, setError] = useState<string | null>(null);

  const send = useCallback((message: DetachedDesktopMessage) => {
    void invoke("remote_desktop_window_message", { sessionId, message }).catch(() => undefined);
  }, [sessionId]);

  useEffect(() => {
    let disposed = false;
    const stops: UnlistenFn[] = [];

    void (async () => {
      try {
        stops.push(
          await listen<DetachedDesktopInit>(DETACHED_DESKTOP_INIT, ({ payload }) => {
            if (payload.sessionId !== sessionId || disposed) return;
            showLook(payload.options.look);
            setInit(payload);
            setOptions(payload.options);
          }),
          await listen<DetachedDesktopOptions>(DETACHED_DESKTOP_OPTIONS, ({ payload }) => {
            if (disposed) return;
            showLook(payload.look);
            setOptions(payload);
          }),
        );
        if (disposed) stops.forEach((stop) => stop());
        else send({ kind: "ready" });
      } catch (reason) {
        setError(String(reason));
      }
    })();

    return () => {
      disposed = true;
      stops.forEach((stop) => stop());
    };
  }, [send, sessionId]);

  const activeOptions = options ?? init?.options;

  return <main className={`app-shell detached-window ${lookClass(activeOptions?.look ?? { colorTheme: "dark", highContrast: false })}`}>
    <header className="detached-bar">
      <strong>{activeOptions?.label ?? t("Remote desktop")}</strong>
      {error && <span role="alert">{error}</span>}
      <button
        type="button"
        className="outline-button"
        title={t("Return this remote desktop to the main window. The session keeps running.")}
        onClick={() => send({ kind: "attach" })}
      >{t("Bring back")}</button>
    </header>
    {activeOptions?.environment && <EnvironmentStrip environment={activeOptions.environment} place={activeOptions.place} />}
    <div className="detached-host">
      {init && activeOptions ? (
        <DesktopPane
          workspaceId={init.workspaceId}
          attachSessionId={sessionId}
          detached
          request={activeOptions.request}
          options={activeOptions.desktopOptions}
          sessions={[]}
          onOpenTunnel={noTunnel}
          onCloseTunnel={noop}
          onStatusChange={noop}
          onNativeTerminalId={noop}
          onLearned={noop}
          onNotice={(message) => {
            setError(message);
            send({ kind: "notice", message });
          }}
          onRequestSendFiles={() => send({ kind: "sendFiles" })}
          onRequestSaveFiles={() => send({ kind: "saveFiles" })}
          onRequestCancelFiles={() => send({ kind: "cancelFiles" })}
          onRequestSystemClient={() => send({ kind: "openOutside" })}
          onNeedsMainWindow={() => send({ kind: "needsMainWindow" })}
        />
      ) : (
        <p className="web-waiting" role="status">{t("Attaching remote desktop…")}</p>
      )}
    </div>
  </main>;
}
