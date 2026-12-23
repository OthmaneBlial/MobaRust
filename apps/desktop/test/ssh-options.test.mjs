import assert from "node:assert/strict";
import { joinArguments, proxyDraft, proxyFromDraft, proxyProgram, splitArguments, sshNotes, x11Draft } from "../src/ssh-options.ts";

assert.deepEqual(splitArguments(`nc  -x 'my proxy:1' "%h" C:\\Tools\\a.exe a"b c"d ''`), ["nc", "-x", "my proxy:1", "%h", "C:\\Tools\\a.exe", "ab cd", ""]);
assert.throws(() => splitArguments("nc 'open"), /open '/);
// Whatever the arguments are, the text of the form gives them back.
for (const words of [["a b", "", "it's", 'say "hi"', `both ' and "`, "$HOME;x", "C:\\a b\\c"]]) {
  assert.deepEqual(splitArguments(joinArguments(words)), words);
}

for (const proxy of [
  undefined,
  { kind: "socks5", host: "p", port: 1080 },
  { kind: "http", host: "p", port: 3128, username: "ana", credential_ref: "ref" },
  { kind: "command", arguments: ["nc", "%h", "%p"] },
]) assert.deepEqual(proxyFromDraft(proxyDraft(proxy)), proxy);
assert.throws(() => proxyFromDraft({ ...proxyDraft({ kind: "http", host: "p", port: 1 }), credentialRef: "ref" }), /user name/);
assert.throws(() => proxyFromDraft({ ...proxyDraft(null), kind: "command", command: "  " }), /Enter/);

const command = { proxy: { kind: "command", arguments: ["nc", "%h"] } };
assert.equal(proxyProgram({ ssh: command }), "nc %h");
assert.equal(proxyProgram({ jumpHosts: [{ ssh: command }] }), "nc %h");
// The session's own proxy wins, so the program of the jump host does not run.
assert.equal(proxyProgram({ ssh: { proxy: { kind: "http", host: "p", port: 1 } }, jumpHosts: [{ ssh: command }] }), undefined);

assert.deepEqual(sshNotes(undefined), []);
assert.deepEqual(sshNotes({ compression: true, old_algorithms: {} }), []);
assert.deepEqual(sshNotes({ agent_forwarding: true, old_algorithms: { aes_cbc: true } }), ["agent forwarded", "old algorithms allowed"]);

// A session from before the choice existed keeps full access.
assert.deepEqual(x11Draft({ x11_display: "tcp://127.0.0.1:6000" }), { display: "tcp://127.0.0.1:6000", singleConnection: false, limited: false });
assert.equal(x11Draft({ x11_display: null }), null);
