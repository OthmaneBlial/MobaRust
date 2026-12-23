import assert from "node:assert/strict";
import {
  experimentalDesktopTargetError,
  EXPERIMENTAL_VNC_TARGET_ERROR,
  isLoopbackIpLiteral,
} from "../src/connection-safety.ts";
import { parseQuickConnectUri } from "../src/connection-uri.ts";
import {
  parseRemoteDesktopProfile,
  remoteDesktopCanResize,
  remoteDesktopCanReceiveClipboard,
  remoteDesktopCanSendClipboard,
  remoteDesktopTransportLabel,
  supportsNativeRdpClipboard,
} from "../src/remote-desktop-profile.ts";
import {
  formatSessionEnvironment,
  parseSessionEnvironment,
  terminalTypeOf,
  withTerminalType,
} from "../src/session-environment.ts";
import { createTerminalHttpLinkProvider, findTerminalHttpUrls, linkLabel, misleadingHost, webAddress } from "../src/terminal-links.ts";
import { isMultilineTerminalPaste, shouldConfirmTerminalPaste } from "../src/terminal-paste.ts";
import { prepareTerminalPaste, settleTerminalWrites } from "../src/terminal-input.ts";
import { MAX_TERMINAL_TITLE_LENGTH, sanitizeTerminalTitle } from "../src/terminal-title.ts";
import { isCurrentSessionRequest } from "../src/session-request.ts";
import { terminalFontSizeAfterZoom } from "../src/terminal-zoom.ts";
import {
  boundedRemoteDesktopSize,
  enqueueRemoteDesktopPointer,
  fittedRemoteViewport,
  MAX_REMOTE_DESKTOP_POINTER_QUEUE_ITEMS,
  mapRemoteDesktopPoint,
  remoteDesktopKeyCode,
  rdpExtendedScancode,
  remoteDesktopKeyState,
  remoteDesktopPointerPoint,
  remoteDesktopSizeChanged,
  vncKeysymForText,
} from "../src/remote-desktop-input.ts";
import { applyRemoteEditorInput, countTextMatches, highlightRemoteCode, remoteEditorLanguage, remoteEditorSaveNotice, reloadRemoteEditorDocument, replaceTextMatches } from "../src/remote-editor.ts";
import { isRemoteMonitorRefreshInterval, REMOTE_MONITOR_REFRESH_INTERVALS } from "../src/remote-monitor.ts";
import { remoteChildPath, remoteParentPath } from "../src/remote-path.ts";
import { quoteRemotePromptPath } from "../src/remote-prompt.ts";
import { dropHitsPanel, MAX_DROPPED_UPLOADS, normalizeDroppedUploadPaths } from "../src/transfer-input.ts";
import {
  preserveRemoteDesktopError,
  REMOTE_DESKTOP_FALLBACK_ERROR,
} from "../src/remote-desktop-errors.ts";

assert.equal(rdpExtendedScancode(0x48), 0x148);
const bounds = { left: 620, top: 52, right: 920, bottom: 580 };
assert.equal(dropHitsPanel({ x: 1240, y: 104 }, bounds, 2, true), true);
assert.equal(dropHitsPanel({ x: 1239, y: 104 }, bounds, 2, true), false);
assert.equal(dropHitsPanel({ x: 1500, y: 1160 }, bounds, 2, true), false);
assert.equal(dropHitsPanel({ x: 620, y: 535 }, bounds, 1, false), true);
assert.equal(dropHitsPanel({ x: 920, y: 535 }, bounds, 1, false), false);
assert.equal(dropHitsPanel({ x: 620, y: 535 }, bounds, 2, false), true);
assert.equal(dropHitsPanel({ x: 619, y: 535 }, bounds, 2, false), false);
assert.equal(dropHitsPanel({ x: 920, y: 535 }, bounds, 2, false), false);
assert.equal(remoteDesktopKeyCode("rdp", "ArrowUp", "ArrowUp"), 0x148);
assert.equal(remoteDesktopKeyCode("rdp", "NumpadEnter", "Enter"), 0x11c);
assert.equal(remoteDesktopKeyCode("rdp", "Pause", "Pause"), null);
assert.equal(remoteDesktopKeyCode("vnc", "F1", "F1"), 0xffbe);
assert.equal(remoteDesktopKeyCode("vnc", "Numpad7", "7"), 0xffb7);
assert.equal(remoteDesktopKeyCode("vnc", "KeyA", "a"), 0x61);
assert.equal(vncKeysymForText("é"), 0xe9);
assert.equal(vncKeysymForText("€"), 0x010020ac);
assert.equal(vncKeysymForText("😀"), 0x0101f600);
assert.equal(vncKeysymForText("ab"), null);
assert.equal(isMultilineTerminalPaste("single line"), false);
assert.equal(isMultilineTerminalPaste("first\nsecond"), true);
assert.equal(isMultilineTerminalPaste("first\rsecond"), true);
assert.equal(isMultilineTerminalPaste("first\u2028second"), true);
assert.equal(isMultilineTerminalPaste("first\u2029second"), true);
assert.equal(shouldConfirmTerminalPaste("first\nsecond", true), true);
assert.equal(shouldConfirmTerminalPaste("single line", true), false);
assert.equal(shouldConfirmTerminalPaste("first\nsecond", false), false);
assert.equal(prepareTerminalPaste("first\r\nsecond\nthird", false), "first\rsecond\rthird");
assert.equal(prepareTerminalPaste("first\nsecond", true), "\x1b[200~first\rsecond\x1b[201~");
{
  let finishPending;
  let settled = false;
  const pending = new Promise((resolve) => { finishPending = resolve; });
  const result = settleTerminalWrites([Promise.reject(new Error("disconnected")), pending])
    .catch((error) => { settled = true; assert.equal(error.message, "disconnected"); });
  await Promise.resolve();
  assert.equal(settled, false, "a failed broadcast must await other writes");
  finishPending();
  await result;
  assert.equal(settled, true);
  await settleTerminalWrites([Promise.resolve(), Promise.resolve()]);
}
assert.equal(vncKeysymForText("\u0001"), null);

const hostile = '<img src=x onerror="alert(1)"><script>alert(2)</script>&lt;already-encoded&gt;';
assert.equal(remoteEditorSaveNotice("/config.ini"), "Saved /config.ini.");
const cleanupNotice = remoteEditorSaveNotice("/config.ini", true);
assert.equal(cleanupNotice.startsWith("Saved /config.ini."), true, "cleanup trouble must not report the acknowledged save as failed");
assert.equal(cleanupNotice.includes("Backup cleanup could not be confirmed"), true);
assert.equal(cleanupNotice.includes("Inspect nearby .mobarust-edit-backup files"), true);
for (const language of ["plain", "shell", "json", "yaml", "ini"]) {
  const rendered = highlightRemoteCode(hostile, language);
  assert.equal(rendered.includes("<img"), false, `${language} must not emit an image element`);
  assert.equal(rendered.includes("<script"), false, `${language} must not emit a script element`);
  assert.equal(rendered.includes('onerror="'), false, `${language} must not emit an event attribute`);
  assert.equal(rendered.includes("&lt;img"), true, `${language} must retain escaped remote markup`);
}

const highlighted = highlightRemoteCode('<script>ssh $USER --port=22</script>', "shell");
assert.equal(highlighted.includes('<span class="remote-editor-token-command">ssh</span>'), true);
assert.equal(highlighted.includes("<script"), false);
assert.equal(highlightRemoteCode("can't", "json"), "can&#39;t");
assert.equal(highlightRemoteCode("42", "json"), '<span class="remote-editor-token-number">42</span>');

assert.equal(remoteEditorLanguage("/tmp/settings.json"), "json");
assert.equal(remoteEditorLanguage("/tmp/SETTINGS.INI"), "ini");
assert.equal(remoteEditorLanguage("/tmp/profile"), "shell");
assert.equal(countTextMatches("İx.x", "x", false), 2);
assert.equal(replaceTextMatches("İx.x", "x", "$&", false), "İ$&.$&");
assert.equal(replaceTextMatches("İx.x", ".", "!", false), "İx!x");
assert.equal(replaceTextMatches("A a", "a", "b", true), "A b");
assert.equal(applyRemoteEditorInput("café\r\nsecond line\r\n", "Zcafé\nsecond line\n"), "Zcafé\r\nsecond line\r\n");
assert.equal(applyRemoteEditorInput("a\rb\r", "a\nb!\n"), "a\rb!\r");
assert.equal(applyRemoteEditorInput("a\nb\n", "a\nb!\n"), "a\nb!\n");
assert.equal(applyRemoteEditorInput("", "replacement\nline\n", "source\r\n"), "replacement\r\nline\r\n");
const mixedEndings = "café\r\nold\nthird\r\nlast\r";
assert.equal(applyRemoteEditorInput(mixedEndings, "café\nold\nthird\nlast\n"), mixedEndings);
assert.equal(applyRemoteEditorInput(mixedEndings, "café\nupdated\nadded\nthird\nlast\n"), "café\r\nupdated\nadded\nthird\r\nlast\r");
assert.equal(applyRemoteEditorInput(mixedEndings, "café\nthird\nlast\n"), "café\r\nthird\r\nlast\r");
assert.equal(applyRemoteEditorInput("a\rX\nb", "a\n\nb"), "a\r\r\nb");
assert.deepEqual(REMOTE_MONITOR_REFRESH_INTERVALS, [15, 30, 60]);
assert.equal(isRemoteMonitorRefreshInterval(15), true);
assert.equal(isRemoteMonitorRefreshInterval(60), true);
assert.equal(isRemoteMonitorRefreshInterval(5), false);
assert.equal(isRemoteMonitorRefreshInterval(61), false);
assert.equal(remoteParentPath("/"), "/");
assert.equal(remoteParentPath("/file"), "/");
assert.equal(remoteParentPath("/tmp/"), "/");
assert.equal(remoteParentPath("/tmp/file "), "/tmp");
assert.equal(remoteParentPath("."), "..");
assert.equal(remoteParentPath(".."), "../..");
assert.equal(remoteParentPath("../.."), "../../..");
assert.equal(remoteParentPath("../folder"), "..");
assert.equal(remoteParentPath("./file"), ".");
assert.equal(remoteParentPath("file"), ".");
assert.equal(remoteChildPath("/", "renamed "), "/renamed ");
assert.equal(remoteChildPath(".", "renamed"), "./renamed");
assert.equal(remoteChildPath("/tmp/", "renamed"), "/tmp/renamed");
assert.equal(isCurrentSessionRequest(3, 3, "ssh-current", "ssh-current"), true);
assert.equal(isCurrentSessionRequest(2, 3, "ssh-current", "ssh-current"), false);
assert.equal(isCurrentSessionRequest(3, 3, "ssh-old", "ssh-current"), false);

assert.equal(isLoopbackIpLiteral("127.0.0.1"), true);
assert.equal(isLoopbackIpLiteral("127.0.0.42"), true);
assert.equal(isLoopbackIpLiteral("::1"), true);
assert.equal(isLoopbackIpLiteral("localhost"), false);
// RFC 5737 documentation address, built so it is not a literal.
assert.equal(isLoopbackIpLiteral([192, 0, 2, 10].join(".")), false);
assert.equal(
  experimentalDesktopTargetError("rdp", "example.invalid"),
  null,
);
assert.equal(
  experimentalDesktopTargetError("vnc", "example.invalid"),
  EXPERIMENTAL_VNC_TARGET_ERROR,
);
assert.equal(experimentalDesktopTargetError("vnc", "example.invalid", true), null);
assert.equal(experimentalDesktopTargetError("vnc", "::1"), null);
assert.equal(experimentalDesktopTargetError("ssh", "example.invalid"), null);
assert.equal(supportsNativeRdpClipboard("Win32"), true);
assert.equal(supportsNativeRdpClipboard("MacIntel"), false);
assert.equal(supportsNativeRdpClipboard("Linux x86_64"), false);
assert.equal(supportsNativeRdpClipboard(""), false);
assert.equal(
  supportsNativeRdpClipboard(undefined),
  Boolean(globalThis.navigator?.platform.startsWith("Win")),
);
assert.equal(remoteDesktopTransportLabel(null), "Transport status unavailable");
assert.equal(remoteDesktopTransportLabel({ serverResize: true, clipboard: false, transportEncrypted: true }), "TLS transport");
assert.equal(remoteDesktopTransportLabel({ serverResize: false, clipboard: true, transportEncrypted: false }), "Unencrypted transport");
assert.equal(remoteDesktopCanResize("rdp", { serverResize: true, clipboard: false, transportEncrypted: true }), true);
assert.equal(remoteDesktopCanResize("rdp", null), false);
assert.equal(remoteDesktopCanResize("vnc", { serverResize: true, clipboard: true, transportEncrypted: false }), false);
assert.equal(remoteDesktopCanResize("rdp", { serverResize: false, clipboard: true, transportEncrypted: true }), false);
assert.equal(remoteDesktopCanSendClipboard("rdp", true, { serverResize: true, clipboard: true, transportEncrypted: true }), true);
assert.equal(remoteDesktopCanSendClipboard("rdp", false, { serverResize: true, clipboard: true, transportEncrypted: true }), false);
assert.equal(remoteDesktopCanSendClipboard("rdp", true, { serverResize: true, clipboard: false, transportEncrypted: true }), false);
assert.equal(remoteDesktopCanSendClipboard("vnc", true, { serverResize: false, clipboard: true, transportEncrypted: false }), true);
assert.equal(remoteDesktopCanSendClipboard("vnc", false, { serverResize: false, clipboard: true, transportEncrypted: false }), false);
assert.equal(remoteDesktopCanReceiveClipboard("rdp", true, { serverResize: true, clipboard: true, transportEncrypted: true }), true);
assert.equal(remoteDesktopCanReceiveClipboard("rdp", false, { serverResize: true, clipboard: true, transportEncrypted: true }), false);
assert.equal(remoteDesktopCanReceiveClipboard("vnc", true, { serverResize: false, clipboard: false, transportEncrypted: false }), false);
assert.equal(remoteDesktopCanReceiveClipboard("vnc", true, null), false);

assert.deepEqual(
  parseRemoteDesktopProfile("RDP", {
    domain: "WORKGROUP",
    width: "1920",
    height: "1080",
    colorDepth: "32",
    vncQuality: undefined,
  }),
  {
    ok: true,
    profile: {
      domain: "WORKGROUP",
      gateway: null,
      width: 1920,
      height: 1080,
      color_depth: 32,
      audio_enabled: false,
      clipboard_enabled: false,
      vnc_quality: "balanced",
      allow_insecure_vnc: false,
      reconnect_enabled: true,
      reconnect_attempts: 3,
    },
  },
);
assert.deepEqual(
  parseRemoteDesktopProfile("VNC", {
    domain: "ignored",
    width: "1280",
    height: "720",
    colorDepth: "24",
    vncQuality: "low-latency",
  }),
  {
    ok: true,
    profile: {
      domain: null,
      gateway: null,
      width: 1280,
      height: 720,
      color_depth: 24,
      audio_enabled: false,
      clipboard_enabled: false,
      vnc_quality: "low-latency",
      allow_insecure_vnc: false,
      reconnect_enabled: true,
      reconnect_attempts: 3,
    },
  },
);
assert.equal(
  parseRemoteDesktopProfile("VNC", {
    domain: "",
    width: "1280",
    height: "720",
    colorDepth: "24",
    vncQuality: "balanced",
    allowInsecureVnc: true,
  }).profile.allow_insecure_vnc,
  true,
);
assert.deepEqual(
  parseRemoteDesktopProfile("VNC", {
    domain: "",
    width: "1280",
    height: "720",
    colorDepth: "24",
    vncQuality: "balanced",
    clipboardEnabled: true,
  }).profile,
  {
    domain: null,
    gateway: null,
    width: 1280,
    height: 720,
    color_depth: 24,
    audio_enabled: false,
    clipboard_enabled: true,
    vnc_quality: "balanced",
    allow_insecure_vnc: false,
    reconnect_enabled: true,
    reconnect_attempts: 3,
  },
);
assert.match(
  parseRemoteDesktopProfile("RDP", { domain: "", width: "319", height: "720", colorDepth: "32", vncQuality: "balanced" }).error,
  /resolution/,
);
assert.match(
  parseRemoteDesktopProfile("RDP", { domain: "", width: "1280", height: "720", colorDepth: "24", vncQuality: "balanced" }).error,
  /color depth/,
);
assert.match(
  parseRemoteDesktopProfile("RDP", { domain: "WORK\u0000GROUP", width: "1280", height: "720", colorDepth: "32", vncQuality: "balanced" }).error,
  /domain/,
);
assert.match(
  parseRemoteDesktopProfile("VNC", { domain: "", width: "1280", height: "720", colorDepth: "24", vncQuality: "unsupported" }).error,
  /quality/,
);
assert.deepEqual(
  parseRemoteDesktopProfile("RDP", {
    domain: "",
    width: "1280",
    height: "720",
    colorDepth: "32",
    vncQuality: "balanced",
    reconnectEnabled: false,
    reconnectAttempts: "10",
  }).profile,
  {
    domain: null,
    gateway: null,
    width: 1280,
    height: 720,
    color_depth: 32,
    audio_enabled: false,
    clipboard_enabled: false,
    vnc_quality: "balanced",
    allow_insecure_vnc: false,
    reconnect_enabled: false,
    reconnect_attempts: 10,
  },
);
assert.deepEqual(
  parseRemoteDesktopProfile("RDP", {
    domain: "",
    gatewayEndpoint: "rdg.example.com:443",
    gatewayUsername: "gateway-user",
    gatewayCredentialRef: "rdg-password",
    width: "1280",
    height: "720",
    colorDepth: "32",
    vncQuality: "balanced",
  }).profile.gateway,
  {
    endpoint: "rdg.example.com:443",
    username: "gateway-user",
    credential_ref: "rdg-password",
  },
);
assert.match(
  parseRemoteDesktopProfile("RDP", {
    domain: "",
    gatewayEndpoint: "rdg.example.com",
    gatewayUsername: "gateway-user",
    gatewayCredentialRef: "rdg-password",
    width: "1280",
    height: "720",
    colorDepth: "32",
    vncQuality: "balanced",
  }).error,
  /gateway endpoint/,
);
assert.match(
  parseRemoteDesktopProfile("VNC", { domain: "", width: "1280", height: "720", colorDepth: "24", vncQuality: "balanced", reconnectAttempts: "11" }).error,
  /Reconnect attempts/,
);

assert.deepEqual(parseQuickConnectUri("ops@server.example:2222"), {
  protocol: "ssh", host: "server.example", port: 2222, username: "ops",
});
assert.deepEqual(parseQuickConnectUri("ops@[::1]:22631"), {
  protocol: "ssh", host: "::1", port: 22631, username: "ops",
});
assert.throws(() => parseQuickConnectUri("ops:secret@localhost:22"), /Passwords in URIs/);
assert.throws(() => parseQuickConnectUri("ops@exam\nple.invalid:22"), /address is invalid/);
assert.deepEqual(parseQuickConnectUri("rdp://fixture@[::1]:3389"), {
  protocol: "rdp",
  host: "::1",
  port: 3389,
  username: "fixture",
});
assert.deepEqual(parseQuickConnectUri("rdp://fixture@example.invalid:3389"), {
  protocol: "rdp",
  host: "example.invalid",
  port: 3389,
  username: "fixture",
});
// The address is only read here. The dialog refuses it until unencrypted VNC is allowed.
const remoteVnc = parseQuickConnectUri("vnc://viewer@example.invalid:5900");
assert.equal(experimentalDesktopTargetError(remoteVnc.protocol, remoteVnc.host), EXPERIMENTAL_VNC_TARGET_ERROR);
assert.equal(experimentalDesktopTargetError(remoteVnc.protocol, remoteVnc.host, true), null);
assert.throws(
  () => parseQuickConnectUri("rdp://fixture:secret@127.0.0.1:3389"),
  /Passwords in URIs are not accepted/,
);

assert.equal(
  preserveRemoteDesktopError("RDP certificate validation failed"),
  "RDP certificate validation failed",
);
assert.equal(preserveRemoteDesktopError(null), REMOTE_DESKTOP_FALLBACK_ERROR);

assert.deepEqual(parseSessionEnvironment("TERM=xterm-256color\nLANG=C.UTF-8\n"), [
  ["TERM", "xterm-256color"],
  ["LANG", "C.UTF-8"],
]);
assert.equal(
  formatSessionEnvironment([["TERM", "xterm-256color"], ["LANG", "C.UTF-8"]]),
  "TERM=xterm-256color\nLANG=C.UTF-8",
);
assert.equal(terminalTypeOf("LANG=C\r\nTERM=vt100\r\nXTERM=no"), "vt100");
assert.equal(terminalTypeOf("XTERM=no"), "");
assert.equal(withTerminalType("LANG=C\n\nTERM=vt100\nXTERM=no", "vt220"), "TERM=vt220\nLANG=C\nXTERM=no");
assert.equal(withTerminalType("TERM=vt100\nLANG=C", ""), "LANG=C");
assert.throws(() => parseSessionEnvironment("BAD-NAME=value"), /shell-safe NAME/);
assert.throws(() => parseSessionEnvironment("TERM=first\nTERM=second"), /unique/);
assert.throws(() => parseSessionEnvironment("TERM=bad\u0000value"), /invalid or too long/);
assert.throws(() => parseSessionEnvironment("TERM"), /NAME=value/);

assert.deepEqual(
  normalizeDroppedUploadPaths(["/tmp/a ", "", "   ", "/tmp/a", "/tmp/a ", "/tmp/b"]),
  ["/tmp/a ", "/tmp/a", "/tmp/b"],
);
const maximumDrop = Array.from({ length: MAX_DROPPED_UPLOADS }, (_, index) => `/tmp/${index}`);
assert.deepEqual(normalizeDroppedUploadPaths([...maximumDrop, maximumDrop[0]]), maximumDrop);
assert.equal(normalizeDroppedUploadPaths([...maximumDrop, "/tmp/extra"]), null);

assert.deepEqual(findTerminalHttpUrls("See https://example.com/docs, then http://127.0.0.1:8080/ready."), [
  { text: "https://example.com/docs", start: 4, end: 28 },
  { text: "http://127.0.0.1:8080/ready", start: 35, end: 62 },
]);
assert.deepEqual(findTerminalHttpUrls("Do not open http://user:password@example.com or javascript:alert(1)."), []);
assert.equal(
  findTerminalHttpUrls(Array.from({ length: 20 }, (_, index) => `https://example.com/${index}`).join(" ")).length,
  16,
);
for (const prefix of [["界", 2], ["e\u0301", 1]]) {
  const url = "https://example.com";
  const cells = [
    { chars: prefix[0], width: prefix[1] },
    ...Array.from({ length: prefix[1] - 1 }, () => ({ chars: "", width: 0 })),
    ...Array.from(url, (chars) => ({ chars, width: 1 })),
  ];
  const line = {
    length: cells.length,
    translateToString: () => prefix[0] + url,
    getCell: (column) => cells[column] && {
      getChars: () => cells[column].chars,
      getWidth: () => cells[column].width,
    },
  };
  let links;
  let activated;
  let requestedLine;
  createTerminalHttpLinkProvider((index) => { requestedLine = index; return line; }, { activate: (_event, value) => { activated = value; } })
    .provideLinks(1, (value) => { links = value; });
  assert.equal(requestedLine, 0);
  assert.deepEqual(links?.[0]?.range, {
    start: { x: prefix[1] + 1, y: 1 },
    end: { x: prefix[1] + url.length, y: 1 },
  });
  links?.[0]?.activate({}, "https://untrusted.invalid");
  assert.equal(activated, url);
}

for (const refused of ["file:///etc/passwd", "javascript:alert(1)", "data:text/html,x", "https://google.com@other.example/", "https://a\nb.example", "https://", "example.com", `https://example.com/${"a".repeat(2048)}`]) assert.equal(webAddress(refused), null, refused);
const target = webAddress("https://docs.example.com/guide");
for (const honest of ["documentation", "https://docs.example.com/other.html", "example.com", "www.example.com/a", "(docs.example.com)", "v1.2.30", "E0308", "docs.example.com:443", "bob@example.com"]) {
  assert.equal(misleadingHost(honest, target), null, honest);
}
assert.equal(misleadingHost("http://localhost:8080", webAddress("http://localhost:8080/")), null);
for (const [label, named] of [["https://google.com/docs.example.com", "google.com"], ["go to google.com now", "google.com"], ["GOOGLE.com:443", "google.com"], ["goo\u200bgle.com", "google.com"], ["https://google.com@docs.example.com", "google.com"], ["\uff47oogle\uff0ecom", "google.com"], ["192.0.2.10", "192.0.2.10"], ["d\u043ecs.example.com", "xn--dcs-sed.example.com"], ["docs.example.com.evil.example", "docs.example.com.evil.example"], ["http://localhost", "localhost"]]) {
  assert.equal(misleadingHost(label, target), named, label);
}
// A link that wraps is judged by its whole word, whichever line was clicked.
const wrapped = ["see https://goo", "gle.com/a next  "].map((value, index) => ({ isWrapped: index > 0, translateToString: (_trim, start, end) => value.slice(start, end) }));
for (const range of [{ start: { x: 5, y: 1 }, end: { x: 15, y: 1 } }, { start: { x: 1, y: 2 }, end: { x: 9, y: 2 } }]) assert.equal(linkLabel({ getLine: (index) => wrapped[index] }, range), "https://google.com/a");

assert.equal(terminalFontSizeAfterZoom(13, "increase"), 14);
assert.equal(terminalFontSizeAfterZoom(8, "decrease"), 8);
assert.equal(terminalFontSizeAfterZoom(32, "increase"), 32);
assert.equal(terminalFontSizeAfterZoom(24, "reset"), 13);
assert.equal(terminalFontSizeAfterZoom(Number.NaN, "increase"), 14);
assert.deepEqual(fittedRemoteViewport(1920, 1080, { left: 100, top: 50, width: 800, height: 600 }), {
  left: 100,
  top: 125,
  width: 800,
  height: 450,
  scale: 800 / 1920,
});
assert.deepEqual(
  mapRemoteDesktopPoint(500, 350, { left: 100, top: 50, width: 800, height: 600 }, 1920, 1080),
  { x: 960, y: 540 },
);
assert.equal(
  mapRemoteDesktopPoint(500, 60, { left: 100, top: 50, width: 800, height: 600 }, 1920, 1080),
  null,
  "input in a top letterbox band must not reach the remote host",
);
assert.deepEqual(
  mapRemoteDesktopPoint(500, 400, { left: 100, top: 50, width: 800, height: 600 }, 600, 1200),
  { x: 300, y: 700 },
);
assert.equal(
  mapRemoteDesktopPoint(Number.NaN, 400, { left: 100, top: 50, width: 800, height: 600 }, 600, 1200),
  null,
);
assert.deepEqual(
  remoteDesktopPointerPoint(null, { x: 300, y: 700 }, 0),
  { x: 300, y: 700 },
  "pointer release outside the painted image must use the last valid pixel",
);
assert.equal(
  remoteDesktopPointerPoint(null, { x: 300, y: 700 }, 1),
  null,
  "a pressed pointer outside the painted image must not invent coordinates",
);
assert.equal(boundedRemoteDesktopSize(0, 0), null, "hidden panes must not trigger a resize");
assert.deepEqual(boundedRemoteDesktopSize(1200.4, 799.6), { width: 1200, height: 800 });
assert.deepEqual(boundedRemoteDesktopSize(80, 9000), { width: 320, height: 4096 });
assert.equal(remoteDesktopSizeChanged(null, { width: 1280, height: 720 }), true);
assert.equal(remoteDesktopSizeChanged({ width: 1280, height: 720 }, { width: 1280, height: 720 }), false);
assert.equal(remoteDesktopSizeChanged({ width: 1280, height: 720 }, { width: 1281, height: 720 }), true);
assert.deepEqual(remoteDesktopKeyState([], 30, true), [30]);
assert.deepEqual(remoteDesktopKeyState([42, 30, 30], 30, true), [30, 42]);
assert.deepEqual(remoteDesktopKeyState([30, 42], 30, false), [42]);
const pointerItem = (x, coalescible, buttons = 1, sessionId = "session-a") => ({
  command: { sessionId, x, y: 20, buttons },
  coalescible,
});
let pointerQueue = enqueueRemoteDesktopPointer([], pointerItem(10, true));
pointerQueue = enqueueRemoteDesktopPointer(pointerQueue, pointerItem(30, true));
assert.deepEqual(pointerQueue.map(({ command }) => command.x), [30], "adjacent moves should keep only the newest coordinate");
pointerQueue = enqueueRemoteDesktopPointer(pointerQueue, pointerItem(40, false));
pointerQueue = enqueueRemoteDesktopPointer(pointerQueue, pointerItem(50, true));
assert.deepEqual(pointerQueue.map(({ command }) => command.x), [30, 40, 50], "button transitions must preserve order");
pointerQueue = enqueueRemoteDesktopPointer(pointerQueue, pointerItem(60, true, 1, "session-b"));
assert.deepEqual(pointerQueue.map(({ command }) => command.x), [30, 40, 50, 60], "session changes must not coalesce");
const saturatedPointerQueue = Array.from({ length: MAX_REMOTE_DESKTOP_POINTER_QUEUE_ITEMS }, (_, index) => pointerItem(index, false));
const boundedPointerQueue = enqueueRemoteDesktopPointer(saturatedPointerQueue, pointerItem(999, true));
assert.equal(boundedPointerQueue.length, MAX_REMOTE_DESKTOP_POINTER_QUEUE_ITEMS, "pointer backpressure must stay bounded");
assert.equal(boundedPointerQueue.some(({ command }) => command.x === 999), false, "stale motion must be dropped when no motion slot is available");
const releaseQueue = enqueueRemoteDesktopPointer(saturatedPointerQueue, pointerItem(1000, false, 0));
assert.equal(releaseQueue.length, MAX_REMOTE_DESKTOP_POINTER_QUEUE_ITEMS, "release backpressure must stay bounded");
assert.equal(releaseQueue.at(-1)?.command.buttons, 0, "a saturated queue must retain the final release event");
assert.equal(sanitizeTerminalTitle("  app\u0007 · ready  "), "app · ready");
assert.equal(sanitizeTerminalTitle("\u0000\u001b[31mremote\u001b[0m"), "[31mremote[0m");
assert.equal(sanitizeTerminalTitle("build\u202eexe.txt\u2069\u0085"), "buildexe.txt");
assert.equal(sanitizeTerminalTitle("terminal 👩‍💻 جاهز"), "terminal 👩‍💻 جاهز");
assert.equal(sanitizeTerminalTitle("x".repeat(MAX_TERMINAL_TITLE_LENGTH + 20)).length, MAX_TERMINAL_TITLE_LENGTH);
assert.equal(quoteRemotePromptPath("/srv/report.txt"), '"/srv/report.txt"');
assert.equal(quoteRemotePromptPath("/srv/pay\u202ereport.txt\n"), '"/srv/pay\\u{202e}report.txt\\n"');
assert.equal(quoteRemotePromptPath("/srv/a\u2028b\u007f"), '"/srv/a\\u{2028}b\\u{7f}"');

// Reload must finish an approved read before the editor can replace its draft.
const reloadedDocument = { content: "server revision", encoding: "utf-8", revision: "new" };
let reloadConnected = true;
let reloadReads = 0;
let reloadApprovals = 0;
const reloadOptions = {
  dirty: true,
  confirmDiscard: async () => { reloadApprovals++; return true; },
  stillConnected: () => reloadConnected,
  read: async () => { reloadReads++; return reloadedDocument; },
};
assert.equal(await reloadRemoteEditorDocument(reloadOptions), reloadedDocument);
assert.equal(reloadReads, 1);
assert.equal(reloadApprovals, 1);
assert.equal(await reloadRemoteEditorDocument({ ...reloadOptions, confirmDiscard: async () => false }), null);
assert.equal(reloadReads, 1, "cancelled discard must not read or replace the draft");
assert.equal(await reloadRemoteEditorDocument({ ...reloadOptions, dirty: false }), reloadedDocument);
assert.equal(reloadApprovals, 1, "a clean buffer needs no discard approval");
reloadConnected = false;
await assert.rejects(reloadRemoteEditorDocument(reloadOptions), /connection changed or closed/);
assert.equal(reloadReads, 2, "a disconnected editor must not read");
reloadConnected = true;
await assert.rejects(reloadRemoteEditorDocument({
  ...reloadOptions,
  confirmDiscard: async () => { reloadConnected = false; return true; },
}), /connection changed or closed/);
assert.equal(reloadReads, 2, "a reconnect during approval must not use a replacement session");
reloadConnected = true;
let finishReloadRead;
const pendingReload = reloadRemoteEditorDocument({
  ...reloadOptions,
  dirty: false,
  read: () => new Promise(resolve => { finishReloadRead = resolve; }),
});
reloadConnected = false;
finishReloadRead(reloadedDocument);
await assert.rejects(pendingReload, /connection changed or closed/, "a late read must not replace the draft after connection loss");
reloadConnected = true;
const reloadReadFailure = new Error("bounded read failed");
await assert.rejects(reloadRemoteEditorDocument({
  ...reloadOptions,
  read: async () => { throw reloadReadFailure; },
}), error => error === reloadReadFailure, "read errors must reach the editor without a replacement document");
