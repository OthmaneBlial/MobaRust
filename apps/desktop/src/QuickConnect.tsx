import { useRef, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { LoaderCircle, Network, ShieldCheck, X } from "lucide-react";
import type { ManagedItem } from "./ManagedItems";
import { PasswordPicker } from "./PasswordPicker";
import type { ConnectionTarget, DesktopProtocol, QuickConnectPreset, RemoteDesktopConnectRequest, SaveAs, SerialConnectRequest, SshAuthRequest } from "./connection-requests";
import { experimentalDesktopTargetError } from "./connection-safety";
import { parseQuickConnectUri } from "./connection-uri";
import { type FtpForm, NEW_FTP } from "./ftp-session";
import { FtpFields } from "./FtpSession";
import { Modal } from "./Modal";
import { ProxyFields } from "./ProxyFields";
import { supportsNativeRdpClipboard } from "./remote-desktop-profile";
import { IS_TAURI } from "./runtime";
import { MAX_SERVER_ALIVE_INTERVAL_SECONDS } from "./saved-session";
import { AgentSocketFields } from "./SessionEditor";
import { parseSessionEnvironment, terminalTypeOf, withTerminalType } from "./session-environment";
import { CertificateNote } from "./CertificateNote";
import { SshSwitches } from "./SshSwitches";
import { X11Fields } from "./X11Fields";
import { type Proxy, proxyDraft, proxyFromDraft, type SshOptions, type X11Draft } from "./ssh-options";
import { TerminalTypeField } from "./TerminalTypeField";
import { readUiPref, writeUiPref } from "./workspace-layout";

type SerialDeviceInfo = {
  device: string;
  kind: string;
};

const DEFAULT_PORTS = { ssh: "22", ftp: "21", telnet: "23", rdp: "3389", vnc: "5900", serial: "0" };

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
    <input value={text} readOnly={busy} onChange={(event) => setText(event.target.value)} aria-label="Connect to user@host" placeholder="user@host, then Enter" title="Connect without saving. Also accepts host:port, telnet://, rdp://, vnc:// and ftp:// addresses." autoComplete="off" autoCapitalize="off" spellCheck={false} />
  </form>;
}

export function QuickConnectDialog({ preset, folders, error, onClose, onSubmit }: { preset: QuickConnectPreset; folders: string[]; error: string | null; onClose: () => void; onSubmit: (target: ConnectionTarget, save: SaveAs | undefined, connect: boolean) => void }) {
  const [name, setName] = useState("");
  const [folder, setFolder] = useState(preset.folder ?? "");
  const saveOnlyRef = useRef(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [host, setHost] = useState(preset.target?.host ?? "");
  const [port, setPort] = useState(String(preset.target?.port ?? 22));
  const [username, setUsername] = useState(preset.target?.username ?? "");
  const [protocol, setProtocol] = useState<"ssh" | "telnet" | "serial" | "ftp" | DesktopProtocol>(preset.target?.protocol ?? "ssh");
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
  const [domain, setDomain] = useState("");
  const [gatewayEndpoint, setGatewayEndpoint] = useState("");
  const [gatewayUsername, setGatewayUsername] = useState("");
  const [gatewayCredentialId, setGatewayCredentialId] = useState("");
  const [desktopWidth, setDesktopWidth] = useState("1280");
  const [desktopHeight, setDesktopHeight] = useState("720");
  const [desktopColorDepth, setDesktopColorDepth] = useState("32");
  const [vncQuality, setVncQuality] = useState<RemoteDesktopConnectRequest["vncQuality"]>("balanced");
  const [allowInsecureVnc, setAllowInsecureVnc] = useState(false);
  const [desktopClipboardEnabled, setDesktopClipboardEnabled] = useState(false);
  const [desktopReconnectEnabled, setDesktopReconnectEnabled] = useState(true);
  const [desktopReconnectAttempts, setDesktopReconnectAttempts] = useState("3");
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
  const [serialDevice, setSerialDevice] = useState("");
  const [serialDevices, setSerialDevices] = useState<SerialDeviceInfo[]>([]);
  const [serialDevicesLoading, setSerialDevicesLoading] = useState(false);
  const [serialDevicesError, setSerialDevicesError] = useState<string | null>(null);
  const [baudRate, setBaudRate] = useState("115200");
  const [dataBits, setDataBits] = useState<SerialConnectRequest["dataBits"]>("eight");
  const [stopBits, setStopBits] = useState<SerialConnectRequest["stopBits"]>("one");
  const [parity, setParity] = useState<SerialConnectRequest["parity"]>("none");
  const [flowControl, setFlowControl] = useState<SerialConnectRequest["flowControl"]>("none");
  const [lineEnding, setLineEnding] = useState<SerialConnectRequest["lineEnding"]>("cr-lf");
  const nativeRdpClipboardAvailable = supportsNativeRdpClipboard();

  /** The host field also takes user@host:port and full addresses, and fills in the rest. */
  const readHost = () => {
    if (protocol === "serial" || !/[@:]/.test(host)) return false;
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
      setValidationError(parseError instanceof Error ? parseError.message : "The address could not be read.");
    }
    return true;
  };

  const refreshSerialDevices = async () => {
    if (!IS_TAURI) {
      setSerialDevicesError("Device refresh requires the desktop runtime.");
      return;
    }
    setSerialDevicesLoading(true);
    setSerialDevicesError(null);
    try {
      setSerialDevices(await invoke<SerialDeviceInfo[]>("serial_list_devices"));
    } catch (refreshError) {
      setSerialDevicesError(String(refreshError));
    } finally {
      setSerialDevicesLoading(false);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const connect = !saveOnlyRef.current;
    const send = (target: ConnectionTarget) => onSubmit(target, name.trim() ? { name: name.trim(), folder: folder.trim() || undefined } : undefined, connect);
    const targetError = experimentalDesktopTargetError(protocol, host, allowInsecureVnc);
    if (targetError) {
      setValidationError(targetError);
      return;
    }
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
    if (protocol === "serial") {
      send({ kind: "serial", request: {
        device: serialDevice.trim(),
        baudRate: Number(baudRate),
        dataBits,
        stopBits,
        parity,
        flowControl,
        lineEnding,
      } });
      return;
    }
    if (protocol === "rdp" || protocol === "vnc") {
      const parsedReconnectAttempts = Number(desktopReconnectAttempts);
      if (!Number.isInteger(parsedReconnectAttempts) || parsedReconnectAttempts < 0 || parsedReconnectAttempts > 10) {
        setValidationError("Reconnect attempts must be between 0 and 10.");
        return;
      }
      send({ kind: "desktop", request: {
        protocol,
        host: host.trim(),
        port: Number(port),
        username: username.trim() || (protocol === "vnc" ? "viewer" : ""),
        domain: domain.trim() || undefined,
        gatewayEndpoint: protocol === "rdp" ? gatewayEndpoint.trim() || undefined : undefined,
        gatewayUsername: protocol === "rdp" ? gatewayUsername.trim() || undefined : undefined,
        gatewayCredentialId: protocol === "rdp" ? gatewayCredentialId.trim() || undefined : undefined,
        credentialId: credentialId.trim() || undefined,
        width: Number(desktopWidth),
        height: Number(desktopHeight),
        colorDepth: Number(desktopColorDepth),
        audioEnabled: false,
        clipboardEnabled: desktopClipboardEnabled && (protocol === "vnc" || nativeRdpClipboardAvailable),
        vncQuality,
        allowInsecureVnc: protocol === "vnc" && allowInsecureVnc,
        reconnectEnabled: desktopReconnectEnabled,
        reconnectAttempts: parsedReconnectAttempts,
      } });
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
      setValidationError(`The keepalive interval must be a whole number between 0 and ${MAX_SERVER_ALIVE_INTERVAL_SECONDS} seconds.`);
      return;
    }
    let environment: Array<[string, string]>;
    try {
      environment = parseSessionEnvironment(environmentText);
    } catch (parseError) {
      setValidationError(parseError instanceof Error ? parseError.message : "The session environment is invalid.");
      return;
    }
    let proxy: Proxy | undefined;
    try {
      proxy = proxyFromDraft(proxyForm);
    } catch (parseError) {
      setValidationError(parseError instanceof Error ? parseError.message : "The proxy is invalid.");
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
    <Modal label="New connection" onClose={onClose}>
      <form className="quick-connect quick-connect-form" onSubmit={submit}>
        <div className="quick-connect-heading">
          <h2>New connection</h2>
          <button type="button" className="icon-button" aria-label="Close new connection" onClick={onClose}>
            <X size={17} />
          </button>
        </div>

        <div className="quick-connect-form-body">
          <div className="quick-connect-grid">
            <label className="quick-connect-wide">
              <span>Name <span className="optional">optional</span></span>
              <input value={name} data-initial-focus={preset.folder ? true : undefined} onChange={(event) => setName(event.target.value)} placeholder="Leave empty to connect without saving" autoComplete="off" />
            </label>
            {(name.trim() || preset.folder) && <label className="quick-connect-wide">
              <span>Folder <span className="optional">optional</span></span>
              <input value={folder} list="quick-connect-folders" onChange={(event) => setFolder(event.target.value)} placeholder="Remote sessions" autoComplete="off" />
              <datalist id="quick-connect-folders">{folders.map((path) => <option key={path} value={path} />)}</datalist>
            </label>}
            <label className="quick-connect-wide">
              Protocol
              <select
                value={protocol}
                onChange={(event) => {
                  const next = event.target.value as "ssh" | "telnet" | "serial" | "ftp" | DesktopProtocol;
                  setProtocol(next);
                  setAllowInsecureVnc(false);
                  setPort(DEFAULT_PORTS[next]);
                  setValidationError(null);
                }}
              >
                <option value="ssh">SSH</option>
                <option value="ftp">FTP and FTPS · files only</option>
                <option value="telnet">Telnet · unencrypted</option>
                <option value="rdp">RDP · experimental</option>
                <option value="vnc">VNC · experimental</option>
                <option value="serial">Serial device</option>
              </select>
            </label>

            {protocol === "serial" ? (
              <>
                <label className="quick-connect-wide">
                  Device path
                  <div className="serial-device-input"><input autoFocus required list="serial-device-options" value={serialDevice} onChange={(event) => setSerialDevice(event.target.value)} placeholder="/dev/tty.usbserial-… or COM3" /><button type="button" className="outline-button" onClick={() => void refreshSerialDevices()} disabled={serialDevicesLoading}>{serialDevicesLoading ? "Refreshing" : "Refresh"}</button></div>
                  <datalist id="serial-device-options">{serialDevices.map((item) => <option key={item.device} value={item.device}>{item.kind}</option>)}</datalist>
                  <small>Refresh is explicit and reads port metadata only; manual entry remains available.</small>
                  {serialDevicesError && <small className="connect-error-inline" role="alert">{serialDevicesError}</small>}
                </label>
                <label>
                  Baud rate
                  <input required inputMode="numeric" pattern="[0-9]+" value={baudRate} onChange={(event) => setBaudRate(event.target.value)} />
                </label>
                <label>
                  Data bits
                  <select value={dataBits} onChange={(event) => setDataBits(event.target.value as SerialConnectRequest["dataBits"])}>
                    <option value="five">5</option>
                    <option value="six">6</option>
                    <option value="seven">7</option>
                    <option value="eight">8</option>
                  </select>
                </label>
                <label>
                  Stop bits
                  <select value={stopBits} onChange={(event) => setStopBits(event.target.value as SerialConnectRequest["stopBits"])}>
                    <option value="one">1</option>
                    <option value="two">2</option>
                  </select>
                </label>
                <label>
                  Parity
                  <select value={parity} onChange={(event) => setParity(event.target.value as SerialConnectRequest["parity"])}>
                    <option value="none">None</option>
                    <option value="odd">Odd</option>
                    <option value="even">Even</option>
                  </select>
                </label>
                <label>
                  Flow control
                  <select value={flowControl} onChange={(event) => setFlowControl(event.target.value as SerialConnectRequest["flowControl"])}>
                    <option value="none">None</option>
                    <option value="software">Software</option>
                    <option value="hardware">Hardware</option>
                  </select>
                </label>
                <label className="quick-connect-wide">
                  Line ending
                  <select value={lineEnding} onChange={(event) => setLineEnding(event.target.value as SerialConnectRequest["lineEnding"])}>
                    <option value="cr-lf">CRLF</option>
                    <option value="cr">CR</option>
                    <option value="lf">LF</option>
                    <option value="none">None</option>
                  </select>
                </label>
              </>
            ) : (
              <>
                <label>
                  Host
                  <input required data-initial-focus autoComplete="off" autoCapitalize="off" spellCheck={false} value={host} onChange={(event) => setHost(event.target.value)} onBlur={readHost} onKeyDown={(event) => {
                    // The first Enter fills in the fields; the next one connects.
                    if (event.key === "Enter" && !event.nativeEvent.isComposing && readHost()) event.preventDefault();
                  }} placeholder="bastion.example.com" />
                  <small>A name or IP address. You can also enter user@host:port or an address such as telnet://host.</small>
                  {protocol === "rdp" ? <small>RDP accepts a hostname or IP through native certificate validation; untrusted certificates fail closed. Real-server interoperability remains experimental.</small> : protocol === "vnc" ? <small>{allowInsecureVnc ? "Unencrypted TCP is explicitly enabled for this target; prefer an SSH tunnel or TLS-capable VNC server." : "Safe default: use 127.0.0.1 or ::1, including a local SSH-tunnel endpoint. Remote targets stay blocked until you opt in."}</small> : null}
                </label>
                <label>
                  Port
                  <input required inputMode="numeric" pattern="[0-9]+" value={port} onChange={(event) => setPort(event.target.value)} />
                </label>

                {protocol === "ssh" ? (
                  <>
                    <label className="quick-connect-wide">
                      Username
                      <input required value={username} onChange={(event) => setUsername(event.target.value)} placeholder="ops" />
                    </label>
                    <label className="quick-connect-wide">
                      Authentication
                      <select value={method} onChange={(event) => setMethod(event.target.value as SshAuthRequest["method"])}>
                        <option value="keyboardInteractivePrompt">Password or one-time code</option>
                        <option value="privateKey">Private key file</option>
                        <option value="agent">SSH agent</option>
                        <option value="agentSocket">A specific SSH agent</option>
                        <option value="password">Password saved in the vault</option>
                        <option value="keyboardInteractive">One-time response saved in the vault</option>
                      </select>
                    </label>
                    {method === "agentSocket" ? <AgentSocketFields path={agentPath} requireBinding={requireBinding} onPath={setAgentPath} onRequireBinding={setRequireBinding} /> : method === "privateKey" ? (
                      <>
                        <label className="quick-connect-wide">
                          Private key path
                          <input required value={keyPath} onChange={(event) => setKeyPath(event.target.value)} placeholder="~/.ssh/server_key" />
                          <small>OpenSSH, PEM and PuTTY .ppk keys. The file stays where it is.</small>
                          <CertificateNote path={keyPath} />
                        </label>
                        <label className="quick-connect-wide">
                          Vault name of the passphrase <span className="optional">optional</span>
                          <input value={passphraseCredentialId} onChange={(event) => setPassphraseCredentialId(event.target.value)} placeholder="Leave empty to be asked" />
                          <small>If the key has a passphrase, MobaRust asks for it when you connect.</small>
                        </label>
                      </>
                    ) : method === "password" || method === "keyboardInteractive" ? (
                      <>
                      <label className="quick-connect-wide">
                        {method === "keyboardInteractive" ? "Keyboard-interactive response reference" : "Credential reference"}
                        <input required value={credentialId} onChange={(event) => setCredentialId(event.target.value)} placeholder="prod-bastion-password" />
                        <small>{method === "keyboardInteractive" ? "The native layer answers non-echo prompts with this vault secret; echo prompts are refused." : "Only an opaque vault reference crosses IPC, never the password."}</small>
                      </label>
                      <div className="quick-connect-wide"><PasswordPicker onPick={pickPassword} /></div>
                      </>
                    ) : (
                      <div className="quick-connect-wide quick-connect-hint">
                        <ShieldCheck size={14} />
                        <span>{method === "keyboardInteractivePrompt" ? "You type it when the server asks. MobaRust does not save it." : "Uses the keys already loaded in your SSH agent."}</span>
                      </div>
                    )}
                    <details className="quick-connect-wide quick-connect-advanced"><summary>Advanced options</summary><div className="quick-connect-grid">
                    <ProxyFields draft={proxyForm} onChange={setProxyForm} />
                    <label className="quick-connect-wide">
                      Jump host <span className="optional">optional · SSH agent</span>
                      <input value={jumpHost} onChange={(event) => setJumpHost(event.target.value)} placeholder="bastion.internal.example" />
                    </label>
                    {jumpHost.trim() && (
                      <>
                        <label>
                          Jump port
                          <input required inputMode="numeric" pattern="[0-9]+" value={jumpPort} onChange={(event) => setJumpPort(event.target.value)} />
                        </label>
                        <label>
                          Jump username
                          <input required value={jumpUsername} onChange={(event) => setJumpUsername(event.target.value)} placeholder={username || "ops"} />
                        </label>
                      </>
                    )}
                    <SshSwitches options={sshOptions} onChange={setSshOptions} />
                    <label className="quick-connect-wide">
                      Known hosts file <span className="optional">optional</span>
                      <input value={knownHostsPath} onChange={(event) => setKnownHostsPath(event.target.value)} placeholder="/path/to/known_hosts" />
                      <small>Leave empty to review the server's key yourself the first time.</small>
                    </label>
                    <label className="quick-connect-wide">
                      Pinned SHA-256 fingerprint <span className="optional">optional</span>
                      <input value={pinnedFingerprint} onChange={(event) => setPinnedFingerprint(event.target.value)} placeholder="SHA256:... (for deliberate first trust)" />
                    </label>
                    <label className="quick-connect-wide">
                      Keepalive interval <span className="optional">optional · seconds</span>
                      <input type="number" min="0" max={MAX_SERVER_ALIVE_INTERVAL_SECONDS} step="1" value={serverAliveInterval} placeholder="15" onChange={(event) => setServerAliveInterval(event.target.value)} />
                      <small>Leave blank for the 15-second default. Enter 0 to disable keepalives.</small>
                    </label>
                    <label className="quick-connect-wide">
                      Remote environment <span className="optional">optional · NAME=value per line</span>
                      <textarea value={environmentText} onChange={(event) => setEnvironmentText(event.target.value)} placeholder={'LANG=C.UTF-8\nLC_TIME=C.UTF-8'} rows={4} />
                      <small>Applied only to this SSH shell. These values are session configuration, not vault secrets; do not put passwords or tokens here.</small>
                    </label>
                    <TerminalTypeField className="quick-connect-wide" value={terminalTypeOf(environmentText)} onChange={(type) => setEnvironmentText(withTerminalType(environmentText, type))} />
                    <X11Fields value={x11} onChange={setX11} />
                    </div></details>
                  </>
                ) : protocol === "ftp" ? (
                  <FtpFields form={ftp} onChange={setFtp} onPort={(next) => setPort(String(next))} />
                ) : protocol === "rdp" || protocol === "vnc" ? (
                  <>
                    <label className="quick-connect-wide">
                      Username <span className="optional">{protocol === "vnc" ? "optional for no-auth servers" : "required"}</span>
                      <input required={protocol === "rdp"} value={username} onChange={(event) => setUsername(event.target.value)} placeholder={protocol === "rdp" ? "Administrator" : "viewer"} />
                    </label>
                    {protocol === "rdp" && <label>
                      Domain <span className="optional">optional</span>
                      <input value={domain} onChange={(event) => setDomain(event.target.value)} placeholder="WORKGROUP" />
                    </label>}
                    {protocol === "rdp" && <>
                      <label>
                        Gateway endpoint <span className="optional">optional · host:port</span>
                        <input value={gatewayEndpoint} onChange={(event) => setGatewayEndpoint(event.target.value)} placeholder="rdg.example.com:443" />
                        <small>Explicit RDS gateway only; system gateway settings are never discovered.</small>
                      </label>
                      <label>
                        Gateway username <span className="optional">required with gateway</span>
                        <input value={gatewayUsername} onChange={(event) => setGatewayUsername(event.target.value)} placeholder="gateway-user" />
                      </label>
                      <label className="quick-connect-wide">
                        Gateway credential reference <span className="optional">required with gateway</span>
                        <input value={gatewayCredentialId} onChange={(event) => setGatewayCredentialId(event.target.value)} placeholder="rdg-password" autoComplete="off" />
                        <small>Separate opaque vault reference; the secret is sent only through the native helper pipe.</small>
                      </label>
                    </>}
                    <label className="quick-connect-wide">
                      Credential reference <span className="optional">{protocol === "vnc" ? "optional for no-auth" : "required"}</span>
                      <input required={protocol === "rdp"} value={credentialId} onChange={(event) => setCredentialId(event.target.value)} placeholder={protocol === "rdp" ? "windows-admin-password" : "vnc-password"} />
                      <small>Only an opaque vault reference crosses IPC. The secret is handed to the isolated native helper.</small>
                    </label>
                    <div className="quick-connect-wide"><PasswordPicker onPick={pickPassword} /></div>
                    <label>
                      Width
                      <input required inputMode="numeric" pattern="[0-9]+" value={desktopWidth} onChange={(event) => setDesktopWidth(event.target.value)} />
                    </label>
                    <label>
                      Height
                      <input required inputMode="numeric" pattern="[0-9]+" value={desktopHeight} onChange={(event) => setDesktopHeight(event.target.value)} />
                    </label>
                    {protocol === "rdp" ? <label>
                      Color depth
                      <select value={desktopColorDepth} onChange={(event) => setDesktopColorDepth(event.target.value)}><option value="16">16-bit</option><option value="32">32-bit</option></select>
                      <small>The current native RDP candidate supports 16-bit and 32-bit color depth.</small>
                    </label> : <label>
                      Quality
                      <select value={vncQuality} onChange={(event) => setVncQuality(event.target.value as RemoteDesktopConnectRequest["vncQuality"])}><option value="balanced">Balanced</option><option value="low-latency">Low latency</option><option value="low-bandwidth">Low bandwidth</option></select>
                      <small>Controls the VNC encoding preference and bounded refresh cadence.</small>
                    </label>}
                    {protocol === "vnc" && <label className="quick-connect-wide quick-connect-check-row">
                      <input type="checkbox" checked={allowInsecureVnc} onChange={(event) => setAllowInsecureVnc(event.target.checked)} />
                      <span>Allow unencrypted VNC over TCP <small>explicit opt-in · use an SSH tunnel or TLS-capable VNC server when possible</small></span>
                    </label>}
                    {(protocol === "rdp" || protocol === "vnc") && <label className="quick-connect-wide quick-connect-check-row">
                      <input type="checkbox" checked={desktopClipboardEnabled} disabled={protocol === "rdp" && !nativeRdpClipboardAvailable} onChange={(event) => setDesktopClipboardEnabled(event.target.checked)} />
                      <span>Enable clipboard redirection <small>{protocol === "vnc" ? "opt-in · local Latin-1 helper path" : nativeRdpClipboardAvailable ? "opt-in · native Windows backend" : "Windows only · unavailable in this build"}</small></span>
                    </label>}
                    <label className="quick-connect-wide quick-connect-check-row">
                      <input type="checkbox" checked={desktopReconnectEnabled} onChange={(event) => setDesktopReconnectEnabled(event.target.checked)} />
                      <span>Reconnect after connection loss <small>bounded and cancellable</small></span>
                    </label>
                    <label>
                      Reconnect attempts
                      <input type="number" min="0" max="10" step="1" value={desktopReconnectAttempts} onChange={(event) => setDesktopReconnectAttempts(event.target.value)} />
                      <small>0–10 retries after an active connection is lost.</small>
                    </label>
                    {protocol === "rdp" && <div className="quick-connect-wide quick-connect-hint"><ShieldCheck size={14} /><span>Audio redirection is not enabled in the current helper yet; the connection will use video and input only.</span></div>}
                    <div className="quick-connect-wide quick-connect-hint"><ShieldCheck size={14} /><span>{protocol === "rdp" ? "RDP accepts a hostname or IP and uses native platform certificate validation; untrusted certificates fail closed. Real-server and Windows interoperability remain experimental." : allowInsecureVnc ? "VNC plaintext TCP is enabled only by this explicit opt-in. Prefer an SSH tunnel or TLS-capable VNC server; MobaRust does not add encryption." : "VNC defaults to IP-literal loopback targets and legacy transport; use a protected tunnel for a remote server, or explicitly opt in to unencrypted TCP."}</span></div>
                  </>
                ) : (
                  <>
                    <TerminalTypeField className="quick-connect-wide" value={terminal} onChange={setTerminal} />
                    <label className="quick-connect-wide">
                      Encoding
                      <select value={encoding} onChange={(event) => setEncoding(event.target.value as "utf-8" | "windows-1252")}>
                        <option value="utf-8">UTF-8</option>
                        <option value="windows-1252">Windows-1252</option>
                      </select>
                    </label>
                  </>
                )}
              </>
            )}
          </div>
        </div>

        {(validationError || error) && (
          <div className="connect-error" role="alert">
            <strong>{validationError ? "Connection blocked" : "Connection failed"}</strong>
            <span>{validationError || error}</span>
          </div>
        )}

        <div className="quick-connect-footer">
          <span>
            <ShieldCheck size={14} />
            {protocol === "ssh"
              ? "New servers ask for your approval first."
              : protocol === "ftp"
                ? ftp.security === "none" ? "FTP sends everything in readable form." : "Encrypted. An unknown certificate asks for your approval first."
              : protocol === "telnet"
                ? "Telnet traffic is plaintext and unauthenticated."
                : protocol === "rdp"
                  ? "RDP uses the isolated helper; credentials stay in the native vault boundary."
                  : protocol === "vnc"
                    ? "VNC capability is isolated; legacy VNC password transport is not SSH-level encryption."
                : "Serial device traffic is not encrypted by MobaRust."}
          </span>
          <div>
            <button type="button" className="outline-button" onClick={onClose}>Cancel</button>
            {name.trim() && <button type="button" className="outline-button" onClick={(event) => {
              saveOnlyRef.current = true;
              event.currentTarget.form?.requestSubmit();
              saveOnlyRef.current = false;
            }}>Save only</button>}
            <button className="primary-button" type="submit">
              <Network size={14} />
              {name.trim() ? "Save and connect" : `Connect ${protocol === "ssh" ? "SSH" : protocol === "ftp" ? "FTP" : protocol === "telnet" ? "Telnet" : protocol === "rdp" ? "RDP" : protocol === "vnc" ? "VNC" : "Serial"}`}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
