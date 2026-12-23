import { FilePenLine, Upload, X } from "lucide-react";
import type { OwnEdit } from "./own-editor";

const STATES = { open: "The server has your last save", changed: "Saved here, not uploaded", uploading: "Uploading…" };

/** Files of this session that are open in the user's own editor. */
export function OwnEdits({ edits, onUpload, onAlways, onFinish }: { edits: OwnEdit[]; onUpload: (local: string) => void; onAlways: (local: string, always: boolean) => void; onFinish: (local: string) => void }) {
  if (edits.length === 0) return null;
  return <section className="own-edits" aria-label="Open in your editor">
    <h3>Open in your editor</h3>
    <ul>{edits.map((edit) => <li key={edit.local} className={edit.state === "changed" ? "changed" : undefined}>
      <FilePenLine size={14} /><span title={edit.path}><strong>{edit.name}</strong><small role="status">{STATES[edit.state]}</small></span>
      <label title="Upload every save without asking"><input type="checkbox" checked={edit.always} onChange={(event) => onAlways(edit.local, event.target.checked)} /> Every save</label>
      <button type="button" disabled={edit.state !== "changed"} title={`Upload ${edit.name}`} aria-label={`Upload ${edit.name}`} onClick={() => onUpload(edit.local)}><Upload size={13} /></button>
      <button type="button" disabled={edit.state === "uploading"} title={`Finish with ${edit.name} and delete the private copy`} aria-label={`Finish with ${edit.name}`} onClick={() => onFinish(edit.local)}><X size={13} /></button>
    </li>)}</ul>
  </section>;
}
