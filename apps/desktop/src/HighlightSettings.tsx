import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { ITheme } from "@xterm/xterm";
import { IS_TAURI } from "./runtime";
import { matchHighlights } from "./terminal-behavior";
import { highlightColor, type Highlighting, type HighlightSet, type HighlightSpan } from "./terminal-highlight";
import { Usual } from "./UsualSetting";
import { t } from "./i18n.ts";

const setLabels: Record<HighlightSet, string> = {
  off: t("Off"),
  generic: t("Generic"),
  linux: t("Linux system logs"),
  network: t("Network devices"),
  custom: t("Only my rules"),
};

const samples: Record<HighlightSet, string[]> = {
  off: [t("Turn on a set to color words in the output.")],
  generic: ["12:04:31 backup started on 192.0.2.10", "warning: 3 files skipped, retrying", "error: connection refused by [2001:db8::5]:22", "4 checks passed, 0 failed"],
  linux: ["Dec 23 10:15:02 web-01 sshd[812]: Accepted publickey for deploy", "Dec 23 10:15:09 web-01 sshd[815]: Failed password for root", "Dec 23 10:16:40 web-01 kernel: Out of memory: killed process 4242", "Dec 23 10:17:00 web-01 systemd[1]: Reached target Multi-User System."],
  network: ["Gi1/0/1 is up, line protocol is up (connected)", "Gi1/0/2 is administratively down, line protocol is down", "%LINK-3-UPDOWN: Interface Vlan10, changed state to down", "192.0.2.1  0050.56aa.bb01  Vlan10  Full-duplex, 0 input errors"],
  custom: [t("Your rules color text such as error, 192.0.2.10 or a ticket number.")],
};

type RuleProblem = { line: number; message: string };

export function HighlightSettingsFields({ value, theme, onChange }: { value: Highlighting; theme: ITheme; onChange: (value: Highlighting) => void }) {
  const [problems, setProblems] = useState<RuleProblem[]>([]);
  const [preview, setPreview] = useState<{ lines: string[]; spans: HighlightSpan[][] }>({ lines: [], spans: [] });
  const rulesRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!IS_TAURI) return;
    let current = true;
    const lines = samples[value.set];
    const timer = window.setTimeout(() => void Promise.all([
      invoke<RuleProblem[]>("highlight_check", { rules: value.rules }),
      matchHighlights(value, lines),
    ]).then(([nextProblems, spans]) => {
      if (!current) return;
      setProblems(nextProblems);
      setPreview({ lines, spans });
      rulesRef.current?.setCustomValidity(nextProblems.length ? t("Line {line}: {message}", { line: nextProblems[0].line, message: nextProblems[0].message }) : "");
    }).catch(() => undefined), 150);
    return () => { current = false; window.clearTimeout(timer); };
  }, [value]);

  return <div className="settings-section">
    <div className="settings-grid">
      <label className="settings-wide">{t("Color words in the output")}<select value={value.set} onChange={(event) => onChange({ ...value, set: event.target.value as HighlightSet })}>{Object.entries(setLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
        <small>{t("Colors text that a program printed without a color of its own. Copies and logs keep the plain text.")}</small><Usual of="highlight.set" /></label>
      <pre className="highlight-preview settings-wide" aria-label={t("Example")} style={{ background: theme.background, color: theme.foreground }}>{(preview.lines.length ? preview.lines : samples[value.set]).map((line, index) => <HighlightedLine key={`${index}-${line}`} text={line} spans={preview.spans[index] ?? []} theme={theme} />)}</pre>
      <label className="settings-wide">{t("Your rules")}<textarea ref={rulesRef} rows={5} maxLength={20000} spellCheck={false} value={value.rules} placeholder={"red \\bdenied\\b\n#ff8800 JIRA-\\d+"} aria-describedby="highlight-help" onChange={(event) => onChange({ ...value, rules: event.target.value })} />
        <small id="highlight-help">{t("One rule on each line: a color, a space and a regular expression. Colors are red, yellow, green, cyan, blue, magenta, gray or #rrggbb. Your rules win over the set above. Upper and lower case are the same unless a rule starts with (?-i).")}</small><Usual of="highlight.rules" /></label>
      {problems.length > 0 && <ul className="highlight-problems settings-wide" role="alert">{problems.slice(0, 5).map(({ line, message }) => <li key={line}>{t("Line {line}: {message}", { line, message })}</li>)}</ul>}
    </div>
  </div>;
}

function HighlightedLine({ text, spans, theme }: { text: string; spans: HighlightSpan[]; theme: ITheme }) {
  let at = 0;
  return <span>{spans.map(([start, end, color]) => {
    const before = text.slice(at, start);
    at = end;
    return <span key={start}>{before}<span style={{ color: highlightColor(color, theme) }}>{text.slice(start, end)}</span></span>;
  })}{text.slice(at)}{"\n"}</span>;
}

/** The set one saved session uses. */
export function SessionHighlightField({ value, onChange }: { value: HighlightSet | null | undefined; onChange: (value: HighlightSet | undefined) => void }) {
  return <label>{t("Color words in the output")}<select value={value ?? ""} onChange={(event) => onChange((event.target.value || undefined) as HighlightSet | undefined)}><option value="">{t("As in Settings")}</option>{Object.entries(setLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>;
}
