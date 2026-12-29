import { test } from "node:test";
import assert from "node:assert/strict";
import { deadlineTasks, nextFiling } from "../lib/deadlines.mjs";

test("templates become yearly tasks, reminders one per overdue invoice", () => {
  assert.equal(nextFiling("2026-12-29"), "2027-05-01");
  assert.equal(nextFiling("2027-03-01"), "2027-05-01");
  assert.deepEqual(deadlineTasks("insurance", { today: "2026-12-29" }), []);
  assert.equal(deadlineTasks("insurance", { date: "2027-02-01", today: "2026-12-29" })[0].repeat.n, 12);
  const r = deadlineTasks("reminders", { today: "2026-12-29", lang: "nl", overdue: [{ id: "00000000-0000-4000-8000-000000000001", number: "1", customer: "Voorbeeld BV" }] });
  assert.ok(/^[\w-]{1,40}$/.test(r[0].id) && r[0].title.startsWith("Betalingsherinnering"));
});
