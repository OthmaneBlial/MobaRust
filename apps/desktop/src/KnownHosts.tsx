import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RefreshCw, Trash2 } from "lucide-react";
import { groupKnownHosts, type KnownHostGroup, type KnownHostsPage } from "./ssh-keys";
import { confirmAction } from "./text-prompt";

const MARKERS: Record<string, string> = { revoked: "revoked", "cert-authority": "certificate authority" };

/** The servers whose keys OpenSSH and MobaRust trust, from the files that sessions check. */
export function KnownHosts({ say }: { say: (text: string, failed?: boolean) => void }) {
  const [files, setFiles] = useState<string[]>([]);
  const [file, setFile] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState<KnownHostsPage>();
  const [again, setAgain] = useState(0);
  const refresh = useCallback(() => setAgain((count) => count + 1), []);

  useEffect(() => {
    invoke<string[]>("known_hosts_files").then((found) => { setFiles(found); setFile((current) => current || found[0]); }, (reason) => say(String(reason), true));
  }, [say]);
  useEffect(() => {
    if (!file) return;
    let stopped = false;
    const timer = window.setTimeout(() => {
      invoke<KnownHostsPage>("known_hosts_list", { path: file, search }).then((found) => { if (!stopped) setPage(found); }, (reason) => { if (!stopped) { setPage(undefined); say(String(reason), true); } });
    }, 150);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [file, search, again, say]);

  const remove = async (what: string, lines: number[]) => {
    if (!page || !await confirmAction(`Remove ${what} from ${file}? The next connection asks you to check the key of this server again.`, "Remove known host", "Remove")) return;
    try {
      await invoke("known_hosts_remove", { path: file, revision: page.revision, lines });
      say(`Removed ${what} from the file.`);
    } catch (reason) { say(String(reason), true); }
    refresh();
  };
  const groups = groupKnownHosts(page?.hosts ?? []);
  const nameOf = ({ names }: KnownHostGroup) => names.join(", ") || (search.trim() ? search.trim() : "Hidden name");

  return <section className="key-page">
    <div className="known-hosts-tools">
      {files.length > 1 && <label>File<select value={file} onChange={(event) => setFile(event.target.value)}>{files.map((path) => <option key={path}>{path}</option>)}</select></label>}
      <label>Find a server<input type="search" autoCapitalize="off" spellCheck={false} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="web.example.com or 10.0.0.5:2222" /></label>
    </div>
    <div className="key-page-heading">
      <p role="status">{!page ? "" : page.total === 0 ? `No servers in ${file}` : page.found === 0 ? "Nothing found. A hidden name is only found by its full, exact name." : search.trim() ? `${page.found} of ${page.total} entries` : `${page.total} ${page.total === 1 ? "entry" : "entries"} in ${file}`}{page && page.found > page.hosts.length ? `, the first ${page.hosts.length} are shown. Type a name to find the others.` : ""}</p>
      <button type="button" className="outline-button" onClick={refresh}><RefreshCw size={13} /> Refresh</button>
    </div>
    <ul>{groups.map((group) => <li key={group.entries[0].line} className="known-host">
      <div>
        <strong>{nameOf(group)}</strong>{group.marker && <span className={group.marker === "revoked" ? "key-problem" : undefined}> {MARKERS[group.marker] ?? group.marker}</span>}
        {group.entries.map(({ line, algorithm, sha256 }) => <small key={line}>{algorithm.replace(/^ssh-|^ecdsa-sha2-/, "")} <code>{sha256.replace("SHA256:", "")}</code></small>)}
      </div>
      <button type="button" className="icon-button" aria-label={`Remove ${nameOf(group)}`} title="Remove" onClick={() => void remove(group.names.length || search.trim() ? nameOf(group) : "this hidden server", group.entries.map(({ line }) => line))}><Trash2 size={14} /></button>
    </li>)}</ul>
  </section>;
}
