import assert from "node:assert/strict";
import { addressOf, cleanForward, forwardKey, isLoopback, newForward, samePort } from "../src/forwards.ts";

for (const host of ["127.0.0.1", "127.8.0.1", "localhost", "::1"]) assert.ok(isLoopback(host), host);
for (const host of ["0.0.0.0", "::", "192.168.1.4", "127.0.0.1.example.com", ""]) assert.ok(!isLoopback(host), host);
assert.equal(addressOf("::1", 80), "[::1]:80");

const web = { ...newForward(), bind_port: 8080 };
const other = (part) => [{ forward: { ...web, ...part } }];
assert.ok(samePort(web, other({ target_port: 90 })));
assert.ok(samePort(web, other({ bind_host: "0.0.0.0" })));
assert.ok(samePort({ ...web, bind_host: "localhost" }, other({})));
assert.ok(!samePort(web, other({ bind_host: "127.0.0.2" })));
assert.ok(!samePort(web, other({ kind: "remote" })));
assert.ok(!samePort({ ...web, bind_port: 0 }, other({ bind_port: 0 })));

assert.deepEqual(cleanForward({ ...web, name: " db ", bind_host: " [::1] ", target_host: "db " }), { name: "db", kind: "local", bind_host: "::1", bind_port: 8080, target_host: "db", target_port: 80 });
assert.deepEqual(cleanForward({ ...web, kind: "dynamic", auto: true }), { kind: "dynamic", bind_host: "127.0.0.1", bind_port: 8080, auto: true });
assert.equal(forwardKey(web), forwardKey({ ...web, name: "x", auto: true }));
