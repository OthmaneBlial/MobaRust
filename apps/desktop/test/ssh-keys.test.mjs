import assert from "node:assert/strict";
import { describeCertificate } from "../src/ssh-keys.ts";

const certificate = { keyId: "x", principals: ["ana", "root"], validFrom: 10, validUntil: 20, authority: "SHA256:x", state: "valid" };
const text = (change) => describeCertificate({ ...certificate, ...change }, String);
assert.equal(text({}), "Certificate for ana, root, valid until 20.");
assert.equal(text({ principals: [], validUntil: null }), "Certificate for every user name, without an end date.");
assert.equal(text({ state: "expired" }), "Certificate for ana, root, expired on 20.");
assert.equal(text({ state: "notYetValid" }), "Certificate for ana, root, valid from 10.");
assert.match(text({ state: "otherKey" }), /not used/);
