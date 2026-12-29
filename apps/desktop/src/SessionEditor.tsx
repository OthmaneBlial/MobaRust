import { useState, type FormEvent } from "react";
import { CheckCircle2, Copy, ShieldCheck, Star, X } from "lucide-react";
import { ForwardList } from "./ForwardFields";
import { cleanForward } from "./forwards";
import { FtpFields } from "./FtpSession";
import { PasswordPicker } from "./PasswordPicker";
import { DialogSections } from "./DialogSections";
import { SessionSchemeField } from "./AppearanceSettings";
import type { OwnColorScheme } from "./color-schemes";
import { SessionHighlightField } from "./HighlightSettings";
import { SessionLogFields } from "./LogSettings";
import { Modal } from "./Modal";
import { ProxyFields } from "./ProxyFields";
import { parseRemoteDesktopProfile } from "./remote-desktop-profile";
import { IS_TAURI } from "./runtime";
import { MAX_SERVER_ALIVE_INTERVAL_SECONDS, type SavedAuth, type SavedSession, type SessionOptions } from "./saved-session";
import { formatSessionEnvironment, parseSessionEnvironment, terminalTypeOf, withTerminalType } from "./session-environment";
import { CertificateNote } from "./CertificateNote";
import { SignInSteps } from "./SignInSteps";
import { SerialFields } from "./SerialFields";
import { DesktopFields } from "./DesktopFields";
import { desktopFormFrom } from "./desktop-session";
import { WebFields } from "./WebFields";
import { webAddress, withWeb } from "./web-session";
import { serialFrom, serialProfile } from "./serial";
import { SshSwitches } from "./SshSwitches";
import { X11Fields } from "./X11Fields";
import { proxyDraft, proxyFromDraft, SHELL_STARTS, type ShellStart, startsAsRoot, x11Draft } from "./ssh-options";
import { TerminalTypeField } from "./TerminalTypeField";
import { EnvironmentField } from "./EnvironmentField";
import { folderValue, type FolderMarks } from "./marks";
import { IconField } from "./SessionIcon";
import { sessionAccentOptions, type SessionAccent } from "./session-accents";
import { withAddress } from "./session-address";
import { normalizeFolder } from "./workspace-layout";
import { t } from "./i18n.ts";

export function AgentSocketFields({ path, requireBinding, onPath, onRequireBinding }: { path: string; requireBinding: boolean; onPath: (path: string) => void; onRequireBinding: (required: boolean) => void }) {
  const windows = navigator.platform.includes("Win");
  return <>
    <label className="quick-connect-wide">
      {windows ? t("Agent pipe") : t("Agent socket")}
      <input required spellCheck={false} value={path} onChange={(event) => onPath(event.target.value)} placeholder={windows ? "\\\\.\\pipe\\example-ssh-agent" : "~/.ssh/agent.sock"} />
      <small>{t("Only this agent is used.")}</small>
    </label>
    <label className="quick-connect-wide quick-connect-check-row">
      <input type="checkbox" checked={requireBinding} onChange={(event) => onRequireBinding(event.target.checked)} />
      <span>{t("Require session binding")} <small>{t("proves the server's identity to the agent, and stops if the agent refuses")}</small></span>
    </label>
  </>;
}

export function SessionEditor({ session, sessions, folderMarks, colorSchemes, savedAccent, savedRunWithoutAsking, onClose, onSave, onDuplicate }: { session: SavedSession; sessions: SavedSession[]; folderMarks: FolderMarks | undefined; colorSchemes: OwnColorScheme[] | undefined; savedAccent: SessionAccent; savedRunWithoutAsking: boolean; onClose: () => void; onSave: (original: SavedSession, session: SavedSession, accent: SessionAccent, runWithoutAsking: boolean) => Promise<void>; onDuplicate: (session: SavedSession) => Promise<string | null> }) {
  const [name, setName] = useState(session.name);
  const [accent, setAccent] = useState(savedAccent);
  const [folder, setFolder] = useState(session.folder ?? "");
  const [tags, setTags] = useState(session.tags.join(", "));
  const [startupDirectory, setStartupDirectory] = useState(session.startup_directory ?? "");
  const [startupCommand, setStartupCommand] = useState(session.startup_command ?? "");
  const [runWithoutAsking, setRunWithoutAsking] = useState(savedRunWithoutAsking);
  const [environmentText, setEnvironmentText] = useState(formatSessionEnvironment(session.environment ?? []));
  const [notes, setNotes] = useState(session.notes ?? "");
  const [favorite, setFavorite] = useState(session.favorite);
  const isSsh = session.protocol === "SSH";
  const isLocal = session.protocol === "LOCAL";
  const isFtp = session.protocol === "FTP";
  const isWeb = session.protocol === "WEB";
  const isRemoteDesktop = session.protocol === "RDP" || session.protocol === "VNC";
  const supportsStartup = isSsh || isLocal;
  // A serial session has a device and a web session an address instead.
  const hasAddress = isSsh || isFtp || isRemoteDesktop || session.protocol === "TELNET";
  const [host, setHost] = useState(session.hostname);
  const [port, setPort] = useState(String(session.port));
  const [desktopForm, setDesktopForm] = useState(() => desktopFormFrom(session));
  const [authKind, setAuthKind] = useState<Exclude<SavedAuth["kind"], "none">>(
    session.auth.kind === "none" ? "agent" : session.auth.kind,
  );
  const [agentPath, setAgentPath] = useState(session.auth.kind === "agentSocket" ? session.auth.path : "");
  const [requireBinding, setRequireBinding] = useState(session.auth.kind !== "agentSocket" || session.auth.requireBinding);
  const [username, setUsername] = useState(session.username ?? "");
  const [credentialRef, setCredentialRef] = useState(
    session.auth.kind === "password" || session.auth.kind === "keyboardInteractive" || session.auth.kind === "privateKey"
      ? session.auth.credentialRef ?? ""
      : "",
  );
  const [keyRef, setKeyRef] = useState(session.auth.kind === "privateKey" ? session.auth.keyRef : "");
  const [serverAliveInterval, setServerAliveInterval] = useState(session.server_alive_interval?.toString() ?? "");
  const [options, setOptions] = useState<SessionOptions>(session.options ?? {});
  const changeOptions = (change: Partial<SessionOptions>) => setOptions((current) => ({ ...current, ...change }));
  const [proxy, setProxy] = useState(() => proxyDraft(session.options?.ssh?.proxy));
  const [serial, setSerial] = useState(() => session.serial_profile && serialFrom(session.serial_profile));
  const [x11, setX11] = useState(() => x11Draft(session));
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const [copyResult, setCopyResult] = useState<{ message: string; error: boolean } | null>(null);

  const duplicate = async () => {
    setCopying(true);
    setCopyResult(null);
    try {
      const saved = await onDuplicate(session);
      if (saved) setCopyResult({ message: t("Saved copy “{saved}”.", { saved }), error: false });
    } catch (error) {
      setCopyResult({ message: t("Could not duplicate the saved profile. {error}", { error: String(error) }), error: true });
    } finally {
      setCopying(false);
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || copying) return;
    setSaveError(null);
    const normalizedTags = [...new Set(tags.split(",").map((tag) => tag.trim()).filter(Boolean))];
    let auth = session.auth;
    const parsedServerAliveInterval = serverAliveInterval.trim() ? Number(serverAliveInterval) : null;
    let environment = session.environment ?? [];
    setFormError(null);
    if (supportsStartup) {
      try {
        environment = parseSessionEnvironment(environmentText);
      } catch (error) {
        setFormError(error instanceof Error ? error.message : t("The session environment is invalid."));
        return;
      }
    }
    if (isSsh) {
      if (authKind === "password" || authKind === "keyboardInteractive") {
        auth = { kind: authKind, credentialRef: credentialRef.trim() };
      } else if (authKind === "privateKey") {
        auth = { kind: "privateKey", keyRef, credentialRef: credentialRef.trim() || null };
      } else if (authKind === "agentSocket") {
        auth = { kind: "agentSocket", path: agentPath.trim(), requireBinding };
      } else {
        auth = { kind: authKind === "keyboardInteractivePrompt" ? "keyboardInteractivePrompt" : "agent" };
      }
    }
    let ssh = options.ssh;
    if (isSsh) {
      try {
        ssh = { ...ssh, proxy: proxyFromDraft(proxy), x11_limited: x11?.limited || undefined, forwards: ssh?.forwards?.map(cleanForward) };
      } catch (error) {
        setFormError(error instanceof Error ? error.message : t("The proxy is invalid."));
        return;
      }
    }
    if (isFtp) auth = credentialRef.trim() ? { kind: "password", credentialRef: credentialRef.trim() } : { kind: "none" };
    let remoteDesktopProfile = session.remote_desktop_profile;
    if (isRemoteDesktop) {
      auth = credentialRef.trim() ? { kind: "password", credentialRef: credentialRef.trim() } : { kind: "none" };
      const parsedProfile = parseRemoteDesktopProfile(session.protocol === "RDP" ? "RDP" : "VNC", desktopForm);
      if (!parsedProfile.ok) {
        setFormError(parsedProfile.error);
        return;
      }
      remoteDesktopProfile = parsedProfile.profile;
    }
    let page = session;
    if (isWeb) {
      try {
        page = withWeb(session, { ...options.web, address: webAddress(options.web?.address ?? "") });
      } catch (error) {
        setFormError(error instanceof Error ? error.message : String(error));
        return;
      }
    }
    const updated = {
      ...page,
      name: name.trim(),
      folder: folder.trim() || null,
      tags: normalizedTags,
      favorite,
      startup_directory: startupDirectory.trim() ? startupDirectory : null,
      startup_command: supportsStartup ? startupCommand.trim() || null : session.startup_command,
      notes: notes.trim() || null,
      environment,
      auth,
      username: isFtp ? username.trim() || "anonymous" : isSsh || isRemoteDesktop ? username.trim() || null : session.username,
      remote_desktop_profile: remoteDesktopProfile,
      ...(serial ? { hostname: serial.device.trim(), serial_profile: serialProfile(serial) } : {}),
      server_alive_interval: isSsh ? parsedServerAliveInterval : session.server_alive_interval ?? null,
      ...(isSsh ? { x11_display: x11?.display.trim() || null, x11_single_connection: x11?.singleConnection ?? false } : {}),
      options: { ...options, ssh, web: page.options?.web, ...isRemoteDesktop ? { desktop: Object.values(desktopForm.options).some(Boolean) ? desktopForm.options : undefined } : {} },
    };
    setSaving(true);
    try {
      await onSave(session, hasAddress ? withAddress(session, updated, host, Number(port)) : updated, accent, runWithoutAsking);
    } catch (error) {
      setSaveError(String(error));
    } finally {
      setSaving(false);
    }
  };

  const endpoint = serial ? session.hostname : session.username ? `${session.username}@${session.hostname}:${session.port}` : `${session.hostname}:${session.port}`;
  const usesTerminal = !isRemoteDesktop && !isFtp && !isWeb;

  const general = <div className="session-editor-grid">
    <label className="quick-connect-wide">
      {t("Session name")}
      <input data-initial-focus required value={name} onChange={(event) => setName(event.target.value)} />
    </label>
    {hasAddress && <>
      <label>
        {t("Host")}
        <input required pattern={"\\s*\\S+\\s*"} autoComplete="off" autoCapitalize="off" spellCheck={false} value={host} onChange={(event) => setHost(event.target.value)} />
      </label>
      <label>
        {t("Port")}
        <input type="number" required min={1} max={65535} value={port} onChange={(event) => setPort(event.target.value)} />
      </label>
    </>}
    <label>
      {t("Folder")}
      <input value={folder} onChange={(event) => setFolder(event.target.value)} placeholder={t("Production")} />
    </label>
    <label>
      {t("Tags")}
      <input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="prod, bastion" />
      <small>{t("Separate tags with commas.")}</small>
    </label>
    <label>{t("Session color")}<select value={accent} onChange={(event) => setAccent(event.target.value as SessionAccent)}>{Object.entries(sessionAccentOptions).map(([id, option]) => <option key={id} value={id}>{option.label}</option>)}</select><small>{t("Marks the saved profile and its tabs on this device.")}</small></label>
    <EnvironmentField value={options.environment} around={session.protocol === "LOCAL" ? undefined : folderValue(folderMarks, normalizeFolder(folder, "Unfiled"), "environment")} onChange={(environment) => changeOptions({ environment })} />
    <IconField value={options.icon} inherit={t("Usual")} onChange={(icon) => changeOptions({ icon })} />
    <label className="quick-connect-wide">
      {t("Notes")} <span className="optional">{t("optional")}</span>
      <textarea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder={t("Operational notes")} rows={3} />
    </label>
  </div>;

  const start = options.ssh?.start ?? "shell";
  const asRoot = isSsh && startsAsRoot(options.ssh);
  const runsAlone = isSsh && start.startsWith("command");

  const steps = <SignInSteps steps={options.sign_in ?? []} onChange={(sign_in) => changeOptions({ sign_in })} />;

  const signIn = <>
    <div className="session-editor-grid">
      <label className="quick-connect-wide">
        {t("User name")}
        <input required value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="off" spellCheck={false} />
      </label>
      <label className="quick-connect-wide">
        {t("Method")}
        <select value={authKind} onChange={(event) => { setAuthKind(event.target.value as typeof authKind); setFormError(null); }}>
          <option value="agent">{t("Local SSH agent")}</option>
          <option value="agentSocket">{t("A specific SSH agent")}</option>
          <option value="privateKey">{t("Private key path")}</option>
          <option value="password">{t("Vault password reference")}</option>
          <option value="keyboardInteractive">{t("Keyboard-interactive vault response")}</option>
          <option value="keyboardInteractivePrompt">{t("Keyboard-interactive · ask each challenge")}</option>
        </select>
      </label>
      {authKind === "agentSocket" && <AgentSocketFields path={agentPath} requireBinding={requireBinding} onPath={setAgentPath} onRequireBinding={setRequireBinding} />}
      {authKind === "privateKey" && <label className="quick-connect-wide">
        {t("Private key path or reference")}
        <input required value={keyRef} onChange={(event) => setKeyRef(event.target.value)} placeholder={t("path or approved key reference")} />
        <small>{t("Only this non-secret path crosses IPC. The key file is never opened by the editor.")}</small>
        <CertificateNote path={keyRef} />
      </label>}
      {(authKind === "password" || authKind === "keyboardInteractive" || authKind === "privateKey") && <label className="quick-connect-wide">
        {authKind === "privateKey" ? t("Passphrase credential reference") : authKind === "keyboardInteractive" ? t("Response credential reference") : t("Credential reference")}
        <input required={authKind !== "privateKey"} value={credentialRef} onChange={(event) => setCredentialRef(event.target.value)} placeholder="ops-password" />
        <small>{t("Opaque identifier only; the secret is retrieved inside Rust when connecting.")}</small>
      </label>}
      {(authKind === "password" || authKind === "keyboardInteractive" || authKind === "privateKey") && <div className="quick-connect-wide"><PasswordPicker onPick={(item) => { setCredentialRef(item.credentialId); if (item.username && authKind !== "privateKey") setUsername(item.username); }} /></div>}
    </div>
    <div className="credential-modal-note"><ShieldCheck size={14} /><span>{t("No password, passphrase, private-key bytes, or agent material is displayed or persisted here.")}</span></div>
    {steps}
  </>;

  const terminal = <div className="session-editor-grid">
    {supportsStartup && <>
      <label>
        {t("Startup directory")} <span className="optional">{t("optional")}</span>
        <input value={startupDirectory} onChange={(event) => setStartupDirectory(event.target.value)} placeholder={isLocal ? t("~ (home folder)") : t("Home folder")} />
      </label>
      <label>
        {t("Startup command")} {!runsAlone && <span className="optional">{t("optional")}</span>}
        <input value={startupCommand} required={runsAlone} disabled={asRoot} onChange={(event) => setStartupCommand(event.target.value)} placeholder="htop" />
        <small>{asRoot ? t("Not used with a root shell.") : runWithoutAsking ? t("Runs as soon as this session opens.") : t("Runs when this session opens, after you confirm it.")}</small>
      </label>
      {isSsh && <label className="quick-connect-wide">
        {t("After sign-in")}
        <select value={start} onChange={(event) => { const choice = event.target.value as ShellStart; changeOptions({ ssh: { ...options.ssh, start: choice === "shell" ? undefined : choice } }); }}>
          {Object.entries(SHELL_STARTS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <small>{asRoot ? t("You type the password into the terminal. MobaRust does not see or keep it. Leaving the root shell goes back to your own.") : start === "command" ? t("The session ends with the command. After a lost connection it does not run again by itself.") : t("What the server starts in the terminal")}</small>
      </label>}
      <label className="quick-connect-wide quick-connect-check-row">
        <input type="checkbox" checked={runWithoutAsking} disabled={!startupCommand.trim() || asRoot} onChange={(event) => setRunWithoutAsking(event.target.checked)} />
        <span>{t("Run the startup command without asking")} <small>{t("on this computer, until the command changes")}</small></span>
      </label>
      <label className="quick-connect-wide">
        {isSsh ? t("Remote environment") : t("Environment")} <span className="optional">{t("optional · NAME=value per line")}</span>
        <textarea value={environmentText} onChange={(event) => setEnvironmentText(event.target.value)} placeholder={'LANG=C.UTF-8\nLC_TIME=C.UTF-8'} rows={4} />
        <small>{t("{what}These values are session configuration, not vault secrets; do not put passwords or tokens here.", { what: isSsh ? t("Applied only to this SSH shell. ") : t("Applied only to this terminal. ") })}</small>
      </label>
      <TerminalTypeField value={terminalTypeOf(environmentText)} onChange={(type) => setEnvironmentText(withTerminalType(environmentText, type))} />
    </>}
    <SessionSchemeField value={options.color_scheme} own={colorSchemes} onChange={(color_scheme) => changeOptions({ color_scheme })} />
    <SessionHighlightField value={options.highlight} onChange={(highlight) => changeOptions({ highlight })} />
    <SessionLogFields options={options} onChange={changeOptions} />
  </div>;

  const connection = <div className="session-editor-grid">
    <ProxyFields draft={proxy} onChange={setProxy} />
    <SshSwitches options={options.ssh ?? {}} onChange={(ssh) => changeOptions({ ssh })} />
    <X11Fields value={x11} onChange={setX11} />
    <label className="quick-connect-wide">
      {t("Keepalive interval")} <span className="optional">{t("optional · seconds")}</span>
      <input type="number" min="0" max={MAX_SERVER_ALIVE_INTERVAL_SECONDS} step="1" value={serverAliveInterval} placeholder="15" onChange={(event) => setServerAliveInterval(event.target.value)} />
      <small>{t("Leave blank for the 15-second default. Enter 0 to disable keepalives.")}</small>
    </label>
  </div>;

  const { security = "explicit", trusted_certificate } = options.ftp ?? {};
  const ftp = <div className="session-editor-grid"><FtpFields form={{ security, trusted_certificate, username, credentialId: credentialRef }} onChange={(form) => {
    setUsername(form.username);
    setCredentialRef(form.credentialId);
    changeOptions({ ftp: { security: form.security, trusted_certificate: form.trusted_certificate } });
  }} /></div>;

  const desktop = <div className="quick-connect-grid session-editor-grid"><DesktopFields protocol={session.protocol === "RDP" ? "rdp" : "vnc"} form={{ ...desktopForm, username, credentialId: credentialRef }} sessions={sessions} onChange={(form) => { setDesktopForm(form); setUsername(form.username); setCredentialRef(form.credentialId); }} /></div>;

  return (
    <Modal label={t("Edit {name}", { name: session.name })} onClose={() => { if (!saving) onClose(); }}>
      <form className="session-editor" onSubmit={(event) => void submit(event)}>
        <div className="session-editor-heading">
          <div>
            <h2>{t("Edit session")}</h2>
            <p>{session.protocol} · {endpoint}{isRemoteDesktop && session.auth.kind === "password" ? t(" · password from the vault") : ""}</p>
          </div>
          <div className="session-editor-heading-actions">
            <button type="button" className="outline-button" disabled={saving || copying || !IS_TAURI} onClick={() => void duplicate()}><Copy size={14} /> {t("Duplicate saved profile")}</button>
            <button type="button" className="icon-button" aria-label={t("Close session editor")} onClick={onClose} disabled={saving}><X size={17} /></button>
          </div>
        </div>

        {copyResult && <div className={copyResult.error ? "connect-error-inline" : "workspace-notice"} role={copyResult.error ? "alert" : "status"}>{copyResult.message}</div>}
        <DialogSections label={t("Session pages")} sections={[
          { id: "general", label: t("General"), content: general },
          ...(isSsh || session.protocol === "TELNET" || session.protocol === "SERIAL" ? [{ id: "sign-in", label: t("Sign-in"), content: isSsh ? signIn : steps }] : []),
          ...(usesTerminal ? [{ id: "terminal", label: t("Terminal"), content: terminal }] : []),
          ...(isSsh ? [{ id: "connection", label: t("Connection"), content: connection }] : []),
          ...(isSsh ? [{ id: "tunnels", label: t("Tunnels"), content: <ForwardList forwards={options.ssh?.forwards ?? []} onChange={(forwards) => changeOptions({ ssh: { ...options.ssh, forwards: forwards.length ? forwards : undefined } })} /> }] : []),
          ...(serial ? [{ id: "connection", label: t("Connection"), content: <div className="quick-connect-grid session-editor-grid"><SerialFields serial={serial} onChange={setSerial} /></div> }] : []),
          ...(isFtp ? [{ id: "connection", label: t("Connection"), content: ftp }] : []),
          ...(isWeb ? [{ id: "connection", label: t("Connection"), content: <div className="quick-connect-grid session-editor-grid"><WebFields web={options.web ?? { address: "" }} sessions={sessions} onChange={(web) => changeOptions({ web })} /></div> }] : []),
          ...(isRemoteDesktop ? [{ id: "desktop", label: t("Remote desktop"), content: desktop }] : []),
        ]} />

        {(formError || saveError) && <div className="connect-error-inline" role="alert">{formError ?? saveError}</div>}
        <div className="session-editor-footer">
          <button type="button" className={`favorite-toggle ${favorite ? "selected" : ""}`} onClick={() => setFavorite((value) => !value)}><Star size={14} fill={favorite ? "currentColor" : "none"} /> {favorite ? t("Favorite") : t("Add to favorites")}</button>
          <div><button type="button" className="outline-button" onClick={onClose} disabled={saving}>{t("Cancel")}</button><button type="submit" className="primary-button" disabled={saving || copying || !IS_TAURI}><CheckCircle2 size={14} /> {saving ? t("Saving…") : t("Save changes")}</button></div>
        </div>
      </form>
    </Modal>
  );
}
