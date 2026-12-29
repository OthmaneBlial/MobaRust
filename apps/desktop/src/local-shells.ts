import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { IS_TAURI } from "./runtime.ts";
import { localShellLabel, type LocalShellChoice } from "./workspace-terminal.ts";

/** Only the Unix commands are offered without a path, until they are on this computer. */
export type OfferedShell = { shell: LocalShellChoice; path: string | null; /** The bytes to download for them, or for a newer version of them. */ download?: number; /** They left files here, even if their program is gone. */ removable: boolean };
type LocalShells = { shells: readonly OfferedShell[]; /** What happens to the Unix commands right now. */ unixCommands: "downloading" | "removing" | null };

// One list for every menu, so that all of them know when the Unix commands came or went.
let current: LocalShells = { shells: [], unixCommands: null };
const listeners = new Set<() => void>();
const change = (part: Partial<LocalShells>) => { current = { ...current, ...part }; listeners.forEach((listener) => listener()); };

async function changeUnixCommands(unixCommands: "downloading" | "removing", command: "unix_commands_install" | "unix_commands_remove") {
  change({ unixCommands });
  try {
    await invoke(command);
  } finally {
    await localShells.look().catch(() => undefined);
    change({ unixCommands: null });
  }
}

// A second click waits for the same download.
let getting: Promise<void> | null = null;

export const localShells = {
  all: () => current,
  subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  /** MobaRust looks for files and runs none of them. */
  async look() { if (IS_TAURI) change({ shells: await invoke<OfferedShell[]>("terminal_list_shells") }); },
  /** Also brings the newest ones in place of older ones. */
  getUnixCommands: () => getting ??= changeUnixCommands("downloading", "unix_commands_install").finally(() => { getting = null; }),
  removeUnixCommands: () => changeUnixCommands("removing", "unix_commands_remove"),
};

/** The shells of this computer, and the Unix commands when MobaRust can get them. */
export function useLocalShells(): LocalShells {
  useEffect(() => { void localShells.look().catch(() => undefined); }, []);
  return useSyncExternalStore(localShells.subscribe, localShells.all);
}

export const shellName = (shell: LocalShellChoice) => localShellLabel({ type: "default", shell }) ?? shell;
