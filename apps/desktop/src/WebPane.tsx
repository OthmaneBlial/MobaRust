import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { ArrowLeft, ArrowRight, ExternalLink, Lock, LockOpen, RefreshCw, ShieldCheck } from "lucide-react";
import { IS_TAURI } from "./runtime";
import type { TerminalStatus } from "./workspace-terminal";
import { type PageEvent, type WebOptions, hostOf, pagePlace, webAddress } from "./web-session";
import { t } from "./i18n.ts";

type Stop = Extract<PageEvent, { event: "certificate" | "failed" | "signIn" }>;

/** Everything of the interface that must stay above a page. */
const COVERS = 'dialog[open], [role="menu"], [role="dialog"], [role="listbox"]';
const NOTES = ".workspace-notice, .workspace-error";

const toneOf = (address: string, trusted: boolean) => !address.startsWith("https:") ? { icon: LockOpen, text: t("Not encrypted"), className: "web-plain" } : trusted ? { icon: ShieldCheck, text: t("Certificate trusted by you"), className: "web-trusted" } : { icon: Lock, text: t("Encrypted"), className: "" };

export function WebPane({ workspaceId, web, onOpenTunnel, onCloseTunnel, onStatusChange, onTitle, onTrusted, onNotice }: {
  workspaceId: string;
  web: WebOptions;
  /** Opens a SOCKS tunnel on a saved SSH session and tells its port. */
  onOpenTunnel: (id: string, session: string) => Promise<number>;
  onCloseTunnel: (id: string) => void;
  onStatusChange: (workspaceId: string, status: TerminalStatus) => void;
  onTitle: (workspaceId: string, title: string) => void;
  onTrusted: (workspaceId: string, web: WebOptions) => void;
  onNotice: (message: string) => void;
}) {
  const [address, setAddress] = useState(web.address);
  const [typed, setTyped] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [stop, setStop] = useState<Stop | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [trusted, setTrusted] = useState(web.trusted_certificate);
  const [round, setRound] = useState(0);
  const [pageId, setPageId] = useState<string | null>(null);
  const place = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const call = useCallback((command: string, args: Record<string, unknown> = {}) => pageId ? invoke(command, { id: pageId, ...args }).catch((error) => setStop({ event: "failed", address: "", message: String(error) })) : Promise.resolve(), [pageId]);

  const callbacks = useRef({ onOpenTunnel, onCloseTunnel, onStatusChange, onTitle, onNotice });
  useEffect(() => { callbacks.current = { onOpenTunnel, onCloseTunnel, onStatusChange, onTitle, onNotice }; });
  const start = useRef({ ...web });

  useEffect(() => {
    if (!IS_TAURI) return;
    const id = crypto.randomUUID();
    const { address: first, trusted_certificate, through } = start.current;
    let closed = false;
    const events = new Channel<PageEvent>();
    events.onmessage = (event) => {
      if (closed) return;
      if (event.event === "loading") {
        setLoading(true);
        setStop(null);
        setBlocked(null);
        if (event.address && event.address !== "about:blank") setAddress(event.address);
      } else if (event.event === "loaded") {
        setLoading(false);
        if (event.address && event.address !== "about:blank") setAddress(event.address);
        callbacks.current.onStatusChange(workspaceId, "connected");
      } else if (event.event === "title") {
        if (event.title.trim()) callbacks.current.onTitle(workspaceId, event.title.trim().slice(0, 120));
      } else if (event.event === "popup") {
        void invoke("web_load", { id, address: event.address }).catch(() => undefined);
      } else if (event.event === "blocked") {
        setBlocked(event.address);
      } else if (event.event === "saved") {
        callbacks.current.onNotice(event.ok ? t("Saved {name} in Downloads.", { name: event.name || t("the file") }) : t("The file could not be saved."));
      } else if (event.event === "left") {
        void invoke("web_go", { id, step: "leave" }).catch(() => undefined);
        field.current?.focus();
      } else if (event.event === "certificate" || event.event === "failed" || event.event === "signIn") {
        setLoading(false);
        setStop(event);
        if (event.event !== "signIn") callbacks.current.onStatusChange(workspaceId, "error");
      }
    };
    callbacks.current.onStatusChange(workspaceId, "starting");
    // A name of its own for every try, so a late end of the last one closes nothing new.
    const tunnel = through ? `web-${id}` : null;
    void (async () => {
      const proxyPort = tunnel && through ? await callbacks.current.onOpenTunnel(tunnel, through) : undefined;
      if (closed) return;
      await invoke("web_open", { request: { id, address: first, trustedCertificate: trusted_certificate, proxyPort }, events });
      if (closed) void invoke("web_close", { id }).catch(() => undefined);
      else setPageId(id);
    })().catch((error) => {
      if (closed) return;
      setLoading(false);
      setStop({ event: "failed", address: first, message: error instanceof Error ? error.message : String(error) });
      callbacks.current.onStatusChange(workspaceId, "error");
    });
    return () => {
      closed = true;
      setPageId(null);
      void invoke("web_close", { id }).catch(() => undefined);
      if (tunnel) callbacks.current.onCloseTunnel(tunnel);
    };
  }, [round, workspaceId]);

  // The page is no part of this document. It follows the room that the interface leaves it.
  useEffect(() => {
    const room = place.current;
    const shell = room?.closest(".app-shell");
    if (!pageId || !room || !shell) return;
    let last = "";
    let frame = 0;
    const measure = () => {
      frame = 0;
      const boxes = (selector: string) => [...shell.querySelectorAll(selector)].map((element) => element.getBoundingClientRect()).filter(({ width, height }) => width > 0 && height > 0);
      const next = stop || !room.checkVisibility() || shell.querySelector("dialog:modal") ? null : pagePlace(room.getBoundingClientRect(), boxes(NOTES), boxes(COVERS));
      if (JSON.stringify(next) === last) return;
      const shown = last === "" || last === "null";
      last = JSON.stringify(next);
      void invoke("web_place", { id: pageId, place: next }).then(() => {
        // The keys go to the page that just came on screen, unless the user is in a field.
        const active = document.activeElement;
        if (next && shown && document.hasFocus() && (!active || active === document.body || !!active.closest(".terminal-tab, .session-row, .tab-context-menu"))) return invoke("web_go", { id: pageId, step: "focus" });
      }).catch(() => undefined);
    };
    const later = () => { frame ||= window.requestAnimationFrame(measure); };
    const size = new ResizeObserver(later);
    size.observe(room);
    size.observe(shell);
    const changes = new MutationObserver((records) => {
      if (records.some(({ target }) => !(target instanceof Element && target.closest(".xterm")))) later();
    });
    changes.observe(shell, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style", "open", "hidden"] });
    later();
    return () => { size.disconnect(); changes.disconnect(); window.cancelAnimationFrame(frame); };
  }, [pageId, stop]);

  const go = (event: FormEvent) => {
    event.preventDefault();
    try {
      const next = webAddress(typed ?? address);
      setTyped(null);
      setStop(null);
      if (pageId) void call("web_load", { address: next });
      else again(next);
    } catch (error) {
      onNotice(error instanceof Error ? error.message : String(error));
    }
  };
  const again = (next = address) => {
    start.current = { ...start.current, address: next, trusted_certificate: trusted };
    setStop(null);
    setBlocked(null);
    setLoading(true);
    setAddress(next);
    setRound((count) => count + 1);
  };
  const retry = () => { const next = stop?.event === "failed" && stop.address || address; if (pageId) { setStop(null); setLoading(true); void call("web_load", { address: next }); } else again(next); };
  const trust = (refused: Extract<PageEvent, { event: "certificate" }>) => {
    setTrusted(refused.fingerprint);
    setStop(null);
    setLoading(true);
    void call("web_trust", { fingerprint: refused.fingerprint, address: refused.address });
    onTrusted(workspaceId, { ...web, trusted_certificate: refused.fingerprint });
  };
  const focusPage = () => { if (!stop) void call("web_go", { step: "focus" }); };
  const sameHost = hostOf(address).split(":")[0] === hostOf(web.address).split(":")[0];
  const tone = toneOf(address, !!trusted && sameHost);
  const Tone = tone.icon;
  return <div className="web-pane" onKeyDown={(event) => { if (event.key === "F6") { event.preventDefault(); focusPage(); } }}>
    <form className="web-bar" onSubmit={go}>
      <button type="button" className="icon-button" aria-label={t("Back")} title={t("Back")} disabled={!pageId} onClick={() => void call("web_go", { step: "back" })}><ArrowLeft size={15} /></button>
      <button type="button" className="icon-button" aria-label={t("Forward")} title={t("Forward")} disabled={!pageId} onClick={() => void call("web_go", { step: "forward" })}><ArrowRight size={15} /></button>
      <button type="button" className="icon-button" aria-label={t("Load the page again")} title={t("Load the page again")} onClick={() => stop || !pageId ? retry() : void call("web_go", { step: "reload" })}><RefreshCw size={14} className={loading ? "spin" : undefined} /></button>
      <span className={`web-tone ${tone.className}`} title={tone.text}><Tone size={13} aria-hidden="true" /><span>{tone.text}</span></span>
      <input ref={field} aria-label={t("Address of the page")} value={typed ?? address} onChange={(event) => setTyped(event.target.value)} onBlur={() => setTyped((text) => text === address ? null : text)} onKeyDown={(event) => { if (event.key === "Escape") setTyped(null); }} autoComplete="off" autoCapitalize="off" spellCheck={false} />
      <button type="button" className="icon-button" aria-label={t("Open in your browser")} title={web.through ? t("Open in your browser, without the SSH session") : t("Open in your browser")} onClick={() => void invoke("open_link", { url: address }).catch((error) => onNotice(String(error)))}><ExternalLink size={14} /></button>
    </form>
    {blocked && <div className="web-blocked" role="alert">
      <span>{blocked.startsWith("http:") ? t("This page wants to open {blocked} without encryption.", { blocked: hostOf(blocked) }) : t("This page wants to open {blocked}.", { blocked: hostOf(blocked) })} <small title={blocked}>{blocked}</small></span>
      {/^https?:/.test(blocked) && <button type="button" className="outline-button" onClick={() => { setBlocked(null); void call("web_load", { address: blocked }); }}>{t("Open it here")}</button>}
      <button type="button" className="outline-button" onClick={() => { setBlocked(null); focusPage(); }}>{t("Stay on this page")}</button>
    </div>}
    <div ref={place} className="web-place" tabIndex={stop ? -1 : 0} role="group" aria-label={t("The page. Press F6 to leave it.")} onFocus={(event) => { if (event.target === event.currentTarget) focusPage(); }}>
      {stop?.event === "certificate" ? <Certificate refused={stop} onTrust={() => trust(stop)} onAgain={retry} /> : stop?.event === "failed" ? <div className="web-card" role="alert"><strong>{t("The page did not open")}</strong><p>{stop.message}</p><div><button type="button" className="primary-button" onClick={retry}>{t("Try again")}</button></div></div> : stop?.event === "signIn" ? <SignIn key={stop.question} asked={stop} onAnswer={(login) => { setStop(null); void invoke("web_sign_in", { question: stop.question, login }).catch((error) => onNotice(String(error))); }} /> : <p className="web-waiting">{pageId ? "" : web.through ? t("Opening the page through the SSH session…") : t("Opening the page…")}</p>}
    </div>
  </div>;
}

function Certificate({ refused, onTrust, onAgain }: { refused: Extract<PageEvent, { event: "certificate" }>; onTrust: () => void; onAgain: () => void }) {
  return <div className="web-card" role="alert">
    <strong>{refused.changed ? t("The certificate of this device changed") : t("This computer does not trust the certificate")}</strong>
    <p>{refused.changed ? <>{t("{address} shows another certificate than the one you trusted. Someone may be reading along. MobaRust did not open the page.", { address: hostOf(refused.address) })}</> : <>{t("{address}: {reason}. This is usual for a device with its own certificate. Compare the fingerprint with the one the device shows on its console.", { address: hostOf(refused.address), reason: refused.reason })}</>}</p>
    <span>{t("Fingerprint (SHA-256)")}</span>
    <code>{refused.fingerprint}</code>
    <div>
      {refused.changed ? <button type="button" className="outline-button" onClick={onAgain}>{t("Try again")}</button> : <button type="button" className="primary-button" onClick={onTrust}>{t("Trust this certificate")}</button>}
    </div>
    <p>{refused.changed ? t("Did the owner replace it? Edit the saved session, open Connection and press Forget it.") : t("MobaRust will then accept only this certificate for this device.")}</p>
  </div>;
}

function SignIn({ asked, onAnswer }: { asked: Extract<PageEvent, { event: "signIn" }>; onAnswer: (login: { user: string; password: string } | null) => void }) {
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  return <form className="web-card" onSubmit={(event) => { event.preventDefault(); onAnswer({ user, password }); }}>
    <strong>{t("{host} asks for a name and password", { host: asked.host })}</strong>
    {asked.again && <p role="alert">{t("The device refused the last ones.")}</p>}
    {asked.realm && <p>{t("It says: “{realm}”", { realm: asked.realm })}</p>}
    <label>{t("User name")}<input autoFocus value={user} onChange={(event) => setUser(event.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} /></label>
    <label>{t("Password")}<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="off" /></label>
    <div><button type="submit" className="primary-button">{t("Sign in")}</button><button type="button" className="outline-button" onClick={() => onAnswer(null)}>{t("Cancel")}</button></div>
  </form>;
}
