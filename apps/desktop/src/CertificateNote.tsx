import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { IS_TAURI } from "./runtime";
import { type CertificateInfo, describeCertificate } from "./ssh-keys";
import { t } from "./i18n.ts";

/** Tells who a key's `-cert.pub` is for and until when, once the path names one. */
export function CertificateNote({ path }: { path: string }) {
  const [found, setFound] = useState<{ path: string; info: CertificateInfo | null }>();
  useEffect(() => {
    if (!IS_TAURI || !path.trim()) return;
    let stopped = false;
    const timer = window.setTimeout(() => {
      invoke<CertificateInfo | null>("ssh_certificate_info", { path }).then((info) => { if (!stopped) setFound({ path, info }); }).catch(() => undefined);
    }, 250);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [path]);
  const info = found?.path === path ? found.info : null;
  if (!info) return null;
  return <small className={info.state === "valid" ? "certificate-note" : "certificate-note certificate-note-problem"} role="status" title={t("{what} by {authority}", { what: info.keyId ? t("{keyId}, signed", { keyId: info.keyId }) : t("Signed"), authority: info.authority })}>{describeCertificate(info)}</small>;
}
