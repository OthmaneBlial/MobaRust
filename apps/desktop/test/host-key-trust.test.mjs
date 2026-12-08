import assert from "node:assert/strict";
import { hostKeyOwner, pinObservedHostKey } from "../src/host-key-trust.ts";

const key = { host: "jump", port: 22, fingerprint: "SHA256:x" };
const request = { host: "target", port: 22, jumpHosts: [{ host: "jump", port: 22 }] };
const pinned = pinObservedHostKey(request, key);
assert.equal(pinned.jumpHosts[0].pinnedFingerprint, "SHA256:x");
assert.equal(pinned.pinnedFingerprint, undefined);
assert.equal(pinObservedHostKey(pinned, { ...key, host: "target" }).pinnedFingerprint, "SHA256:x");
// A key that changed after it was pinned must never be offered again.
assert.equal(pinObservedHostKey(pinned, { ...key, fingerprint: "SHA256:changed" }), null);
assert.equal(pinObservedHostKey({ host: "jump", port: 22, knownHostsPath: "/k" }, key), null);

const jump = { id: "j", protocol: "SSH", hostname: "jump", port: 22 };
const target = { id: "t", protocol: "SSH", hostname: "target", port: 22 };
assert.equal(hostKeyOwner(key, target, [target, jump]), jump);
assert.equal(hostKeyOwner(key, target, [target, { ...jump, pinned_fingerprint: "SHA256:y" }]), undefined);
const inline = { ...target, jump_host_profiles: [{ host: "jump", port: 22 }] };
assert.equal(hostKeyOwner(key, inline, [inline]), inline);
