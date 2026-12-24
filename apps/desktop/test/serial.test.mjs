import assert from "node:assert/strict";
import { SERIAL_PRESETS, matchesPreset, newSerial, serialFrom, serialProfile } from "../src/serial.ts";
import { moshPorts } from "../src/ssh-options.ts";

const cisco = { ...newSerial, device: "/dev/ttyUSB0", ...SERIAL_PRESETS[0].settings };
assert.equal(cisco.baudRate, 9600);
assert.equal(cisco.device, "/dev/ttyUSB0", "a preset keeps the device");
assert.ok(matchesPreset(cisco, "Cisco console"));
assert.ok(!matchesPreset({ ...cisco, parity: "even" }, "Cisco console"));
assert.ok(!matchesPreset(cisco, ""));
assert.deepEqual(serialFrom(serialProfile({ ...cisco, localEcho: true })), { ...cisco, localEcho: true });
assert.equal(JSON.stringify(serialProfile(cisco)).includes("local_echo"), false, "older versions can read it");

assert.deepEqual(moshPorts(" 60000 - 60010 "), [60000, 60010]);
assert.deepEqual(moshPorts("60001"), [60001, 60001]);
assert.equal(moshPorts("  "), undefined);
globalThis.console.log("serial presets and Mosh ports passed");
