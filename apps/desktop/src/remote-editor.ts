import { t } from "./i18n.ts";

export type RemoteEditorLanguage = "plain" | "shell" | "json" | "yaml" | "ini";

/** Read a replacement before discarding the draft, on the approved connection. */
export async function reloadRemoteEditorDocument<T>({ dirty, confirmDiscard, stillConnected, read }: {
  dirty: boolean;
  confirmDiscard: () => Promise<boolean>;
  stillConnected: () => boolean;
  read: () => Promise<T>;
}): Promise<T | null> {
  const checkConnection = () => {
    if (!stillConnected()) throw new Error(t("The SSH connection changed or closed. Reopen the file before reloading."));
  };
  checkConnection();
  if (dirty && !await confirmDiscard()) return null;
  checkConnection();
  const document = await read();
  checkConnection();
  return document;
}

export function remoteEditorSaveNotice(path: string, backupCleanupFailed = false): string {
  return backupCleanupFailed
    ? t("Saved {path}. Backup cleanup could not be confirmed. Inspect nearby .mobarust-edit-backup files before removing them.", { path })
    : t("Saved {path}.", { path });
}

/** Textareas expose LF, even for files with CRLF or mixed line endings. */
export function applyRemoteEditorInput(previous: string, value: string, original = previous): string {
  const endings = previous.match(/\r\n?|\n/g) ?? [];
  const defaultEnding = endings[0] ?? original.match(/\r\n?|\n/)?.[0] ?? "\n";
  if (endings.every((ending) => ending === defaultEnding)) {
    return defaultEnding === "\n" ? value : value.replaceAll("\n", defaultEnding);
  }

  const normalized = previous.replace(/\r\n?/g, "\n");
  let start = 0;
  while (start < normalized.length && start < value.length && normalized[start] === value[start]) start += 1;
  let oldEnd = normalized.length;
  let newEnd = value.length;
  while (oldEnd > start && newEnd > start && normalized[oldEnd - 1] === value[newEnd - 1]) {
    oldEnd -= 1;
    newEnd -= 1;
  }

  let before = 0;
  let changed = normalized.slice(0, start).match(/\n/g)?.length ?? 0;
  let after = endings.length - (normalized.slice(oldEnd).match(/\n/g)?.length ?? 0);
  const changedLimit = after;
  const localEnding = endings[changed] ?? endings[changed - 1] ?? defaultEnding;
  let lastOffset = -2;
  let lastEnding = "";
  return value.replace(/\n/g, (_, offset: number) => {
    let ending = localEnding;
    if (offset < start) ending = endings[before++];
    else if (offset >= newEnd) ending = endings[after++];
    else if (changed < changedLimit) ending = endings[changed++];
    // Keep adjacent CR and LF breaks distinct when their intervening text is removed.
    if (offset === lastOffset + 1 && lastEnding === "\r" && ending === "\n") ending = "\r\n";
    lastOffset = offset;
    lastEnding = ending;
    return ending;
  });
}

function textMatchPattern(query: string, matchCase: boolean): RegExp {
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(literal, matchCase ? "gu" : "giu");
}

export function countTextMatches(value: string, query: string, matchCase: boolean): number {
  if (!query) return 0;
  const pattern = textMatchPattern(query, matchCase);
  let count = 0;
  while (pattern.exec(value)) count += 1;
  return count;
}

export function replaceTextMatches(value: string, query: string, replacement: string, matchCase: boolean): string {
  return query ? value.replace(textMatchPattern(query, matchCase), () => replacement) : value;
}

export function remoteEditorLanguage(path: string): RemoteEditorLanguage {
  const lower = path.toLowerCase();
  if (lower.endsWith(".json") || lower.endsWith(".jsonc")) return "json";
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return "yaml";
  if (lower.endsWith(".ini") || lower.endsWith(".conf") || lower.endsWith(".cfg")) return "ini";
  if (lower.endsWith(".sh") || lower.endsWith(".bash") || lower.endsWith(".zsh") || lower.endsWith(".fish") || lower.endsWith("/profile") || lower.endsWith("/rc")) return "shell";
  return "plain";
}

function escapeRemoteEditorHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Remote content is escaped before the fixed, local token spans are added.
 * This function never treats bytes received from a host as HTML.
 */
export function highlightRemoteCode(value: string, language: RemoteEditorLanguage): string {
  const escaped = escapeRemoteEditorHtml(value);
  if (language === "plain") return escaped;
  if (language === "shell") {
    return escaped.replace(
      /\b(?:sudo|docker|kubectl|git|ssh|scp|sftp|cd|ls|cat|grep|systemctl|cargo|npm|pnpm)\b|--[A-Za-z0-9-]+|\$\{?[A-Za-z_][A-Za-z0-9_]*\}?/g,
      (token) => `<span class="remote-editor-token-command">${token}</span>`,
    );
  }
  if (language === "json") {
    return escaped
      .replace(/(&quot;[^\n]*?&quot;)(?=\s*:)/g, '<span class="remote-editor-token-key">$1</span>')
      .replace(/\b(true|false|null)\b/g, '<span class="remote-editor-token-literal">$1</span>')
      .replace(/&#39;|\b-?\d+(?:\.\d+)?\b/g, (token) =>
        token === "&#39;" ? token : `<span class="remote-editor-token-number">${token}</span>`,
      );
  }
  const separator = language === "yaml" ? ":" : "=";
  const keyPattern = new RegExp(`(^|\\n)([A-Za-z][A-Za-z0-9_.-]*)(?=\\s*\\${separator})`, "gm");
  return escaped.replace(keyPattern, '$1<span class="remote-editor-token-key">$2</span>');
}
