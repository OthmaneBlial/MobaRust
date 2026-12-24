import { useState } from "react";
import { X } from "lucide-react";
import { IconField } from "./SessionIcon";
import { ENVIRONMENTS, ENVIRONMENT_COLORS, hueOf, type Environment, type EnvironmentColor, type FolderMark } from "./marks";
import { Modal } from "./Modal";
import { t } from "./i18n.ts";

/** `undefined` follows the folder around it; an empty label is no environment. */
export function EnvironmentField({ value, around, onChange }: { value: Environment | undefined; around: Environment | undefined; onChange: (environment: Environment | undefined) => void }) {
  const known = ENVIRONMENTS.find(({ label }) => label === value?.label);
  const [custom, setCustom] = useState(Boolean(value?.label && !known));
  const choice = !value ? "folder" : custom ? "custom" : value.label || "none";
  const choose = (next: string) => {
    setCustom(next === "custom");
    if (next === "folder") onChange(undefined);
    else if (next === "none") onChange({ label: "", color: "red" });
    else if (next === "custom") onChange({ color: "blue", ...value, label: known ? "" : value?.label ?? "" });
    else onChange(ENVIRONMENTS.find(({ label }) => label === next));
  };
  return <fieldset className="environment-field quick-connect-wide">
    <legend>{t("Environment")}</legend>
    <label>{t("Belongs to")}<select value={choice} onChange={(event) => choose(event.target.value)}>
      <option value="folder">{around ? t("As the folder: {label}", { label: around.label }) : t("As the folder: none")}</option>
      <option value="none">{t("None")}</option>
      {ENVIRONMENTS.map(({ label }) => <option key={label} value={label}>{label}</option>)}
      <option value="custom">{t("Another name…")}</option>
    </select></label>
    {value && choice === "custom" && <>
      <label>{t("Name")}<input required maxLength={24} value={value.label} onChange={(event) => onChange({ ...value, label: event.target.value })} placeholder={t("Customer A")} /></label>
      <label>{t("Color")}<select value={value.color} onChange={(event) => onChange({ ...value, color: event.target.value as EnvironmentColor })}>{ENVIRONMENT_COLORS.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}</select></label>
    </>}
    {value && choice !== "none" && <>
      <label className="quick-connect-check-row"><input type="checkbox" checked={value.guarded ?? false} onChange={(event) => onChange({ ...value, guarded: event.target.checked || undefined })} /><span>{t("Ask before risky actions")} <small>{t("pasting, broadcast, deleting, overwriting, reconnecting, closing")}</small></span></label>
      <label className="quick-connect-check-row"><input type="checkbox" checked={value.tint ?? false} onChange={(event) => onChange({ ...value, tint: event.target.checked || undefined })} /><span>{t("Color the terminal background too")}</span></label>
    </>}
  </fieldset>;
}

/** `short` shows the first letter where there is little room. */
export function EnvironmentLabel({ environment, short }: { environment: Environment; short?: boolean }) {
  return <span className="environment-label" aria-label={environment.label} role="img" style={{ "--environment": hueOf(environment) } as React.CSSProperties} title={environment.guarded ? t("{label}: MobaRust asks before risky actions", { label: environment.label }) : environment.label}>{short ? [...environment.label][0] : environment.label}</span>;
}

/** Marks a folder and everything in it. */
export function FolderMarksDialog({ path, mark, around, onClose, onSave }: { path: string; mark: FolderMark; around: FolderMark; onClose: () => void; onSave: (mark: FolderMark) => Promise<void> }) {
  const [draft, setDraft] = useState(mark);
  const [error, setError] = useState<string | null>(null);
  return <Modal labelledBy="folder-marks-title" onClose={onClose}>
    <form className="import-dialog folder-marks" onSubmit={(event) => { event.preventDefault(); void onSave(draft).catch((failure) => setError(String(failure))); }}>
      <header className="import-dialog-header">
        <div><h2 id="folder-marks-title">{t("Environment and icon of {path}", { path })}</h2><p>{t("Its sessions and folders have these too, unless they have their own.")}</p></div>
        <button type="button" className="icon-button" aria-label={t("Close")} onClick={onClose}><X size={16} /></button>
      </header>
      <EnvironmentField value={draft.environment} around={around.environment} onChange={(environment) => setDraft((current) => ({ ...current, environment }))} />
      <IconField value={draft.icon} inherit={t("Usual")} onChange={(icon) => setDraft((current) => ({ ...current, icon }))} />
      {error && <div className="connect-error" role="alert"><span>{error}</span></div>}
      <footer className="import-dialog-footer"><button type="button" className="outline-button" onClick={onClose}>{t("Cancel")}</button><button type="submit" className="primary-button">{t("Save")}</button></footer>
    </form>
  </Modal>;
}
