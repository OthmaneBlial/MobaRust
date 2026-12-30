import assert from "node:assert/strict";
import { parseQuickConnectUri } from "../src/connection-uri.ts";
import {
  parseRemoteDesktopProfile,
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
import { interfaceSizeAfterZoom, terminalFontSizeAfterZoom } from "../src/terminal-zoom.ts";
import {
  fittedRemoteViewport,
  mapRemoteDesktopPoint,
  remoteDesktopKeyCode,
  rdpExtendedScancode,
  remoteDesktopPointerPoint,
  vncKeysymForText,
} from "../src/remote-desktop-input.ts";
import { applyRemoteEditorInput, countTextMatches, highlightRemoteCode, remoteEditorLanguage, remoteEditorSaveNotice, reloadRemoteEditorDocument, replaceTextMatches } from "../src/remote-editor.ts";
import { isRemoteMonitorRefreshInterval, REMOTE_MONITOR_REFRESH_INTERVALS } from "../src/remote-monitor.ts";
import { remoteChildPath, remoteParentPath } from "../src/remote-path.ts";
import { quoteRemotePromptPath } from "../src/remote-prompt.ts";
import { dropHitsPanel, MAX_DROPPED_UPLOADS, normalizeDroppedUploadPaths } from "../src/transfer-input.ts";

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
assert.throws(
  () => parseQuickConnectUri("rdp://fixture:secret@127.0.0.1:3389"),
  /Passwords in URIs are not accepted/,
);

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
assert.equal(interfaceSizeAfterZoom(100, "increase"), 110);
assert.equal(interfaceSizeAfterZoom(110, "increase"), 125);
assert.equal(interfaceSizeAfterZoom(200, "increase"), 200);
assert.equal(interfaceSizeAfterZoom(100, "decrease"), 100);
assert.equal(interfaceSizeAfterZoom(150, "decrease"), 125);
assert.equal(interfaceSizeAfterZoom(120, "increase"), 125);
assert.equal(interfaceSizeAfterZoom(120, "decrease"), 110);
assert.equal(interfaceSizeAfterZoom(175, "reset"), 100);
assert.equal(interfaceSizeAfterZoom(undefined, "increase"), 110);
assert.equal(interfaceSizeAfterZoom(Number.NaN, "increase"), 110);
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
