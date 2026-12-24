import { Plus, Trash2, TriangleAlert } from "lucide-react";
import { NumberInput } from "./DialogSections";
import { FORWARD_KINDS, isLoopback, newForward, type ForwardKind, type PortForward } from "./forwards";
import { t } from "./i18n.ts";

/** One port forward. Fits in a form that has its own submit button. */
export function ForwardFields({ forward, onChange }: { forward: PortForward; onChange: (forward: PortForward) => void }) {
  const change = (part: Partial<PortForward>) => onChange({ ...forward, ...part });
  const remote = forward.kind === "remote";
  const host = { autoComplete: "off", autoCapitalize: "off", spellCheck: false, maxLength: 255 };
  return <>
    <label>{t("Kind")}<select value={forward.kind} onChange={(event) => {
      const kind = event.target.value as ForwardKind;
      onChange({ ...newForward(kind), ...forward, kind, ...kind === "dynamic" ? { target_host: undefined, target_port: undefined } : { target_host: forward.target_host ?? "127.0.0.1", target_port: forward.target_port ?? 80 } });
    }}>{Object.entries(FORWARD_KINDS).map(([kind, { label }]) => <option key={kind} value={kind}>{label}</option>)}</select></label>
    <label>{t("Name")} <span className="optional">{t("optional")}</span><input maxLength={128} value={forward.name ?? ""} onChange={(event) => change({ name: event.target.value })} placeholder={t("Database")} /></label>
    <small className="quick-connect-wide">{FORWARD_KINDS[forward.kind].detail}</small>
    <label>{remote ? t("Listen on the server at") : t("Listen on this computer at")}<input required {...host} value={forward.bind_host} onChange={(event) => change({ bind_host: event.target.value })} /></label>
    <label>{t("Port")} <span className="optional">{t("0 = any free port")}</span><NumberInput min={0} max={65535} value={forward.bind_port} onChange={(bind_port) => change({ bind_port })} /></label>
    {!isLoopback(forward.bind_host) && forward.bind_host.trim() !== "" && <p className="forward-exposed quick-connect-wide"><TriangleAlert size={14} /><span>{remote ? t("Other computers that reach the server may use this port, if the server allows it. Use 127.0.0.1 to keep it on the server.") : t("Every computer that reaches this one can use this port without a password. Use 127.0.0.1 to keep it here.")}</span></p>}
    {forward.kind !== "dynamic" && <>
      <label>{remote ? t("Target, seen from this computer") : t("Target, seen from the server")}<input required {...host} value={forward.target_host ?? ""} onChange={(event) => change({ target_host: event.target.value })} /></label>
      <label>{t("Target port")}<NumberInput min={1} max={65535} value={forward.target_port ?? 80} onChange={(target_port) => change({ target_port })} /></label>
    </>}
  </>;
}

/** The forwards that belong to a session. */
export function ForwardList({ forwards, onChange }: { forwards: PortForward[]; onChange: (forwards: PortForward[]) => void }) {
  const change = (index: number, forward: PortForward) => onChange(forwards.map((item, at) => at === index ? forward : item));
  return <div className="forward-list">
    <p>{forwards.length ? t("They use the connection of the tab and end with it. The Tunnels view starts and stops them.") : t("No port forward yet. Add one to reach a database or a web page behind this server.")}</p>
    {forwards.map((forward, index) => <fieldset key={index} className="session-editor-grid" aria-label={forward.name || t("Forward {index}", { index: index + 1 })}>
      <ForwardFields forward={forward} onChange={(next) => change(index, next)} />
      <label className="quick-connect-check-row"><input type="checkbox" checked={forward.auto ?? false} onChange={(event) => change(index, { ...forward, auto: event.target.checked || undefined })} /><span>{t("Start with the session")}</span></label>
      <button type="button" className="outline-button danger-button" onClick={() => onChange(forwards.filter((_, at) => at !== index))}><Trash2 size={14} /> {t("Remove")}</button>
    </fieldset>)}
    <button type="button" className="outline-button" disabled={forwards.length >= 32} onClick={() => onChange([...forwards, { ...newForward(), auto: true }])}><Plus size={14} /> {t("Add a forward")}</button>
  </div>;
}
