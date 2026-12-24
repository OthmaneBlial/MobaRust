import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { CheckCircle2, CircleHelp, Copy, Download, X } from "lucide-react";
import { copyText } from "./clipboard";
import { releasePage, type Updates, type UpdateSettings } from "./updates";
import { Usual } from "./UsualSetting";
import { t } from "./i18n.ts";

/** Tells about a new version without taking the focus. */
export function UpdateNotice({ updates, onSkip }: { updates: Updates; onSkip: (version: string) => void }) {
  const { update, failed, progress, error } = updates;
  if (failed) return <div className="workspace-notice workspace-notice-review" role="status">
    <CircleHelp size={14} />
    <div><span>{failed}</span></div>
    <button type="button" className="icon-button" aria-label={t("Dismiss message")} onClick={() => void updates.forget()}><X size={14} /></button>
  </div>;
  if (!update) return null;
  if (update.ready) return <div className="workspace-notice update-notice" role="status">
    <CheckCircle2 size={14} />
    <div><span>{t("MobaRust {version} is installed when you close MobaRust.", { version: update.version })}</span></div>
    <button type="button" className="text-button" onClick={() => void updates.forget()}>{t("Do not install")}</button>
  </div>;
  const { way, version, notes } = update;
  return <div className="workspace-notice update-notice" role="status">
    <Download size={14} />
    <div>
      <strong>{t("MobaRust {version} is available", { version })}</strong>
      {way.kind === "command" && <code>{way.command}</code>}
      {notes && <details><summary>{t("What is new")}</summary><p>{notes}</p></details>}
      {error && <span className="update-error">{error}</span>}
      <div className="update-actions">
        {way.kind === "install" && <button type="button" className="outline-button" disabled={progress !== null} onClick={() => void updates.prepare()}>{progress === null ? t("Install when I close MobaRust") : t("Downloading… {progress} %", { progress })}</button>}
        {way.kind === "command" && <button type="button" className="outline-button" onClick={() => void copyText(way.command)}><Copy size={12} /> {t("Copy the command")}</button>}
        {way.kind !== "install" && <button type="button" className="outline-button" onClick={() => void invoke("open_link", { url: releasePage(version) })}>{t("Open the download page")}</button>}
        <button type="button" className="text-button" onClick={() => onSkip(version)}>{t("Skip this version")}</button>
      </div>
    </div>
    <button type="button" className="icon-button" aria-label={t("Remind me later")} title={t("Remind me later")} onClick={updates.hide}><X size={14} /></button>
  </div>;
}

export function UpdateSettingsFields({ value, updates, onChange }: { value: UpdateSettings; updates: Updates; onChange: (value: UpdateSettings) => void }) {
  const [state, setState] = useState<string | null>(null);
  const look = async () => {
    setState(t("Looking…"));
    const found = await updates.lookNow().catch((reason) => { setState(String(reason)); return undefined; });
    if (found === null) setState(t("This is the newest version."));
    else if (found) setState(t("MobaRust {version} is available. Close the settings to see it.", { version: found.version }));
  };
  return <div className="settings-section">
    <span className="settings-section-label">{t("New versions")}</span>
    <div className="settings-grid">
      <label className="settings-check"><input type="checkbox" checked={value.check} onChange={(event) => onChange({ ...value, check: event.target.checked })} /> {t("Look for a new version once a day")}<Usual of="updates.check" value={true} /></label>
      <div className="update-look"><button type="button" className="outline-button" disabled={state === t("Looking…")} onClick={() => void look()}>{t("Look now")}</button><span role="status">{state}</span></div>
    </div>
    {value.skipped && <p className="update-skipped">{t("You skipped version {skipped}.", { skipped: value.skipped })} <button type="button" className="text-button" onClick={() => onChange({ check: value.check })}>{t("Tell me about it again")}</button></p>}
    <small className="settings-section-note">{t("MobaRust reads one small file from GitHub and sends nothing about you or this computer. Nothing is installed before you agree.")}</small>
  </div>;
}
