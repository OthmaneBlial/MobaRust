import { OLD_ALGORITHMS, moshPorts, type SshOptions } from "./ssh-options";

/** Choices that change what an SSH server may do or how it is reached. */
export function SshSwitches({ options, onChange }: { options: SshOptions; onChange: (options: SshOptions) => void }) {
  const old = options.old_algorithms ?? {};
  const allowed = OLD_ALGORITHMS.filter(({ id }) => old[id]).length;
  return <>
    <label className="quick-connect-wide quick-connect-check-row">
      <input type="checkbox" checked={options.agent_forwarding ?? false} onChange={(event) => onChange({ ...options, agent_forwarding: event.target.checked || undefined })} />
      <span>Let this server use my SSH agent <small>{options.agent_forwarding
        ? "While you are connected, anyone with full rights on this server can sign in to other servers with your keys. A jump host does the same job without that risk."
        : "Agent forwarding, for a second ssh or git on the server"}</small></span>
    </label>
    <label className="quick-connect-wide quick-connect-check-row">
      <input type="checkbox" checked={options.compression ?? false} onChange={(event) => onChange({ ...options, compression: event.target.checked || undefined })} />
      <span>Compress the connection <small>Helps with text on slow lines. On a fast network it is slower.</small></span>
    </label>
    <label className="quick-connect-wide quick-connect-check-row">
      <input type="checkbox" checked={Boolean(options.mosh)} onChange={(event) => onChange({ ...options, mosh: event.target.checked ? {} : undefined })} />
      <span>Use Mosh for the terminal <small>{options.mosh
        ? "Keeps going when the network changes. Needs Mosh on both sides and a direct way over UDP. Files, tunnels, monitoring, X11, agent forwarding and sign-in steps need a tab without Mosh."
        : "For Wi-Fi and mobile networks that come and go"}</small></span>
    </label>
    {options.mosh && <label className="quick-connect-wide">UDP ports of Mosh<input inputMode="numeric" pattern="\s*[0-9]{1,5}\s*(-\s*[0-9]{1,5}\s*)?" title="One port, or the first and last one: 60000-60010" placeholder="60000-61000" defaultValue={options.mosh.ports?.join("-") ?? ""} onChange={(event) => onChange({ ...options, mosh: { ports: moshPorts(event.target.value) } })} /><small>The firewall of the server must let them in.</small></label>}
    <label className="quick-connect-wide">Files beside the terminal<select value={options.files ?? ""} onChange={(event) => onChange({ ...options, files: (event.target.value || undefined) as SshOptions["files"] })}>
      <option value="">As in the settings</option>
      <option value="always">Open with this session</option>
      <option value="never">Closed until you open them</option>
    </select></label>
    <details className="quick-connect-wide old-devices">
      <summary>Old devices{allowed ? ` · ${allowed} on` : ""}</summary>
      <p>These algorithms are weak. Turn on only what the device needs, in a network you trust. MobaRust uses them only when the device knows nothing better.</p>
      {OLD_ALGORITHMS.map(({ id, label, detail }) => <label key={id} className="quick-connect-check-row">
        <input type="checkbox" checked={old[id] ?? false} onChange={(event) => {
          const next = { ...old, [id]: event.target.checked || undefined };
          onChange({ ...options, old_algorithms: OLD_ALGORITHMS.some((entry) => next[entry.id]) ? next : undefined });
        }} />
        <span>{label} <small>{detail}</small></span>
      </label>)}
    </details>
  </>;
}
