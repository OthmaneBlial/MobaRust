import assert from "node:assert/strict";
import { subnetOf } from "../src/subnet.ts";

const { hosts, ...office } = subnetOf("192.168.1.10/24");
assert.deepEqual(office, { network: "192.168.1.0", prefix: 24, mask: "255.255.255.0", wildcard: "0.0.0.255", broadcast: "192.168.1.255", first: "192.168.1.1", last: "192.168.1.254", private: true });
assert.equal(hosts, 254n);
assert.equal(subnetOf("172.16.5.4 255.255.240.0").prefix, 20);
assert.equal(subnetOf("172.16.5.4 255.255.240.0").private, true);
assert.equal(subnetOf("172.32.0.1/12").private, false);
assert.equal(subnetOf("8.8.8.8").hosts, 1n);
assert.equal(subnetOf("10.0.0.0/31").hosts, 2n);
assert.equal(subnetOf("10.0.0.0/31").broadcast, undefined);
assert.equal(subnetOf("0.0.0.0/0").hosts, 4294967294n);
assert.equal(subnetOf("1.2.3.4 0.0.0.0").prefix, 0);

const six = subnetOf("2001:db8:0:1::42/48");
assert.equal(six.network, "2001:db8::");
assert.equal(six.last, "2001:db8:0:ffff:ffff:ffff:ffff:ffff");
assert.equal(six.hosts, 1n << 80n);
assert.equal(subnetOf("::1").network, "::1");
assert.equal(subnetOf("::/0").network, "::");
assert.equal(subnetOf("fe80::1:0:0:1/128").network, "fe80::1:0:0:1");
assert.equal(subnetOf("1:0:0:2:0:0:0:3").network, "1:0:0:2::3");
assert.equal(subnetOf("::ffff:10.0.0.1").network, "::ffff:a00:1");
assert.equal(subnetOf("fd00::1/64").private, true);

for (const wrong of ["", "10.0.0", "10.0.0.256/8", "10.0.0.1/33", "10.0.0.1 255.0.255.0", "10.0.0.1 0.0.0.255", "1::2::3", "12345::", "10.0.0.1/24 x", "1:2:3"]) assert.equal(subnetOf(wrong), null, wrong);
