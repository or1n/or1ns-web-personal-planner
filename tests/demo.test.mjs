import test from "node:test";
import assert from "node:assert/strict";
import { demoData } from "../js/demo.mjs";
import { cleanTask, listById } from "../js/core.mjs";

test("the example profile has its own lists and every task sits in one of them", () => {
  const d = demoData(new Date("2026-12-19T09:00:00Z"));
  const ids = new Set(d.lists.map((l) => l.id));
  assert.ok(d.tasks.length >= 10);
  for (const t of d.tasks) assert.ok(ids.has(t.list), `${t.title} is in a known list`);
  assert.ok(d.tasks.some((t) => t.done_at) && d.tasks.some((t) => t.repeat));
  assert.equal(listById("bc-helmbloem")?.id, "bc-helmbloem", "the global lists are put back after the demo is built");
  for (const t of d.tasks) assert.ok(cleanTask(t), "the server's own check accepts the task");
});
