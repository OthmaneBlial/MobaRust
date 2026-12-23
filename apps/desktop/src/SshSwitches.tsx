import type { SshOptions } from "./ssh-options";

/** Choices that change what an SSH server may do or how it is reached. */
export function SshSwitches({ options, onChange }: { options: SshOptions; onChange: (options: SshOptions) => void }) {
  return <label className="quick-connect-wide quick-connect-check-row">
    <input type="checkbox" checked={options.agent_forwarding ?? false} onChange={(event) => onChange({ ...options, agent_forwarding: event.target.checked || undefined })} />
    <span>Let this server use my SSH agent <small>{options.agent_forwarding
      ? "While you are connected, anyone with full rights on this server can sign in to other servers with your keys. A jump host does the same job without that risk."
      : "Agent forwarding, for a second ssh or git on the server"}</small></span>
  </label>;
}
