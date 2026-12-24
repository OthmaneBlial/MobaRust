import { useEffect, useRef, useState } from "react";
import type { Terminal } from "@xterm/xterm";
import { ArrowDownToLine, ArrowUpFromLine, Search, X } from "lucide-react";
import { MAX_MATCHES, NO_MATCH, terminalSearch, type SearchQuery } from "./terminal-search";
import { t } from "./i18n.ts";

const focusAll = (input: HTMLInputElement | null) => { input?.focus(); input?.select(); };

/** Finds text in the terminal on screen. */
export function TerminalSearchBar({ getTerminal, terminalKey = "", query, onQuery, onClose }: {
  getTerminal: () => Terminal | undefined;
  /** Changes when `getTerminal` may return another terminal. */
  terminalKey?: string;
  query: SearchQuery;
  onQuery: (query: SearchQuery) => void;
  onClose: () => void;
}) {
  const [{ index, count, problem }, setResult] = useState(NO_MATCH);
  const searchRef = useRef<ReturnType<typeof terminalSearch>>(undefined);
  useEffect(() => {
    const search = terminalSearch(getTerminal());
    if (search !== searchRef.current) searchRef.current?.stop();
    searchRef.current = search;
    search?.find(query, setResult);
  }, [getTerminal, query, terminalKey]);
  useEffect(() => () => searchRef.current?.stop(), []);

  const move = (step: 1 | -1) => void searchRef.current?.move(step);
  return <div className="terminal-search-bar" role="search">
    <Search size={14} />
    <input
      ref={focusAll}
      value={query.text}
      onChange={(event) => onQuery({ ...query, text: event.target.value })}
      onKeyDown={(event) => {
        if (event.key !== "Escape" && event.key !== "Enter") return;
        event.preventDefault();
        if (event.key === "Escape") onClose();
        else move(event.shiftKey ? -1 : 1);
      }}
      placeholder={t("Find in terminal")}
      aria-label={t("Find in terminal")}
      aria-invalid={!!problem}
      spellCheck={false}
    />
    <span role="status" className={problem ? "terminal-search-problem" : undefined} title={problem}>
      {problem ?? (count ? `${index + 1}/${count}${count === MAX_MATCHES ? "+" : ""}` : query.text ? t("No match") : t("Search"))}
    </span>
    <label title={t("Match case")}><input type="checkbox" aria-label={t("Match case")} checked={query.caseSensitive} onChange={(event) => onQuery({ ...query, caseSensitive: event.target.checked })} /> {"Aa"}</label>
    <label title={t("Regular expression")}><input type="checkbox" aria-label={t("Regular expression")} checked={query.regex} onChange={(event) => onQuery({ ...query, regex: event.target.checked })} /> .*</label>
    <button type="button" aria-label={t("Previous terminal match")} title={t("Previous match")} onClick={() => move(-1)} disabled={!count}><ArrowUpFromLine size={13} /></button>
    <button type="button" aria-label={t("Next terminal match")} title={t("Next match")} onClick={() => move(1)} disabled={!count}><ArrowDownToLine size={13} /></button>
    <button type="button" aria-label={t("Close terminal search")} title={t("Close search")} onClick={onClose}><X size={14} /></button>
  </div>;
}
