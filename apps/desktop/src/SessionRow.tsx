import type { CSSProperties } from "react";
import { Pencil, Star, Trash2 } from "lucide-react";
import { EnvironmentLabel } from "./EnvironmentField";
import type { Environment } from "./marks";
import { SessionIcon } from "./SessionIcon";
import { sessionAccentOptions, type SessionAccent } from "./session-accents";
import { t, tn } from "./i18n.ts";

export type SessionListItem = {
  id?: string;
  name: string;
  detail: string;
  type: string;
  folder: string;
  active: boolean;
  favorite: boolean;
  tags: string[];
  notes?: string | null;
  lastUsedAt?: number | null;
};

const USUAL_ICONS: Record<string, string> = { LOCAL: "terminal", RDP: "desktop", VNC: "desktop", FTP: "storage", WEB: "web", SERIAL: "switch" };

export function SessionRow({ id, name, detail, type, active, favorite, accent = "default", icon, environment, open, matchedNote, onSelect, onOpenAnother, onEdit, onDelete, onToggleFavorite }: SessionListItem & {
  accent?: SessionAccent;
  icon?: string;
  environment?: Environment;
  /** How many tabs of this session are open. */
  open: number;
  /** Short excerpt shown when the current search matched only in the session's notes. */
  matchedNote?: string | null;
  onSelect: () => void;
  onOpenAnother?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onToggleFavorite?: () => void;
}) {
  const { hue, label } = sessionAccentOptions[accent];
  const title = [name, detail, environment?.label, hue && label, matchedNote && t("Note: {note}", { note: matchedNote }), open > 0 && (open === 1 ? t("Open. Click to show its tab.") : t("Open in {open} tabs", { open }))].filter(Boolean).join(" · ");
  return <div data-session-id={id} data-local={type === "LOCAL" || undefined} className={`session-row ${active ? "active" : ""}`} style={hue ? { "--session-accent": hue } as CSSProperties : undefined} title={title}
    onAuxClick={(event) => { if (event.button === 1 && onOpenAnother) { event.preventDefault(); onOpenAnother(); } }}
    // A middle click would start scrolling on Windows.
    onMouseDown={(event) => { if (event.button === 1) event.preventDefault(); }}>
    <button className="session-row-main" onClick={onSelect}>
      <span className={`session-icon ${type === "LOCAL" ? "local" : "remote"}`}><SessionIcon name={icon ?? USUAL_ICONS[type] ?? "server"} size={15} />{open > 0 && <span className="session-open-dot" />}</span>
      <span className="session-copy"><strong>{name}</strong><small>{detail}</small>{matchedNote && <small className="session-note-preview">{t("Note: {note}", { note: matchedNote })}</small>}</span>
      {open > 0 && <span className="visually-hidden">{tn(open, "open", "open in {n} tabs")}</span>}
      {environment && <EnvironmentLabel environment={environment} />}
      {type !== "SSH" && type !== "LOCAL" && <span className="session-type">{type}</span>}
    </button>
    <div className="session-row-actions">
      {onEdit && <button className="session-action" onClick={onEdit} aria-label={t("Edit {name}", { name })} title={t("Edit session")}><Pencil size={12} /></button>}
      {onDelete && <button className="session-action danger" onClick={onDelete} aria-label={t("Delete {name}", { name })} title={t("Delete session")}><Trash2 size={12} /></button>}
      {onToggleFavorite && <button className={`session-favorite ${favorite ? "selected" : ""}`} onClick={onToggleFavorite} aria-label={favorite ? t("Remove {name} from favorites", { name }) : t("Add {name} to favorites", { name })} title={favorite ? t("Remove from favorites") : t("Add to favorites")}><Star size={13} fill={favorite ? "currentColor" : "none"} /></button>}
    </div>
  </div>;
}
