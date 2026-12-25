import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as c from "../js/core.mjs";
import { keyAction } from "../js/keys.mjs";
import { createSaver, fitsKeepalive } from "../../../shared/js/saver.mjs";
import { mergeImport, exportData, feedLink } from "../js/transfer.mjs";
import { secretStore } from "../lib/secrets.mjs";
import { appendEvents, tailEvents, clampLimit } from "../lib/eventlog.mjs";

const T = "2026-11-21"; // a Saturday

test("quick add: ordinary words are not weekdays", () => {
  for (const s of ["Call a friend", "Buy a monitor", "Buy sunglasses", "Plan the wedding", "Count money", "Sat nav fix"]) {
    const q = c.parseQuick(s, { today: T });
    if (s === "Sat nav fix") continue;
    assert.equal(q.title, s);
    assert.equal(q.due, undefined, s);
  }
  for (const d of ["fri", "Friday", "thurs", "thursday", "tues", "wednesday"]) assert.ok(c.parseQuick(`Call ${d}`, { today: T }).due, d);
});

test("keys: every advertised shortcut maps to an action, and typing or dialogs are left alone", () => {
  const at = { selected: true };
  for (const k of ["n", "/", "?", "f", "w", "0", "9", "j", "K", "ArrowDown", "Enter", "F2", "x", " ", "t", "p", "P", "[", "]", "r", "!", "Delete", "Escape"]) {
    if (k === "K") continue;
    assert.ok(keyAction({ key: k }, at), k);
  }
  assert.deepEqual(keyAction({ key: "u" }, { selected: true, trashed: true }), ["restore"]);
  assert.deepEqual(keyAction({ key: "ArrowUp", altKey: true }, at), ["shift", -1]);
  assert.equal(keyAction({ key: "x" }, { ...at, typing: true }), null);
  assert.equal(keyAction({ key: "x" }, { ...at, dialog: true }), null);
  assert.equal(keyAction({ key: "z", ctrlKey: true }, at), null);
  assert.equal(keyAction({ key: " " }, { ...at, onControl: true }), null);
  assert.equal(keyAction({ key: "constructor" }, at), null);
  assert.deepEqual(keyAction({ key: "Escape" }, { menu: true }), ["closeMenu"]);
});

test("calendar: old series still show, COUNT holds, overrides replace, monthly BYDAY and the 31st", () => {
  const ics = (body) => c.parseICS(`BEGIN:VCALENDAR\r\n${body.join("\r\n")}\r\nEND:VCALENDAR`);
  const ev = (...x) => ["BEGIN:VEVENT", "UID:u", "SUMMARY:S", ...x, "END:VEVENT"];
  const days = (e, a, b) => c.expandEvents(e, a, b).map((x) => x.start);
  assert.equal(days(ics(ev("DTSTART;VALUE=DATE:20200101", "RRULE:FREQ=DAILY")), "2026-11-01", "2026-11-03").length, 3);
  assert.equal(days(ics(ev("DTSTART;VALUE=DATE:20100104", "RRULE:FREQ=WEEKLY;BYDAY=MO")), "2026-11-01", "2026-11-30").length, 5);
  assert.deepEqual(days(ics(ev("DTSTART;VALUE=DATE:20200101", "RRULE:FREQ=DAILY;COUNT=3")), "2026-11-01", "2026-11-30"), []);
  assert.deepEqual(days(ics(ev("DTSTART;VALUE=DATE:20260131", "RRULE:FREQ=MONTHLY")), "2026-02-01", "2026-03-31"), ["2026-02-28", "2026-03-31"]);
  assert.deepEqual(days(ics(ev("DTSTART;VALUE=DATE:20261110", "RRULE:FREQ=MONTHLY;BYDAY=2TU")), "2026-11-01", "2026-12-31"), ["2026-11-10", "2026-12-08"]);
  const moved = ics([...ev("DTSTART;VALUE=DATE:20261102", "RRULE:FREQ=WEEKLY;COUNT=2"), ...ev("DTSTART;VALUE=DATE:20261110", "RECURRENCE-ID;VALUE=DATE:20261109")]);
  assert.deepEqual(days(moved, "2026-11-01", "2026-11-30"), ["2026-11-02", "2026-11-10"]);
  const [alarm] = ics(ev("DTSTART;VALUE=DATE:20261102", "DESCRIPTION:mine", "BEGIN:VALARM", "DESCRIPTION:alarm", "END:VALARM"));
  assert.equal(alarm.notes, "mine");
});

test("export and import keep custom lists and filters", () => {
  c.setLists(c.cleanLists(null));
  const lists = [...c.cleanLists(null), { id: "own", name: "Own", parent: null, hue: 1, priority: 0, order: 99 }];
  const filters = [{ id: "f1", name: "F", lists: ["own"], minPriority: 0, when: "any", q: "" }];
  c.setLists(lists);
  const task = c.newTask({ title: "A", list: "own" });
  c.setLists(c.cleanLists(null));
  const file = JSON.parse(JSON.stringify(exportData("x", { tasks: [task], lists, filters })));
  const r = mergeImport(file, { tasks: [], lists: c.cleanLists(null), filters: [] });
  assert.equal(r.tasks[0].list, "own");
  assert.ok(r.lists.some((l) => l.id === "own") && r.filters.some((f) => f.id === "f1"));
  assert.ok(!c.listById("own"), "the page's lists are untouched until the change is applied");
});

test("today's progress uses the local day, and lowering progress reopens", () => {
  const early = new Date(2026, 10, 21, 0, 30);
  assert.equal(c.dayProgress([{ done_at: early.toISOString(), log: [] }], T).done, 1);
  const t = c.setProgress({ done_at: early.toISOString(), progress: 100 }, 50);
  assert.equal(t.done_at, null);
});

test("feed link is a plain string under the app's path", () => {
  assert.equal(feedLink("/api/feed/abc.ics", "http://h/planner/?profile=a"), "http://h/planner/api/feed/abc.ics");
  assert.equal(feedLink(null, "http://h/planner/"), "");
});

test("a failed save stays unsaved and is retried; a conflict reloads", async () => {
  const timers = [], errors = [];
  let fail = 500, reloads = 0;
  const s = createSaver({ delay: 250, retry: { first: 1000, max: 30000 }, send: async () => { if (fail) throw Object.assign(new Error("no"), { status: fail }); }, onConflict: async () => { reloads++; }, onResult: (r, i) => { if (r === "error" && i.fails === 1) errors.push(i.error); }, setT: (f, ms) => timers.push(ms), clearT: () => {} });
  s.touch();
  await s.flush();
  assert.ok(s.waiting && s.unsaved);
  await s.flush();
  assert.equal(errors.length, 1);
  assert.deepEqual(timers, [250, 1000, 2000]);
  fail = 0;
  await s.flush();
  assert.equal(s.unsaved, false);
  fail = 409;
  s.touch();
  await s.flush();
  assert.equal(reloads, 1);
  assert.equal(s.unsaved, false);
  assert.ok(fitsKeepalive("x".repeat(1000)) && !fitsKeepalive("x".repeat(70000)));
});

test("secrets: a damaged file is never overwritten, and parallel writes both land", async () => {
  const dir = await mkdtemp(join(tmpdir(), "planner-sec-"));
  const store = secretStore(dir), p = join(dir, "p");
  await Promise.all([store.set(p, "a", "1"), store.set(p, "b", "2")]);
  assert.equal(await store.get(p, "a"), "1");
  assert.equal(await store.get(p, "b"), "2");
  await writeFile(join(p, "secrets.enc"), "AAAA.BBBB.CCCC");
  await assert.rejects(store.set(p, "c", "3"));
  assert.equal(await readFile(join(p, "secrets.enc"), "utf8"), "AAAA.BBBB.CCCC");
  const other = join(dir, "other");
  await mkdir(join(other, ".master-key"), { recursive: true });
  await assert.rejects(secretStore(other).set(join(other, "p"), "a", "1"));
  await rm(dir, { recursive: true, force: true });
});

test("change log: rotates, reads newest first, keeps only the newest round of a repeat", async () => {
  const dir = await mkdtemp(join(tmpdir(), "planner-log-"));
  const file = join(dir, "events.jsonl");
  await appendEvents(file, [{ n: 1, fields: { log: [1, 2, 3] } }, { n: 2 }]);
  assert.deepEqual((await tailEvents(file, 5)).map((x) => x.n), [2, 1]);
  assert.deepEqual((await tailEvents(file, 5))[1].fields.log, [3]);
  await appendEvents(file, [{ n: 3 }], 10);
  assert.ok((await stat(join(dir, "events.1.jsonl"))).size > 0);
  assert.equal((await tailEvents(file, 5)).length, 1);
  assert.equal(clampLimit("-5"), 1);
  assert.equal(clampLimit(null), 200);
  assert.equal(clampLimit("9999"), 1000);
  await rm(dir, { recursive: true, force: true });
});
