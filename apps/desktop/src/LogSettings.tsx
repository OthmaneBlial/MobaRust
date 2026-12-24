import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { FolderOpen } from "lucide-react";
import { NumberInput } from "./DialogSections";
import { IS_TAURI } from "./runtime";
import type { SessionOptions } from "./saved-session";
import type { LogFormat, LoggingSettings } from "./settings-model";
import { Usual } from "./UsualSetting";
import { t } from "./i18n.ts";

const formatLabels: Record<LogFormat, string> = {
  text: t("Plain text, as shown on screen"),
  html: t("HTML, with colors"),
  raw: t("Raw, with escape codes"),
};

const formatOptions = Object.entries(formatLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>);

export function LogSettingsFields({ value, onChange }: { value: LoggingSettings; onChange: (value: LoggingSettings) => void }) {
  const [example, setExample] = useState<{ path?: string; error?: string }>({});
  const update = (change: Partial<LoggingSettings>) => onChange({ ...value, ...change });

  useEffect(() => {
    if (!IS_TAURI) return;
    let current = true;
    const timer = window.setTimeout(() => {
      invoke<string>("session_log_example", { settings: value })
        .then((path) => { if (current) setExample({ path }); })
        .catch((error) => { if (current) setExample({ error: String(error) }); });
    }, 150);
    return () => { current = false; window.clearTimeout(timer); };
  }, [value]);

  const pickFolder = async () => {
    try {
      const folder = await invoke<string | null>("local_pick_folder", { title: t("Choose the folder for session logs") });
      if (folder) update({ folder });
    } catch (error) {
      setExample({ error: String(error) });
    }
  };

  return <div className="settings-section">
    <div className="settings-grid">
      <label className="settings-check settings-wide"><input type="checkbox" checked={value.enabled} onChange={(event) => update({ enabled: event.target.checked })} /> {t("Write a log of every terminal")}<Usual of="logging.enabled" /></label>
      <label>{t("Format")}<select value={value.format} onChange={(event) => update({ format: event.target.value as LogFormat })}>{formatOptions}</select><Usual of="logging.format" /></label>
      <label>{t("Time on each line")}<select value={value.timestamps} disabled={value.format === "raw"} onChange={(event) => update({ timestamps: event.target.value as LoggingSettings["timestamps"] })}><option value="none">{t("None")}</option><option value="local">{t("Local time")}</option><option value="utc">UTC</option></select><Usual of="logging.timestamps" /></label>
      <label className="settings-wide">{t("File name")}<input required maxLength={200} spellCheck={false} value={value.fileName} onChange={(event) => update({ fileName: event.target.value })} />
        <small>{t("Can use {folder}, {host}, {user}, {session}, {date} and {time}. A / makes a folder.")}</small>
        {example.error ? <small className="connect-error-inline" role="alert">{example.error}</small> : example.path && <small className="settings-example">{t("Example: {path}", { path: example.path })}</small>}
      <Usual of="logging.fileName" /></label>
      <label className="settings-wide">{t("Log folder")}<span className="settings-input-row"><input spellCheck={false} value={value.folder ?? ""} placeholder={t("With the other MobaRust data")} onChange={(event) => update({ folder: event.target.value || null })} />
        <button type="button" className="outline-button" disabled={!IS_TAURI} onClick={() => void pickFolder()}><FolderOpen size={14} /> {t("Browse…")}</button></span><Usual of="logging.folder" /></label>
      <label>{t("If the file exists")}<select value={value.append ? "append" : "new"} onChange={(event) => update({ append: event.target.value === "append" })}><option value="new">{t("Start another file")}</option><option value="append">{t("Add to it")}</option></select><Usual of="logging.append" /></label>
      <label className="settings-check"><input type="checkbox" checked={value.header} disabled={value.format === "raw"} onChange={(event) => update({ header: event.target.checked })} /> {t("Header and footer lines")}<Usual of="logging.header" /></label>
      <label>{t("Start a new file at (MB)")}<NumberInput min={0} max={10000} value={value.rotateMb} onChange={(rotateMb) => update({ rotateMb })} /><small>{t("0 keeps one file.")}</small><Usual of="logging.rotateMb" /></label>
      <label>{t("Delete oldest logs above (MB)")}<NumberInput min={0} max={10000000} value={value.totalMb} onChange={(totalMb) => update({ totalMb })} /><small>{t("0 deletes nothing. Only logs written by MobaRust count.")}</small><Usual of="logging.totalMb" /></label>
    </div>
    <small className="settings-section-note">{t("A log holds what the terminal shows, so it can contain secrets that a command prints. Passwords typed at a hidden prompt are not shown and never logged. Programs that take over the screen, such as vim, are left out of text and HTML logs.")}</small>
  </div>;
}

/** What one saved session does about logs. */
export function SessionLogFields({ options, onChange }: { options: SessionOptions; onChange: (change: Partial<SessionOptions>) => void }) {
  return <>
    <label>{t("Session log")}<select value={options.log == null ? "default" : options.log ? "on" : "off"} onChange={(event) => onChange({ log: event.target.value === "default" ? undefined : event.target.value === "on" })}><option value="default">{t("As in Settings")}</option><option value="on">{t("Always")}</option><option value="off">{t("Never")}</option></select></label>
    <label>{t("Log format")}<select value={options.log_format ?? ""} disabled={options.log === false} onChange={(event) => onChange({ log_format: (event.target.value || undefined) as LogFormat | undefined })}><option value="">{t("As in Settings")}</option>{formatOptions}</select></label>
  </>;
}
