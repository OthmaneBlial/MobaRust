import type { Terminal } from "@xterm/xterm";
import { useEffect, useState } from "react";
import { readUiPref, writeUiPref } from "./workspace-layout";

export type FilesPanel = "always" | "never";

/**
 * Whether the files stand beside a terminal. A session or the settings can
 * decide it; otherwise the last choice counts. A change that the user did not
 * make in this tab waits while a full-screen program runs, so that its terminal
 * is never resized under it.
 */
export function useFilesDock(tabId: string, choice: FilesPanel | undefined, terminalOf: () => Terminal | undefined): [boolean, () => void] {
  const [remembered, setRemembered] = useState(() => readUiPref("sftpDockOpen") !== "0");
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const wanted = toggled[tabId] ?? (choice ? choice === "always" : remembered);
  const open = shown[tabId] ?? wanted;

  useEffect(() => {
    if (shown[tabId] === wanted) return;
    const settle = () => setShown((current) => ({ ...current, [tabId]: wanted }));
    const terminal = shown[tabId] === undefined ? undefined : terminalOf();
    if (terminal?.buffer.active.type !== "alternate") return settle();
    const change = terminal.buffer.onBufferChange((buffer) => { if (buffer.type === "normal") settle(); });
    return () => change.dispose();
  }, [shown, tabId, terminalOf, wanted]);

  return [open, () => {
    if (choice) setToggled((current) => ({ ...current, [tabId]: !open }));
    else {
      setRemembered(!open);
      writeUiPref("sftpDockOpen", open ? "0" : "1");
    }
    setShown((current) => ({ ...current, [tabId]: !open }));
  }];
}
