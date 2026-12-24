import { useRef, useState, type FormEvent } from "react";
import { LoaderCircle, Network, ShieldCheck, X } from "lucide-react";
import type { ManagedItem } from "./ManagedItems";
import { PasswordPicker } from "./PasswordPicker";
import type { ConnectionTarget, DesktopProtocol, QuickConnectPreset, SaveAs, SshAuthRequest } from "./connection-requests";
import { parseQuickConnectUri } from "./connection-uri";
import { type FtpForm, NEW_FTP } from "./ftp-session";
import { FtpFields } from "./FtpSession";
import { Modal } from "./Modal";
import { ProxyFields } from "./ProxyFields";
import { DesktopFields } from "./DesktopFields";
import { desktopRequest, NEW_DESKTOP } from "./desktop-session";
import { parseRemoteDesktopProfile } from "./remote-desktop-profile";
import { MAX_SERVER_ALIVE_INTERVAL_SECONDS, type SavedSession } from "./saved-session";
import { AgentSocketFields } from "./SessionEditor";
import { parseSessionEnvironment, terminalTypeOf, withTerminalType } from "./session-environment";
import { CertificateNote } from "./CertificateNote";
import { SerialFields } from "./SerialFields";
import { WebFields } from "./WebFields";
import { type WebOptions, webAddress } from "./web-session";
import { newSerial } from "./serial";
import { SshSwitches } from "./SshSwitches";
import { X11Fields } from "./X11Fields";
import { type Proxy, proxyDraft, proxyFromDraft, type SshOptions, type X11Draft } from "./ssh-options";
import { TerminalTypeField } from "./TerminalTypeField";
import { readUiPref, writeUiPref } from "./workspace-layout";
import { t } from "./i18n.ts";

const DEFAULT_PORTS = { web: "443", ssh: "22", ftp: "21", telnet: "23", rdp: "3389", vnc: "5900", serial: "0" };

export function QuickConnectBox({ onConnect }: { onConnect: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  return <form className="quick-connect-box" onSubmit={(event) => {
    event.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    void onConnect(text).then((used) => { if (used) setText(""); }).finally(() => setBusy(false));
  }}>
    {busy ? <LoaderCircle className="spin" size={14} /> : <Network size={14} />}
    <input value={text} readOnly={busy} onChange={(event) => setText(event.target.value)} aria-label={t("Connect to user@host")} placeholder={t("user@host, then Enter")} title={t("Connect without saving. Also accepts host:port, telnet://, rdp://, vnc:// and ftp:// addresses.")} autoComplete="off" autoCapitalize="off" spellCheck={false} />
  </form>;
}

export function QuickConnectDialog({ preset, folders, sessions, error, onClose, onSubmit }: { preset: QuickConnectPreset; folders: string[]; sessions: SavedSession[]; error: string | null; onClose: () => void; onSubmit: (target: ConnectionTarget, save: SaveAs | undefined, connect: boolean) => void }) {
  const [name, setName] = useState("");
  const [folder, setFolder] = useState(preset.folder ?? "");
  const saveOnlyRef = useRef(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [host, setHost] = useState(preset.target?.host ?? "");
  const [port, setPort] = useState(String(preset.target?.port ?? 22));
  const [username, setUsername] = useState(preset.target?.username ?? "");
  const [protocol, setProtocol] = useState<"ssh" | "telnet" | "serial" | "ftp" | "web" | DesktopProtocol>(preset.target?.protocol ?? "ssh");
  const [ftp, setFtp] = useState<FtpForm>(() => ({ ...NEW_FTP, username: preset.target?.username ?? "", security: preset.target?.port === 990 ? "implicit" : "explicit" }));
  const [method, setMethod] = useState<SshAuthRequest["method"]>(() => (["agent", "privateKey"] as const).find((value) => value === readUiPref("sshAuthMethod")) ?? "keyboardInteractivePrompt");
  const [keyPath, setKeyPath] = useState("");
  const [agentPath, setAgentPath] = useState("");
  const [requireBinding, setRequireBinding] = useState(true);
  const [passphraseCredentialId, setPassphraseCredentialId] = useState("");
  const [credentialId, setCredentialId] = useState("");
  const pickPassword = (item: ManagedItem) => {
    setCredentialId(item.credentialId);
    if (item.username && (!username.trim() || item.credentialId.startsWith("login."))) setUsername(item.username);
  };
  const [desktop, setDesktop] = useState(NEW_DESKTOP);
  const [knownHostsPath, setKnownHostsPath] = useState("");
  const [pinnedFingerprint, setPinnedFingerprint] = useState("");
  const [x11, setX11] = useState<X11Draft | null>(null);
  const [serverAliveInterval, setServerAliveInterval] = useState("");
  const [environmentText, setEnvironmentText] = useState("");
  const [sshOptions, setSshOptions] = useState<SshOptions>({});
  const [proxyForm, setProxyForm] = useState(() => proxyDraft(null));
  const [jumpHost, setJumpHost] = useState("");
  const [jumpPort, setJumpPort] = useState("22");
  const [jumpUsername, setJumpUsername] = useState("");
  const [terminal, setTerminal] = useState("");
  const [encoding, setEncoding] = useState<"utf-8" | "windows-1252">("utf-8");
  const [serial, setSerial] = useState(newSerial);
  const [web, setWeb] = useState<WebOptions>({ address: "" });

  /** The host field also takes user@host:port and full addresses, and fills in the rest. */
  const readHost = () => {
    if (protocol === "serial" || protocol === "web" || !/[@:]/.test(host)) return false;
    if (/^\s*https?:\/\//i.test(host)) {
      setProtocol("web");
      setWeb((form) => ({ ...form, address: host.trim() }));
      setHost("");
      return true;
    }
    try {
      const target = parseQuickConnectUri(host, protocol);
      if (target.host === host.trim()) return false;
      setProtocol(target.protocol);
      setHost(target.host);
      if (target.username) setUsername(target.username);
      if (target.protocol === "ftp") setFtp((form) => ({ ...form, username: target.username || form.username, security: target.port === 990 ? "implicit" : form.security }));
      if (target.protocol !== protocol || String(target.port) !== DEFAULT_PORTS[target.protocol]) setPort(String(target.port));
      setValidationError(null);
    } catch (parseError) {
      setValidationError(parseError instanceof Error ? parseError.message : t("The address could not be read."));
    }
    return true;
  };


  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const connect = !saveOnlyRef.current;
    const send = (target: ConnectionTarget) => onSubmit(target, name.trim() ? { name: name.trim(), folder: folder.trim() || undefined } : undefined, connect);
    setValidationError(null);
    if (protocol === "telnet") {
      send({ kind: "telnet", request: {
        host: host.trim(),
        port: Number(port),
        terminal: terminal || "xterm-256color",
        encoding,
        columns: 120,
        rows: 32,
      } });
      return;
    }
    if (protocol === "ftp") {
      send({ kind: "ftp", request: { host: host.trim(), port: Number(port), username: ftp.username.trim() || "anonymous", credentialId: ftp.credentialId.trim() || undefined, security: ftp.security } });
      return;
    }
    if (protocol === "web") {
      try {
        send({ kind: "web", request: { ...web, address: webAddress(web.address) } });
      } catch (error) {
        setValidationError(error instanceof Error ? error.message : String(error));
      }
      return;
    }
    if (protocol === "serial") {
      send({ kind: "serial", request: { ...serial, device: serial.device.trim() } });
      return;
    }
    if (protocol === "rdp" || protocol === "vnc") {
      const parsed = parseRemoteDesktopProfile(protocol === "rdp" ? "RDP" : "VNC", desktop);
      if (!parsed.ok) return setValidationError(parsed.error);
      send({ kind: "desktop", options: desktop.options, request: desktopRequest({ protocol, host: host.trim(), port: Number(port), username: username.trim(), credentialId: credentialId.trim() || undefined }, parsed.profile) });
      return;
    }
    const auth = method === "keyboardInteractivePrompt"
      ? { method: "keyboardInteractivePrompt" as const }
      : method === "agent"
      ? { method: "agent" as const }
      : method === "agentSocket"
      ? { method: "agentSocket" as const, path: agentPath.trim(), requireBinding }
      : method === "privateKey"
        ? { method: "privateKey" as const, path: keyPath, passphraseCredentialId: passphraseCredentialId.trim() || undefined }
        : method === "keyboardInteractive"
          ? { method: "keyboardInteractive" as const, credentialId }
        : { method: "password" as const, credentialId };
    writeUiPref("sshAuthMethod", method);
    const parsedJumpPort = Number(jumpPort);
    const parsedServerAliveInterval = serverAliveInterval.trim() ? Number(serverAliveInterval) : undefined;
    if (parsedServerAliveInterval !== undefined && (!Number.isInteger(parsedServerAliveInterval) || parsedServerAliveInterval < 0 || parsedServerAliveInterval > MAX_SERVER_ALIVE_INTERVAL_SECONDS)) {
      setValidationError(t("The keepalive interval must be a whole number between 0 and {limit} seconds.", { limit: MAX_SERVER_ALIVE_INTERVAL_SECONDS }));
      return;
    }
    let environment: Array<[string, string]>;
    try {
      environment = parseSessionEnvironment(environmentText);
    } catch (parseError) {
      setValidationError(parseError instanceof Error ? parseError.message : t("The session environment is invalid."));
      return;
    }
    let proxy: Proxy | undefined;
    try {
      proxy = proxyFromDraft(proxyForm);
    } catch (parseError) {
      setValidationError(parseError instanceof Error ? parseError.message : t("The proxy is invalid."));
      return;
    }
    const jumpHosts = jumpHost.trim() && Number.isInteger(parsedJumpPort) && parsedJumpPort > 0 && parsedJumpPort <= 65535
      ? [{ host: jumpHost.trim(), port: parsedJumpPort, username: jumpUsername.trim() || username.trim(), auth: { method: "agent" as const } }]
      : undefined;
    send({ kind: "ssh", request: {
      host: host.trim(),
      port: Number(port),
      username: username.trim(),
      auth,
      knownHostsPath: knownHostsPath.trim() || undefined,
      pinnedFingerprint: pinnedFingerprint.trim() || undefined,
      x11: x11 ? { display: x11.display.trim(), singleConnection: x11.singleConnection } : undefined,
      serverAliveInterval: parsedServerAliveInterval,
      environment,
      ssh: { ...sshOptions, proxy, x11_limited: x11?.limited || undefined },
      jumpHosts,
      cols: 120,
      rows: 32,
    } });
  };

  return (
    <Modal label={t("New connection")} onClose={onClose}>
      <form className="quick-connect quick-connect-form" onSubmit={submit}>
        <div className="quick-connect-heading">
          <h2>{t("New connection")}</h2>
          <button type="button" className="icon-button" aria-label={t("Close new connection")} onClick={onClose}>
            <X size={17} />
          </button>
        </div>

        <div className="quick-connect-form-body">
          <div className="quick-connect-grid">
            <label className="quick-connect-wide">
              <span>{t("Name")} <span className="optional">{t("optional")}</span></span>
              <input value={name} data-initial-focus={preset.folder ? true : undefined} onChange={(event) => setName(event.target.value)} placeholder={t("Leave empty to connect without saving")} autoComplete="off" />
            </label>
            {(name.trim() || preset.folder) && <label className="quick-connect-wide">
              <span>{t("Folder")} <span className="optional">{t("optional")}</span></span>
              <input value={folder} list="quick-connect-folders" onChange={(event) => setFolder(event.target.value)} placeholder={t("Remote sessions")} autoComplete="off" />
              <datalist id="quick-connect-folders">{folders.map((path) => <option key={path} value={path} />)}</datalist>
            </label>}
            <label className="quick-connect-wide">
              {t("Protocol")}
              <select
                value={protocol}
                onChange={(event) => {
                  const next = event.target.value as typeof protocol;
                  setProtocol(next);
                  setPort(DEFAULT_PORTS[next]);
                  setValidationError(null);
                }}
              >
                <option value="ssh">SSH</option>
                <option value="ftp">{t("FTP and FTPS · files only")}</option>
                <option value="web">{t("Web page of a device")}</option>
                <option value="telnet">{t("Telnet · unencrypted")}</option>
                <option value="rdp">{t("RDP · Windows and Linux desktops")}</option>
                <option value="vnc">{t("VNC · shared screens")}</option>
                <option value="serial">{t("Serial device")}</option>
              </select>
            </label>

            {protocol === "serial" ? (<>
                <SerialFields serial={serial} onChange={setSerial} focus />
              </>) : protocol === "web" ? (<WebFields web={web} sessions={sessions} onChange={setWeb} focus />) : (<>
                <label>
                  {t("Host")}
                  <input required data-initial-focus autoComplete="off" autoCapitalize="off" spellCheck={false} value={host} onChange={(event) => setHost(event.target.value)} onBlur={readHost} onKeyDown={(event) => {
                    // The first Enter fills in the fields; the next one connects.
                    if (event.key === "Enter" && !event.nativeEvent.isComposing && readHost()) event.preventDefault();
                  }} placeholder="bastion.example.com" />
                  <small>{t("A name or IP address. You can also enter user@host:port or an address such as telnet://host.")}</small>
                </label>
                <label>
                  {t("Port")}
                  <input required inputMode="numeric" pattern="[0-9]+" value={port} onChange={(event) => setPort(event.target.value)} />
                </label>

                {protocol === "ssh" ? (<>
                    <label className="quick-connect-wide">
                      {t("Username")}
                      <input required value={username} onChange={(event) => setUsername(event.target.value)} placeholder="ops" />
                    </label>
                    <label className="quick-connect-wide">
                      {t("Authentication")}
                      <select value={method} onChange={(event) => setMethod(event.target.value as SshAuthRequest["method"])}>
                        <option value="keyboardInteractivePrompt">{t("Password or one-time code")}</option>
                        <option value="privateKey">{t("Private key file")}</option>
                        <option value="agent">{t("SSH agent")}</option>
                        <option value="agentSocket">{t("A specific SSH agent")}</option>
                        <option value="password">{t("Password saved in the vault")}</option>
                        <option value="keyboardInteractive">{t("One-time response saved in the vault")}</option>
                      </select>
                    </label>
                    {method === "agentSocket" ? <AgentSocketFields path={agentPath} requireBinding={requireBinding} onPath={setAgentPath} onRequireBinding={setRequireBinding} /> : method === "privateKey" ? (<>
                        <label className="quick-connect-wide">
                          {t("Private key path")}
                          <input required value={keyPath} onChange={(event) => setKeyPath(event.target.value)} placeholder={"~/.ssh/server_key"} />
                          <small>{t("OpenSSH, PEM and PuTTY .ppk keys. The file stays where it is.")}</small>
                          <CertificateNote path={keyPath} />
                        </label>
                        <label className="quick-connect-wide">
                          {t("Vault name of the passphrase")} <span className="optional">{t("optional")}</span>
                          <input value={passphraseCredentialId} onChange={(event) => setPassphraseCredentialId(event.target.value)} placeholder={t("Leave empty to be asked")} />
                          <small>{t("If the key has a passphrase, MobaRust asks for it when you connect.")}</small>
                        </label>
                      </>) : method === "password" || method === "keyboardInteractive" ? (<>
                      <label className="quick-connect-wide">
                        {method === "keyboardInteractive" ? t("Keyboard-interactive response reference") : t("Credential reference")}
                        <input required value={credentialId} onChange={(event) => setCredentialId(event.target.value)} placeholder="prod-bastion-password" />
                        <small>{method === "keyboardInteractive" ? t("The native layer answers non-echo prompts with this vault secret; echo prompts are refused.") : t("Only an opaque vault reference crosses IPC, never the password.")}</small>
                      </label>
                      <div className="quick-connect-wide"><PasswordPicker onPick={pickPassword} /></div>
                      </>) : (<div className="quick-connect-wide quick-connect-hint">
                        <ShieldCheck size={14} />
                        <span>{method === "keyboardInteractivePrompt" ? t("You type it when the server asks. MobaRust does not save it.") : t("Uses the keys already loaded in your SSH agent.")}</span>
                      </div>)}
                    <details className="quick-connect-wide quick-connect-advanced"><summary>{t("Advanced options")}</summary><div className="quick-connect-grid">
                    <ProxyFields draft={proxyForm} onChange={setProxyForm} />
                    <label className="quick-connect-wide">
                      {t("Jump host")} <span className="optional">{t("optional · SSH agent")}</span>
                      <input value={jumpHost} onChange={(event) => setJumpHost(event.target.value)} placeholder="bastion.internal.example" />
                    </label>
                    {jumpHost.trim() && (<>
                        <label>
                          {t("Jump port")}
                          <input required inputMode="numeric" pattern="[0-9]+" value={jumpPort} onChange={(event) => setJumpPort(event.target.value)} />
                        </label>
                        <label>
                          {t("Jump username")}
                          <input required value={jumpUsername} onChange={(event) => setJumpUsername(event.target.value)} placeholder={username || "ops"} />
                        </label>
                      </>)}
                    <SshSwitches options={sshOptions} onChange={setSshOptions} />
                    <label className="quick-connect-wide">
                      {t("Known hosts file")} <span className="optional">{t("optional")}</span>
                      <input value={knownHostsPath} onChange={(event) => setKnownHostsPath(event.target.value)} placeholder={t("/path/to/known_hosts")} />
                      <small>{t("Leave empty to review the server's key yourself the first time.")}</small>
                    </label>
                    <label className="quick-connect-wide">
                      {t("Pinned SHA-256 fingerprint")} <span className="optional">{t("optional")}</span>
                      <input value={pinnedFingerprint} onChange={(event) => setPinnedFingerprint(event.target.value)} placeholder={t("SHA256:... (for deliberate first trust)")} />
                    </label>
                    <label className="quick-connect-wide">
                      {t("Keepalive interval")} <span className="optional">{t("optional · seconds")}</span>
                      <input type="number" min="0" max={MAX_SERVER_ALIVE_INTERVAL_SECONDS} step="1" value={serverAliveInterval} placeholder="15" onChange={(event) => setServerAliveInterval(event.target.value)} />
                      <small>{t("Leave blank for the 15-second default. Enter 0 to disable keepalives.")}</small>
                    </label>
                    <label className="quick-connect-wide">
                      {t("Remote environment")} <span className="optional">{t("optional · NAME=value per line")}</span>
                      <textarea value={environmentText} onChange={(event) => setEnvironmentText(event.target.value)} placeholder={'LANG=C.UTF-8\nLC_TIME=C.UTF-8'} rows={4} />
                      <small>{t("Applied only to this SSH shell. These values are session configuration, not vault secrets; do not put passwords or tokens here.")}</small>
                    </label>
                    <TerminalTypeField className="quick-connect-wide" value={terminalTypeOf(environmentText)} onChange={(type) => setEnvironmentText(withTerminalType(environmentText, type))} />
                    <X11Fields value={x11} onChange={setX11} />
                    </div></details>
                  </>) : protocol === "ftp" ? (<FtpFields form={ftp} onChange={setFtp} onPort={(next) => setPort(String(next))} />) : protocol === "rdp" || protocol === "vnc" ? (<DesktopFields protocol={protocol} form={{ ...desktop, username, credentialId }} sessions={sessions} onChange={(form) => { setDesktop(form); setUsername(form.username); setCredentialId(form.credentialId); }} />) : (<>
                    <TerminalTypeField className="quick-connect-wide" value={terminal} onChange={setTerminal} />
                    <label className="quick-connect-wide">
                      {t("Encoding")}
                      <select value={encoding} onChange={(event) => setEncoding(event.target.value as "utf-8" | "windows-1252")}>
                        <option value="utf-8">UTF-8</option>
                        <option value="windows-1252">{"Windows-1252"}</option>
                      </select>
                    </label>
                  </>)}
              </>)}
          </div>
        </div>

        {(validationError || error) && (<div className="connect-error" role="alert">
            <strong>{validationError ? t("Connection blocked") : t("Connection failed")}</strong>
            <span>{validationError || error}</span>
          </div>)}

        <div className="quick-connect-footer">
          <span>
            <ShieldCheck size={14} />
            {protocol === "ssh" ? t("New servers ask for your approval first.") : protocol === "ftp" ? ftp.security === "none" ? t("FTP sends everything in readable form.") : t("Encrypted. An unknown certificate asks for your approval first.") : protocol === "web" ? t("The page cannot use MobaRust. It forgets everything when you close it.") : protocol === "telnet" ? t("Telnet traffic is plaintext and unauthenticated.") : protocol === "rdp" ? t("Encrypted. An unknown certificate asks for your approval before the password goes out.") : protocol === "vnc" ? t("A server without encryption asks for your approval first.") : t("Serial device traffic is not encrypted by MobaRust.")}
          </span>
          <div>
            <button type="button" className="outline-button" onClick={onClose}>{t("Cancel")}</button>
            {name.trim() && <button type="button" className="outline-button" onClick={(event) => {
              saveOnlyRef.current = true;
              event.currentTarget.form?.requestSubmit();
              saveOnlyRef.current = false;
            }}>{t("Save only")}</button>}
            <button className="primary-button" type="submit">
              <Network size={14} />
              {name.trim() ? t("Save and connect") : protocol === "web" ? t("Open the page") : t("Connect {what}", { what: protocol === "ssh" ? "SSH" : protocol === "ftp" ? "FTP" : protocol === "telnet" ? "Telnet" : protocol === "rdp" ? "RDP" : protocol === "vnc" ? "VNC" : t("Serial") })}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
