import { invoke } from "@tauri-apps/api/core";
import { FolderOpen } from "lucide-react";
import { useState } from "react";
import { CONFLICT_LABELS } from "./file-copy";
import { IS_TAURI } from "./runtime";
import type { FileSettings } from "./settings-model";
import { Usual } from "./UsualSetting";
import { t } from "./i18n.ts";

export function FileSettingsFields({ value, onChange }: { value: FileSettings; onChange: (value: FileSettings) => void }) {
  const [error, setError] = useState<string | null>(null);
  const update = (change: Partial<FileSettings>) => onChange({ ...value, ...change });
  const pick = async (command: string, args: Record<string, unknown>, change: (path: string) => Partial<FileSettings>) => {
    try {
      const path = await invoke<string | null>(command, args);
      if (path) update(change(path));
      setError(null);
    } catch (failure) {
      setError(String(failure));
    }
  };
  return <div className="settings-section">
    <div className="settings-grid">
      <label className="settings-check settings-wide"><input type="checkbox" checked={value.askDownloadFolder} onChange={(event) => update({ askDownloadFolder: event.target.checked })} /> {t("Ask where to save each download")}<Usual of="files.askDownloadFolder" /></label>
      <label className="settings-wide">{t("Download folder")}<span className="settings-input-row"><input spellCheck={false} disabled={value.askDownloadFolder} value={value.downloadFolder ?? ""} placeholder={t("The Downloads folder of this computer")} onChange={(event) => update({ downloadFolder: event.target.value || null })} />
        <button type="button" className="outline-button" disabled={!IS_TAURI || value.askDownloadFolder} onClick={() => void pick("local_pick_folder", { title: t("Choose the folder for downloads") }, (downloadFolder) => ({ downloadFolder }))}><FolderOpen size={14} /> {t("Browse…")}</button></span>
        {error && <small className="connect-error-inline" role="alert">{error}</small>}<Usual of="files.downloadFolder" /></label>
      <label className="settings-wide">{t("When files with the same name exist")}<select value={value.conflict} onChange={(event) => update({ conflict: event.target.value as FileSettings["conflict"] })}>
        <option value="ask">{t("Ask once for each copy")}</option>
        {Object.entries(CONFLICT_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select><Usual of="files.conflict" /></label>
      <label className="settings-check settings-wide"><input type="checkbox" checked={value.verify} onChange={(event) => update({ verify: event.target.checked })} /> {t("Compare SHA-256 sums after copying")}<Usual of="files.verify" /></label>
      <label className="settings-check settings-wide"><input type="checkbox" checked={value.keepAttributes} onChange={(event) => update({ keepAttributes: event.target.checked })} /> {t("Keep the date and permissions of the original")}<Usual of="files.keepAttributes" /></label>
      <label className="settings-wide">{t("Your own editor")}<span className="settings-input-row"><input spellCheck={false} value={value.editor ?? ""} placeholder={t("The usual text editor of this computer")} onChange={(event) => update({ editor: event.target.value || null })} />
        <button type="button" className="outline-button" disabled={!IS_TAURI} onClick={() => void pick("local_pick_program", {}, (editor) => ({ editor }))}><FolderOpen size={14} /> {t("Browse…")}</button></span>
        <small>{t("A program, or a command such as code --new-window. MobaRust opens a private copy and asks before it uploads what you saved.")}</small><Usual of="files.editor" /></label>
      <label className="settings-check settings-wide"><input type="checkbox" checked={value.ownEditorFirst} onChange={(event) => update({ ownEditorFirst: event.target.checked })} /> {t("A double click opens files in your own editor")}<Usual of="files.ownEditorFirst" /></label>
      <label className="settings-wide">{t("Files beside an SSH terminal")}<select value={value.panel ?? ""} onChange={(event) => update({ panel: (event.target.value || null) as FileSettings["panel"] })}>
        <option value="">{t("Open or closed, as you left them")}</option>
        <option value="always">{t("Open with every session")}</option>
        <option value="never">{t("Closed until you open them")}</option>
      </select><Usual of="files.panel" /></label>
    </div>
    <small className="settings-section-note">{t("The server calculates its own SHA-256 sum, which reads each file once more. A server without sha256sum or shasum only allows a comparison of the size, and the transfer list says so.")}</small>
  </div>;
}
