import assert from "node:assert/strict";
import { canReorderFolder, folderDropPath, folderParent } from "../src/session-drag.ts";
import { folderTree, placeSession } from "../src/workspace-layout.ts";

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

// Folder parent & reorder validation.
assert.equal(folderParent("personal"), null);
assert.equal(folderParent("JJ/Web/Prod"), "JJ/Web");
assert.equal(canReorderFolder("recovered-OLD", "JJ"), true);
assert.equal(canReorderFolder("JJ/Web", "personal"), true);
assert.equal(canReorderFolder("personal", "Unfiled"), true);
assert.equal(canReorderFolder("Unfiled", "personal"), false);
assert.equal(canReorderFolder("/ssh-config", "personal"), false);
assert.equal(canReorderFolder("personal", "/ssh-config"), false);
assert.equal(canReorderFolder("JJ", "JJ"), false);
assert.equal(canReorderFolder("JJ", "JJ/Web"), false);

// folderTree ordering keeps each parent's subtree grouped intact.
const defaultPaths = folderTree(["JJ/Alpha", "JJ/Beta", "personal", "other"]).map((n) => n.path);
assert.deepEqual(defaultPaths, ["JJ", "JJ/Alpha", "JJ/Beta", "other", "personal"]);

const reordered = placeSession([], ["JJ", "other", "personal"], "personal", "JJ", false);
assert.deepEqual(
  folderTree(["JJ/Alpha", "JJ/Beta", "personal", "other"], [], reordered).map((n) => n.path),
  ["personal", "JJ", "JJ/Alpha", "JJ/Beta", "other"],
);

// Nested siblings reorder independently inside their parent.
const nestedOrder = placeSession(reordered, ["JJ/Alpha", "JJ/Beta"], "JJ/Beta", "JJ/Alpha", false);
assert.deepEqual(
  folderTree(["JJ/Alpha", "JJ/Beta", "personal", "other"], [], nestedOrder).map((n) => n.path),
  ["personal", "JJ", "JJ/Beta", "JJ/Alpha", "other"],
);
