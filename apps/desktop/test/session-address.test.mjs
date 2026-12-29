import assert from "node:assert/strict";
import { test } from "node:test";
import { withAddress } from "../src/session-address.ts";

const saved = {
  id: "1", protocol: "SSH", hostname: "old.example.test", port: 22,
  pinned_fingerprint: "SHA256:old", known_hosts_path: "/trust/known_hosts",
  options: { icon: "router", ftp: { security: "implicit", trusted_certificate: "AA" }, desktop: { view_only: true, trusted_certificate: "BB" } },
};

test("an unchanged address keeps the saved trust", () => {
  assert.deepEqual(withAddress(saved, saved, " old.example.test ", 22), saved);
});

test("another host or port is saved, and the trust in the old server is dropped", () => {
  for (const [host, port] of [["new.example.test", 22], ["old.example.test", 2222]]) {
    const next = withAddress(saved, saved, host, port);
    assert.deepEqual([next.hostname, next.port, next.pinned_fingerprint], [host, port, null]);
    // What reaches the saved file: an undefined field is left out.
    assert.deepEqual(JSON.parse(JSON.stringify(next.options)), { icon: "router", ftp: { security: "implicit" }, desktop: { view_only: true } });
    // A trust file names its hosts itself, so it is checked against the new one.
    assert.equal(next.known_hosts_path, "/trust/known_hosts");
  }
});

test("an IPv6 address is saved without its brackets, and missing options stay missing", () => {
  const next = withAddress(saved, { ...saved, options: undefined }, "[fd00::1]", 22);
  assert.equal(next.hostname, "fd00::1");
  assert.equal(next.options, undefined);
});
