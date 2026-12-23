import assert from "node:assert/strict";
import { describeSteps } from "../src/sign-in.ts";

assert.equal(describeSteps(undefined), undefined);
assert.equal(describeSteps([]), undefined);
// Everything that is sent must be visible in the review.
assert.equal(describeSteps([{ wait_for: "login:", send: "admin" }, { wait_for: "Password:", credential_ref: "router" }, { wait_for: ">", send: "" }]),
  '1. Wait for "login:", then send "admin"\n2. Wait for "Password:", then send the saved secret router\n3. Wait for ">", then send only Enter');
