import type { ReactNode } from "react";
import { SESSION_ICONS } from "./session-icons";
import { t } from "./i18n.ts";

// Drawn for MobaRust on a grid of 16 by 16, with lines of 1.4.
const SHAPES: Record<string, ReactNode> = {
  server: <><rect x="2.5" y="2.5" width="11" height="4.6" rx="1" /><rect x="2.5" y="8.9" width="11" height="4.6" rx="1" /><path d="M5 4.8h.01M5 11.2h.01M8.5 4.8h2.7M8.5 11.2h2.7" /></>,
  router: <><rect x="1.8" y="8.6" width="12.4" height="4.6" rx="1.2" /><path d="M4.5 10.9h.01M7 10.9h.01M11 8.6V5.8M8.9 4.4a3 3 0 0 1 4.2 0M7.3 2.7a5.3 5.3 0 0 1 7.4 0" /></>,
  switch: <><rect x="1.8" y="4.8" width="12.4" height="6.4" rx="1.1" /><path d="M4.2 7v2M6.7 7v2M9.3 7v2M11.8 7v2" /></>,
  firewall: <><rect x="2" y="2.8" width="12" height="10.4" rx=".8" /><path d="M2 6.3h12M2 9.7h12M8 2.8v3.5M5 6.3v3.4M11 6.3v3.4M8 9.7v3.5" /></>,
  database: <><ellipse cx="8" cy="3.8" rx="5" ry="1.9" /><path d="M3 3.8v8.4c0 1 2.2 1.9 5 1.9s5-.9 5-1.9V3.8M3 8c0 1 2.2 1.9 5 1.9S13 9 13 8" /></>,
  storage: <><rect x="2" y="3" width="12" height="10" rx="1.2" /><circle cx="6.8" cy="8" r="2.8" /><path d="M6.8 8h.01M11.8 5.4v5.2" /></>,
  cloud: <path d="M4.6 12.4a2.9 2.9 0 0 1-.3-5.8 3.9 3.9 0 0 1 7.5-.6 3.2 3.2 0 0 1-.2 6.4z" />,
  container: <><path d="M8 1.9l5.6 3v6.2L8 14.1l-5.6-3V4.9z" /><path d="M2.4 4.9L8 8l5.6-3.1M8 8v6.1" /></>,
  desktop: <><rect x="1.8" y="2.8" width="12.4" height="8" rx="1" /><path d="M5.4 13.4h5.2M8 10.8v2.6" /></>,
  laptop: <><rect x="3.2" y="3.4" width="9.6" height="6.6" rx=".9" /><path d="M1.6 12.6h12.8l-1.2-2.6H2.8z" /></>,
  web: <><circle cx="8" cy="8" r="5.9" /><path d="M2.1 8h11.8M8 2.1c2 1.7 2.7 3.7 2.7 5.9S10 12.2 8 13.9C6 12.2 5.3 10.2 5.3 8S6 3.8 8 2.1z" /></>,
  wireless: <><path d="M8 8.6v5M5.7 13.6h4.6M5.6 6.9a3.4 3.4 0 0 1 4.8 0M3.5 4.8a6.4 6.4 0 0 1 9 0" /></>,
  camera: <><path d="M2.3 5.2l8.8-2.4 1 3.7-8.8 2.4z" /><path d="M6.2 8.2l1.1 3.4H3.2M12.1 5l2.3-.6" /></>,
  phone: <><rect x="4.6" y="1.8" width="6.8" height="12.4" rx="1.3" /><path d="M7.2 12.1h1.6" /></>,
  printer: <><path d="M4.5 6V2.3h7V6M4.5 11.3H2.3V6h11.4v5.3h-2.2" /><rect x="4.5" y="9.4" width="7" height="4.3" /></>,
  lock: <><rect x="3" y="7" width="10" height="6.6" rx="1.1" /><path d="M5.2 7V5.1a2.8 2.8 0 0 1 5.6 0V7M8 9.7v1.4" /></>,
  code: <path d="M5.3 4.6L2 8l3.3 3.4M10.7 4.6L14 8l-3.3 3.4M9.1 3.3L6.9 12.7" />,
  terminal: <><rect x="1.8" y="2.8" width="12.4" height="10.4" rx="1.2" /><path d="M4.4 6l2.1 2-2.1 2M8.3 10.3h3" /></>,
};

/** The picture of a session or folder. An unknown name shows a server. */
export function SessionIcon({ name, size = 14 }: { name: string; size?: number }) {
  return <svg className="drawn-icon" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{SHAPES[name] ?? SHAPES.server}</svg>;
}

export function IconField({ value, inherit, onChange }: { value: string | undefined; inherit: string; onChange: (icon: string | undefined) => void }) {
  return <fieldset className="icon-field quick-connect-wide">
    <legend>{t("Icon")}</legend>
    <label title={inherit}><input type="radio" name="session-icon" checked={!value} onChange={() => onChange(undefined)} /><span>{inherit}</span></label>
    {Object.entries(SESSION_ICONS).map(([id, label]) => <label key={id} title={label}>
      <input type="radio" name="session-icon" checked={value === id} onChange={() => onChange(id)} />
      <span><SessionIcon name={id} size={18} /><span className="visually-hidden">{label}</span></span>
    </label>)}
  </fieldset>;
}
