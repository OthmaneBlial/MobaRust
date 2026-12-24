import { useEffect, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ShieldAlert } from "lucide-react";
import { FTP_SECURITY, type FtpForm } from "./ftp-session";
import { PasswordPicker } from "./PasswordPicker";
import type { FtpOptions } from "./saved-session";
import type { TerminalStatus } from "./workspace-terminal";
import { t } from "./i18n.ts";

/** The part of the forms that only FTP has. `onPort` is told the usual port when the encryption changes. */
export function FtpFields({ form, onChange, onPort }: { form: FtpForm; onChange: (form: FtpForm) => void; onPort?: (port: number) => void }) {
  const change = (part: Partial<FtpForm>) => onChange({ ...form, ...part });
  return <>
    <label className="quick-connect-wide">
      {t("Encryption")}
      <select value={form.security} onChange={(event) => {
        const security = event.target.value as FtpOptions["security"];
        change({ security });
        if ((security === "implicit") !== (form.security === "implicit")) onPort?.(security === "implicit" ? 990 : 21);
      }}>
        {Object.entries(FTP_SECURITY).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      {form.security === "none" && <small className="ftp-plain-warning" role="note"><ShieldAlert size={13} /> {t("Anyone on the way can read your password and your files. Use FTPS or SSH when the server offers it.")}</small>}
    </label>
    <label className="quick-connect-wide">
      {t("User name")} <span className="optional">{t("empty for public files")}</span>
      <input value={form.username} onChange={(event) => change({ username: event.target.value })} placeholder="anonymous" autoComplete="off" autoCapitalize="off" spellCheck={false} />
    </label>
    <label className="quick-connect-wide">
      {t("Name of a saved password")} <span className="optional">{t("optional")}</span>
      <input value={form.credentialId} onChange={(event) => change({ credentialId: event.target.value })} placeholder={t("Leave empty to be asked")} autoComplete="off" spellCheck={false} />
    </label>
    <div className="quick-connect-wide"><PasswordPicker onPick={(item) => change({ credentialId: item.credentialId, username: item.username || form.username })} /></div>
    {form.trusted_certificate && <div className="quick-connect-wide ftp-certificate">
      <span>{t("Trusted certificate (SHA-256)")}</span>
      <code>{form.trusted_certificate}</code>
      <button type="button" className="outline-button" onClick={() => change({ trusted_certificate: undefined })}>{t("Forget it")}</button>
      <small>{t("Any other certificate stops the connection. Forget it only when the owner of the server replaced it.")}</small>
    </div>}
  </>;
}

/** Holds the place of a terminal in its tab. The file manager shows in the tab in use. */
export function FtpPane({ workspaceId, sessionId, host, onNativeTerminalId, onStatusChange, children }: { workspaceId: string; sessionId: string; host: string; onNativeTerminalId: (workspaceId: string, sessionId: string | null) => void; onStatusChange: (workspaceId: string, status: TerminalStatus) => void; children: ReactNode }) {
  useEffect(() => {
    onNativeTerminalId(workspaceId, sessionId);
    onStatusChange(workspaceId, "connected");
    return () => {
      onNativeTerminalId(workspaceId, null);
      void invoke("ssh_close", { terminalId: sessionId }).catch(() => undefined);
    };
  }, [onNativeTerminalId, onStatusChange, sessionId, workspaceId]);
  return <div className="ftp-pane">{children || <button type="button" className="outline-button">{t("Show the files of {host}", { host })}</button>}</div>;
}
