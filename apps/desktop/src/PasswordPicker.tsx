import { useState } from "react";
import { KeyRound } from "lucide-react";
import { BitwardenPanel } from "./Bitwarden";
import type { ManagedItem } from "./ManagedItems";
import { KeePassXcPanel, OnePasswordPanel } from "./OtherManagers";
import { SavedLogins } from "./SavedLogins";
import { readUiPref, writeUiPref } from "./workspace-layout";
import { t } from "./i18n.ts";

const SOURCES = { logins: { name: t("Saved logins"), Panel: SavedLogins }, bitwarden: { name: t("Bitwarden or Vaultwarden"), Panel: BitwardenPanel }, onepassword: { name: "1Password", Panel: OnePasswordPanel }, keepassxc: { name: "KeePassXC", Panel: KeePassXcPanel } };
type Source = keyof typeof SOURCES;

export function PasswordSources({ onPick }: { onPick?: (item: ManagedItem) => void }) {
  const [source, setSource] = useState<Source>(() => {
    const last = readUiPref("password-source") ?? "";
    return last in SOURCES ? last as Source : "logins";
  });
  const { Panel } = SOURCES[source];
  return <div className="password-sources">
    <label>{t("Passwords from")}<select value={source} onChange={(event) => { setSource(event.target.value as Source); writeUiPref("password-source", event.target.value); }}>
      {Object.entries(SOURCES).map(([id, { name }]) => <option key={id} value={id}>{name}</option>)}
    </select></label>
    <Panel key={source} onPick={onPick} />
  </div>;
}

/** Sits inside other forms, so nothing here may be a form or a submit button. */
export function PasswordPicker({ onPick }: { onPick: (item: ManagedItem) => void }) {
  const [open, setOpen] = useState(false);
  return open
    ? <PasswordSources onPick={(item) => { onPick(item); setOpen(false); }} />
    : <button type="button" className="outline-button bitwarden-open" onClick={() => setOpen(true)}><KeyRound size={14} /> {t("Choose a saved login or password manager")}</button>;
}
