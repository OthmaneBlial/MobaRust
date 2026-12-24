import assert from "node:assert/strict";
import { test } from "node:test";
import { hostOf, pagePlace, webAddress, withWeb } from "../src/web-session.ts";

test("an address is completed, and never holds a password or another scheme", () => {
  assert.equal(webAddress(" 10.0.0.1 "), "https://10.0.0.1/");
  assert.equal(webAddress("switch.lan:8443/ui?a=b"), "https://switch.lan:8443/ui?a=b");
  assert.equal(webAddress("http://switch.lan"), "http://switch.lan/");
  assert.equal(webAddress("fd00::1"), "https://[fd00::1]/");
  for (const wrong of ["", "https://", "file:///etc/passwd", "javascript://x", "https://admin:secret@10.0.0.1/", "https://a b/"]) assert.throws(() => webAddress(wrong), undefined, wrong);
});

test("the host and port of a session follow its address", () => {
  const session = { id: "1", hostname: "old", port: 1, options: { icon: "router" } };
  const { hostname, port, options } = withWeb(session, { address: "https://[fd00::1]:8443/ui" });
  assert.deepEqual([hostname, port, options.icon], ["fd00::1", 8443, "router"]);
  assert.equal(withWeb(session, { address: "http://10.0.0.1/" }).port, 80);
  assert.equal(hostOf("https://10.0.0.1:444/x"), "10.0.0.1:444");
});

test("a page makes way for menus and messages", () => {
  const room = { left: 100, top: 50, right: 900, bottom: 650 };
  assert.deepEqual(pagePlace(room, [], []), { x: 100, y: 50, width: 800, height: 600 });
  // The browser's boxes have getters only.
  class Rect { get left() { return 100; } get top() { return 50; } get right() { return 900; } get bottom() { return 650; } }
  assert.equal(pagePlace(new Rect(), [], [{ left: 800, top: 0, right: 1000, bottom: 60 }]), null);
  assert.equal(pagePlace(room, [], [{ left: 800, top: 0, right: 1000, bottom: 60 }]), null);
  assert.deepEqual(pagePlace(room, [], [{ left: 0, top: 0, right: 100, bottom: 900 }])?.width, 800);
  assert.equal(pagePlace(room, [{ left: 700, top: 600, right: 890, bottom: 640 }], [])?.height, 544);
  assert.equal(pagePlace({ ...room, bottom: 60 }, [], []), null);
});
