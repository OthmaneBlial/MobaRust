import { invoke } from "@tauri-apps/api/core";
import { Component, useEffect, useState, type ReactNode } from "react";
import { CircleHelp, Copy, X } from "lucide-react";
import { copyText } from "./clipboard";
import { reportInterfaceError } from "./crash-report";
import { Modal } from "./Modal";
import { IS_TAURI } from "./runtime";
import { t } from "./i18n.ts";

/** Offers the report of the last run. Nothing is sent from here. */
export function CrashNotice() {
  const [report, setReport] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (IS_TAURI) void invoke<string | null>("crash_report_read").then(setReport).catch(() => {});
  }, []);

  if (!report) return null;
  const remove = () => void invoke("crash_report_delete").then(() => { setOpen(false); setReport(null); }).catch((reason) => setError(String(reason)));
  return <>
    <div className="workspace-notice update-notice" role="status">
      <CircleHelp size={14} />
      <div>
        <strong>{t("MobaRust had a problem last time")}</strong>
        <span>{t("A short report is on this computer. It was not sent.")}</span>
        <div className="update-actions">
          <button type="button" className="outline-button" onClick={() => setOpen(true)}>{t("Show the report")}</button>
          <button type="button" className="text-button" onClick={remove}>{t("Delete it")}</button>
        </div>
      </div>
      <button type="button" className="icon-button" aria-label={t("Dismiss message")} onClick={() => setReport(null)}><X size={14} /></button>
    </div>
    {open && <Modal label={t("Problem report")} onClose={() => setOpen(false)}>
      <div className="crash-report">
        <div className="session-editor-heading"><h2>{t("Problem report")}</h2><button type="button" className="icon-button" aria-label={t("Close")} onClick={() => setOpen(false)}><X size={17} /></button></div>
        <p>{t("It shows where MobaRust broke. Hosts, names, commands and messages are left out. To get the problem fixed, copy the report into an issue on GitHub and say what you were doing.")}</p>
        <pre tabIndex={0}>{report}</pre>
        {error && <div className="connect-error-inline" role="alert">{error}</div>}
        <div className="session-editor-footer">
          <button type="button" className="outline-button" onClick={remove}>{t("Delete the report")}</button>
          <div>
            <button type="button" className="outline-button" onClick={() => void invoke("open_link", { url: "https://github.com/OthmaneBlial/MobaRust/issues/new" })}>{t("Open GitHub")}</button>
            <button type="button" className="primary-button" onClick={() => void copyText(report)}><Copy size={14} /> {t("Copy the report")}</button>
          </div>
        </div>
      </div>
    </Modal>}
  </>;
}

/** What stays on screen when the interface itself breaks. */
export class CrashGuard extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };

  static getDerivedStateFromError() {
    return { broken: true };
  }

  componentDidCatch(error: unknown) {
    reportInterfaceError(error);
  }

  render() {
    if (!this.state.broken) return this.props.children;
    return <main className="crash-screen" role="alert">
      <h1>{t("This window had a problem")}</h1>
      <p>{t("A short report is on this computer. It was not sent. Reload to go on. Terminals of this window end.")}</p>
      <button type="button" className="primary-button" autoFocus onClick={() => window.location.reload()}>{t("Reload the window")}</button>
    </main>;
  }
}
