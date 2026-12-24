import assert from "node:assert/strict";
import { folderDropPath } from "../src/session-drag.ts";

// Moving a top-level folder into another folder.
assert.equal(folderDropPath("recovered-OLD", "personal"), "personal/recovered-OLD");
assert.equal(folderDropPath("other", "JJ/Web"), "JJ/Web/other");

// Moving a nested folder into another folder or back to root.
assert.equal(folderDropPath("JJ/Web", "personal"), "personal/Web");
assert.equal(folderDropPath("JJ/Web", null), "Web");
assert.equal(folderDropPath("JJ/Web/Prod", null), "Prod");

// Top-level folder dropped on root is a no-op.
assert.equal(folderDropPath("personal", null), null);

// Dropping onto itself, a descendant, or its own current parent is blocked.
assert.equal(folderDropPath("JJ", "JJ"), null);
assert.equal(folderDropPath("JJ", "JJ/Web"), null);
assert.equal(folderDropPath("JJ/Web", "JJ"), null);
assert.equal(folderDropPath("JJ/Web", "JJ/Web/Prod"), null);

// Prefix-sharing sibling names are allowed (not descendants).
assert.equal(folderDropPath("JJ", "JJ2"), "JJ2/JJ");

// Special virtual folders cannot be dragged or used as drop targets.
assert.equal(folderDropPath("Unfiled", "personal"), null);
assert.equal(folderDropPath("personal", "Unfiled"), null);
assert.equal(folderDropPath("/ssh-config", "personal"), null);
assert.equal(folderDropPath("personal", "/ssh-config"), null);
assert.equal(folderDropPath("", "personal"), null);
