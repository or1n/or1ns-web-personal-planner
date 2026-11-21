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

test("list tree: nesting, counts roll up, views include sub-lists", () => {
  c.setLists(c.DEFAULT_LISTS);
  assert.deepEqual(c.descendants("work-military").sort(), ["engineering", "pv-101-ststcie", "vault", "work-military"]);
  assert.equal(c.listPath("vault"), "Military › Vault");
  const v = c.newTask({ title: "Inventory check", list: "vault" }, { now, today: T });
  const p = c.newTask({ title: "Borrel plannen", list: "pv-101-ststcie" }, { now, today: T });
  const n = c.counts([v, p], T);
  assert.equal(n["work-military"], 2); assert.equal(n.vault, 1);
  assert.equal(c.viewTasks([v, p], "work-military", { today: T }).length, 2);
  assert.equal(c.viewTasks([v, p], "vault", { today: T }).length, 1);
});

test("quick add finds nested lists and priority", () => {
  c.setLists(c.DEFAULT_LISTS);
  assert.equal(c.parseQuick("x #vault", { today: T }).list, "vault");
  assert.equal(c.parseQuick("x #pv", { today: T }).list, "pv-101-ststcie");
  assert.equal(c.parseQuick("x #bc", { today: T }).list, "bc-helmbloem");
  assert.equal(c.parseQuick("x #helmbloem", { today: T }).list, "bc-helmbloem");
  assert.equal(c.parseQuick("x #eng", { today: T }).list, "engineering");
  const q = c.parseQuick("Vergadering voorbereiden #bc !1 tomorrow", { today: T });
  assert.equal(q.priority, 3); assert.equal(q.title, "Vergadering voorbereiden");
});

test("sorting and search", () => {
  c.setLists(c.DEFAULT_LISTS);
  const a = { ...c.newTask({ title: "low", list: "quick" }, { now }), priority: 1, order: 1 };
  const b = { ...c.newTask({ title: "high", list: "quick" }, { now }), priority: 3, order: 2 };
  assert.deepEqual(c.viewTasks([a, b], "quick", { sort: "priority" }).map((t) => t.title), ["high", "low"]);
  assert.deepEqual(c.viewTasks([a, b], "quick", { sort: "manual" }).map((t) => t.title), ["low", "high"]);
  assert.deepEqual(c.viewTasks([a, b], "day", { q: "hig" }).map((t) => t.title), ["high"]);
});

test("sub-lists take a shade of their top list's hue", () => {
  c.setLists(c.DEFAULT_LISTS);
  const mil = c.listColor("work-military"), vault = c.listColor("vault"), eng = c.listColor("engineering");
  assert.equal(vault.h, mil.h); assert.equal(eng.h, mil.h);
  assert.notEqual(vault.tone, eng.tone); assert.equal(mil.tone, 0);
});

test("checklist steps drive progress and reset on a repeat", () => {
  let t = c.newTask({ title: "Meeting prep", list: "bc-helmbloem" }, { now });
  t = c.addStep(c.addStep(t, "Agenda", now), "Minutes", now);
  assert.equal(t.steps.length, 2); assert.equal(t.progress, 0);
  t = c.toggleStep(t, t.steps[0].id, now);
  assert.equal(t.progress, 50); assert.equal(c.stepText(t), "1/2");
  t = c.toggleStep(t, t.steps[1].id, now);
  assert.ok(t.done_at);
  t = c.toggleStep(t, t.steps[1].id, now);
  assert.equal(t.done_at, null); assert.equal(t.progress, 50);
  let r = c.addStep(c.newTask({ title: "Weekly", list: "weekly" }, { now, today: T }), "a", now);
  r = c.complete(c.toggleStep(r, r.steps[0].id, now), { now, today: T });
  assert.equal(r.steps[0].done, false);
  assert.equal(c.cleanTask({ title: "x", steps: [{ text: "ok", done: 1 }, { text: "" }] }).steps.length, 1);
});

test("week plan and plan on a day", () => {
  assert.equal(c.weekStart(T), "2026-11-16");
  const a = c.newTask({ title: "late", due: "2026-11-10" }, { now });
  const b = c.planOn(c.newTask({ title: "thu", due: "2026-11-24" }, { now }), "2026-11-26", now);
  assert.equal(b.due, "2026-11-26");
  const w = c.weekPlan([a, b], "2026-11-23", "2026-11-23");
  assert.equal(w[0].tasks[0].title, "late");
  assert.equal(w[3].tasks[0].title, "thu");
  assert.equal(c.unplanned([a, b, c.newTask({ title: "free" }, { now })]).length, 1);
});

test("saved filters", () => {
  c.setLists(c.DEFAULT_LISTS);
  c.setFilters(c.cleanFilters(undefined));
  const v = { ...c.newTask({ title: "v", list: "vault", due: "2026-11-25" }, { now }), priority: 3 };
  const o = c.newTask({ title: "o", list: "chores" }, { now });
  assert.deepEqual(c.viewTasks([v, o], "f:high", { today: T }).map((t) => t.title), ["v"]);
  assert.deepEqual(c.viewTasks([v, o], "f:military-week", { today: T }).map((t) => t.title), ["v"]);
  assert.equal(c.counts([v, o], T)["f:high"], 1);
  assert.equal(c.cleanFilters([{ name: "" }, { name: "Mine", when: "bad", minPriority: 7 }])[0].when, "any");
  assert.deepEqual(c.cleanFilters([]), []);
});

test("calendar: parse, repeats, tasks from events, sync", () => {
  const ics = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:a1", "DTSTART;TZID=Europe/Amsterdam:20261203T091500", "DTEND;TZID=Europe/Amsterdam:20261203T094500",
    "SUMMARY:Bloedafname\\, ziekenhuis", "LOCATION:Ziekenhuis", "END:VEVENT",
    "BEGIN:VEVENT", "UID:w1", "DTSTART;VALUE=DATE:20261123", "DTEND;VALUE=DATE:20261124", "SUMMARY:Gym", "RRULE:FREQ=WEEKLY;BYDAY=MO,TH;COUNT=4", "EXDATE;VALUE=DATE:20261126", "END:VEVENT",
    "BEGIN:VEVENT", "UID:x", "DTSTART:20261201T100000Z", "SUMMARY:Gone", "STATUS:CANCELLED", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const ev = c.parseICS(ics);
  assert.equal(ev.length, 2);
  assert.equal(ev[0].title, "Bloedafname, ziekenhuis"); assert.equal(ev[0].time, "09:15"); assert.equal(ev[0].endTime, "09:45");
  assert.equal(ev[1].end, "2026-11-23");
  const all = c.expandEvents(ev, "2026-11-20", "2026-12-31");
  assert.deepEqual(all.filter((e) => e.series === "w1").map((e) => e.start), ["2026-11-23", "2026-11-30", "2026-12-03"]);
  c.setLists(c.DEFAULT_LISTS);
  const t = c.taskFromEvent(ev[0], "quick", { now });
  assert.equal(t.due, "2026-12-03"); assert.match(t.notes, /09:15/); assert.equal(c.cleanTask(t).ext.uid, "a1");
  const [synced, n] = c.syncFromEvents([t], [{ ...ev[0], start: "2026-12-05", title: "Bloedafname" }], { now });
  assert.equal(n, 1); assert.equal(synced[0].due, "2026-12-05"); assert.equal(synced[0].title, "Bloedafname");
});

test("cleanLists repairs bad trees and keeps own lists", () => {
  const l = c.cleanLists([{ id: "a", name: "A", parent: "b" }, { id: "b", name: "B", parent: "a" }, { id: "c", name: "", parent: null }, { name: "My Club", hue: 400, priority: 9 }]);
  assert.equal(l.length, 3);
  assert.ok(l.every((x) => !x.parent || l.some((y) => y.id === x.parent)));
  const loopFree = l.filter((x) => x.parent).every((x) => { let p = x.parent, n = 0; while (p && n++ < 10) { if (p === x.id) return false; p = l.find((y) => y.id === p)?.parent; } return true; });
  assert.ok(loopFree);
  const club = l.find((x) => x.name === "My Club");
  assert.equal(club.id, "my-club"); assert.equal(club.hue, 40); assert.equal(club.priority, 3);
  assert.equal(c.cleanLists([]).length, c.DEFAULT_LISTS.length);
});

test("day schedule runs in order from now and measures actual time", async () => {
  const c = await import("../js/core.mjs");
  const today = "2026-11-21", now = new Date("2026-11-21T10:00:00");
  const mk = (id, est, ord) => ({ ...c.newTask({ title: id, estimate_min: est }, { now }), id, day: today, day_order: ord });
  let ts = [mk("a", 15, 0), mk("b", 40, 1), mk("c", 30, 2)];
  const s = c.daySchedule(ts, today, now);
  assert.equal(s.slots.b.start.getTime() - now.getTime(), 15 * 60000);
  assert.equal(s.planned, 85);
  assert.equal(c.actualMinutes(ts, ts[0], now, today), 15); // first of the day: its estimate
  ts = ts.map((t) => (t.id === "a" ? c.complete(t, { now, today, actual: 15 }) : t));
  const later = new Date("2026-11-21T10:52:00");
  assert.equal(c.actualMinutes(ts, ts[1], later, today), 52);
  ts = ts.map((t) => (t.id === "b" ? c.complete(t, { now: later, today, actual: 52 }) : t));
  const s2 = c.daySchedule(ts, today, later);
  assert.equal(s2.drift, 12);
  assert.equal(s2.finish.getTime() - later.getTime(), 30 * 60000);
  assert.equal(c.cleanTask(ts[1]).actual_min, 52);
  assert.equal(c.reopen(ts[1]).actual_min, null);
});
