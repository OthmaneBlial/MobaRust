import { useEffect, useRef, useState, type FormEvent } from "react";
import { CheckCircle2, Download, X } from "lucide-react";
import { AppearanceSettingsFields } from "./AppearanceSettings";
import { DialogSections, NumberInput } from "./DialogSections";
import { FileSettingsFields } from "./FileSettingsFields";
import { HighlightSettingsFields } from "./HighlightSettings";
import { shortcutFromText, shortcutToText, usesMacShortcuts } from "./keyboard-shortcuts";
import { LANGUAGES, type Language } from "./languages";
import { LogSettingsFields } from "./LogSettings";
import { Modal } from "./Modal";
import { defaultSettings, type AppSettings, type PortableVaultStatus, type TerminalPreferences } from "./settings-model";
import { DefaultShellField } from "./DefaultShellField";
import { middleClickPastes } from "./terminal-behavior";
import { INTERFACE_SIZES } from "./terminal-zoom";
import { UpdateSettingsFields } from "./UpdateNotice";
import { USUAL_UPDATES, type Updates } from "./updates";
import { terminalAppearanceFromPrefs, terminalTheme, themeLabels, type Look, type ThemePreference } from "./theme";
import { SettingsDraft } from "./settings-draft";
import { Usual } from "./UsualSetting";
import { withUsual, type Draft, type SettingPath } from "./usual-settings";
import { t } from "./i18n.ts";

const shortcutLabels: Array<[keyof AppSettings["keyboard"], string]> = [
  ["newTerminal", t("New terminal")],
  ["quickConnect", t("New connection")],
  ["commandPalette", t("Command palette")],
  ["closeTab", t("Close tab")],
  ["nextTab", t("Next tab")],
  ["previousTab", t("Previous tab")],
  ["splitRight", t("Split right")],
  ["splitDown", t("Split down")],
  ["focusPane", t("Focus pane")],
  ["searchTerminal", t("Search terminal")],
  ["searchSessions", t("Search sessions")],
  ["toggleSidebar", t("Toggle sidebar")],
  ["openMacros", t("Open macros")],
  ["emergencyBroadcastDisable", t("Disable broadcast")],
];

const DEFAULTS: Draft = { settings: { ...defaultSettings, updates: USUAL_UPDATES }, look: { ...terminalAppearanceFromPrefs(null, null), rightClickPaste: false, language: "en" } };

export function SettingsDialog({ settings, look, terminalAppearance, error, initialSection, updates, portableVaultStatus, onClose, onSave, onReset, onExport, onImport, onExportDiagnostics, onPortableCreate, onPortableUnlock, onPortableLock }: {
  settings: AppSettings;
  look: Look;
  terminalAppearance: TerminalPreferences;
  error: string | null;
  initialSection?: string;
  updates: Updates;
  portableVaultStatus: PortableVaultStatus | null;
  onClose: () => void;
  onSave: (settings: AppSettings, appearance: TerminalPreferences) => void;
  onReset: () => void;
  onExport: () => Promise<void>;
  onImport: () => Promise<void>;
  onExportDiagnostics: () => Promise<void>;
  onPortableCreate: (passphrase: string) => Promise<void>;
  onPortableUnlock: (passphrase: string) => Promise<void>;
  onPortableLock: () => Promise<void>;
}) {
  const [draft, setDraft] = useState(settings);
  const [appearance, setAppearance] = useState(terminalAppearance);
  const [portablePassphrase, setPortablePassphrase] = useState("");
  const [portableBusy, setPortableBusy] = useState(false);
  const errorRef = useRef<HTMLDivElement>(null);
  const previousInterfaceSizeRef = useRef(settings.appearance.interfaceSize);
  const update = <Part extends "general" | "appearance" | "terminal" | "keyboard" | "ssh" | "network">(part: Part, change: Partial<AppSettings[Part]>) =>
    setDraft((current) => ({ ...current, [part]: { ...current[part], ...change } }));

  useEffect(() => { errorRef.current?.focus(); }, [error]);
  useEffect(() => {
    if (previousInterfaceSizeRef.current === settings.appearance.interfaceSize) return;
    previousInterfaceSizeRef.current = settings.appearance.interfaceSize;
    setDraft((current) => ({ ...current, appearance: { ...current.appearance, interfaceSize: settings.appearance.interfaceSize } }));
  }, [settings.appearance.interfaceSize]);

  const close = () => {
    setPortablePassphrase("");
    onClose();
  };

  const runPortableAction = async (action: (passphrase: string) => Promise<void>) => {
    if (!portablePassphrase) return;
    setPortableBusy(true);
    try {
      await action(portablePassphrase);
    } finally {
      setPortablePassphrase("");
      setPortableBusy(false);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Servers are edited in their own view while this window may stay open.
    onSave({ ...draft, monitoringServers: settings.monitoringServers, folderMarks: settings.folderMarks, workspaces: settings.workspaces }, appearance);
  };

  const general = <div className="settings-section">
    <div className="settings-grid">
      <label>{t("Theme")}<select value={draft.general.theme} onChange={(event) => update("general", { theme: event.target.value as ThemePreference })}>{Object.entries(themeLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select><small>{t("System also follows the contrast setting of your computer.")}</small><Usual of="general.theme" /></label>
      <label>{t("Language")}<select value={appearance.language} onChange={(event) => setAppearance((current) => ({ ...current, language: event.target.value as Language }))}>{Object.entries(LANGUAGES).map(([id, name]) => <option key={id} value={id} lang={id}>{name}</option>)}</select><Usual of="look.language" /><small>{appearance.language === terminalAppearance.language ? t("Translations are new and not checked by native speakers yet. Messages of servers stay as they are.") : t("The new language is used when MobaRust starts the next time.")}</small></label>
      <label>{t("Size of the interface")}<select value={draft.appearance.interfaceSize ?? 100} onChange={(event) => update("appearance", { interfaceSize: Number(event.target.value) })}>{INTERFACE_SIZES.map((size) => <option key={size} value={size}>{size} %</option>)}</select><small>{t("Text, buttons and terminals of every window.")}</small><Usual of="appearance.interfaceSize" value={100} /></label>
      <label className="settings-check"><input type="checkbox" checked={!draft.general.closeWithoutAsking} onChange={(event) => update("general", { closeWithoutAsking: !event.target.checked })} /> {t("Ask before closing connected sessions")}<Usual of="general.closeWithoutAsking" value={false} /></label>
    </div>
  </div>;

  const terminal = <>
    <div className="settings-section">
      <div className="settings-grid">
        <label>{t("Scrollback lines")}<NumberInput min={100} max={100000} value={draft.terminal.scrollbackLines} onChange={(scrollbackLines) => update("terminal", { scrollbackLines })} /><small>{t("100–100,000 lines.")}</small><Usual of="terminal.scrollbackLines" /></label>
        <label className="settings-check"><input type="checkbox" checked={draft.terminal.cursorBlink} onChange={(event) => update("terminal", { cursorBlink: event.target.checked })} /> {t("Cursor blink")}<Usual of="terminal.cursorBlink" /></label>
        <DefaultShellField value={draft.terminal.defaultShell} onChange={(defaultShell) => update("terminal", { defaultShell })} />
      </div>
    </div>
    <div className="settings-section">
      <span className="settings-section-label">{t("Copy and paste")}</span>
      <div className="settings-grid">
        <label className="settings-check"><input type="checkbox" checked={draft.terminal.copyOnSelect} onChange={(event) => update("terminal", { copyOnSelect: event.target.checked })} /> {t("Copy on select")}<Usual of="terminal.copyOnSelect" /></label>
        <label className="settings-check"><input type="checkbox" checked={appearance.rightClickPaste} onChange={(event) => setAppearance((current) => ({ ...current, rightClickPaste: event.target.checked }))} /> {t("Right-click paste")}<Usual of="look.rightClickPaste" /></label>
        <label className="settings-check"><input type="checkbox" checked={middleClickPastes(draft.terminal.middleClickPaste)} onChange={(event) => update("terminal", { middleClickPaste: event.target.checked })} /> {t("Middle-click paste")}<Usual of="terminal.middleClickPaste" value={middleClickPastes(undefined)} /></label>
        {!usesMacShortcuts() && <label className="settings-check"><input type="checkbox" checked={draft.terminal.ctrlCopyPaste ?? false} onChange={(event) => update("terminal", { ctrlCopyPaste: event.target.checked })} /> {t("Ctrl+C copies, Ctrl+V pastes")}<Usual of="terminal.ctrlCopyPaste" value={false} /></label>}
        <label className="settings-check"><input type="checkbox" checked={draft.general.confirmMultilinePaste} onChange={(event) => update("general", { confirmMultilinePaste: event.target.checked })} /> {t("Check pasted text first")}<Usual of="general.confirmMultilinePaste" /></label>
        <label className="settings-check"><input type="checkbox" checked={draft.terminal.remoteCopy ?? false} onChange={(event) => update("terminal", { remoteCopy: event.target.checked })} /> {t("Let programs copy to the clipboard")}<Usual of="terminal.remoteCopy" value={false} /></label>
      </div>
      <small className="settings-section-note">{t("A right click opens the menu. With right-click paste it pastes, or copies the selected text unless copy on select did that already. Programs that use the mouse, such as vim or tmux, get these clicks. Hold Shift to paste there.")}{!usesMacShortcuts() && t(" Ctrl+C still stops a program when no text is selected.")}</small>
      <small className="settings-section-note">{t("The check shows pasted text that has several lines or hidden characters before it is sent.")}</small>
      <small className="settings-section-note">{t("Programs such as vim and tmux can copy from a server to this computer (OSC 52) when you allow it. It only works within 5 seconds after you type in that terminal. No program can ever read your clipboard.")}</small>
    </div>
  </>;

  const keyboard = <div className="settings-section">
    <div className="settings-grid">
      {shortcutLabels.map(([action, label]) => <label key={action}>{label}<input value={shortcutToText(draft.keyboard[action])} onChange={(event) => update("keyboard", { [action]: shortcutFromText(event.target.value) })} placeholder={shortcutToText(defaultSettings.keyboard[action])} spellCheck={false} />{action === "emergencyBroadcastDisable" && <small>{t("Escape always stops a broadcast too.")}</small>}<Usual of={`keyboard.${action}`} /></label>)}
    </div>
    <small className="settings-section-note">{t("Join keys with +, for example {value}. You can use {what}Ctrl, Alt, Shift, letters, Tab, PageUp, PageDown and the arrow keys (ArrowUp, ArrowLeft…). Two actions cannot share the same keys.{what2}", { value: shortcutToText("Mod+Shift+P"), what: usesMacShortcuts() ? t("Cmd, ") : "", what2: usesMacShortcuts() ? t(" Changing tabs uses Ctrl+Tab here because Cmd+Tab switches apps on a Mac.") : "" })}</small>
  </div>;

  const connections = <>
    <div className="settings-section">
      <span className="settings-section-label">SSH</span>
      <div className="settings-grid">
        <label className="settings-check"><input type="checkbox" checked={draft.ssh.reconnectEnabled} onChange={(event) => update("ssh", { reconnectEnabled: event.target.checked })} /> {t("Enable bounded reconnect")}<Usual of="ssh.reconnectEnabled" /></label>
        <label>{t("Reconnect attempts")}<NumberInput min={0} max={10} value={draft.ssh.reconnectAttempts} onChange={(reconnectAttempts) => update("ssh", { reconnectAttempts })} /><small>{t("0–10 attempts.")}</small><Usual of="ssh.reconnectAttempts" /></label>
        <label>{t("Connect timeout ms")}<NumberInput min={100} max={60000} value={draft.ssh.connectTimeoutMs} onChange={(connectTimeoutMs) => update("ssh", { connectTimeoutMs })} /><Usual of="ssh.connectTimeoutMs" /></label>
      </div>
    </div>
    <div className="settings-section">
      <span className="settings-section-label">{t("Network diagnostics")}</span>
      <div className="settings-grid">
        <label>{t("Default timeout ms")}<NumberInput min={50} max={60000} value={draft.network.diagnosticTimeoutMs} onChange={(diagnosticTimeoutMs) => update("network", { diagnosticTimeoutMs })} /><Usual of="network.diagnosticTimeoutMs" /></label>
        <label>{t("Default scan concurrency")}<NumberInput min={1} max={128} value={draft.network.scanConcurrency} onChange={(scanConcurrency) => update("network", { scanConcurrency })} /><small>{t("1–128 bounded checks.")}</small><Usual of="network.scanConcurrency" /></label>
      </div>
    </div>
  </>;

  const vault = <div className="settings-section">
    <div className="settings-grid settings-vault-grid">
      <div className="settings-vault-status"><strong>{!portableVaultStatus ? t("Unavailable") : portableVaultStatus.unlocked ? t("Unlocked") : portableVaultStatus.exists ? t("Locked") : t("Off")}</strong><small>{!portableVaultStatus ? t("Open the desktop app to use the vault.") : portableVaultStatus.exists ? t("File: {path}", { path: portableVaultStatus.path }) : t("Keep passwords in one encrypted file that you can copy to another computer, instead of this computer's own password store. Choose a passphrase to turn it on.")}</small></div>
      {portableVaultStatus && !portableVaultStatus.unlocked && <label>{portableVaultStatus.exists ? t("Passphrase") : t("New passphrase")}<input type="password" value={portablePassphrase} onChange={(event) => setPortablePassphrase(event.target.value)} autoComplete="new-password" /><small>{portableVaultStatus.exists ? t("Needed after each start. MobaRust does not save it.") : t("MobaRust does not save it and cannot recover it.")}</small></label>}
      <div className="settings-vault-actions">{portableVaultStatus?.unlocked ? <button type="button" className="outline-button danger-button" onClick={() => void onPortableLock()} disabled={portableBusy}>{t("Lock vault")}</button> : portableVaultStatus && <button type="button" className="outline-button" onClick={() => void runPortableAction(portableVaultStatus.exists ? onPortableUnlock : onPortableCreate)} disabled={portableBusy || !portablePassphrase}>{portableVaultStatus.exists ? t("Unlock") : t("Turn on encrypted vault")}</button>}</div>
    </div>
  </div>;

  const support = <div className="settings-section settings-diagnostics-export">
    <p className="settings-section-note">{t("Download runtime metadata for troubleshooting. The report excludes sessions, hosts, commands, logs, local paths, environment values, and credentials.")}</p>
    <button type="button" className="outline-button" onClick={() => void onExportDiagnostics()}><Download size={14} /> {t("Export sanitized diagnostics")}</button>
  </div>;

  const onUsual = (path: SettingPath) => {
    const next = withUsual({ settings: draft, look: appearance }, DEFAULTS, path);
    setDraft(next.settings);
    setAppearance(next.look);
  };

  return (
    <Modal label={t("Settings")} onClose={close}>
      <SettingsDraft value={{ draft: { settings: draft, look: appearance }, defaults: DEFAULTS, onUsual }}>
      <form className="settings-modal" onSubmit={submit}>
        <div className="session-editor-heading">
          <h2>{t("Settings")}</h2>
          <button type="button" className="icon-button" aria-label={t("Close settings")} onClick={close}><X size={17} /></button>
        </div>
        <DialogSections label={t("Settings pages")} search={t("Search")} initial={initialSection} sections={[
          { id: "general", label: t("General"), content: general },
          { id: "terminal", label: t("Terminal"), content: terminal },
          { id: "appearance", label: t("Fonts and colors"), content: <AppearanceSettingsFields settings={draft} look={look} appearance={appearance} onSettings={(change) => setDraft((current) => ({ ...current, ...change }))} onAppearance={(change) => setAppearance((current) => ({ ...current, ...change }))} /> },
          { id: "highlight", label: t("Highlighting"), content: <HighlightSettingsFields value={draft.highlight} theme={terminalTheme([appearance.palette], look, draft.colorSchemes)} onChange={(highlight) => setDraft((current) => ({ ...current, highlight }))} /> },
          { id: "files", label: t("Files"), content: <FileSettingsFields value={draft.files} onChange={(files) => setDraft((current) => ({ ...current, files }))} /> },
          { id: "logs", label: t("Session logs"), content: <LogSettingsFields value={draft.logging} onChange={(logging) => setDraft((current) => ({ ...current, logging }))} /> },
          { id: "keyboard", label: t("Keyboard"), content: keyboard },
          { id: "connections", label: t("Connections"), content: connections },
          { id: "vault", label: t("Password vault"), content: vault },
          { id: "updates", label: t("Updates"), content: <UpdateSettingsFields value={draft.updates ?? USUAL_UPDATES} updates={updates} onChange={(next) => setDraft((current) => ({ ...current, updates: next }))} /> },
          { id: "support", label: t("Support"), content: support },
        ]} />
        {error && <div ref={errorRef} className="connect-error-inline" role="alert" tabIndex={-1}>{error}</div>}
        <div className="session-editor-footer">
          <div className="settings-footer-left"><button type="button" className="outline-button" onClick={onReset}>{t("Reset defaults")}</button><button type="button" className="outline-button" onClick={() => void onImport()}>{t("Import settings")}</button><button type="button" className="outline-button" onClick={() => void onExport()}>{t("Export settings")}</button></div>
          <div><button type="button" className="outline-button" onClick={close}>{t("Cancel")}</button><button type="submit" className="primary-button"><CheckCircle2 size={14} /> {t("Save settings")}</button></div>
        </div>
      </form>
      </SettingsDraft>
    </Modal>
  );
}
