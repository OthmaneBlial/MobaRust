import { type FormEvent, type MutableRefObject, useCallback, useEffect, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { AppWindow, ClipboardCopy, Clipboard, ExternalLink, Eye, Keyboard, Lock, LockOpen, Maximize2, Minimize2, RefreshCw, ShieldCheck } from "lucide-react";
import { copyText, readClipboardText } from "./clipboard";
import type { RemoteDesktopConnectRequest } from "./connection-requests";
import { DesktopInput, DesktopKeyboard, guessLayout, wheelSteps } from "./desktop-keyboard";
import { type CursorShape, type DesktopCapabilities, type DesktopEvent, type DesktopOptions, type Refusal, desktopSize, splitUserName } from "./desktop-session";
import { formatBytes } from "./format";
import { matchesShortcut, usesMacShortcuts } from "./keyboard-shortcuts";
import { MenuButton } from "./Menu";
import { RemoteFramebufferQueue } from "./remote-desktop-framebuffer";
import { mapRemoteDesktopPoint, type RemoteDesktopPoint, remoteDesktopPointerPoint } from "./remote-desktop-input";
import { IS_TAURI } from "./runtime";
import type { SavedSession } from "./saved-session";
import { managerOf, storePassword } from "./saved-logins";
import type { TerminalStatus } from "./workspace-terminal";
import { t, tn } from "./i18n.ts";

type Stop = Refusal | { kind: "failed"; message: string } | { kind: "closed" };
type Copying = { name: string; done: number; total: number | null };
type SignIn = { username: string; domain?: string; password: string; remember: boolean };

/** A copy that the user asked for on the remote side may come this long after the keys. */
const COPY_WINDOW = 3000;
/** RDP servers read the clipboard and the keys on different ways. */
const CLIPBOARD_LEAD = 150;
/** Asks for a new size once the window rests. */
const RESIZE_REST = 250;

function cursorStyle(shape: CursorShape): string {
  if (shape.kind === "hidden") return "none";
  if (shape.kind === "default") return "default";
  const canvas = document.createElement("canvas");
  canvas.width = shape.width;
  canvas.height = shape.height;
  const pixels = new Uint8ClampedArray(shape.pixels.length / 2);
  for (let index = 0; index < pixels.length; index += 1) pixels[index] = Number.parseInt(shape.pixels.slice(index * 2, index * 2 + 2), 16);
  canvas.getContext("2d")?.putImageData(new ImageData(pixels, shape.width, shape.height), 0, 0);
  return `url(${canvas.toDataURL()}) ${shape.hotspotX} ${shape.hotspotY}, default`;
}

export function DesktopPane({
  workspaceId,
  savedId,
  attachSessionId,
  keepAliveRef,
  detached = false,
  request,
  options,
  sessions,
  onOpenTunnel,
  onCloseTunnel,
  onTunnelChange,
  tunnelOf,
  onStatusChange,
  onNativeTerminalId,
  onLearned,
  onNotice,
  onRequestSendFiles,
  onRequestSaveFiles,
  onRequestCancelFiles,
  onRequestSystemClient,
  onNeedsMainWindow,
  onPopOut,
}: {
  workspaceId: string;
  savedId?: string;
  /** Reattaches to an already-live helper session instead of starting a new one. */
  attachSessionId?: string;
  /** When true at unmount, detaches the channel without stopping the session or tunnel. */
  keepAliveRef?: MutableRefObject<boolean>;
  /** Renders inside a detached desktop window with privileged ops proxied to `main`. */
  detached?: boolean;
  request: RemoteDesktopConnectRequest;
  options: DesktopOptions;
  sessions: SavedSession[];
  /** Forwards a port of this computer through a saved SSH session, and tells it. */
  onOpenTunnel: (id: string, session: string, target: { host: string; port: number }) => Promise<number>;
  onCloseTunnel: (id: string) => void;
  onTunnelChange?: (workspaceId: string, tunnel: { id: string; port: number } | null) => void;
  /** The tunnel a session that comes back from its own window already uses. */
  tunnelOf?: (workspaceId: string) => { id: string; port: number } | undefined;
  onStatusChange: (workspaceId: string, status: TerminalStatus) => void;
  onNativeTerminalId: (workspaceId: string, terminalId: string | null) => void;
  /** What the user answered while it connected: a certificate, a user name, a way. */
  onLearned: (workspaceId: string, request: RemoteDesktopConnectRequest, options: DesktopOptions) => void;
  onNotice: (message: string) => void;
  onRequestSendFiles?: () => void;
  onRequestSaveFiles?: () => void;
  onRequestCancelFiles?: () => void;
  onRequestSystemClient?: () => void;
  onNeedsMainWindow?: () => void;
  onPopOut?: () => void;
}) {
  const { protocol } = request;
  const [round, setRound] = useState(0);
  const [phase, setPhase] = useState<"connecting" | "connected" | "reconnecting">("connecting");
  const [stop, setStop] = useState<Stop | null>(null);
  const [capabilities, setCapabilities] = useState<DesktopCapabilities | null>(null);
  const [screen, setScreen] = useState<{ width: number; height: number } | null>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const [cursor, setCursor] = useState("default");
  const [watching, setWatching] = useState(false);
  const [remoteText, setRemoteText] = useState<string | null>(null);
  const [remoteFiles, setRemoteFiles] = useState<{ count: number; bytes: number } | null>(null);
  const [copying, setCopying] = useState<Copying | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [sharing, setSharing] = useState(request.clipboardEnabled);

  const pane = useRef<HTMLDivElement>(null);
  const place = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const typing = useRef<HTMLTextAreaElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const session = useRef<string | null>(null);
  const tunnelPort = useRef<number | undefined>(undefined);
  const wanted = useRef({ request, options });
  const once = useRef<SignIn | null>(null);
  const copiedAt = useRef(0);
  const lastPoint = useRef<RemoteDesktopPoint | null>(null);
  const wheelRest = useRef(0);
  const viewOnly = Boolean(options.view_only) || watching;
  const live = phase === "connected" && !stop;

  const callbacks = useRef({
    onOpenTunnel,
    onCloseTunnel,
    onTunnelChange,
    tunnelOf,
    onStatusChange,
    onNativeTerminalId,
    onLearned,
    onNotice,
    onRequestSendFiles,
    onRequestSaveFiles,
    onRequestCancelFiles,
    onRequestSystemClient,
    onNeedsMainWindow,
  });
  useEffect(() => {
    callbacks.current = {
      onOpenTunnel,
      onCloseTunnel,
      onTunnelChange,
      tunnelOf,
      onStatusChange,
      onNativeTerminalId,
      onLearned,
      onNotice,
      onRequestSendFiles,
      onRequestSaveFiles,
      onRequestCancelFiles,
      onRequestSystemClient,
      onNeedsMainWindow,
    };
  });

  const [input] = useState(() => new DesktopInput((command, args) => session.current ? invoke(command, args.payload ? args : { sessionId: session.current, ...args }) : Promise.resolve(), (error) => callbacks.current.onNotice(String(error))));
  const [keyboard] = useState(() => new DesktopKeyboard(protocol, { mac: usesMacShortcuts(), physical: options.keyboard_layout !== undefined, layout: guessLayout(navigator.language) }, {
    key: (scancode, pressed) => input.push("remote_desktop_key", { scancode, pressed }),
    text: (text) => { if (session.current) input.push("remote_desktop_text", { payload: { sessionId: session.current, text } }); },
  }));

  /** Remembers an answer in the tab and its saved session, and connects again. */
  const again = useCallback((change: { request?: Partial<RemoteDesktopConnectRequest>; options?: Partial<DesktopOptions> } = {}, learned = true) => {
    // Only the main window may start a session.
    if (detached) return void callbacks.current.onNeedsMainWindow?.();
    const next = { request: { ...wanted.current.request, ...change.request }, options: { ...wanted.current.options, ...change.options } };
    wanted.current = next;
    if (learned && (change.request || change.options)) callbacks.current.onLearned(workspaceId, next.request, next.options);
    setStop(null);
    setRound((count) => count + 1);
  }, [detached, workspaceId]);

  useEffect(() => {
    if (!IS_TAURI) return;
    const { request: base, options: chosen } = wanted.current;
    const login = once.current;
    const target = { ...base, ...login && { username: login.username, domain: login.domain ?? base.domain } };
    let ended = false;
    let failure: string | null = null;
    let resizing: number | undefined;
    let able: DesktopCapabilities | null = null;
    let asked = "";
    const returning = attachSessionId !== undefined && round === 0;
    const resizeAfter = returning ? Date.now() + 500 : 0;
    const tell = (status: TerminalStatus) => callbacks.current.onStatusChange(workspaceId, status);
    const end = (why: Stop) => {
      if (detached && (why.kind === "signIn" || why.kind === "certificate" || why.kind === "unencrypted")) {
        callbacks.current.onNeedsMainWindow?.();
        return;
      }
      setStop((known) => known ?? why);
      if (why.kind !== "signIn") tell(why.kind === "closed" ? "closed" : "error");
    };
    setPhase(returning ? "connected" : "connecting");
    setCapabilities(null);
    setRemoteText(null);
    setRemoteFiles(null);
    setCopying(null);
    setCursor("default");
    if (!returning) tell("starting");
    if (!returning && protocol === "rdp" && (!target.username || !(login || target.credentialId))) {
      setStop({ kind: "signIn", again: false, needsName: true });
      return;
    }

    const measure = () => {
      const { clientWidth, clientHeight } = place.current!;
      setRoom({ width: clientWidth, height: clientHeight });
      return desktopSize(protocol, clientWidth, clientHeight, chosen.sharp ? window.devicePixelRatio : 1);
    };
    const resize = () => {
      const size = measure();
      window.clearTimeout(resizing);
      if (!size || chosen.fixed_size || !able?.serverResize) return;
      const delay = Math.max(RESIZE_REST, resizeAfter - Date.now());
      resizing = window.setTimeout(() => {
        const text = JSON.stringify(size);
        if (!session.current || text === asked) return;
        asked = text;
        void invoke("remote_desktop_resize", { sessionId: session.current, ...size }).catch(() => undefined);
      }, delay);
    };
    const frames = new RemoteFramebufferQueue(
      async (generation) => session.current ? invoke<ArrayBuffer>("remote_desktop_framebuffer", { sessionId: session.current, generation }) : new ArrayBuffer(0),
      ({ width, height, x, y, areaWidth, areaHeight, pixels }) => {
        const surface = canvas.current;
        const context = surface?.getContext("2d");
        if (!surface || !context) return;
        if (surface.width !== width || surface.height !== height) {
          surface.width = width;
          surface.height = height;
        }
        setScreen((known) => known?.width === width && known.height === height ? known : { width, height });
        context.putImageData(new ImageData(pixels, areaWidth, areaHeight), x, y);
      },
      (error) => {
        failure = String(error);
        if (!detached) void invoke("remote_desktop_stop", { sessionId: session.current }).catch(() => undefined);
        else callbacks.current.onNeedsMainWindow?.();
        end({ kind: "failed", message: failure });
      },
    );

    const events = new Channel<DesktopEvent>((message) => {
      if (ended) return;
      switch (message.event) {
        case "capabilities":
          able = message.payload.capabilities;
          setCapabilities(able);
          keyboard.physical = protocol === "rdp" && (chosen.keyboard_layout !== undefined || !able.typedText);
          resize();
          break;
        case "state": {
          const { state } = message.payload;
          if (state === "active") {
            setPhase("connected");
            tell("connected");
            once.current = null;
            if (login?.remember) {
              const credentialId = target.credentialId ?? `desktop.${savedId}`;
              void storePassword(credentialId, login.password, !target.credentialId).then(() => {
                wanted.current = { ...wanted.current, request: { ...wanted.current.request, credentialId } };
                callbacks.current.onLearned(workspaceId, wanted.current.request, wanted.current.options);
              }, (error) => callbacks.current.onNotice(t("The password could not be saved: {error}", { error: String(error) })));
            }
          } else if (state === "reconnecting") {
            frames.reset();
            input.clear();
            setPhase("reconnecting");
            tell("reconnecting");
          } else if (state === "failed" || state === "crashed") {
            frames.reset();
            end({ kind: "failed", message: failure ?? t("The connection ended without a reason.") });
          } else if (state === "stopped") {
            frames.reset();
            end({ kind: "closed" });
          }
          break;
        }
        case "refused":
          end(message.payload.refusal);
          break;
        case "framebuffer":
          frames.request(message.payload.generation);
          break;
        case "cursor":
          setCursor(cursorStyle(message.payload.shape));
          break;
        case "clipboard":
          if (Date.now() - copiedAt.current < COPY_WINDOW) void copyText(message.payload.text).catch(() => setRemoteText(message.payload.text));
          else setRemoteText(message.payload.text);
          break;
        case "files":
          setRemoteFiles(message.payload.total ? { count: message.payload.total, bytes: message.payload.files.reduce((sum, { size }) => sum + (size ?? 0), 0) } : null);
          break;
        case "fileProgress":
          setCopying(message.payload);
          break;
        case "filesSaved": {
          const { count, problem } = message.payload;
          setCopying(null);
          callbacks.current.onNotice(problem ? t("The copy stopped: {problem}", { problem }) : tn(count, "Saved {n} file.", "Saved {n} files."));
          break;
        }
        case "diagnostic":
          failure = message.payload.message;
          break;
      }
    });

    const kept = returning ? callbacks.current.tunnelOf?.(workspaceId) : undefined;
    const id = kept?.id ?? `desktop-${crypto.randomUUID()}`;
    const { through } = chosen;
    let attachSeq: number | null = null;
    let comingBack = returning;
    void (async () => {
      if (returning) {
        session.current = attachSessionId;
        tunnelPort.current = kept?.port;
        callbacks.current.onNativeTerminalId(workspaceId, attachSessionId);
        const seq = await invoke<number>("remote_desktop_attach", { sessionId: attachSessionId, onEvent: events }).catch(() => null);
        comingBack = false;
        if (seq === null) {
          // It ended in its own window: connect again, which only the main window may do.
          if (detached) callbacks.current.onNeedsMainWindow?.();
          else if (!ended) setRound((count) => count + 1);
          return;
        }
        attachSeq = seq;
        if (ended) return void invoke("remote_desktop_detach", { sessionId: attachSessionId, attachId: seq }).catch(() => undefined);
        frames.refresh();
        resize();
        return;
      }
      const port = through ? await callbacks.current.onOpenTunnel(id, through, { host: target.host, port: target.port }) : undefined;
      if (ended) {
        if (through) callbacks.current.onCloseTunnel(id);
        return;
      }
      tunnelPort.current = port;
      if (port !== undefined) callbacks.current.onTunnelChange?.(workspaceId, { id, port });
      const size = measure();
      // A VNC server hears about the size only later.
      if (protocol === "rdp" && !chosen.fixed_size) asked = JSON.stringify(size);
      const { sessionId, attachId } = await invoke<{ sessionId: string; attachId: number }>("remote_desktop_start", {
        request: {
          ...target,
          ...!chosen.fixed_size && size && { width: size.width, height: size.height },
          password: login?.password,
          trustedCertificate: chosen.trusted_certificate,
          keyboardLayout: protocol === "rdp" ? chosen.keyboard_layout ?? guessLayout(navigator.language) : undefined,
          viewOnly: chosen.view_only,
          tunnelPort: port,
        },
        onEvent: events,
      });
      if (ended) return void invoke("remote_desktop_stop", { sessionId }).catch(() => undefined);
      attachSeq = attachId;
      session.current = sessionId;
      callbacks.current.onNativeTerminalId(workspaceId, sessionId);
      frames.refresh();
      resize();
    })().catch((error) => { if (!ended) end({ kind: "failed", message: error instanceof Error ? error.message : String(error) }); });

    const observer = new ResizeObserver(resize);
    observer.observe(place.current!);
    const keepAlive = keepAliveRef;
    return () => {
      ended = true;
      window.clearTimeout(resizing);
      observer.disconnect();
      frames.dispose();
      input.clear();
      keyboard.releaseAll();
      // React's development mode mounts twice; a session that is still coming back must survive that.
      const preserve = detached || Boolean(keepAlive?.current) || comingBack;
      if (session.current) {
        if (preserve) {
          void invoke("remote_desktop_detach", { sessionId: session.current, attachId: attachSeq ?? undefined }).catch(() => undefined);
        } else {
          void invoke("remote_desktop_stop", { sessionId: session.current }).catch(() => undefined);
        }
      }
      session.current = null;
      attachSeq = null;
      tunnelPort.current = undefined;
      if (!preserve) {
        callbacks.current.onNativeTerminalId(workspaceId, null);
        if (through) {
          callbacks.current.onTunnelChange?.(workspaceId, null);
          callbacks.current.onCloseTunnel(id);
        }
      }
    };
  }, [attachSessionId, detached, input, keepAliveRef, keyboard, protocol, round, savedId, workspaceId]);

  // The keys go to the screen that just appeared, unless the user is in a field.
  useEffect(() => {
    const area = place.current;
    if (!live || !area) return;
    const seen = new IntersectionObserver(([entry]) => {
      const active = document.activeElement;
      if (entry?.isIntersecting && document.hasFocus() && !document.querySelector("dialog[open]") && (!active || active === document.body || active.closest(".terminal-tab, .session-row"))) typing.current?.focus({ preventScroll: true });
    });
    seen.observe(area);
    return () => seen.disconnect();
  }, [live]);

  const letGo = useCallback(() => {
    keyboard.releaseAll();
    if (lastPoint.current) input.push("remote_desktop_pointer", { ...lastPoint.current, buttons: 0 });
    lastPoint.current = null;
  }, [input, keyboard]);
  useEffect(() => {
    window.addEventListener("blur", letGo);
    const change = () => setFullscreen(document.fullscreenElement === pane.current);
    document.addEventListener("fullscreenchange", change);
    return () => {
      window.removeEventListener("blur", letGo);
      document.removeEventListener("fullscreenchange", change);
    };
  }, [letGo]);

  const canType = live && !viewOnly;
  const canShare = canType && sharing && capabilities?.clipboard === true;
  const act = (work: Promise<unknown>) => void work.catch((error) => onNotice(error instanceof Error ? error.message : String(error))).finally(() => typing.current?.focus({ preventScroll: true }));
  const sendClipboard = async () => {
    const text = await readClipboardText();
    if (!text || !session.current) return false;
    await invoke("remote_desktop_clipboard", { payload: { sessionId: session.current, text } });
    return true;
  };

  const keyDown = (event: React.KeyboardEvent) => {
    if (matchesShortcut(event.nativeEvent, "Ctrl+F6")) {
      event.preventDefault();
      event.stopPropagation();
      return bar.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
    }
    if (!canType) return;
    event.stopPropagation();
    const mod = (key: string) => matchesShortcut(event.nativeEvent, `Mod+${key}`);
    if (mod("C") || mod("X")) copiedAt.current = Date.now();
    if (canShare && mod("V") && !event.repeat) {
      event.preventDefault();
      act(sendClipboard().then((sent) => new Promise((resolve) => window.setTimeout(resolve, sent ? CLIPBOARD_LEAD : 0))).then(() => keyboard.combine(["ControlLeft", "KeyV"])));
      return;
    }
    if (keyboard.press(event.nativeEvent)) event.preventDefault();
  };
  const typed = () => {
    const field = typing.current;
    if (!field?.value) return;
    if (canType) keyboard.type(field.value);
    field.value = "";
  };

  const pointer = (event: React.PointerEvent<HTMLCanvasElement>, moved = false) => {
    if (!canType || !canvas.current) return;
    const bounds = canvas.current.getBoundingClientRect();
    const mapped = mapRemoteDesktopPoint(event.clientX, event.clientY, bounds, canvas.current.width, canvas.current.height);
    const point = remoteDesktopPointerPoint(mapped, lastPoint.current, event.buttons);
    if (!point) return;
    lastPoint.current = event.buttons ? mapped ?? lastPoint.current : null;
    input.push("remote_desktop_pointer", { ...point, buttons: event.buttons }, moved ? event.buttons : undefined);
  };
  const wheel = useCallback((event: WheelEvent) => {
    event.preventDefault();
    if (!canType || !canvas.current || event.ctrlKey || !event.deltaY) return;
    const point = mapRemoteDesktopPoint(event.clientX, event.clientY, canvas.current.getBoundingClientRect(), canvas.current.width, canvas.current.height);
    const { steps, rest } = wheelSteps(wheelRest.current, event.deltaY, event.deltaMode);
    wheelRest.current = rest;
    if (point && steps) input.push("remote_desktop_wheel", { ...point, delta: steps * 120 });
  }, [canType, input]);
  useEffect(() => {
    const surface = canvas.current;
    // React listens passively, and the page would scroll along.
    surface?.addEventListener("wheel", wheel, { passive: false });
    return () => surface?.removeEventListener("wheel", wheel);
  }, [wheel]);

  const openOutside = () => {
    if (detached) {
      callbacks.current.onRequestSystemClient?.();
      typing.current?.focus({ preventScroll: true });
      return;
    }
    act((async () => {
      const { request: now, options: { trusted_certificate, keyboard_layout, view_only, through } } = wanted.current;
      if (through && !tunnelPort.current) throw new Error(t("Connect first. The other program goes through the SSH session of this tab."));
      await invoke("remote_desktop_system_client", { request: { ...now, trustedCertificate: trusted_certificate, keyboardLayout: keyboard_layout, viewOnly: view_only, tunnelPort: tunnelPort.current } });
    })());
  };
  const sendFiles = () => {
    if (detached) {
      callbacks.current.onRequestSendFiles?.();
      typing.current?.focus({ preventScroll: true });
      return;
    }
    act((async () => {
      const paths = await invoke<string[]>("local_pick_upload_paths", { kind: "files" });
      if (!paths.length || !session.current) return;
      await invoke("remote_desktop_offer_files", { sessionId: session.current, paths });
      onNotice(tn(paths.length, "The file is ready. Paste in a folder of the remote computer.", "{n} files are ready. Paste in a folder of the remote computer."));
    })());
  };
  const saveFiles = () => {
    if (detached) {
      callbacks.current.onRequestSaveFiles?.();
      typing.current?.focus({ preventScroll: true });
      return;
    }
    act((async () => {
      const folder = await invoke<string | null>("local_pick_folder", { title: t("Save the remote files in") });
      if (folder && session.current) await invoke("remote_desktop_save_files", { sessionId: session.current, folder });
    })());
  };
  const toggleFullscreen = () => act(document.fullscreenElement ? document.exitFullscreen() : pane.current!.requestFullscreen());

  // A picture that almost fills the tab stays sharp: it is not stretched by a pixel or two.
  const density = options.sharp ? window.devicePixelRatio : 1;
  const exact = screen && Math.abs(room.width - screen.width / density) < 3 && Math.abs(room.height - screen.height / density) < 3 && { width: screen.width / density, height: screen.height / density, placeSelf: "start" };
  const encrypted = capabilities?.transportEncrypted;
  const tone = !capabilities ? null : options.through && !encrypted ? { icon: Lock, text: t("Encrypted by SSH"), className: "" } : !encrypted ? { icon: LockOpen, text: t("Not encrypted"), className: "web-plain" } : options.trusted_certificate ? { icon: ShieldCheck, text: t("Certificate trusted by you"), className: "web-trusted" } : { icon: Lock, text: t("Encrypted"), className: "" };
  const Tone = tone?.icon;
  const name = protocol.toUpperCase();
  const keys = (label: string, combination: string[]) => ({ label, disabled: !canType, onSelect: () => { keyboard.combine(combination); typing.current?.focus(); } });

  return <div className="web-pane desktop-pane" ref={pane}>
    <div className="web-bar" ref={bar} role="toolbar" aria-label={t("{name} session", { name })}>
      <button type="button" className="icon-button" aria-label={t("Connect again")} title={capabilities && !capabilities.serverResize && !options.fixed_size ? t("Connect again in the size of this tab") : t("Connect again")} onClick={() => again()}><RefreshCw size={14} className={!stop && phase !== "connected" ? "spin" : undefined} /></button>
      {tone && Tone && <span className={`web-tone ${tone.className}`} title={tone.text}><Tone size={13} aria-hidden="true" /><span>{tone.text}</span></span>}
      <span className="desktop-title">{request.host}{screen && live && <small> {screen.width} × {screen.height}</small>}{viewOnly && <small> {t("· view only")}</small>}</span>
      <MenuButton className="icon-button" label={t("Send keys")} items={[
        keys("Ctrl+Alt+Delete", ["ControlLeft", "AltLeft", "Delete"]),
        keys(t("Windows key"), ["MetaLeft"]),
        keys("Alt+Tab", ["AltLeft", "Tab"]),
        keys("Alt+F4", ["AltLeft", "F4"]),
        keys("Ctrl+Escape", ["ControlLeft", "Escape"]),
        keys(t("Print Screen"), ["PrintScreen"]),
      ]}><Keyboard size={14} /></MenuButton>
      <MenuButton className="icon-button" label={t("Clipboard and files")} items={[
        { label: t("Type the clipboard text"), hint: t("Also works on a sign-in screen"), disabled: !canType, onSelect: () => act(readClipboardText().then((text) => keyboard.type(text))) },
        ...sharing ? [
          { label: t("Send the clipboard text"), disabled: !canShare, onSelect: () => act(sendClipboard()) },
          { label: t("Copy the remote text"), disabled: remoteText === null, onSelect: () => act(copyText(remoteText ?? "").then(() => setRemoteText(null))) },
          ...capabilities?.files ? [
            { label: t("Send files…"), separated: true, disabled: !canShare, onSelect: sendFiles },
            { label: remoteFiles ? tn(remoteFiles.count, "Save {n} remote file…", "Save {n} remote files…") : t("Save remote files…"), hint: remoteFiles ? formatBytes(remoteFiles.bytes) : t("Copy them there first"), disabled: !remoteFiles || !!copying, onSelect: saveFiles },
          ] : [],
        ] : [{ label: protocol === "rdp" ? t("Share clipboard and files") : t("Share the clipboard"), hint: t("Connects again"), separated: true, disabled: Boolean(options.view_only), onSelect: () => { setSharing(true); again({ request: { clipboardEnabled: true } }, false); } }],
      ]}>{remoteText !== null || remoteFiles ? <ClipboardCopy size={14} className="desktop-news" /> : <Clipboard size={14} />}</MenuButton>
      <button type="button" className="icon-button" aria-label={t("View only")} title={options.view_only ? t("View only, chosen in the session") : t("View only")} aria-pressed={viewOnly} disabled={Boolean(options.view_only)} onClick={() => { letGo(); setWatching((on) => !on); }}><Eye size={14} /></button>
      <button type="button" className="icon-button" aria-label={t("Open in the app of this computer")} title={t("Open in the app of this computer")} onClick={openOutside}><AppWindow size={14} /></button>
      {IS_TAURI && !detached && live && onPopOut && <button type="button" className="icon-button" aria-label={t("Move to its own window")} title={t("Move to its own window")} onClick={onPopOut}><ExternalLink size={14} /></button>}
      <button type="button" className="icon-button" aria-label={fullscreen ? t("Leave full screen") : t("Full screen")} title={fullscreen ? t("Leave full screen") : t("Full screen")} onClick={toggleFullscreen}>{fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button>
    </div>
    {copying && <div className="web-blocked" role="status">
      <span>{t("Saving {name}", { name: copying.name })} <small>{copying.total === null ? formatBytes(copying.done) : t("{done} of {total}", { done: formatBytes(copying.done), total: formatBytes(copying.total) })}</small></span>
      <button type="button" className="outline-button" onClick={() => {
        if (detached) callbacks.current.onRequestCancelFiles?.();
        else void invoke("remote_desktop_save_files", { sessionId: session.current, folder: null }).catch(() => undefined);
      }}>{t("Cancel")}</button>
    </div>}
    <div className="desktop-screen" ref={place}>
      <canvas ref={canvas} hidden={!!stop || !screen} className={phase === "connected" ? undefined : "desktop-stale"} style={{ ...exact || { width: "100%", height: "100%" }, cursor: viewOnly ? "default" : cursor }}
        onPointerDown={(event) => { event.preventDefault(); typing.current?.focus({ preventScroll: true }); event.currentTarget.setPointerCapture(event.pointerId); pointer(event); }}
        onPointerMove={(event) => pointer(event, true)} onPointerUp={(event) => pointer(event)} onPointerCancel={(event) => pointer(event)}
        onContextMenu={(event) => event.preventDefault()} />
      {/* The characters come from here, so input methods and dead keys work. */}
      {live && <textarea ref={typing} className="desktop-typing" aria-label={t("Remote screen of {host}. Press Ctrl+F6 to leave it.", { host: request.host })} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false}
        onKeyDown={keyDown} onKeyUp={(event) => { if (canType) keyboard.lift(event.nativeEvent); }} onBlur={() => keyboard.releaseAll()}
        onInput={(event) => { if (!(event.nativeEvent as InputEvent).isComposing) typed(); }} onCompositionEnd={typed} onPaste={(event) => event.preventDefault()} />}
      {!stop && phase !== "connected" && <p className="web-waiting" role="status">{!IS_TAURI ? t("Remote desktops need the desktop app.") : phase === "reconnecting" ? t("Connecting again…") : options.through ? t("Connecting through the SSH session…") : t("Connecting to {host}…", { host: request.host })}</p>}
      {stop?.kind === "certificate" ? <Certificate host={request.host} refused={stop} onTrust={() => again({ options: { trusted_certificate: stop.fingerprint } })} onAgain={() => again()} /> : stop?.kind === "unencrypted" ? <Unencrypted host={request.host} sessions={sessions} onThrough={(through) => again({ options: { through } })} onAccept={() => again({ request: { allowInsecureVnc: true } })} /> : stop?.kind === "signIn" ? <SignInCard key={round} request={wanted.current.request} asked={stop} canRemember={Boolean(savedId) && !managerOf(request.credentialId ?? "")} onAnswer={(login) => {
          once.current = login;
          const { username, domain } = login;
          again(username === (request.username || "") && !domain ? {} : { request: { username, ...domain && { domain } } });
        }} /> : stop && <div className="web-card" role="alert">
          <strong>{stop.kind === "closed" ? t("The session ended") : t("The remote desktop did not open")}</strong>
          {stop.kind === "failed" && <p>{stop.message}</p>}
          <div>
            <button type="button" className="primary-button" onClick={() => again()}>{t("Connect again")}</button>
            {stop.kind === "failed" && !options.through && <button type="button" className="outline-button" onClick={openOutside}>{t("Open in the app of this computer")}</button>}
          </div>
        </div>}
    </div>
  </div>;
}

function Certificate({ host, refused, onTrust, onAgain }: { host: string; refused: Extract<Refusal, { kind: "certificate" }>; onTrust: () => void; onAgain: () => void }) {
  return <div className="web-card" role="alert">
    <strong>{refused.changed ? t("The certificate of this computer changed") : t("The certificate is not trusted")}</strong>
    <p>{refused.changed ? <>{t("{host} shows another certificate than the one you trusted. Someone may be reading along. MobaRust did not send your password.", { host })}</> : <>{t("{host}: {reason}. This is usual for a computer that made its own certificate. Compare the fingerprint with the one shown on that computer.", { host, reason: refused.reason })}</>}</p>
    <span>{t("Fingerprint (SHA-256)")}</span>
    <code>{refused.fingerprint}</code>
    <div>{refused.changed ? <button type="button" className="outline-button" onClick={onAgain}>{t("Try again")}</button> : <button type="button" className="primary-button" onClick={onTrust}>{t("Trust this certificate")}</button>}</div>
    <p>{refused.changed ? t("Did the owner replace it? Edit the saved session, open Remote desktop and press Forget it.") : t("MobaRust will then accept only this certificate for this session.")}</p>
  </div>;
}

function Unencrypted({ host, sessions, onThrough, onAccept }: { host: string; sessions: SavedSession[]; onThrough: (session: string) => void; onAccept: () => void }) {
  const servers = sessions.filter(({ protocol }) => protocol === "SSH");
  const [through, setThrough] = useState(servers[0]?.id ?? "");
  return <div className="web-card" role="alert">
    <strong>{t("{host} offers no encryption", { host })}</strong>
    <p>{t("Anyone on the way could see the screen and everything you type. MobaRust did not send your password.")}</p>
    {servers.length > 0 && <>
      <label>{t("Go through an SSH session, which encrypts the way to its server")}<select value={through} onChange={(event) => setThrough(event.target.value)}>{servers.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label>
      <div><button type="button" className="primary-button" onClick={() => onThrough(through)}>{t("Connect through SSH")}</button></div>
    </>}
    <div><button type="button" className="outline-button danger-button" onClick={onAccept}>{t("Connect without encryption")}</button></div>
  </div>;
}

function SignInCard({ request, asked, canRemember, onAnswer }: { request: RemoteDesktopConnectRequest; asked: Extract<Refusal, { kind: "signIn" }>; canRemember: boolean; onAnswer: (login: SignIn) => void }) {
  const withName = request.protocol === "rdp" || asked.needsName;
  const [user, setUser] = useState(request.domain ? `${request.domain}\\${request.username}` : request.username);
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onAnswer({ ...splitUserName(user), password, remember });
  };
  return <form className="web-card" onSubmit={submit}>
    <strong>{t("Sign in to {host}", { host: request.host })}</strong>
    {asked.again && <p role="alert">{t("The computer refused the last {what}.", { what: withName ? t("name or password") : t("password") })}</p>}
    {withName && <label>{t("User name")}<input autoFocus={!user} required value={user} onChange={(event) => setUser(event.target.value)} placeholder={request.protocol === "rdp" ? t("name or DOMAIN\\name") : undefined} autoComplete="off" autoCapitalize="off" spellCheck={false} /></label>}
    <label>{t("Password")}<input autoFocus={!withName || !!user} type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="off" /></label>
    {canRemember && <label className="quick-connect-check-row"><input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} /><span>{t("Remember the password in the vault")}</span></label>}
    <div><button type="submit" className="primary-button">{t("Sign in")}</button></div>
  </form>;
}
