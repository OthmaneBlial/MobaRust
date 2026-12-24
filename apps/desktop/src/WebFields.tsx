import { ShieldAlert } from "lucide-react";
import type { SavedSession } from "./saved-session";
import type { WebOptions } from "./web-session";
import { t } from "./i18n.ts";

/** The part of the forms that only web pages have. */
export function WebFields({ web, sessions, onChange, focus }: { web: WebOptions; sessions: SavedSession[]; onChange: (web: WebOptions) => void; focus?: boolean }) {
  const change = (part: Partial<WebOptions>) => onChange({ ...web, ...part });
  const servers = sessions.filter(({ protocol }) => protocol === "SSH");
  return <>
    <label className="quick-connect-wide">
      {t("Address of the page")}
      <input autoFocus={focus} required value={web.address} onChange={(event) => change({ address: event.target.value })} placeholder="https://192.168.1.1/" autoComplete="off" autoCapitalize="off" spellCheck={false} />
      {/^\s*http:/i.test(web.address) && <small className="ftp-plain-warning" role="note"><ShieldAlert size={13} /> {t("Anyone on the way can read what you type. Use https:// when the device offers it.")}</small>}
    </label>
    <label className="quick-connect-wide">
      {t("Open it through")}
      <select value={web.through ?? ""} onChange={(event) => change({ through: event.target.value || undefined })}>
        <option value="">{t("This computer")}</option>
        {servers.map(({ id, name }) => <option key={id} value={id}>{name} · SSH</option>)}
        {web.through && !servers.some(({ id }) => id === web.through) && <option value={web.through}>{t("A session that was deleted")}</option>}
      </select>
      <small>{t("With an SSH session, its server fetches the page. This reaches devices that only that server can see.")}</small>
    </label>
    {web.trusted_certificate && <div className="quick-connect-wide ftp-certificate">
      <span>{t("Trusted certificate (SHA-256)")}</span>
      <code>{web.trusted_certificate}</code>
      <button type="button" className="outline-button" onClick={() => change({ trusted_certificate: undefined })}>{t("Forget it")}</button>
      <small>{t("Any other certificate that this computer does not trust stops the page. Forget it only when the owner of the device replaced it.")}</small>
    </div>}
  </>;
}
