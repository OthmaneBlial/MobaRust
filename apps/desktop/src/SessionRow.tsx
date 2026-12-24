import type { CSSProperties } from "react";
import { Pencil, Star, Trash2 } from "lucide-react";
import { EnvironmentLabel } from "./EnvironmentField";
import type { Environment } from "./marks";
import { SessionIcon } from "./SessionIcon";
import { sessionAccentOptions, type SessionAccent } from "./workspace-layout";

export type SessionListItem = {
  id?: string;
  name: string;
  detail: string;
  type: string;
  folder: string;
  active: boolean;
  favorite: boolean;
  tags: string[];
  lastUsedAt?: number | null;
};

const USUAL_ICONS: Record<string, string> = { LOCAL: "terminal", RDP: "desktop", VNC: "desktop", FTP: "storage", WEB: "web", SERIAL: "switch" };

export function SessionRow({ id, name, detail, type, active, favorite, accent = "default", icon, environment, open, onSelect, onOpenAnother, onEdit, onDelete, onToggleFavorite }: SessionListItem & {
  accent?: SessionAccent;
  icon?: string;
  environment?: Environment;
  /** How many tabs of this session are open. */
  open: number;
  onSelect: () => void;
  onOpenAnother?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onToggleFavorite?: () => void;
}) {
  const { hue, label } = sessionAccentOptions[accent];
  const title = [name, detail, environment?.label, hue && label, open > 0 && (open === 1 ? "Open. Click to show its tab." : `Open in ${open} tabs`)].filter(Boolean).join(" · ");
  return <div data-session-id={id} data-local={type === "LOCAL" || undefined} className={`session-row ${active ? "active" : ""}`} style={hue ? { "--session-accent": hue } as CSSProperties : undefined} title={title}
    onAuxClick={(event) => { if (event.button === 1 && onOpenAnother) { event.preventDefault(); onOpenAnother(); } }}
    // A middle click would start scrolling on Windows.
    onMouseDown={(event) => { if (event.button === 1) event.preventDefault(); }}>
    <button className="session-row-main" onClick={onSelect}>
      <span className={`session-icon ${type === "LOCAL" ? "local" : "remote"}`}><SessionIcon name={icon ?? USUAL_ICONS[type] ?? "server"} size={15} />{open > 0 && <span className="session-open-dot" />}</span>
      <span className="session-copy"><strong>{name}</strong><small>{detail}</small></span>
      {open > 0 && <span className="visually-hidden">{open === 1 ? "open" : `open in ${open} tabs`}</span>}
      {environment && <EnvironmentLabel environment={environment} />}
      {type !== "SSH" && type !== "LOCAL" && <span className="session-type">{type}</span>}
    </button>
    <div className="session-row-actions">
      {onEdit && <button className="session-action" onClick={onEdit} aria-label={`Edit ${name}`} title="Edit session"><Pencil size={12} /></button>}
      {onDelete && <button className="session-action danger" onClick={onDelete} aria-label={`Delete ${name}`} title="Delete session"><Trash2 size={12} /></button>}
      {onToggleFavorite && <button className={`session-favorite ${favorite ? "selected" : ""}`} onClick={onToggleFavorite} aria-label={`${favorite ? "Remove" : "Add"} ${name} ${favorite ? "from" : "to"} favorites`} title={favorite ? "Remove from favorites" : "Add to favorites"}><Star size={13} fill={favorite ? "currentColor" : "none"} /></button>}
    </div>
  </div>;
}
