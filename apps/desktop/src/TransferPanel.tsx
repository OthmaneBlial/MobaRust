import { ArrowDownToLine, CheckCircle2, CircleX, LoaderCircle, RefreshCw, ShieldCheck } from "lucide-react";
import { formatBytes } from "./format";
import { describeOutcome, type SshTransferEvent } from "./remote-files";
import { t } from "./i18n.ts";

type Props = { transfers: SshTransferEvent[]; onCancelTransfer: (transferId: string) => void; onRetryTransfer: (transfer: SshTransferEvent) => void };

export function TransferManagerView(props: Props) {
  const active = props.transfers.filter((transfer) => !["completed", "cancelled", "failed"].includes(transfer.state)).length;
  const completed = props.transfers.filter((transfer) => transfer.state === "completed").length;
  return <section className="transfer-manager" aria-label={t("Global transfer manager")}>
    <div className="transfer-manager-heading"><div><span className="eyebrow">{t("WORKSPACE / TRANSFERS")}</span><strong>{t("Global transfer manager")}</strong><p>{t("All SFTP and SCP jobs share one bounded queue. Each job can be cancelled without presenting a partial file as complete.")}</p></div><div className="transfer-manager-summary"><span>{t("{active} active", { active })}</span><span>{t("{completed} completed", { completed })}</span><span>{t("{count} in the list", { count: props.transfers.length })}</span></div></div>
    <div className="transfer-manager-meta"><span>{t("Latest jobs across every SSH session")}</span><span className="remote-files-safe"><ShieldCheck size={13} /> {t("Native transport · bounded concurrency")}</span></div>
    <TransferPanel {...props} />
    <div className="transfer-manager-note">{t("Transfers are retained in memory for the current application run. Source and destination paths are displayed for operator review; secrets are never included in transfer events.")}</div>
  </section>;
}

function formatEta(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  if (seconds < 60) return `${Math.round(seconds)}s`;
  return `${Math.floor(seconds / 60)}m ${String(Math.round(seconds % 60)).padStart(2, "0")}s`;
}

export function TransferPanel({ transfers, onCancelTransfer, onRetryTransfer }: Props) {
  return <section className="transfer-panel" aria-label={t("Transfers")}>
    <div className="transfer-panel-heading"><span className="eyebrow">{t("TRANSFER QUEUE")}</span><span>{t("{count} retained", { count: transfers.length })}</span></div>
    {transfers.length === 0 && <div className="transfer-empty"><ArrowDownToLine size={20} /><strong>{t("No transfers yet")}</strong><span>{t("Start an upload or download from a connected SSH session. Jobs will appear here across all sessions.")}</span></div>}
    {transfers.slice().reverse().map((transfer) => <TransferRow key={transfer.transferId} transfer={transfer} onCancel={() => onCancelTransfer(transfer.transferId)} onRetry={() => onRetryTransfer(transfer)} />)}
  </section>;
}

function TransferRow({ transfer, onCancel, onRetry }: { transfer: SshTransferEvent; onCancel: () => void; onRetry: () => void }) {
  const { bytesTransferred: done, totalBytes: total } = transfer;
  const percent = total ? Math.min(100, Math.round((done / total) * 100)) : null;
  const active = !["completed", "cancelled", "failed"].includes(transfer.state);
  const retryable = transfer.state === "failed" || transfer.state === "cancelled";
  const checking = transfer.state === "running" && !!total && done >= total;
  const outcome = describeOutcome(transfer.outcome);
  const progress = [
    transfer.protocol.toUpperCase(),
    checking ? "checking" : transfer.state,
    `${formatBytes(done)}${total ? ` / ${formatBytes(total)}` : ""}`,
    percent === null ? "" : `${percent}%`,
    transfer.bytesPerSecond ? `${formatBytes(transfer.bytesPerSecond)}/s` : "",
    active && !checking && transfer.etaSeconds != null ? `ETA ${formatEta(transfer.etaSeconds)}` : "",
  ].filter(Boolean).join(" · ");
  const title = transfer.items > 1 ? t("{items} items", { items: transfer.items.toLocaleString() }) : transfer.destination.split(/[\\/]/).pop() || transfer.destination;
  return <div className="transfer-row">
    <div className="transfer-row-icon">{transfer.state === "completed" ? <CheckCircle2 size={15} /> : transfer.state === "failed" ? <CircleX size={15} /> : <LoaderCircle className={active ? "spin" : ""} size={15} />}</div>
    <div className="transfer-row-copy">
      <strong>{transfer.direction === "download" ? "↓" : "↑"} {title}</strong>
      <small>{progress}</small>
      {outcome && <small className="transfer-outcome">{outcome}</small>}
      <small className="transfer-paths" title={`${transfer.source} → ${transfer.destination}`}>{transfer.source} → {transfer.destination}</small>
      {transfer.error && <small className="transfer-error">{transfer.error}</small>}
      <div className="transfer-progress"><span style={{ width: `${percent ?? (active ? 8 : 100)}%` }} /></div>
    </div>
    {active ? <button className="transfer-cancel" onClick={onCancel} aria-label={t("Cancel transfer")} title={t("Cancel transfer")}><CircleX size={14} /></button> : retryable ? <button className="transfer-cancel" onClick={onRetry} aria-label={t("Retry transfer")} title={t("Retry transfer")}><RefreshCw size={14} /></button> : null}
  </div>;
}
