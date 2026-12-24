import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { FileEntry, SshTransferEvent } from "./remote-files";
import { remoteParentPath } from "./remote-path";
import { IS_TAURI } from "./runtime";
import { confirmAction } from "./text-prompt";
import { t } from "./i18n.ts";

type Facts = { size: number | null; modified: number | null } | null;

export type OwnEdit = {
  /** The private copy on this computer. */
  local: string;
  path: string;
  name: string;
  sessionId: string;
  state: "open" | "changed" | "uploading";
  /** Uploads every save without asking, as long as the server copy is the one we know. */
  always: boolean;
};

const FINISHED = ["completed", "failed", "cancelled"];
const sameFacts = (first: Facts, second: Facts) => first?.size === second?.size && first?.modified === second?.modified;

/** Runs a copy through the normal queue and waits for its end. */
export async function copyAndWait(command: "ssh_download" | "ssh_upload", terminalId: string, request: Record<string, unknown>): Promise<void> {
  const ended = new Map<string, SshTransferEvent>();
  let notify: () => void = () => {};
  const stop = await listen<SshTransferEvent>("sftp://transfer", ({ payload }) => {
    if (!FINISHED.includes(payload.state)) return;
    ended.set(payload.transferId, payload);
    notify();
  });
  try {
    const { transferId } = await invoke<{ transferId: string }>(command, { terminalId, request });
    while (!ended.has(transferId)) await new Promise<void>((resolve) => { notify = resolve; });
    const { state, error } = ended.get(transferId)!;
    if (state !== "completed") throw new Error(error ?? t("The copy was cancelled."));
  } finally {
    stop();
  }
}

/** Downloads into a new folder that only this user can read. */
export async function copyPrivately(terminalId: string, entries: FileEntry[]): Promise<{ folder: string; paths: string[] }> {
  const folder = await invoke<string>("private_folder_create");
  try {
    await copyAndWait("ssh_download", terminalId, { remotePath: remoteParentPath(entries[0].path), localPath: folder, sources: entries.map((entry) => entry.path), protocol: "sftp", recursive: true, conflict: "rename", keepAttributes: false });
    const { entries: arrived } = await invoke<{ entries: FileEntry[] }>("local_list_folder", { path: folder });
    if (arrived.length === 0) throw new Error(t("Nothing was copied."));
    return { folder, paths: arrived.map((entry) => entry.path) };
  } catch (error) {
    await invoke("private_folder_remove", { path: folder });
    throw error;
  }
}

/** Server files that are open in an editor of the user's choice. */
export function useOwnEditor({ editor, report, notify, confirmRisk }: { editor: string | null; /** A second question on servers that are marked for it. */ confirmRisk: (what: string, accept: string, sessionId: string) => Promise<boolean>; report: (error: string) => void; notify: (notice: string) => void }) {
  const [edits, setEdits] = useState<OwnEdit[]>([]);
  const editsRef = useRef(edits);
  useEffect(() => { editsRef.current = edits; }, [edits]);
  const known = useRef(new Map<string, Facts>());
  const change = useCallback((local: string, next: Partial<OwnEdit>) => setEdits((current) => current.map((edit) => edit.local === local ? { ...edit, ...next } : edit)), []);

  const open = useCallback(async (sessionId: string, entry: FileEntry) => {
    const already = editsRef.current.find((edit) => edit.sessionId === sessionId && edit.path === entry.path);
    try {
      if (already) return void await invoke("editor_open", { path: already.local, editor });
      // Read before the copy: a change in between is then noticed later, not missed.
      const facts = await invoke<Facts>("ssh_file_facts", { terminalId: sessionId, path: entry.path });
      const { folder, paths: [local] } = await copyPrivately(sessionId, [entry]);
      try {
        await invoke("editor_open", { path: local, editor });
      } catch (error) {
        await invoke("private_folder_remove", { path: folder });
        throw error;
      }
      known.current.set(local, facts);
      setEdits((current) => [...current, { local, path: entry.path, name: entry.name, sessionId, state: "open", always: false }]);
    } catch (error) {
      report(t("{name} could not be opened in your editor: {what}", { name: entry.name, what: error instanceof Error ? error.message : String(error) }));
    }
  }, [editor, report]);

  const upload = useCallback(async (local: string) => {
    const edit = editsRef.current.find((item) => item.local === local);
    if (!edit || edit.state === "uploading") return;
    change(local, { state: "uploading" });
    try {
      const facts = await invoke<Facts>("ssh_file_facts", { terminalId: edit.sessionId, path: edit.path });
      if (!sameFacts(facts, known.current.get(local) ?? null)) {
        const question = facts ? t("Someone changed it since you opened it. Replacing it loses that change.") : t("It was deleted or moved since you opened it.");
        if (!await confirmAction(`${edit.path}\n\n${question}`, facts ? t("The file on the server changed") : t("The file on the server is gone"), facts ? t("Replace it") : t("Create it again"))) return change(local, { state: "changed", always: false });
      }
      if (!await confirmRisk(t("{path} is replaced on the server.", { path: edit.path }), t("Upload"), edit.sessionId)) return change(local, { state: "changed", always: false });
      const hash = await invoke<string>("editor_state", { path: local });
      await copyAndWait("ssh_upload", edit.sessionId, { remotePath: edit.path, localPath: local, protocol: "sftp", recursive: false, conflict: "overwrite", keepAttributes: false });
      known.current.set(local, await invoke<Facts>("ssh_file_facts", { terminalId: edit.sessionId, path: edit.path }));
      await invoke("editor_synced", { path: local, hash });
      change(local, { state: await invoke<string>("editor_state", { path: local }) === hash ? "open" : "changed" });
      notify(t("Uploaded {name}.", { name: edit.name }));
    } catch (error) {
      change(local, { state: "changed", always: false });
      report(t("{name} was not uploaded: {what} Your copy is {local}", { name: edit.name, what: error instanceof Error ? error.message : String(error), local }));
    }
  }, [change, confirmRisk, notify, report]);

  useEffect(() => {
    if (!IS_TAURI) return;
    const listening = listen<{ path: string }>("editor://saved", async ({ payload: { path: local } }) => {
      const edit = editsRef.current.find((item) => item.local === local);
      if (!edit) return;
      if (edit.state !== "uploading") change(local, { state: "changed" });
      if (edit.always || await confirmAction(t("You saved it in your editor. The copy on the server is replaced.\n\n{path}", { path: edit.path }), t("Upload {name}?", { name: edit.name }), t("Upload"))) await upload(local);
    });
    void invoke<string[]>("editor_left_behind").then(async (paths) => {
      if (paths.length > 0 && await confirmAction(t("These files were saved in your editor but never uploaded. MobaRust keeps them until you delete them.\n\n{paths}", { paths: paths.slice(0, 8).join("\n") }), t("Changes from last time"), t("Show folder"))) await invoke("editor_show_left_behind");
    }).catch(() => {});
    return () => { void listening.then((stop) => stop(), () => {}); };
  }, [change, upload]);

  const finish = useCallback(async (local: string) => {
    const edit = editsRef.current.find((item) => item.local === local);
    if (!edit) return;
    if (edit.state === "changed" && !await confirmAction(t("The changes in your copy were not uploaded and are deleted with it."), t("Discard your changes to {name}?", { name: edit.name }), t("Discard"))) return;
    await invoke("private_folder_remove", { path: local });
    known.current.delete(local);
    setEdits((current) => current.filter((item) => item.local !== local));
  }, []);

  return { edits, open, upload, finish, setAlways: useCallback((local: string, always: boolean) => change(local, { always }), [change]) };
}
