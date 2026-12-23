import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { IS_TAURI } from "./runtime";
import { localShellLabel, type LocalShellChoice } from "./workspace-terminal";

export type InstalledShell = { shell: LocalShellChoice; path: string };

/** The shells that MobaRust found on this computer. It looks for files and runs none of them. */
export function useInstalledShells(): InstalledShell[] {
  const [shells, setShells] = useState<InstalledShell[]>([]);
  useEffect(() => {
    if (!IS_TAURI) return;
    let stopped = false;
    invoke<InstalledShell[]>("terminal_list_shells").then((found) => { if (!stopped) setShells(found); }).catch(() => undefined);
    return () => { stopped = true; };
  }, []);
  return shells;
}

export const shellName = (shell: LocalShellChoice) => localShellLabel({ type: "default", shell }) ?? shell;
