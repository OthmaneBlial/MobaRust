import { useState } from "react";

export type Notice = string | { message: string; details: string[]; total: number };
export type PastMessage = { id: number; at: number; text: string; failed: boolean };

const KEPT = 50;
export const textOf = (notice: Notice) => typeof notice === "string" ? notice : notice.message;

/** The messages of this run, newest first. They are gone when MobaRust closes. */
export function useMessages(error: string | null, notice: Notice | null) {
  const [past, setPast] = useState<PastMessage[]>([]);
  const [last, setLast] = useState<{ error: string | null; notice: Notice | null }>({ error: null, notice: null });
  if (last.error !== error || last.notice !== notice) {
    setLast({ error, notice });
    const added: PastMessage[] = [];
    if (error && error !== last.error) added.push({ id: 0, at: Date.now(), text: error, failed: true });
    if (notice && notice !== last.notice) added.push({ id: 0, at: Date.now(), text: textOf(notice), failed: false });
    if (added.length) setPast((known) => [...added.map((message, index) => ({ ...message, id: (known[0]?.id ?? 0) + added.length - index })), ...known].slice(0, KEPT));
  }
  return past;
}
