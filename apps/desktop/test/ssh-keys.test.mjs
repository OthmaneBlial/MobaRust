import assert from "node:assert/strict";
import { describeCertificate, freeKeyName, groupKnownHosts } from "../src/ssh-keys.ts";

const certificate = { keyId: "x", principals: ["ana", "root"], validFrom: 10, validUntil: 20, authority: "SHA256:x", state: "valid" };
const text = (change) => describeCertificate({ ...certificate, ...change }, String);
assert.equal(text({}), "Certificate for ana, root, valid until 20.");
assert.equal(text({ principals: [], validUntil: null }), "Certificate for every user name, without an end date.");
assert.equal(text({ state: "expired" }), "Certificate for ana, root, expired on 20.");
assert.equal(text({ state: "notYetValid" }), "Certificate for ana, root, valid from 10.");
assert.match(text({ state: "otherKey" }), /not used/);

assert.equal(freeKeyName("ed25519", []), "id_ed25519");
assert.equal(freeKeyName("ecdsaP384", ["id_ecdsa.pub", "id_ecdsa_2", "id_rsa"]), "id_ecdsa_3");

const host = (line, names, marker = null) => ({ line, names, marker, algorithm: "ssh-ed25519", sha256: "SHA256:x" });
assert.deepEqual(
  groupKnownHosts([host(0, ["a"]), host(1, []), host(2, ["a"]), host(3, []), host(4, ["a"], "revoked")]).map(({ entries }) => entries.map(({ line }) => line)),
  [[0, 2], [1], [3], [4]],
);
