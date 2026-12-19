// An example profile for a made-up person, so the app can be looked at and photographed without anyone's real tasks.
// The server adds it once as the profile "jane-doe". Dates are relative to the day it is made.
import { newTask, addDays, isoDay, setLists, LISTS, SCHEMA } from "./core.mjs";

export const DEMO_LISTS = [
  { id: "work", name: "Work", hue: 210, priority: 2 },
  { id: "reports", name: "Reports", parent: "work", hue: 200, priority: 2 },
  { id: "meetings", name: "Meetings", parent: "work", hue: 225, priority: 1 },
  { id: "side-project", name: "Side project", hue: 140, priority: 1 },
  { id: "home", name: "Home", hue: 30, priority: 1 },
  { id: "shopping", name: "Shopping", hue: 340, priority: 0 },
  { id: "quick", name: "To do quick", short: "Quick", hue: 55, priority: 2 },
  { id: "weekly", name: "Weekly", hue: 180, priority: 1, repeat: { every: "week", n: 1 } },
  { id: "daily", name: "Daily", hue: 100, priority: 1, repeat: { every: "day", n: 1 } },
  { id: "ideas", name: "Ideas", hue: 260, priority: 0 },
].map((l, i) => ({ parent: null, ...l, order: i }));

export const DEMO_FILTERS = [
  { id: "high", name: "High priority", lists: [], minPriority: 3, when: "any", q: "" },
  { id: "work-week", name: "Work this week", lists: ["work"], minPriority: 0, when: "week", q: "" },
];

export function demoData(now = new Date()) {
  const before = LISTS;
  setLists(DEMO_LISTS); // newTask looks lists up in the lists in use
  try { return build(now); } finally { setLists(before); }
}

function build(now) {
  const today = isoDay(now);
  let n = 0;
  const t = (title, list, f = {}) => ({ ...newTask({ title, list, ...f }, { now: new Date(now.getTime() + n), today }), id: `demo${String(++n).padStart(3, "0")}` });
  const tasks = [
    t("Send the quarterly report", "reports", { due: today, day: today, priority: 3, estimate_min: 90 }),
    t("Review the draft with the team", "meetings", { due: today, day: today, priority: 2, estimate_min: 45 }),
    t("Update the project plan", "work", { due: addDays(today, 1), priority: 2, estimate_min: 60 }),
    t("Fix the login page bug", "side-project", { due: addDays(today, 2), priority: 2, estimate_min: 120 }),
    t("Write the release notes", "side-project", { due: addDays(today, 4), priority: 1, estimate_min: 30 }),
    t("Book the dentist", "quick", { due: today, priority: 2, estimate_min: 10 }),
    t("Pay the electricity bill", "quick", { due: addDays(today, 1), priority: 3, estimate_min: 10 }),
    t("Fix the garden gate", "home", { due: addDays(today, 5), priority: 1, estimate_min: 90 }),
    t("Groceries for the week", "shopping", { due: addDays(today, 1), priority: 1, estimate_min: 45 }),
    t("New running shoes", "shopping", { priority: 0 }),
    t("Weekly review", "weekly", { due: addDays(today, 3), priority: 1, estimate_min: 30, repeat: { every: "week", n: 1 } }),
    t("Water the plants", "daily", { due: today, priority: 1, estimate_min: 5, repeat: { every: "day", n: 1 } }),
    t("A small app for tracking books", "ideas", { priority: 0 }),
  ];
  const done = t("Prepare the slides", "reports", { due: addDays(today, -1), priority: 2, estimate_min: 60 });
  done.done_at = now.toISOString(); done.progress = 100;
  return { v: SCHEMA, lists: DEMO_LISTS, filters: DEMO_FILTERS, tasks: [...tasks, done] };
}
