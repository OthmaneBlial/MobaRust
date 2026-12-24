import { useEffect, useState, type ReactNode } from "react";
import { CheckCircle2, CircleHelp, TriangleAlert, X } from "lucide-react";
import { textOf, type Notice, type PastMessage } from "./past-messages";
import { Modal } from "./Modal";
import { t } from "./i18n.ts";

/** Messages lie over the corner of the window. They never take the keyboard and never move the terminals. */
export function Messages({ error, notice, onErrorClose, onNoticeClose, children }: {
  error: string | null;
  notice: Notice | null;
  onErrorClose: () => void;
  onNoticeClose: () => void;
  children: ReactNode;
}) {
  // A message stays while someone reads it.
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (typeof notice !== "string" || held) return;
    const timer = window.setTimeout(onNoticeClose, 5000 + 50 * notice.length);
    return () => window.clearTimeout(timer);
  }, [notice, held, onNoticeClose]);

  return <div className="workspace-messages" onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
    {children}
    {error && <div className="connect-error workspace-error" role="alert"><span>{error}</span><button type="button" className="icon-button" aria-label={t("Dismiss error")} onClick={onErrorClose}><X size={14} /></button></div>}
    {/* A screen reader only speaks texts that appear inside an area it knows already. */}
    <div role="status">
      {notice && <div className={`workspace-notice${typeof notice === "string" ? "" : " workspace-notice-review"}`}>
        {typeof notice === "string" ? <CheckCircle2 size={14} /> : <CircleHelp size={14} />}
        <div><span>{textOf(notice)}</span>
          {typeof notice !== "string" && <details><summary>{t("Review import details ({total})", { total: notice.total })}</summary><ul>{notice.details.map((detail, index) => <li key={`${index}:${detail}`}>{detail}</li>)}</ul>{notice.total > notice.details.length && <span>{t("Showing first {count} of {total} details.", { count: notice.details.length, total: notice.total })}</span>}</details>}
        </div>
        <button type="button" className="icon-button" aria-label={t("Dismiss message")} onClick={() => { setHeld(false); onNoticeClose(); }}><X size={14} /></button>
      </div>}
    </div>
  </div>;
}

export function PastMessages({ messages, onClose }: { messages: PastMessage[]; onClose: () => void }) {
  return <Modal labelledBy="past-messages-title" onClose={onClose}>
    <section className="where-dialog past-messages">
      <div className="session-editor-heading"><h2 id="past-messages-title">{t("Recent messages")}</h2><button type="button" className="icon-button" data-initial-focus aria-label={t("Close")} onClick={onClose}><X size={17} /></button></div>
      {messages.length === 0 && <p>{t("No messages since MobaRust started.")}</p>}
      <ul>{messages.map(({ id, at, text, failed }) => <li key={id} className={failed ? "failed" : undefined}>{failed ? <TriangleAlert size={14} aria-label={t("Problem")} /> : <CheckCircle2 size={14} aria-hidden="true" />}<span>{text}</span><time dateTime={new Date(at).toISOString()}>{new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time></li>)}</ul>
    </section>
  </Modal>;
}
