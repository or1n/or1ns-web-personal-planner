// node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import * as c from "../js/core.mjs";

const T = "2026-11-21"; // a Saturday
const now = new Date(2026, 10, 21, 10);

test("dates and repeats", () => {
  assert.equal(c.addDays(T, 1), "2026-11-22");
  assert.equal(c.addMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(c.nextDue({ every: "week", n: 1 }, T), "2026-11-28");
  assert.equal(c.nextDue({ every: "weekdays" }, T), "2026-11-23"); // Saturday -> Monday
  assert.equal(c.nextDue({ every: "day", n: 2 }, T), "2026-11-23");
});

test("new task in a repeating list repeats and is due today", () => {
  const t = c.newTask({ title: "Stretch", list: "daily" }, { now, today: T });
  assert.deepEqual(t.repeat, { every: "day", n: 1 });
  assert.equal(t.due, T);
  assert.ok(c.isOnDay(t, T));
});

test("completing: plain is done, repeating logs and moves on", () => {
  const plain = c.complete(c.newTask({ title: "Mail", list: "quick" }, { now, today: T }), { now, today: T });
  assert.ok(plain.done_at);
  assert.equal(plain.progress, 100);
  let r = c.newTask({ title: "Gym", list: "weekly" }, { now, today: T });
  r = c.setProgress(r, 50, now);
  r = c.complete(r, { now, today: T });
  assert.equal(r.done_at, null);
  assert.equal(r.due, "2026-11-28");
  assert.equal(r.progress, 0);
  assert.equal(r.log.length, 1);
  assert.equal(c.dayProgress([r], T).done, 1);
});

test("prolong moves overdue from today, day list too", () => {
  const t = { ...c.newTask({ title: "x" }, { now, today: T }), due: "2026-11-10", day: T };
  const p = c.prolong(t, 1, { now, today: T });
  assert.equal(p.due, "2026-11-22");
  assert.equal(p.day, "2026-11-22");
  assert.ok(!c.isOnDay(p, T));
});

test("progress 100 finishes a plain task; trash and restore; purge after 30 days", () => {
  const t = c.setProgress(c.newTask({ title: "x" }, { now }), 140, now);
  assert.equal(t.progress, 100);
  assert.ok(t.done_at);
  const old = { ...c.trash(t, new Date(2026, 9, 1)) };
  assert.equal(c.purgeTrash([old], { now }).length, 0);
  assert.equal(c.restore(old).deleted_at, null);
});

test("quick add parser", () => {
  const q = c.parseQuick("Buy paint #creative tomorrow every week ~1h30m", { today: T });
  assert.equal(q.title, "Buy paint");
  assert.equal(q.list, "creative");
  assert.equal(q.due, "2026-11-22");
  assert.deepEqual(q.repeat, { every: "week", n: 1 });
  assert.equal(q.estimate_min, 90);
  assert.equal(c.parseQuick("Report #mono fri", { today: T }).list, "work-monoframe");
  assert.equal(c.parseQuick("Report #mono fri", { today: T }).due, "2026-11-27");
  assert.equal(c.parseQuick("Drill #military today", { today: T }).day, T);
  assert.equal(c.parseQuick("Milk", { today: T, list: "shopping" }).list, "shopping");
  assert.equal(c.parseQuick("Pick #weekdays thing", { today: T }).title, "Pick #weekdays thing");
});

test("views, suggestions, counts", () => {
  const a = c.newTask({ title: "a", list: "chores", due: T }, { now, today: T });
  const b = c.newTask({ title: "b", list: "ideas" }, { now, today: T });
  const d = c.trash(c.newTask({ title: "d" }, { now }), now);
  const all = [a, b, d];
  assert.deepEqual(c.viewTasks(all, "day", { today: T }).map((t) => t.title), ["a"]);
  assert.deepEqual(c.viewTasks(all, "trash", { today: T }).map((t) => t.title), ["d"]);
  assert.deepEqual(c.suggestions(all, T).map((t) => t.title), ["b"]);
  const n = c.counts(all, T);
  assert.equal(n.day, 1); assert.equal(n.trash, 1); assert.equal(n.ideas, 1);
});

test("ics export, clean and diff", () => {
  const t = c.newTask({ title: "Pay, rent; now", list: "chores", due: T, repeat: { every: "month", n: 1 } }, { now, today: T });
  const ics = c.toICS([t], { now });
  assert.match(ics, /DTSTART;VALUE=DATE:20261121/);
  assert.match(ics, /RRULE:FREQ=MONTHLY;INTERVAL=1/);
  assert.match(ics, /SUMMARY:Pay\\, rent\\; now/);
  assert.equal(c.cleanTask({ title: "" }), null);
  const x = c.cleanTask({ title: "ok", list: "nope", progress: 500, evil: 1 });
  assert.equal(x.list, "quick"); assert.equal(x.progress, 100); assert.equal(x.evil, undefined);
  const d = c.diffTasks([t], [{ ...t, title: "B" }, b2()]);
  assert.deepEqual(d.map((e) => e.op), ["update", "create"]);
  function b2() { return c.newTask({ title: "n" }, { now }); }
});
