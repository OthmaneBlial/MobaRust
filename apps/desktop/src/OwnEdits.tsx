import { FilePenLine, Upload, X } from "lucide-react";
import type { OwnEdit } from "./own-editor";
import { t } from "./i18n.ts";

const STATES = { open: t("The server has your last save"), changed: t("Saved here, not uploaded"), uploading: t("Uploading…") };

/** Files of this session that are open in the user's own editor. */
export function OwnEdits({ edits, onUpload, onAlways, onFinish }: { edits: OwnEdit[]; onUpload: (local: string) => void; onAlways: (local: string, always: boolean) => void; onFinish: (local: string) => void }) {
  if (edits.length === 0) return null;
  return <section className="own-edits" aria-label={t("Open in your editor")}>
    <h3>{t("Open in your editor")}</h3>
    <ul>{edits.map((edit) => <li key={edit.local} className={edit.state === "changed" ? "changed" : undefined}>
      <FilePenLine size={14} /><span title={edit.path}><strong>{edit.name}</strong><small role="status">{STATES[edit.state]}</small></span>
      <label title={t("Upload every save without asking")}><input type="checkbox" checked={edit.always} onChange={(event) => onAlways(edit.local, event.target.checked)} /> {t("Every save")}</label>
      <button type="button" disabled={edit.state !== "changed"} title={t("Upload {name}", { name: edit.name })} aria-label={t("Upload {name}", { name: edit.name })} onClick={() => onUpload(edit.local)}><Upload size={13} /></button>
      <button type="button" disabled={edit.state === "uploading"} title={t("Finish with {name} and delete the private copy", { name: edit.name })} aria-label={t("Finish with {name}", { name: edit.name })} onClick={() => onFinish(edit.local)}><X size={13} /></button>
    </li>)}</ul>
  </section>;
}
