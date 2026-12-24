import { useCallback, useEffect, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { IS_TAURI } from "./runtime";

/** Look for a new version by itself; a version the user does not want to hear of. */
export type UpdateSettings = { check: boolean; skipped?: string };
export const USUAL_UPDATES: UpdateSettings = { check: true };

export type UpdateWay = { kind: "install" | "download" } | { kind: "command"; command: string };
export type AvailableUpdate = { version: string; notes: string; way: UpdateWay; ready: boolean };
type News = { update: AvailableUpdate | null; failed: string | null };

const HOUR = 60 * 60 * 1000;

export const releasePage = (version: string) => `https://github.com/OthmaneBlial/MobaRust/releases/tag/v${encodeURIComponent(version)}`;

/** The native side looks at most once a day, however often it is asked. */
export function useUpdates({ skipped }: UpdateSettings) {
  const [news, setNews] = useState<News>({ update: null, failed: null });
  /** Hidden until the next look finds it again. */
  const [later, setLater] = useState<string | null>(null);
  /** Percent of the download. */
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!IS_TAURI) return undefined;
    const look = () => void invoke<News>("updates_look", { byHand: false }).then(setNews).catch(() => {});
    const first = setTimeout(look, 5000);
    const every = setInterval(look, HOUR);
    return () => { clearTimeout(first); clearInterval(every); };
  }, []);

  const lookNow = useCallback(async () => {
    const found = await invoke<News>("updates_look", { byHand: true });
    setNews(found);
    setLater(null);
    return found.update;
  }, []);

  const prepare = useCallback(async () => {
    setError(null);
    setProgress(0);
    try {
      await invoke("updates_prepare", { progress: new Channel<number>(setProgress) });
      setNews((current) => current.update && { ...current, update: { ...current.update, ready: true } } || current);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setProgress(null);
    }
  }, []);

  /** Does not install after all, and forgets why the last try failed. */
  const forget = useCallback(async () => {
    await invoke("updates_forget");
    setNews((current) => ({ update: current.update && { ...current.update, ready: false }, failed: null }));
  }, []);

  const update = news.update && news.update.version !== later && news.update.version !== skipped ? news.update : null;
  return { update, failed: news.failed, progress, error, lookNow, prepare, forget, hide: () => setLater(news.update?.version ?? null) };
}

export type Updates = ReturnType<typeof useUpdates>;
