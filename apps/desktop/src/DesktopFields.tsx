import { ShieldAlert } from "lucide-react";
import type { DesktopProtocol } from "./connection-requests";
import { KEYBOARD_LAYOUTS } from "./desktop-keyboard";
import type { DesktopForm, DesktopOptions } from "./desktop-session";
import { PasswordPicker } from "./PasswordPicker";
import type { SavedSession } from "./saved-session";

/** The part of the forms that only remote desktops have. */
export function DesktopFields({ protocol, form, sessions, onChange }: { protocol: DesktopProtocol; form: DesktopForm; sessions: SavedSession[]; onChange: (form: DesktopForm) => void }) {
  const { options } = form;
  const change = (part: Partial<DesktopForm>) => onChange({ ...form, ...part });
  const choose = (part: Partial<DesktopOptions>) => change({ options: { ...options, ...part } });
  const servers = sessions.filter(({ protocol: kind }) => kind === "SSH");
  const rdp = protocol === "rdp";
  const check = (label: string, note: string, checked: boolean, onCheck: (on: boolean) => void) => <label className="quick-connect-wide quick-connect-check-row">
    <input type="checkbox" checked={checked} onChange={(event) => onCheck(event.target.checked)} />
    <span>{label} <small>{note}</small></span>
  </label>;
  return <>
    <label className="quick-connect-wide">
      User name <span className="optional">{rdp ? "asked when empty" : "only for servers with accounts"}</span>
      <input value={form.username} onChange={(event) => change({ username: event.target.value })} autoComplete="off" autoCapitalize="off" spellCheck={false} />
    </label>
    {rdp && <label className="quick-connect-wide">
      Domain <span className="optional">optional</span>
      <input value={form.domain} onChange={(event) => change({ domain: event.target.value })} autoComplete="off" spellCheck={false} />
    </label>}
    <label className="quick-connect-wide">
      Name of a saved password <span className="optional">optional</span>
      <input value={form.credentialId} onChange={(event) => change({ credentialId: event.target.value })} placeholder="Leave empty to be asked" autoComplete="off" spellCheck={false} />
    </label>
    <div className="quick-connect-wide"><PasswordPicker onPick={(item) => change({ credentialId: item.credentialId, username: item.username || form.username })} /></div>
    <label className="quick-connect-wide">
      Open it through
      <select value={options.through ?? ""} onChange={(event) => choose({ through: event.target.value || undefined })}>
        <option value="">This computer</option>
        {servers.map(({ id, name }) => <option key={id} value={id}>{name} · SSH</option>)}
        {options.through && !servers.some(({ id }) => id === options.through) && <option value={options.through}>A session that was deleted</option>}
      </select>
      <small>With an SSH session, its server opens the connection. The way to that server is encrypted.</small>
    </label>
    {options.trusted_certificate && <div className="quick-connect-wide ftp-certificate">
      <span>Trusted certificate (SHA-256)</span>
      <code>{options.trusted_certificate}</code>
      <button type="button" className="outline-button" onClick={() => choose({ trusted_certificate: undefined })}>Forget it</button>
      <small>Any other certificate that this computer does not trust stops the connection. Forget it only when the owner of the computer replaced it.</small>
    </div>}
    {check(rdp ? "Share the clipboard and files" : "Share the clipboard", "text goes over when you copy or paste", form.clipboardEnabled, (clipboardEnabled) => change({ clipboardEnabled }))}
    {check("View only", "sends no keys and no mouse", Boolean(options.view_only), (on) => choose({ view_only: on || undefined }))}
    <details className="quick-connect-wide quick-connect-advanced"><summary>Screen, keyboard and connection</summary><div className="quick-connect-grid">
      {check("Fit the remote screen to the tab", "when the server can change its size", !options.fixed_size, (on) => choose({ fixed_size: on ? undefined : true }))}
      {options.fixed_size && <>
        <label>Width<input type="number" min="320" max="16384" value={form.width} onChange={(event) => change({ width: event.target.value })} /></label>
        <label>Height<input type="number" min="200" max="16384" value={form.height} onChange={(event) => change({ height: event.target.value })} /></label>
      </>}
      {!options.fixed_size && check("Use every pixel of a high-density screen", "text gets small on servers that cannot enlarge it", Boolean(options.sharp), (on) => choose({ sharp: on || undefined }))}
      {rdp ? <>
        <label className="quick-connect-wide">
          Keyboard
          <select value={options.keyboard_layout ?? ""} onChange={(event) => choose({ keyboard_layout: Number(event.target.value) || undefined })}>
            <option value="">Characters, as you type them</option>
            {KEYBOARD_LAYOUTS.map(([id, name]) => <option key={id} value={id}>Keys, layout {name}</option>)}
            {options.keyboard_layout && !KEYBOARD_LAYOUTS.some(([id]) => id === options.keyboard_layout) && <option value={options.keyboard_layout}>Keys, layout {options.keyboard_layout}</option>}
          </select>
          <small>Characters work with every keyboard. Games and some virtual machines need keys; then choose the layout of your keyboard.</small>
        </label>
        <label className="quick-connect-wide">
          Colors
          <select value={form.colorDepth} onChange={(event) => change({ colorDepth: event.target.value })}><option value="32">All colors</option><option value="16">Fewer colors, for slow connections</option></select>
        </label>
        <label className="quick-connect-wide">
          Gateway <span className="optional">optional · host:port</span>
          <input value={form.gatewayEndpoint ?? ""} onChange={(event) => change({ gatewayEndpoint: event.target.value })} placeholder="gateway.example.com:443" autoComplete="off" spellCheck={false} />
        </label>
        {form.gatewayEndpoint?.trim() && <>
          <label>
            User name for the gateway
            <input value={form.gatewayUsername ?? ""} onChange={(event) => change({ gatewayUsername: event.target.value })} autoComplete="off" spellCheck={false} />
          </label>
          <label>
            Its saved password
            <input value={form.gatewayCredentialRef ?? ""} onChange={(event) => change({ gatewayCredentialRef: event.target.value })} autoComplete="off" spellCheck={false} />
          </label>
        </>}
      </> : <>
        <label className="quick-connect-wide">
          Picture
          <select value={form.vncQuality} onChange={(event) => change({ vncQuality: event.target.value })}><option value="balanced">Balanced</option><option value="low-latency">Quick, for a fast network</option><option value="low-bandwidth">Small, for a slow network</option></select>
        </label>
        {check("Allow a connection without encryption", "only on a network you trust", Boolean(form.allowInsecureVnc), (allowInsecureVnc) => change({ allowInsecureVnc }))}
        {form.allowInsecureVnc && !options.through && <small className="quick-connect-wide ftp-plain-warning" role="note"><ShieldAlert size={13} /> Anyone on the way can see the screen and what you type.</small>}
      </>}
      {check("Connect again after a break", "for a lost network", form.reconnectEnabled, (reconnectEnabled) => change({ reconnectEnabled }))}
      {form.reconnectEnabled && <label>Tries<input type="number" min="0" max="10" value={form.reconnectAttempts} onChange={(event) => change({ reconnectAttempts: event.target.value })} /></label>}
    </div></details>
  </>;
}
