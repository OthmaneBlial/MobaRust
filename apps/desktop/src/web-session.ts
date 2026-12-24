import type { SavedSession } from "./saved-session";
import { t } from "./i18n.ts";

export type WebOptions = { address: string; /** SHA-256 of the certificate the user trusted. */ trusted_certificate?: string; /** The SSH session whose server fetches the page. */ through?: string };

export type PageEvent =
  | { event: "loading" | "loaded" | "blocked" | "popup"; address: string }
  | { event: "title"; title: string }
  | { event: "certificate"; address: string; fingerprint: string; reason: string; changed: boolean }
  | { event: "failed"; address: string; message: string }
  | { event: "signIn"; question: number; host: string; realm: string; again: boolean }
  | { event: "saved"; name: string; ok: boolean }
  | { event: "left" };

/** What a person types for a page: `10.0.0.1` means `https://10.0.0.1/`. */
export function webAddress(text: string): string {
  const typed = text.trim();
  if (!typed) throw new Error(t("Enter the address of the page."));
  // A bare IPv6 address needs brackets before it can be read.
  const bare = /^[0-9a-f]*:[0-9a-f:.]*:[0-9a-f:.]*$/i.test(typed) ? `[${typed}]` : typed;
  let address: URL;
  try {
    address = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(bare) ? bare : `https://${bare}`);
  } catch {
    throw new Error(t("This is not a web address. Use one like https://192.168.1.1/."));
  }
  if (address.protocol !== "http:" && address.protocol !== "https:") throw new Error(t("Only http:// and https:// pages can be opened."));
  if (address.username || address.password) throw new Error(t("Leave the user name and password out of the address. The page asks for them."));
  return address.href;
}

export function hostOf(address: string): string {
  try {
    return new URL(address).host || address;
  } catch {
    return address;
  }
}

/** The saved session with other web options; its host and port follow the address. */
export function withWeb(session: SavedSession, web: WebOptions): SavedSession {
  const { hostname, port, protocol } = new URL(web.address);
  return { ...session, hostname: hostname.replace(/^\[|\]$/g, ""), port: Number(port) || (protocol === "http:" ? 80 : 443), options: { ...session.options, web } };
}

type Box = { left: number; top: number; right: number; bottom: number };

const meets = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** Where the page can be. It lies over the interface, so it makes way: messages below shorten it, anything else hides it. */
export function pagePlace(room: Box, notes: Box[], covers: Box[]): { x: number; y: number; width: number; height: number } | null {
  // A DOMRect has nothing to spread.
  const { left, top, right } = room;
  let { bottom } = room;
  for (const note of notes) if (meets({ left, top, right, bottom }, note)) bottom = Math.min(bottom, note.top - 6);
  const width = right - left;
  const height = bottom - top;
  if (width < 40 || height < 40 || covers.some((cover) => meets({ left, top, right, bottom }, cover))) return null;
  return { x: left, y: top, width, height };
}
