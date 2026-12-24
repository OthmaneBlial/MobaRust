import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { shellName, useInstalledShells } from "./local-shells";
import type { LocalShellChoice } from "./workspace-terminal";
import { Usual } from "./UsualSetting";

/** What a new local terminal runs. */
export function DefaultShellField({ value, onChange }: { value: string | undefined; onChange: (shell: string | undefined) => void }) {
  const shells = useInstalledShells();
  const [distributions, setDistributions] = useState<string[]>([]);
  useEffect(() => {
    if (!navigator.platform.includes("Win")) return;
    let stopped = false;
    invoke<string[]>("terminal_list_wsl").then((found) => { if (!stopped) setDistributions(found); }).catch(() => undefined);
    return () => { stopped = true; };
  }, []);
  const choices: Array<[string, string]> = [
    ...shells.map(({ shell }): [string, string] => [shell, shellName(shell)]),
    ...distributions.map((name): [string, string] => [`wsl:${name}`, `WSL · ${name}`]),
  ];
  const known = !value || choices.some(([id]) => id === value);
  const path = shells.find(({ shell }) => shell === value)?.path;
  return <label>Shell of new terminals
    <select value={value ?? ""} onChange={(event) => onChange(event.target.value || undefined)}>
      <option value="">Shell of the system</option>
      {choices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      {!known && <option value={value}>{value.startsWith("wsl:") ? `WSL · ${value.slice(4)}` : shellName(value as LocalShellChoice)} (not found here)</option>}
    </select>
    <small>{path ?? (known ? "Also for saved local sessions." : "Until it is installed, the shell of the system runs.")}</small>
  <Usual of="terminal.defaultShell" value={""} /></label>;
}
