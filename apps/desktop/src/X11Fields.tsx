import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import type { X11Draft } from "./ssh-options";
import { t } from "./i18n.ts";

type Found = { servers: Array<{ name: string; address: string }>; hint: string };

/** Windows of programs on the server, shown by the X server of this computer. */
export function X11Fields({ value, onChange }: { value: X11Draft | null; onChange: (value: X11Draft | null) => void }) {
  const [found, setFound] = useState<Found | null>(null);
  const [custom, setCustom] = useState(false);
  const [round, setRound] = useState(0);
  const on = value !== null;
  useEffect(() => {
    if (!on) return;
    let active = true;
    void invoke<Found>("x11_servers").then((result) => { if (active) setFound(result); }, () => undefined);
    return () => { active = false; };
  }, [on, round]);

  const servers = found?.servers ?? [];
  const listed = value?.display === "auto" || servers.some(({ address }) => address === value?.display);
  const own = custom || !listed;
  return <>
    <label className="quick-connect-wide quick-connect-check-row">
      <input type="checkbox" checked={on} onChange={(event) => onChange(event.target.checked ? { display: "auto", singleConnection: false, limited: true } : null)} />
      <span>{t("Enable SSH X11 forwarding")} <small>{t("Shows windows of programs on the server here")}</small></span>
    </label>
    {value && <>
      <label className="quick-connect-wide">
        {t("X server")}
        <select value={own ? "custom" : value.display} onChange={(event) => { const address = event.target.value; setCustom(address === "custom"); onChange({ ...value, display: address === "custom" ? servers[0]?.address ?? "" : address }); }}>
          <option value="auto">{t("Find it when a program opens a window")}</option>
          {servers.map(({ name, address }) => <option key={address} value={address}>{name} · {address}</option>)}
          <option value="custom">{t("Another address")}</option>
        </select>
        <small role="status">{!found ? t("Looking for an X server…") : servers.length > 0 ? t("Found now: {servers}", { servers: servers.map(({ name }) => name).join(", ") }) : found.hint}
          {found && servers.length === 0 && <> <button type="button" className="text-button" onClick={(event) => { event.preventDefault(); setFound(null); setRound((current) => current + 1); }}>{t("Look again")}</button></>}</small>
      </label>
      {own && <label className="quick-connect-wide">
        {t("Local X11 display target")}
        <input required value={value.display} onChange={(event) => onChange({ ...value, display: event.target.value })} placeholder={navigator.platform.includes("Win") ? "tcp://127.0.0.1:6000" : "tcp://127.0.0.1:6000 or unix:///tmp/.X11-unix/X0"} />
        <small>{t("An address of this computer{what}", { what: navigator.platform.includes("Win") ? "" : t(", or the full path of a Unix socket") })}</small>
      </label>}
      <label className="quick-connect-wide">
        {t("X11 access")}
        <select value={value.limited ? "limited" : "full"} onChange={(event) => onChange({ ...value, limited: event.target.value === "limited" })}>
          <option value="limited">{t("Limited access (untrusted)")}</option>
          <option value="full">{t("Full access (trusted)")}</option>
        </select>
        <small>{value.limited ? t("Programs cannot see your other windows or what you type there. Some programs do not work this way.") : t("Anyone with full rights on the server can see your other X11 windows and what you type in them.")}</small>
      </label>
      <label className="quick-connect-wide quick-connect-check-row">
        <input type="checkbox" checked={value.singleConnection} onChange={(event) => onChange({ ...value, singleConnection: event.target.checked })} />
        <span>{t("Allow one X11 connection only")}</span>
      </label>
    </>}
  </>;
}
