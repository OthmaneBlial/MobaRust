import { useState } from "react";
import { t } from "./i18n.ts";

const TYPES = ["xterm-256color", "xterm", "vt220", "vt100"];

/** The name that programs look up to learn which colors and keys work. No name stands for the first type. */
export function TerminalTypeField({ value, className, onChange }: { value: string; className?: string; onChange: (type: string) => void }) {
  const [custom, setCustom] = useState(false);
  const other = custom || (value !== "" && !TYPES.includes(value));
  const choose = (type: string) => {
    setCustom(type === "custom");
    if (type !== "custom") onChange(type === TYPES[0] ? "" : type);
  };
  return <>
    <label className={className}>
      {t("Terminal type")}
      <select value={other ? "custom" : value || TYPES[0]} onChange={(event) => choose(event.target.value)}>
        {TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
        <option value="custom">{t("Custom…")}</option>
      </select>
      <small>{t("Older systems may only know vt100 or vt220.")}</small>
    </label>
    {other && <label className={className}>
      {t("Custom terminal type")}
      <input spellCheck={false} maxLength={64} value={value} onChange={(event) => onChange(event.target.value.trim())} placeholder={TYPES[0]} />
    </label>}
  </>;
}
