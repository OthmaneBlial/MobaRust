import assert from "node:assert/strict";
import { managerOf, sessionsUsing, withUsername } from "../src/saved-logins.ts";

const login = { id: "11111111-2222-3333-4444-555555555555", name: "Company", username: "ops" };
const reference = `login.${login.id}`;
const session = (name, change) => ({ id: name, name, protocol: "SSH", username: "old", auth: { kind: "agent" }, ...change });
const sessions = [
  session("password", { auth: { kind: "password", credentialRef: reference } }),
  session("same", { username: "ops", auth: { kind: "keyboardInteractive", credentialRef: reference } }),
  session("proxy", { options: { ssh: { proxy: { credential_ref: reference } } } }),
  session("key", { auth: { kind: "privateKey", keyRef: "k", credentialRef: reference } }),
  session("other", { auth: { kind: "password", credentialRef: `${reference}0` } }),
];

assert.deepEqual(sessionsUsing(sessions, login.id).map(({ name }) => name), ["password", "same", "proxy", "key"]);
// The key's passphrase and the proxy do not decide who signs in.
assert.deepEqual(withUsername(sessions, login).map(({ original, session: next }) => [original.username, next.name, next.username]), [["old", "password", "ops"]]);
assert.equal(managerOf("onepassword.a.b"), "1Password");
assert.equal(managerOf(reference), undefined);
assert.equal(managerOf("prod-password"), undefined);
