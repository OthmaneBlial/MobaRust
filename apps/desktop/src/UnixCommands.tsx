import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Download, LoaderCircle } from "lucide-react";
import { formatBytes } from "./format";
import { localShells, useLocalShells } from "./local-shells";
import { confirmAction } from "./text-prompt";
import { t } from "./i18n.ts";

/** Its download and its source code. */
const PAGE = "https://frippery.org/busybox/";
const RUNNING = { downloading: t("Downloading the Unix commands…"), removing: t("Removing the Unix commands…") };

/** Stays until the end, because a terminal may wait for it or the settings may be closed. */
export function UnixCommandsNotice() {
  const { unixCommands } = useLocalShells();
  return unixCommands && <div className="workspace-notice" role="status">
    <LoaderCircle className="spin" size={14} />
    <div><span>{RUNNING[unixCommands]}</span></div>
  </div>;
}

/** `onError` tells it outside too, for somebody who closed the settings before the end. */
export function UnixCommandsFields({ onError }: { onError: (message: string | null) => void }) {
  const { shells, unixCommands } = useLocalShells();
  const [error, setError] = useState<string | null>(null);
  const offered = shells.find(({ shell }) => shell === "unix-commands");
  if (!offered) return null;
  const { path, download, removable } = offered;
  const say = (message: string | null) => { setError(message); onError(message); };
  const run = (step: () => Promise<void>) => {
    say(null);
    step().catch((reason) => say(String(reason)));
  };
  const remove = async () => {
    if (await confirmAction(t("The command history of their terminal goes with them."), t("Remove the Unix commands?"), t("Remove"))) run(localShells.removeUnixCommands);
  };
  return <div className="settings-section">
    <span className="settings-section-label">{t("Unix commands")}</span>
    <div className="update-look">
      {download !== undefined && <button type="button" className="outline-button" disabled={unixCommands !== null} onClick={() => run(localShells.getUnixCommands)}><Download size={14} /> {path === null ? t("Download the Unix commands") : t("Update the Unix commands")} <span>{formatBytes(download)}</span></button>}
      {removable && <button type="button" className="outline-button danger-button" disabled={unixCommands !== null} onClick={() => void remove()}>{t("Remove the Unix commands")}</button>}
      <button type="button" className="outline-button" onClick={() => void invoke("open_link", { url: PAGE })}>{t("About BusyBox")}</button>
      <span role="status">{unixCommands && RUNNING[unixCommands]}</span>
    </div>
    {error && <small className="settings-section-note connect-error-inline" role="alert">{error}</small>}
    <small className="settings-section-note">{t("A Unix shell with ls, grep, sed, awk, less and about 170 more commands. Terminals with cmd and PowerShell find most of them too, but PowerShell keeps its own ls, cat and a few more. Windows itself is not changed.")}</small>
    <small className="settings-section-note">{t("This is BusyBox for Windows, a separate free program (GPL 2.0). MobaRust gets it from frippery.org, the site of its author, and checks it. For Bash or rsync, install WSL or MSYS2.")}</small>
  </div>;
}
