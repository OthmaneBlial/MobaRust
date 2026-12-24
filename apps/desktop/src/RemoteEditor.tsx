import { useLayoutEffect, useRef, useState, type UIEvent as ReactUIEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { CheckCircle2, CircleX, ShieldCheck, X } from "lucide-react";
import { formatBytes } from "./format";
import { Modal } from "./Modal";
import { applyRemoteEditorInput, countTextMatches, highlightRemoteCode, remoteEditorLanguage, remoteEditorSaveNotice, replaceTextMatches } from "./remote-editor";
import type { RemoteTextDocument } from "./remote-files";
import { chooseOverwrite, confirmAction, promptText } from "./text-prompt";
import { t, tn } from "./i18n.ts";

export function RemoteEditorModal({ document, quitBlocked, onClose, onReload, onSave, onSaveAs }: { document: RemoteTextDocument; quitBlocked: boolean; onClose: () => Promise<void>; onReload: (dirty: boolean) => Promise<RemoteTextDocument | null>; onSave: (content: string, encoding: RemoteTextDocument["encoding"]) => Promise<void>; onSaveAs: (path: string, content: string, encoding: RemoteTextDocument["encoding"], overwrite: boolean) => Promise<void> }) {
  const highlightRef = useRef<HTMLPreElement>(null);
  const editorInputRef = useRef<HTMLTextAreaElement>(null);
  const [content, setContent] = useState(document.content);
  const [encoding, setEncoding] = useState<RemoteTextDocument["encoding"]>(document.encoding);
  const [searchQuery, setSearchQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localDraftSaved, setLocalDraftSaved] = useState(false);
  const dirty = content !== document.content || encoding !== document.encoding;
  const editorText = content.replace(/\r\n?/g, "\n");
  const lineCount = editorText.split("\n").length;
  const matchCount = countTextMatches(content, searchQuery, matchCase);
  const language = remoteEditorLanguage(document.path);

  useLayoutEffect(() => {
    const input = editorInputRef.current;
    if (!busy && input?.closest("dialog[open]") && globalThis.document.activeElement === globalThis.document.body) {
      input.focus({ preventScroll: true });
    }
  }, [busy]);

  const close = async () => {
    if (busy) return;
    if (dirty && !await confirmAction(t("Discard unsaved remote changes?"))) return;
    setBusy(true);
    try {
      await onClose();
    } catch (closeError) {
      setError(String(closeError));
    } finally {
      setBusy(false);
    }
  };

  const reload = async () => {
    setBusy(true);
    try {
      const reloaded = await onReload(dirty);
      if (!reloaded) return;
      // The same server revision keeps this component mounted: reset it too.
      setContent(reloaded.content);
      setEncoding(reloaded.encoding);
      setError(null);
      setLocalDraftSaved(false);
    } catch (reloadError) {
      setError(String(reloadError));
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!dirty) return;
    setBusy(true);
    setError(null);
    try {
      await onSave(content, encoding);
    } catch (saveError) {
      setError(String(saveError));
    } finally {
      setBusy(false);
    }
  };

  const replaceAll = () => {
    if (!searchQuery) return;
    setContent((current) => replaceTextMatches(current, searchQuery, replacement, matchCase));
    setLocalDraftSaved(false);
  };

  const saveAs = async () => {
    const target = await promptText(t("Remote target path"), document.path);
    if (!target?.trim() || target === document.path) return;
    const overwrite = await chooseOverwrite(t("Choose how an existing remote target should be handled. Replace promotes a complete file with a recovery copy; Create only refuses an existing target."));
    if (overwrite === null) return;
    setBusy(true);
    setError(null);
    try {
      await onSaveAs(target, content, encoding, overwrite);
    } catch (saveError) {
      setError(String(saveError));
    } finally {
      setBusy(false);
    }
  };

  const saveDraftLocally = async () => {
    setBusy(true);
    setError(null);
    setLocalDraftSaved(false);
    try {
      setLocalDraftSaved(await invoke<boolean>("local_export_text", {
        suggestedName: t("{path}.draft.txt", { path: document.path }),
        text: content,
      }));
    } catch (saveError) {
      setError(String(saveError));
    } finally {
      setBusy(false);
    }
  };

  const syncHighlightScroll = (event: ReactUIEvent<HTMLTextAreaElement>) => {
    if (!highlightRef.current) return;
    highlightRef.current.scrollTop = event.currentTarget.scrollTop;
    highlightRef.current.scrollLeft = event.currentTarget.scrollLeft;
  };

  return <Modal label={t("Edit {path}", { path: document.path })} onClose={close}><section className="remote-editor-modal">
    <div className="session-editor-heading"><div><h2>{document.path.split("/").pop()}</h2><p title={document.revision}>{document.path} · {formatBytes(document.size)}</p></div><button type="button" className="icon-button" aria-label={t("Close remote editor")} onClick={close} disabled={busy}><X size={17} /></button></div>
    <div className="remote-editor-toolbar"><div className="remote-editor-search"><input value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder={t("Find")} aria-label={t("Find in remote file")} /><input value={replacement} onChange={(event) => setReplacement(event.target.value)} placeholder={t("Replace with")} aria-label={t("Replacement text")} /><label className="remote-editor-case"><input type="checkbox" aria-label={t("Match case")} checked={matchCase} onChange={(event) => setMatchCase(event.target.checked)} /> {"Aa"}</label><button type="button" className="outline-button" onClick={replaceAll} disabled={!searchQuery || matchCount === 0 || busy}>{t("Replace all")}</button>{searchQuery && <span>{tn(matchCount, "{matchCount} match", "{matchCount} matches", { matchCount: matchCount.toLocaleString() })}</span>}</div><div className="remote-editor-meta"><label>{t("Save encoding")}<select value={encoding} onChange={(event) => setEncoding(event.target.value as RemoteTextDocument["encoding"])} aria-label={t("Remote file save encoding")} disabled={busy}><option value="utf-8">UTF-8</option><option value="windows-1252">{"Windows-1252"}</option></select></label><span>{t("{lineCount} lines", { lineCount: lineCount.toLocaleString() })}</span><span className={dirty ? "remote-editor-dirty" : ""}>{dirty ? t("Unsaved changes") : t("No local changes")}</span></div></div>
    {error && <div className="connect-error remote-editor-error" role="alert"><CircleX size={14} /><span>{error.includes("changed since") ? t("The remote file changed after it was opened. Reload it before saving to avoid overwriting someone else’s work.") : error.includes("target already exists") ? t("That remote target already exists. Choose Replace when using Save as if overwriting is intentional.") : error}</span></div>}
    {quitBlocked && <div className="remote-editor-save-warning" role="status"><ShieldCheck size={14} /><span>{t("Close this file before quitting. Save any edits you want to keep.")}</span></div>}
    {document.backupCleanupFailed && <div className="remote-editor-save-warning" role="status"><ShieldCheck size={14} /><span>{remoteEditorSaveNotice(document.path, true)}</span></div>}
    {localDraftSaved && <div className="workspace-notice remote-editor-draft-saved" role="status"><CheckCircle2 size={14} /><span>{t("UTF-8 draft saved on this computer.")}</span></div>}
    <div className="remote-editor-code-shell">
      <pre ref={highlightRef} className="remote-editor-highlight" aria-hidden="true" dangerouslySetInnerHTML={{ __html: highlightRemoteCode(editorText, language) }} />
      <textarea ref={editorInputRef} className="remote-editor-textarea" value={editorText} onChange={({ currentTarget: { value } }) => { setContent((current) => applyRemoteEditorInput(current, value, document.content)); setLocalDraftSaved(false); }} onScroll={syncHighlightScroll} spellCheck={false} autoCapitalize="off" autoCorrect="off" aria-label={t("Remote file contents")} disabled={busy} />
    </div>
    <div className="session-editor-footer"><span className="remote-editor-safety"><ShieldCheck size={13} /> {t("Saving checks for changes made by others")}</span><div><button type="button" className="outline-button" onClick={close} disabled={busy}>{t("Close")}</button><button type="button" className="outline-button" onClick={() => void reload()} disabled={busy}>{t("Reload from server")}</button><button type="button" className="outline-button" onClick={() => void saveDraftLocally()} disabled={busy || !dirty}>{t("Save local draft…")}</button><button type="button" className="outline-button" onClick={() => void saveAs()} disabled={busy}>{busy ? t("Working…") : t("Save as")}</button><button type="button" className="primary-button" onClick={() => void save()} disabled={busy || !dirty}>{busy ? t("Saving…") : t("Save remote file")}</button></div></div>
  </section></Modal>;
}
