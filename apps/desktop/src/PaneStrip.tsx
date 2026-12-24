import { Radio, ShieldAlert } from "lucide-react";
import type { CSSProperties } from "react";
import { hueOf, type Environment } from "./marks";
import { t } from "./i18n.ts";

/** A line above a pane: where its session belongs, and which server it is. */
export function EnvironmentStrip({ environment, place }: { environment: Environment; place: string }) {
  return <div className="pane-strip" style={{ "--environment": hueOf(environment) } as CSSProperties} role="note" aria-label={`${environment.label}: ${place}`}>
    {environment.guarded && <ShieldAlert size={13} aria-hidden="true" />}
    <strong>{environment.label}</strong>
    <span title={place}>{place}</span>
  </div>;
}

/** Shown above every pane while input goes to several terminals. */
export function BroadcastHeading({ label, detail, receiving, paused, reason, onToggle }: {
  label: string;
  detail: string;
  receiving: boolean;
  paused: boolean;
  /** Why this pane does not receive; it can be added when `onToggle` is there. */
  reason: string;
  onToggle?: () => void;
}) {
  return <div className={`broadcast-pane-heading${receiving ? "" : " left-out"}`}>
    <div className="broadcast-pane-identity"><strong title={label}>{label}</strong><span title={detail}>{detail}</span></div>
    <span className="broadcast-pane-receiving">{receiving && <Radio size={13} aria-hidden="true" />} {receiving ? paused ? t("Input paused") : t("Receives input") : reason}</span>
    {onToggle && <button type="button" className="outline-button" aria-label={receiving ? t("Leave {label} out of the broadcast", { label }) : t("Add {label} to the broadcast", { label })} onClick={(event) => { event.stopPropagation(); onToggle(); }}>{receiving ? t("Leave out") : t("Add")}</button>}
  </div>;
}
