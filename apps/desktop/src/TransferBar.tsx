import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { IS_TAURI } from "./runtime";
import { describeTransfer, folderName, transferBarId, type TerminalTransfer } from "./terminal-transfer";
import { readUiPref, writeUiPref } from "./workspace-layout";
import { t } from "./i18n.ts";

const FOLDER_PREF = "transferFolder";
const LAMP = { asked: "starting", running: "starting", completed: "connected", cancelled: "closed", failed: "error" };

/** Files that `sz` or `rz` moves through a terminal. Nothing starts without an answer here. */
export function TransferBar({ terminalId, onDone }: {
  terminalId: string;
  /** The answer is given: typing goes on in the terminal. */
  onDone: () => void;
}) {
  const [transfer, setTransfer] = useState<TerminalTransfer | null>(null);
  const [folder, setFolder] = useState(() => readUiPref(FOLDER_PREF));
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    if (!IS_TAURI) return;
    let stopped = false;
    let heard = false;
    const listening = listen<{ terminalId: string; transfer: TerminalTransfer | null }>("terminal://transfer", ({ payload }) => {
      if (stopped || payload.terminalId !== terminalId) return;
      heard = true;
      setTransfer(payload.transfer);
      if (payload.transfer?.stage !== "asked") setProblem(null);
      // Another terminal may have used another folder since.
      else setFolder(readUiPref(FOLDER_PREF));
    });
    // The server may have asked before this window listened.
    void listening.then(() => invoke<TerminalTransfer | null>("terminal_transfer", { terminalId })).then((known) => {
      if (!stopped && !heard) setTransfer(known);
    }).catch(() => undefined);
    return () => {
      stopped = true;
      void listening.then((stop) => stop());
    };
  }, [terminalId]);

  if (!transfer) return null;

  const answer = async (action: () => Promise<unknown>) => {
    setProblem(null);
    try {
      await action();
      onDone();
    } catch (error) {
      setProblem(String(error));
    }
  };
  const receive = (target: string | null) => invoke("terminal_transfer_receive", { terminalId, folder: target });
  const receiveElsewhere = async () => {
    const chosen = await invoke<string | null>("local_pick_folder", { title: t("Save the files in") });
    if (!chosen) return;
    await receive(chosen);
    writeUiPref(FOLDER_PREF, chosen);
    setFolder(chosen);
  };
  const send = async () => {
    const paths = await invoke<string[]>("local_pick_upload_paths", { kind: "files" });
    if (paths.length > 0) await invoke("terminal_transfer_send", { terminalId, paths });
  };
  const end = () => answer(async () => {
    await invoke("terminal_transfer_cancel", { terminalId });
    // A session that has ended does not report this any more.
    if (transfer.stage !== "running") setTransfer(null);
  });

  const { stage, direction } = transfer;
  const { message, detail } = describeTransfer(transfer);
  const percent = transfer.size ? Math.min(100, Math.floor(transfer.bytes / transfer.size * 100)) : null;
  return <section id={transferBarId(terminalId)} className="terminal-transfer" aria-label={t("File transfer")} onKeyDown={(event) => {
    if (event.key === "Escape") onDone();
  }}>
    <span className={`terminal-tab-dot terminal-tab-dot-${LAMP[stage]}`} aria-hidden="true" />
    <div>
      <strong role="status">{message}</strong>
      {detail && <span>{detail}</span>}
      {problem && <span role="alert">{problem}</span>}
    </div>
    <div>
      {stage === "asked" && direction === "receive" && <>
        <button type="button" className="primary-button" title={folder ?? undefined} onClick={() => void answer(() => receive(folder))}>{t("Save in {folder}", { folder: folderName(folder) })}</button>
        <button type="button" className="outline-button" onClick={() => void answer(receiveElsewhere)}>{t("Other folder…")}</button>
      </>}
      {stage === "asked" && direction === "send" && <button type="button" className="primary-button" onClick={() => void answer(send)}>{t("Choose files…")}</button>}
      {stage !== "asked" && stage !== "running" && direction === "receive" && transfer.done > 0 && <button type="button" className="outline-button" title={transfer.folder ?? undefined} onClick={() => void answer(() => invoke("terminal_transfer_open_folder", { terminalId }))}>{t("Show in folder")}</button>}
      <button type="button" className="outline-button" title={stage === "asked" || stage === "running" ? t("Ctrl+C in the terminal does the same") : undefined} onClick={() => void end()}>{stage === "asked" ? t("Refuse") : stage === "running" ? t("Cancel") : t("Close")}</button>
    </div>
    {stage === "running" && <div className="transfer-progress" role="progressbar" aria-label={t("Transfer progress")} aria-valuenow={percent ?? undefined}><span style={{ width: `${percent ?? 8}%` }} /></div>}
  </section>;
}
