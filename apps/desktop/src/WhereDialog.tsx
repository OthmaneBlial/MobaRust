import { Copy, X } from "lucide-react";
import { copyText } from "./clipboard";
import { EnvironmentLabel } from "./EnvironmentField";
import type { Environment } from "./marks";
import { Modal } from "./Modal";
import { STATES, type Where } from "./where";
import type { TerminalStatus } from "./workspace-terminal";
import { t } from "./i18n.ts";

/** Says who you are and on which computer, before a risky command. */
export function WhereDialog({ where, name, status, environment, onClose }: {
  where: Where;
  name: string;
  status: TerminalStatus;
  environment?: Environment;
  onClose: () => void;
}) {
  return <Modal labelledBy="where-title" onClose={onClose}>
    <section className="where-dialog">
      <div className="session-editor-heading"><h2 id="where-title">{t("Who and where")}</h2><button type="button" className="icon-button" aria-label={t("Close")} onClick={onClose}><X size={17} /></button></div>
      <p className="where-who">{where.who}{environment && <EnvironmentLabel environment={environment} />}</p>
      <dl>
        {name !== where.who && <div><dt>{t("Tab name")}</dt><dd>{name}</dd></div>}
        {where.rows.map(({ label, value, unsafe }) => <div key={label}><dt>{label}</dt><dd className={unsafe ? "unsafe" : undefined}>{value}</dd></div>)}
        <div><dt>{t("State")}</dt><dd>{STATES[status]}</dd></div>
      </dl>
      <div className="session-editor-footer"><button type="button" className="outline-button" onClick={() => void copyText(where.who)}><Copy size={14} /> {t("Copy {who}", { who: where.who })}</button><button type="button" className="primary-button" data-initial-focus onClick={onClose}>{t("Close")}</button></div>
    </section>
  </Modal>;
}
