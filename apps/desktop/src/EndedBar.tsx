import { LoaderCircle, RefreshCw } from "lucide-react";
import type { SessionEnd } from "./connect-again";
import { t } from "./i18n.ts";

/** Below a terminal whose session is over: connects the same tab again. */
export function EndedBar({ end: { failed, busy }, onReconnect, onClose }: { end: SessionEnd; onReconnect: () => void; onClose?: () => void }) {
  return <div className="terminal-ended">
    {busy && <LoaderCircle size={14} className="spin" aria-hidden="true" />}
    <span role="status">{busy ? t("Connecting again…") : failed ? t("No connection") : t("The session ended")}</span>
    <button type="button" className="primary-button" disabled={busy} onClick={onReconnect}><RefreshCw size={13} aria-hidden="true" /> {t("Reconnect")} <kbd>R</kbd></button>
    {onClose && <button type="button" className="outline-button" onClick={onClose}>{t("Close tab")}</button>}
  </div>;
}
