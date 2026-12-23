import assert from "node:assert/strict";
import { describeTransfer, folderName } from "../src/terminal-transfer.ts";

const transfer = { direction: "receive", stage: "running", name: null, bytes: 0, size: null, done: 0, renamed: 0, skipped: 0, folder: "/home/me/Downloads/", error: null };
const says = (changes) => {
  const { message, detail } = describeTransfer({ ...transfer, ...changes });
  return detail ? `${message} | ${detail}` : message;
};

assert.equal(folderName(null), "Downloads");
assert.equal(folderName("C:\\Users\\me\\Files"), "Files");
assert.equal(folderName("/"), "/");

assert.equal(says({}), "Starting the transfer…");
assert.equal(says({ name: "a.txt", bytes: 512, size: 2048, done: 1 }), "Receiving a.txt | 512 B of 2.0 KB · 1 file done");
assert.equal(says({ direction: "send", name: "a.txt", bytes: 512 }), "Sending a.txt | 512 B");

assert.equal(says({ stage: "completed", name: "a.txt", done: 1 }), "Received a.txt in Downloads.");
assert.equal(says({ stage: "completed", name: "a (1).txt", done: 1, renamed: 1 }), "Received a (1).txt in Downloads. | The original name was taken.");
assert.equal(says({ stage: "completed", name: "b", done: 3, renamed: 1 }), "Received 3 files in Downloads. | 1 file got a new name because the original one was taken.");
assert.equal(says({ stage: "completed" }), "The server had no files to send.");
assert.equal(says({ stage: "completed", direction: "send", name: "a", skipped: 1 }), "The server did not take a. It may have a file with that name.");
assert.equal(says({ stage: "completed", direction: "send", name: "b", done: 2, skipped: 1 }), "Sent 2 files. | The server did not take 1 file. It may have a file with that name.");

assert.equal(says({ stage: "cancelled", done: 2 }), "Transfer cancelled. Received 2 files before that.");
assert.equal(says({ stage: "failed", name: "a", error: "The connection was lost.", done: 1 }), "a was not received. The connection was lost. | 1 file before it is complete.");
assert.equal(says({ stage: "failed", direction: "send", error: "The server cancelled the transfer." }), "The files were not sent. The server cancelled the transfer.");
