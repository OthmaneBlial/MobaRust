import { useEffect, useRef, useState, type FormEvent } from "react";
import { CheckCircle2, Download, X } from "lucide-react";
import { AppearanceSettingsFields } from "./AppearanceSettings";
import { DialogSections, NumberInput } from "./DialogSections";
import { FileSettingsFields } from "./FileSettingsFields";
import { HighlightSettingsFields } from "./HighlightSettings";
import { shortcutFromText, shortcutToText, usesMacShortcuts } from "./keyboard-shortcuts";
import { LogSettingsFields } from "./LogSettings";
import { Modal } from "./Modal";
import { defaultSettings, type AppSettings, type PortableVaultStatus, type TerminalPreferences } from "./settings-model";
import { DefaultShellField } from "./DefaultShellField";
import { middleClickPastes } from "./terminal-behavior";
import { UpdateSettingsFields } from "./UpdateNotice";
import { USUAL_UPDATES, type Updates } from "./updates";
import { terminalAppearanceFromPrefs, terminalTheme, themeLabels, type Look, type ThemePreference } from "./theme";
import { SettingsDraft } from "./settings-draft";
import { Usual } from "./UsualSetting";
import { withUsual, type Draft, type SettingPath } from "./usual-settings";

const shortcutLabels: Array<[keyof AppSettings["keyboard"], string]> = [
  ["newTerminal", "New terminal"],
  ["quickConnect", "New connection"],
  ["commandPalette", "Command palette"],
  ["closeTab", "Close tab"],
  ["nextTab", "Next tab"],
  ["previousTab", "Previous tab"],
  ["splitRight", "Split right"],
  ["splitDown", "Split down"],
  ["focusPane", "Focus pane"],
  ["searchTerminal", "Search terminal"],
  ["toggleSidebar", "Toggle sidebar"],
  ["openMacros", "Open macros"],
  ["emergencyBroadcastDisable", "Disable broadcast"],
];

const DEFAULTS: Draft = { settings: { ...defaultSettings, updates: USUAL_UPDATES }, look: { ...terminalAppearanceFromPrefs(null, null), rightClickPaste: false } };
const INTERFACE_SIZES = [100, 110, 125, 150, 175, 200];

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
  const update = <Part extends "general" | "appearance" | "terminal" | "keyboard" | "ssh" | "network">(part: Part, change: Partial<AppSettings[Part]>) =>
    setDraft((current) => ({ ...current, [part]: { ...current[part], ...change } }));

  useEffect(() => { errorRef.current?.focus(); }, [error]);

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
      <label>Theme<select value={draft.general.theme} onChange={(event) => update("general", { theme: event.target.value as ThemePreference })}>{Object.entries(themeLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select><small>System also follows the contrast setting of your computer.</small><Usual of="general.theme" /></label>
      <label>Size of the interface<select value={draft.appearance.interfaceSize ?? 100} onChange={(event) => update("appearance", { interfaceSize: Number(event.target.value) })}>{INTERFACE_SIZES.map((size) => <option key={size} value={size}>{size} %</option>)}</select><small>Text, buttons and terminals of every window.</small><Usual of="appearance.interfaceSize" value={100} /></label>
      <label className="settings-check"><input type="checkbox" checked={!draft.general.closeWithoutAsking} onChange={(event) => update("general", { closeWithoutAsking: !event.target.checked })} /> Ask before closing connected sessions<Usual of="general.closeWithoutAsking" value={false} /></label>
    </div>
  </div>;

  const terminal = <>
    <div className="settings-section">
      <div className="settings-grid">
        <label>Scrollback lines<NumberInput min={100} max={100000} value={draft.terminal.scrollbackLines} onChange={(scrollbackLines) => update("terminal", { scrollbackLines })} /><small>100–100,000 lines.</small><Usual of="terminal.scrollbackLines" /></label>
        <label className="settings-check"><input type="checkbox" checked={draft.terminal.cursorBlink} onChange={(event) => update("terminal", { cursorBlink: event.target.checked })} /> Cursor blink<Usual of="terminal.cursorBlink" /></label>
        <DefaultShellField value={draft.terminal.defaultShell} onChange={(defaultShell) => update("terminal", { defaultShell })} />
      </div>
    </div>
    <div className="settings-section">
      <span className="settings-section-label">Copy and paste</span>
      <div className="settings-grid">
        <label className="settings-check"><input type="checkbox" checked={draft.terminal.copyOnSelect} onChange={(event) => update("terminal", { copyOnSelect: event.target.checked })} /> Copy on select<Usual of="terminal.copyOnSelect" /></label>
        <label className="settings-check"><input type="checkbox" checked={appearance.rightClickPaste} onChange={(event) => setAppearance((current) => ({ ...current, rightClickPaste: event.target.checked }))} /> Right-click paste<Usual of="look.rightClickPaste" /></label>
        <label className="settings-check"><input type="checkbox" checked={middleClickPastes(draft.terminal.middleClickPaste)} onChange={(event) => update("terminal", { middleClickPaste: event.target.checked })} /> Middle-click paste<Usual of="terminal.middleClickPaste" value={middleClickPastes(undefined)} /></label>
        {!usesMacShortcuts() && <label className="settings-check"><input type="checkbox" checked={draft.terminal.ctrlCopyPaste ?? false} onChange={(event) => update("terminal", { ctrlCopyPaste: event.target.checked })} /> Ctrl+C copies, Ctrl+V pastes<Usual of="terminal.ctrlCopyPaste" value={false} /></label>}
        <label className="settings-check"><input type="checkbox" checked={draft.general.confirmMultilinePaste} onChange={(event) => update("general", { confirmMultilinePaste: event.target.checked })} /> Check pasted text first<Usual of="general.confirmMultilinePaste" /></label>
        <label className="settings-check"><input type="checkbox" checked={draft.terminal.remoteCopy ?? false} onChange={(event) => update("terminal", { remoteCopy: event.target.checked })} /> Let programs copy to the clipboard<Usual of="terminal.remoteCopy" value={false} /></label>
      </div>
      <small className="settings-section-note">A right click opens the menu. With right-click paste it pastes, or copies the selected text unless copy on select did that already. Programs that use the mouse, such as vim or tmux, get these clicks. Hold Shift to paste there.{!usesMacShortcuts() && " Ctrl+C still stops a program when no text is selected."}</small>
      <small className="settings-section-note">The check shows pasted text that has several lines or hidden characters before it is sent.</small>
      <small className="settings-section-note">Programs such as vim and tmux can copy from a server to this computer (OSC 52) when you allow it. It only works within 5 seconds after you type in that terminal. No program can ever read your clipboard.</small>
    </div>
  </>;

  const keyboard = <div className="settings-section">
    <div className="settings-grid">
      {shortcutLabels.map(([action, label]) => <label key={action}>{label}<input value={shortcutToText(draft.keyboard[action])} onChange={(event) => update("keyboard", { [action]: shortcutFromText(event.target.value) })} placeholder={shortcutToText(defaultSettings.keyboard[action])} spellCheck={false} />{action === "emergencyBroadcastDisable" && <small>Escape always stops a broadcast too.</small>}<Usual of={`keyboard.${action}`} /></label>)}
    </div>
    <small className="settings-section-note">Join keys with +, for example {shortcutToText("Mod+Shift+P")}. You can use {usesMacShortcuts() ? "Cmd, " : ""}Ctrl, Alt, Shift, letters, Tab, PageUp, PageDown and the arrow keys (ArrowUp, ArrowLeft…). Two actions cannot share the same keys.{usesMacShortcuts() ? " Changing tabs uses Ctrl+Tab here because Cmd+Tab switches apps on a Mac." : ""}</small>
  </div>;

  const connections = <>
    <div className="settings-section">
      <span className="settings-section-label">SSH</span>
      <div className="settings-grid">
        <label className="settings-check"><input type="checkbox" checked={draft.ssh.reconnectEnabled} onChange={(event) => update("ssh", { reconnectEnabled: event.target.checked })} /> Enable bounded reconnect<Usual of="ssh.reconnectEnabled" /></label>
        <label>Reconnect attempts<NumberInput min={0} max={10} value={draft.ssh.reconnectAttempts} onChange={(reconnectAttempts) => update("ssh", { reconnectAttempts })} /><small>0–10 attempts.</small><Usual of="ssh.reconnectAttempts" /></label>
        <label>Connect timeout ms<NumberInput min={100} max={60000} value={draft.ssh.connectTimeoutMs} onChange={(connectTimeoutMs) => update("ssh", { connectTimeoutMs })} /><Usual of="ssh.connectTimeoutMs" /></label>
      </div>
    </div>
    <div className="settings-section">
      <span className="settings-section-label">Network diagnostics</span>
      <div className="settings-grid">
        <label>Default timeout ms<NumberInput min={50} max={60000} value={draft.network.diagnosticTimeoutMs} onChange={(diagnosticTimeoutMs) => update("network", { diagnosticTimeoutMs })} /><Usual of="network.diagnosticTimeoutMs" /></label>
        <label>Default scan concurrency<NumberInput min={1} max={128} value={draft.network.scanConcurrency} onChange={(scanConcurrency) => update("network", { scanConcurrency })} /><small>1–128 bounded checks.</small><Usual of="network.scanConcurrency" /></label>
      </div>
    </div>
  </>;

  const vault = <div className="settings-section">
    <div className="settings-grid settings-vault-grid">
      <div className="settings-vault-status"><strong>{!portableVaultStatus ? "Unavailable" : portableVaultStatus.unlocked ? "Unlocked" : portableVaultStatus.exists ? "Locked" : "Off"}</strong><small>{!portableVaultStatus ? "Open the desktop app to use the vault." : portableVaultStatus.exists ? `File: ${portableVaultStatus.path}` : "Keep passwords in one encrypted file that you can copy to another computer, instead of this computer's own password store. Choose a passphrase to turn it on."}</small></div>
      {portableVaultStatus && !portableVaultStatus.unlocked && <label>{portableVaultStatus.exists ? "Passphrase" : "New passphrase"}<input type="password" value={portablePassphrase} onChange={(event) => setPortablePassphrase(event.target.value)} autoComplete="new-password" /><small>{portableVaultStatus.exists ? "Needed after each start. MobaRust does not save it." : "MobaRust does not save it and cannot recover it."}</small></label>}
      <div className="settings-vault-actions">{portableVaultStatus?.unlocked ? <button type="button" className="outline-button danger-button" onClick={() => void onPortableLock()} disabled={portableBusy}>Lock vault</button> : portableVaultStatus && <button type="button" className="outline-button" onClick={() => void runPortableAction(portableVaultStatus.exists ? onPortableUnlock : onPortableCreate)} disabled={portableBusy || !portablePassphrase}>{portableVaultStatus.exists ? "Unlock" : "Turn on encrypted vault"}</button>}</div>
    </div>
  </div>;

  const support = <div className="settings-section settings-diagnostics-export">
    <p className="settings-section-note">Download runtime metadata for troubleshooting. The report excludes sessions, hosts, commands, logs, local paths, environment values, and credentials.</p>
    <button type="button" className="outline-button" onClick={() => void onExportDiagnostics()}><Download size={14} /> Export sanitized diagnostics</button>
  </div>;

  const onUsual = (path: SettingPath) => {
    const next = withUsual({ settings: draft, look: appearance }, DEFAULTS, path);
    setDraft(next.settings);
    setAppearance(next.look);
  };

  return (
    <Modal label="Settings" onClose={close}>
      <SettingsDraft value={{ draft: { settings: draft, look: appearance }, defaults: DEFAULTS, onUsual }}>
      <form className="settings-modal" onSubmit={submit}>
        <div className="session-editor-heading">
          <h2>Settings</h2>
          <button type="button" className="icon-button" aria-label="Close settings" onClick={close}><X size={17} /></button>
        </div>
        <DialogSections label="Settings pages" search="Search" initial={initialSection} sections={[
          { id: "general", label: "General", content: general },
          { id: "terminal", label: "Terminal", content: terminal },
          { id: "appearance", label: "Fonts and colors", content: <AppearanceSettingsFields settings={draft} look={look} appearance={appearance} onSettings={(change) => setDraft((current) => ({ ...current, ...change }))} onAppearance={(change) => setAppearance((current) => ({ ...current, ...change }))} /> },
          { id: "highlight", label: "Highlighting", content: <HighlightSettingsFields value={draft.highlight} theme={terminalTheme([appearance.palette], look, draft.colorSchemes)} onChange={(highlight) => setDraft((current) => ({ ...current, highlight }))} /> },
          { id: "files", label: "Files", content: <FileSettingsFields value={draft.files} onChange={(files) => setDraft((current) => ({ ...current, files }))} /> },
          { id: "logs", label: "Session logs", content: <LogSettingsFields value={draft.logging} onChange={(logging) => setDraft((current) => ({ ...current, logging }))} /> },
          { id: "keyboard", label: "Keyboard", content: keyboard },
          { id: "connections", label: "Connections", content: connections },
          { id: "vault", label: "Password vault", content: vault },
          { id: "updates", label: "Updates", content: <UpdateSettingsFields value={draft.updates ?? USUAL_UPDATES} updates={updates} onChange={(next) => setDraft((current) => ({ ...current, updates: next }))} /> },
          { id: "support", label: "Support", content: support },
        ]} />
        {error && <div ref={errorRef} className="connect-error-inline" role="alert" tabIndex={-1}>{error}</div>}
        <div className="session-editor-footer">
          <div className="settings-footer-left"><button type="button" className="outline-button" onClick={onReset}>Reset defaults</button><button type="button" className="outline-button" onClick={() => void onImport()}>Import settings</button><button type="button" className="outline-button" onClick={() => void onExport()}>Export settings</button></div>
          <div><button type="button" className="outline-button" onClick={close}>Cancel</button><button type="submit" className="primary-button"><CheckCircle2 size={14} /> Save settings</button></div>
        </div>
      </form>
      </SettingsDraft>
    </Modal>
  );
}
