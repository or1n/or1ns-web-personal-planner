import test from "node:test";
import assert from "node:assert/strict";
import { applyPatch, diffSince, snapshot } from "../js/patch.mjs";
import { capDone } from "../js/core.mjs";

test("only changed and removed tasks travel, and applying them twice is safe", () => {
  const before = [{ id: "a", title: "1" }, { id: "b", title: "2" }, { id: "c", title: "3" }];
  const after = [{ id: "a", title: "1" }, { id: "b", title: "new" }, { id: "d", title: "4" }];
  const d = diffSince(snapshot(before), after);
  assert.deepEqual(d.changed.map((t) => t.id), ["b", "d"]);
  assert.deepEqual(d.removed, ["c"]);
  const once = applyPatch(before, d.changed, d.removed);
  assert.deepEqual(once, after);
  assert.deepEqual(applyPatch(once, d.changed, d.removed), after);
});

test("done rows are drawn a page at a time, open rows always", () => {
  const rows = [{ id: 1, done_at: "x" }, { id: 2 }, { id: 3, done_at: "x" }, { id: 4 }];
  assert.deepEqual(capDone(rows, 1).map((t) => t.id), [1, 2, 4]);
});
