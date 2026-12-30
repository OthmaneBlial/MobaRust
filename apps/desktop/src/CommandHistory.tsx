import { useEffect, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { Search, X } from "lucide-react";
import { commandHistory } from "./command-history";
import { Modal } from "./Modal";
import { t } from "./i18n.ts";

/** The commands typed in all tabs. Choosing one puts it at the prompt; the user runs it. */
export function CommandHistory({ onPaste, onClose }: { onPaste: (text: string) => void; onClose: () => void }) {
  const commands = useSyncExternalStore(commandHistory.subscribe, commandHistory.all);
  const [enabled, setEnabled] = useState(commandHistory.enabled);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = commands.filter(({ text, where }) => words.every((word) => `${text} ${where}`.toLowerCase().includes(word)));
  const current = Math.max(0, Math.min(active, shown.length - 1));

  useEffect(() => { document.getElementById(`past-command-${current}`)?.scrollIntoView({ block: "nearest" }); }, [current]);

  const choose = (index: number) => { if (shown[index]) { onClose(); onPaste(shown[index].text); } };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[event.key];
    if (step) setActive(Math.max(0, Math.min(current + step, shown.length - 1)));
    else if (event.key === "Enter") choose(current);
    else if (event.key === "Delete" && event.shiftKey && shown[current]) commandHistory.remove(shown[current].text);
    else return;
    event.preventDefault();
  };

  return <Modal label={t("Command history")} onClose={onClose}><section className="command-palette command-history">
    <div className="palette-search"><Search size={17} /><input data-initial-focus value={query} onChange={(event) => { setQuery(event.target.value); setActive(0); }} onKeyDown={onKeyDown} placeholder={t("Search commands you typed")} aria-label={t("Search commands you typed")} role="combobox" aria-expanded="true" aria-controls="past-commands" aria-activedescendant={shown.length ? `past-command-${current}` : undefined} spellCheck={false} /><kbd>ESC</kbd></div>
    <div className="command-history-list" id="past-commands" role="listbox" aria-label={t("Commands, newest first")}>
      {shown.map(({ text, where, at }, index) => <div key={text} id={`past-command-${index}`} role="option" aria-selected={index === current} className={`palette-item${index === current ? " active" : ""}`} onMouseDown={(event) => event.preventDefault()} onClick={() => setActive(index)} onDoubleClick={() => choose(index)}>
        <code title={text}>{text}</code>
        <span title={new Date(at).toLocaleString()}>{where}</span>
        <button type="button" className="icon-button" tabIndex={-1} aria-label={t("Forget {text}", { text })} title={t("Forget this command (Shift+Delete)")} onClick={(event) => { event.stopPropagation(); commandHistory.remove(text); }}><X size={13} /></button>
      </div>)}
    </div>
    {shown.length === 0 && <div className="palette-empty">{commands.length ? t("No command matches.") : enabled ? t("Commands you type in a terminal appear here. They are forgotten when you quit MobaRust.") : t("MobaRust does not remember commands.")}</div>}
    <div className="palette-footer command-history-footer">
      <span>{t("Put at the prompt")} <b>↵</b></span>
      <label><input type="checkbox" checked={enabled} onChange={(event) => { setEnabled(event.target.checked); commandHistory.enable(event.target.checked); }} /> {t("Remember commands")}</label>
      <button type="button" className="outline-button" disabled={commands.length === 0} onClick={() => commandHistory.clear()}>{t("Clear all")}</button>
    </div>
  </section></Modal>;
}
