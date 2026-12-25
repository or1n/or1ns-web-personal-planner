// Planner core: the task model and every rule, with no DOM and no Node built-ins.
// The same file runs in the browser, on the server and in the tests (tests/core.test.mjs).
//
// A task (schema version 1; every field is plain JSON, so it can be exported, synced or read by an agent later):
//   { id, v, list, title, notes, created, updated,
//     due: "YYYY-MM-DD" | null,         when it should be done
//     day: "YYYY-MM-DD" | null,         picked for that day's list (My Day); stays on My Day until done or removed
//     repeat: { every: "day"|"week"|"month"|"weekdays", n } | null,
//     progress: 0..100, estimate_min: number | null,
//     done_at, deleted_at: ISO time | null,
//     log: [{ at, done: "YYYY-MM-DD" }]  each finished round of a repeating task
//     steps: [{ id, text, done }]        checklist; when present, progress follows it
//     priority: 0..3
//     order, day_order: numbers for manual sort }

export const SCHEMA = 2; // v2: lists are the person's own (a tree), tasks have a priority

// Lists form a tree: { id, name, short?, parent: id | null, hue: 0..359, priority: 0..3, repeat?, order }.
// Each person edits their own (add, rename, recolour, nest, reorder, remove). These are the starting lists.
export const DEFAULT_LISTS = [
  { id: "work-military", name: "Work · Military", short: "Military", hue: 140, priority: 2 },
  { id: "pv-101-ststcie", name: "PV 101 Ststcie", parent: "work-military", hue: 120, priority: 2 },
  { id: "vault", name: "Vault", parent: "work-military", hue: 160, priority: 1 },
  { id: "engineering", name: "Engineering", parent: "work-military", hue: 100, priority: 1 },
  { id: "work-monoframe", name: "Work · Monoframe", short: "Monoframe", hue: 210, priority: 2 },
  { id: "volunteer", name: "Volunteer", hue: 15, priority: 1 },
  { id: "bc-helmbloem", name: "BC Helmbloem", parent: "volunteer", hue: 25, priority: 1 },
  { id: "creative", name: "Creative", hue: 290, priority: 0 },
  { id: "chores", name: "Chores", hue: 30, priority: 1 },
  { id: "shopping", name: "Wishlist & shopping", short: "Shopping", hue: 340, priority: 0 },
  { id: "quick", name: "To do quick", short: "Quick", hue: 55, priority: 2 },
  { id: "weekly", name: "Weekly", hue: 180, priority: 1, repeat: { every: "week", n: 1 } },
  { id: "daily", name: "Daily", hue: 100, priority: 1, repeat: { every: "day", n: 1 } },
  { id: "ideas", name: "Ideas", hue: 260, priority: 0 },
].map((l, i) => ({ parent: null, ...l, order: i }));

// The lists in use. The page and the server set them per person with setLists(); the rules read them from here.
export let LISTS = DEFAULT_LISTS;
export const setLists = (lists) => { LISTS = lists?.length ? lists : DEFAULT_LISTS; return LISTS; };
export const listById = (id) => LISTS.find((l) => l.id === id) || null;
export const childrenOf = (id) => LISTS.filter((l) => (l.parent || null) === (id || null)).sort((a, b) => a.order - b.order);
/** The list and everything nested under it. */
export function descendants(id) {
  const out = [id];
  for (let i = 0; i < out.length; i++) for (const c of LISTS) if (c.parent === out[i]) out.push(c.id);
  return out;
}
/** Top-level first, each followed by its children: [{ list, depth }]. */
export function listTree() {
  const out = [];
  const walk = (parent, depth) => { for (const l of childrenOf(parent)) { out.push({ list: l, depth }); walk(l.id, depth + 1); } };
  walk(null, 0);
  return out;
}
export const listPath = (id) => { const p = []; for (let l = listById(id); l; l = listById(l.parent)) p.unshift(l.short || l.name); return p.join(" › "); };
/** Repeat that new tasks get in this list: its own, or the nearest parent's. */
export const listRepeat = (id) => { for (let l = listById(id); l; l = listById(l.parent)) if (l.repeat) return l.repeat; return null; };
/** A list's colour. Only top-level lists pick a hue; lists inside take a shade of it (lighter or darker by place and depth),
 *  so one section never runs from green to purple. Returns CSS custom properties for .list-hue. */
export function listColor(id) {
  const chain = [];
  for (let x = listById(id); x && chain.length < 50; x = listById(x.parent)) chain.unshift(x);
  if (!chain.length) return { h: 0, tone: 0, sat: 0 };
  const STEPS = [12, -12, 22, -20, 6, -6, 17, -16];
  let tone = 0, sat = 0;
  for (let d = 1; d < chain.length; d++) {
    const i = childrenOf(chain[d].parent).findIndex((s) => s.id === chain[d].id);
    tone += STEPS[Math.max(0, i) % STEPS.length] / d;
    sat -= 5;
  }
  return { h: chain[0].hue, tone: Math.round(tone), sat };
}
export const colorStyle = (id) => { const c = listColor(id); return `--h:${c.h};--tone:${c.tone}%;--sat:${c.sat}%`; };
export const rootOf = (id) => { let l = listById(id); while (l?.parent && listById(l.parent)) l = listById(l.parent); return l; };
export const slug = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
export const PRIORITY = ["None", "Low", "Medium", "High"];

/** Check a list tree from a file or the page: unknown parents become top-level, loops are cut. */
export function cleanLists(lists) {
  if (!Array.isArray(lists) || !lists.length) return DEFAULT_LISTS.map((l) => ({ ...l }));
  const seen = new Set(), out = [];
  for (const [i, l] of lists.slice(0, 300).entries()) {
    const id = typeof l?.id === "string" && /^[a-z0-9-]{1,40}$/.test(l.id) ? l.id : slug(l?.name) || `list-${i}`;
    const name = String(l?.name || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40);
    if (!name || seen.has(id)) continue;
    seen.add(id);
    const r = l.repeat && ["day", "week", "month", "weekdays"].includes(l.repeat.every) ? { every: l.repeat.every, n: Math.max(1, Number(l.repeat.n) || 1) } : null;
    out.push({ id, name, short: l.short ? String(l.short).slice(0, 20) : undefined, parent: typeof l.parent === "string" ? l.parent : null,
      hue: Math.round(((Number(l.hue) % 360) + 360) % 360) || 0, priority: Math.max(0, Math.min(3, Number(l.priority) || 0)), ...(r ? { repeat: r } : {}), order: Number.isFinite(Number(l.order)) ? Number(l.order) : i });
  }
  const ids = new Set(out.map((l) => l.id));
  for (const l of out) {
    if (!ids.has(l.parent) || l.parent === l.id) l.parent = null;
    // cut a loop: walk up; if we meet ourselves, become top-level
    for (let p = l.parent, n = 0; p && n < 50; n++) { if (p === l.id) { l.parent = null; break; } p = out.find((x) => x.id === p)?.parent; }
  }
  return out.length ? out : DEFAULT_LISTS.map((x) => ({ ...x }));
}

import { addDays, isoDay, nextDue, weekday } from "./dates.mjs";
export * from "./dates.mjs";
export * from "./ics.mjs";

// ---------- creating and changing tasks (each returns a new object; nothing is changed in place) ----------
let seq = 0;
export const newId = (now = Date.now()) => `t${now.toString(36)}${(seq++ % 1296).toString(36).padStart(2, "0")}${Math.random().toString(36).slice(2, 5)}`;

export function newTask(fields = {}, { now = new Date(), today = isoDay(now) } = {}) {
  const list = listById(fields.list) ? fields.list : (listById("quick") ? "quick" : LISTS[0].id);
  const repeat = fields.repeat === undefined ? listRepeat(list) : fields.repeat;
  return {
    id: newId(now.getTime()), v: SCHEMA, list, title: String(fields.title || "").trim().slice(0, 300), notes: fields.notes || "",
    created: now.toISOString(), updated: now.toISOString(),
    due: fields.due ?? (repeat ? today : null), day: fields.day ?? null, repeat,
    progress: 0, priority: fields.priority ?? 0, estimate_min: fields.estimate_min ?? null, done_at: null, deleted_at: null, log: [], steps: [],
    order: fields.order ?? Date.now(), day_order: fields.day_order ?? Date.now(),
  };
}

export const touch = (t, patch, now = new Date()) => ({ ...t, ...patch, updated: now.toISOString() });

/** Finish a task. A repeating one logs the round and moves to its next date with progress back at 0. */
export function complete(t, { now = new Date(), today = isoDay(now), actual = null } = {}) {
  const act = Number.isFinite(actual) ? Math.max(0, Math.round(actual)) : null;
  if (t.repeat) {
    const base = t.due && t.due > today ? t.due : today;
    const round = { at: now.toISOString(), done: today, ...(t.estimate_min != null ? { est: t.estimate_min } : {}), ...(act != null ? { act } : {}) };
    return touch(t, { progress: 0, day: null, due: nextDue(t.repeat, base), steps: (t.steps || []).map((s) => ({ ...s, done: false })), log: [...(t.log || []), round].slice(-400) }, now);
  }
  return touch(t, { done_at: now.toISOString(), progress: 100, actual_min: act }, now);
}
export const reopen = (t, now = new Date()) => touch(t, { done_at: null, actual_min: null, progress: t.progress >= 100 ? 0 : t.progress }, now);

// ---------- time plan for My Day: tasks run in your order from now; each finish measures the real time ----------
/** Latest finish time today (tasks and repeat rounds), or null. */
export function lastFinish(tasks, today) {
  let last = null;
  for (const t of tasks) {
    if (t.deleted_at) continue;
    if (t.done_at && isoDay(new Date(t.done_at)) === today && (!last || t.done_at > last)) last = t.done_at;
    for (const l of t.log || []) if (l.done === today && l.at && (!last || l.at > last)) last = l.at;
  }
  return last;
}
/** Minutes a task took: since the previous finish today (max 12 h). The first of the day has no clock yet, so it counts as its estimate. */
export function actualMinutes(tasks, t, now = new Date(), today = isoDay(now)) {
  const last = lastFinish(tasks.filter((x) => x.id !== t.id), today);
  if (!last) return t.estimate_min ?? null;
  const m = (+now - +new Date(last)) / 60000;
  return m >= 0 && m <= 720 ? Math.round(m) : t.estimate_min ?? null;
}
/** Start and end for each open My Day task in order, from now; partly done tasks need only what is left. */
export function daySchedule(tasks, today, now = new Date()) {
  const open = tasks.filter((t) => isOpen(t) && isOnDay(t, today)).sort((a, b) => (a.day_order ?? 0) - (b.day_order ?? 0));
  const slots = {};
  let at = now.getTime(), planned = 0;
  for (const t of open) {
    if (t.estimate_min == null) continue;
    const left = Math.round(t.estimate_min * (1 - (t.progress || 0) / 100));
    slots[t.id] = { start: new Date(at), end: new Date(at + left * 60000) };
    at += left * 60000; planned += left;
  }
  let est = 0, act = 0;
  for (const t of tasks) {
    if (t.deleted_at) continue;
    if (t.done_at && isoDay(new Date(t.done_at)) === today && t.actual_min != null && t.estimate_min != null) { est += t.estimate_min; act += t.actual_min; }
    for (const l of t.log || []) if (l.done === today && l.act != null && l.est != null) { est += l.est; act += l.act; }
  }
  return { slots, planned, finish: planned ? new Date(at) : null, drift: act - est, measured: est > 0 };
}

/** Move it later by `days`: its due date (from today if overdue) and its day-list date. */
export function prolong(t, days = 1, { now = new Date(), today = isoDay(now) } = {}) {
  const from = (d) => addDays(d && d > today ? d : today, days);
  return touch(t, { due: t.due || !t.day ? from(t.due) : t.due, day: t.day ? from(t.day) : null }, now);
}

export const setProgress = (t, p, now = new Date()) => {
  const progress = Math.max(0, Math.min(100, Math.round(Number(p) || 0)));
  if (progress >= 100 && !t.repeat) return touch(t, { progress, done_at: now.toISOString() }, now);
  return touch(t, { progress, ...(t.done_at ? { done_at: null, actual_min: null } : {}) }, now);
};
// ---------- checklist steps: { id, text, done }; with steps, progress follows the ticked share ----------
export function setSteps(t, steps, now = new Date()) {
  const s = steps.slice(0, 50);
  let out = touch(t, { steps: s }, now);
  if (!s.length) return out;
  const pct = Math.round((s.filter((x) => x.done).length / s.length) * 100);
  if (pct < 100 && out.done_at) out = { ...out, done_at: null };
  return setProgress(out, pct, now);
}
export const addStep = (t, text, now = new Date()) => {
  const txt = String(text || "").replace(/\s+/g, " ").trim().slice(0, 200);
  return txt ? setSteps(t, [...(t.steps || []), { id: newId(now.getTime()), text: txt, done: false }], now) : t;
};
export const toggleStep = (t, id, now = new Date()) => setSteps(t, (t.steps || []).map((s) => (s.id === id ? { ...s, done: !s.done } : s)), now);
export const renameStep = (t, id, text, now = new Date()) => setSteps(t, (t.steps || []).map((s) => (s.id === id ? { ...s, text: String(text).trim().slice(0, 200) || s.text } : s)), now);
export const removeStep = (t, id, now = new Date()) => setSteps(t, (t.steps || []).filter((s) => s.id !== id), now);
export const stepText = (t) => (t.steps?.length ? `${t.steps.filter((s) => s.done).length}/${t.steps.length}` : "");

// ---------- the week plan ----------
export const weekStart = (day) => addDays(day, -((weekday(day) + 6) % 7)); // Monday
/** The day a task sits on in a plan: its picked day or due date, whichever comes first; late ones count as today. */
export function planDay(t, today) {
  const d = [t.day, t.due].filter(Boolean).sort()[0];
  return d ? (d < today ? today : d) : null;
}
/** Put a task on a day. A due date before that day moves along, so the task really sits there. */
export const planOn = (t, day, now = new Date()) => touch(t, { day, day_order: Date.now(), due: t.due && t.due < day ? day : t.due }, now);
/** Seven days from `start`: open tasks on their plan day; finished ones on the day they were done. */
export function weekPlan(tasks, start, today) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const cols = Object.fromEntries(days.map((d) => [d, []]));
  for (const t of tasks) {
    if (t.deleted_at) continue;
    if (t.done_at) { const d = isoDay(new Date(t.done_at)); if (cols[d]) cols[d].push(t); continue; }
    for (const l of t.log || []) if (cols[l.done] && l.done < today) cols[l.done].push({ ...t, done_at: l.at || l.done, _round: true });
    const d = planDay(t, today);
    if (d && cols[d]) cols[d].push(t);
  }
  return days.map((day) => {
    const list = cols[day].sort((a, b) => Number(!!a.done_at) - Number(!!b.done_at) || (b.priority || 0) - (a.priority || 0) || (a.day_order ?? 0) - (b.day_order ?? 0));
    return { day, tasks: list, minutes: list.filter((t) => !t.done_at).reduce((s, t) => s + (t.estimate_min || 0), 0) };
  });
}
export const unplanned = (tasks) => tasks.filter((t) => isOpen(t) && !t.day && !t.due);

// ---------- saved filters ("smart lists") ----------
// { id, name, lists: [list ids, each with its sub-lists; empty = every list], minPriority: 0..3, when, q }
export const WHEN = { any: "Any date", overdue: "Late", today: "Due today or late", week: "Due within 7 days", dated: "Has a due date", nodate: "No due date" };
export const DEFAULT_FILTERS = [
  { id: "high", name: "High priority", lists: [], minPriority: 3, when: "any", q: "" },
  { id: "military-week", name: "Military this week", lists: ["work-military"], minPriority: 0, when: "week", q: "" },
];
export let FILTERS = DEFAULT_FILTERS;
export const setFilters = (f) => { FILTERS = Array.isArray(f) ? f : DEFAULT_FILTERS; return FILTERS; };
export const filterById = (id) => FILTERS.find((f) => f.id === id) || null;
export function cleanFilters(fs) {
  if (!Array.isArray(fs)) return DEFAULT_FILTERS.map((f) => ({ ...f }));
  const seen = new Set();
  return fs.slice(0, 50).map((f, i) => {
    const name = String(f?.name || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40);
    const id = typeof f?.id === "string" && /^[a-z0-9-]{1,40}$/.test(f.id) ? f.id : slug(name) || `filter-${i}`;
    if (!name || seen.has(id)) return null;
    seen.add(id);
    return { id, name, lists: (Array.isArray(f.lists) ? f.lists : []).filter((x) => typeof x === "string").slice(0, 50),
      minPriority: Math.max(0, Math.min(3, Number(f.minPriority) || 0)), when: WHEN[f.when] ? f.when : "any", q: String(f.q || "").slice(0, 100) };
  }).filter(Boolean);
}
export function filterTest(f, today) {
  const ids = f.lists?.length ? new Set(f.lists.flatMap((id) => (listById(id) ? descendants(id) : []))) : null;
  const words = String(f.q || "").toLowerCase().split(/\s+/).filter(Boolean), week = addDays(today, 7);
  return (t) => isOpen(t) && (!ids || ids.has(t.list)) && (t.priority || 0) >= (f.minPriority || 0)
    && ({ any: true, overdue: !!t.due && t.due < today, today: !!t.due && t.due <= today, week: !!t.due && t.due <= week, dated: !!t.due, nodate: !t.due })[f.when || "any"]
    && words.every((w) => `${t.title} ${t.notes} ${listPath(t.list)}`.toLowerCase().includes(w));
}
export function describeFilter(f) {
  const p = [f.lists?.length ? f.lists.map((id) => listById(id)?.name).filter(Boolean).join(", ") : "Every list"];
  if (f.minPriority) p.push(`${PRIORITY[f.minPriority].toLowerCase()} priority${f.minPriority < 3 ? " or higher" : ""}`);
  if (f.when && f.when !== "any") p.push(WHEN[f.when].toLowerCase());
  if (f.q) p.push(`with “${f.q}”`);
  return p.join(" · ");
}

/** Every open row, and the done ones up to `limit`: a long history is drawn a page at a time. */
export function capDone(rows, limit = 100) {
  let n = 0;
  return rows.filter((t) => !t.done_at || ++n <= limit);
}

export const trash = (t, now = new Date()) => touch(t, { deleted_at: now.toISOString() }, now);
export const restore = (t, now = new Date()) => touch(t, { deleted_at: null }, now);
export const pickForDay = (t, day, now = new Date()) => touch(t, { day, day_order: Date.now() }, now);
export const unpickDay = (t, now = new Date()) => touch(t, { day: null }, now);

/** Trash older than `days` is removed for good. */
export const purgeTrash = (tasks, { now = new Date(), days = 30 } = {}) =>
  tasks.filter((t) => !t.deleted_at || +now - +new Date(t.deleted_at) < days * 864e5);

// ---------- what shows where ----------
export const isOpen = (t) => !t.deleted_at && !t.done_at;
/** On the day list: picked for this day or before (it carries over), or due by then. */
export const isOnDay = (t, day) => isOpen(t) && ((t.day && t.day <= day) || (t.due && t.due <= day));
export const isOverdue = (t, today) => isOpen(t) && !!t.due && t.due < today;

/** Sorting inside a view: "manual" (your order), "priority" (high first, then due), "due" (soonest first). */
export const SORTS = { manual: "Your order", priority: "Priority", due: "Due date" };
function sorter(sort, key) {
  const man = (a, b) => (a[key] ?? 0) - (b[key] ?? 0);
  const due = (a, b) => (a.due || "9").localeCompare(b.due || "9");
  if (sort === "priority") return (a, b) => (b.priority || 0) - (a.priority || 0) || due(a, b) || man(a, b);
  if (sort === "due") return (a, b) => due(a, b) || (b.priority || 0) - (a.priority || 0) || man(a, b);
  return man;
}
/** A list view shows its own tasks and those of every list nested under it. `q` searches every list. */
/** @param {any[]} tasks @param {string} view @param {{ today?: string, done?: boolean, q?: string, sort?: string }} [o] */
export function viewTasks(tasks, view, { today, done = false, sort = "manual", q = "" } = {}) {
  if (q) {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return tasks.filter((t) => !t.deleted_at && (done || !t.done_at) && words.every((w) => `${t.title} ${t.notes} ${listPath(t.list)}`.toLowerCase().includes(w))).sort(sorter(sort === "manual" ? "priority" : sort, "order"));
  }
  if (view.startsWith("f:")) { const f = filterById(view.slice(2)); return f ? tasks.filter(filterTest(f, today)).sort(sorter(sort === "manual" ? "priority" : sort, "order")) : []; }
  if (view === "week") return weekPlan(tasks, weekStart(today), today).flatMap((d) => d.tasks).filter((t) => !t._round);
  if (view === "trash") return tasks.filter((t) => t.deleted_at).sort((a, b) => b.deleted_at.localeCompare(a.deleted_at));
  if (view === "day") return tasks.filter((t) => isOnDay(t, today)).sort(sorter(sort, "day_order"));
  if (view === "done") return tasks.filter((t) => !t.deleted_at && t.done_at).sort((a, b) => b.done_at.localeCompare(a.done_at));
  const ids = new Set(descendants(view));
  return tasks.filter((t) => ids.has(t.list) && !t.deleted_at && (done || !t.done_at)).sort(sorter(sort, "order"));
}

/** Open tasks worth adding to today: late and due soon first, then by task and list priority, quick ones before ideas. */
export function suggestions(tasks, today, limit = 30) {
  const soon = addDays(today, 3);
  const score = (t) => (t.due && t.due <= soon ? 0 : 10) - (t.priority || 0) * 2 - (listById(t.list)?.priority || 0);
  return tasks.filter((t) => isOpen(t) && !isOnDay(t, today)).sort((a, b) => score(a) - score(b) || (a.due || "9").localeCompare(b.due || "9")).slice(0, limit);
}

/** Open tasks per list, counted up into every parent; also My Day, late and bin. */
export function counts(tasks, today) {
  const c = { day: 0, trash: 0, overdue: 0 };
  for (const l of LISTS) c[l.id] = 0;
  for (const t of tasks) {
    if (t.deleted_at) { c.trash++; continue; }
    if (t.done_at) continue;
    for (let l = listById(t.list); l; l = listById(l.parent)) c[l.id]++;
    if (isOnDay(t, today)) c.day++;
    if (isOverdue(t, today)) c.overdue++;
  }
  for (const f of FILTERS) c[`f:${f.id}`] = tasks.filter(filterTest(f, today)).length;
  const end = addDays(weekStart(today), 6);
  c.week = tasks.filter((t) => isOpen(t) && planDay(t, today) && planDay(t, today) <= end).length;
  return c;
}

/** Today's progress: finished today (incl. repeating rounds) against all that was on the day. */
export function dayProgress(tasks, today) {
  let open = 0, done = 0, partial = 0;
  for (const t of tasks) {
    if (t.deleted_at) continue;
    if ((t.done_at && isoDay(new Date(t.done_at)) === today) || (t.log || []).some((l) => l.done === today)) { done++; continue; }
    if (isOnDay(t, today)) { open++; partial += (t.progress || 0) / 100; }
  }
  const total = open + done;
  return { open, done, total, pct: total ? Math.round(((done + partial) / total) * 100) : 0 };
}

export * from "./quick.mjs";


/** Check and repair a task from a file or another device; unknown fields are dropped. */
export function cleanTask(t, i = 0) {
  if (!t || typeof t !== "object") return null;
  const day = (v) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const time = (v) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : null);
  const title = String(t.title || "").trim().slice(0, 300);
  if (!title) return null;
  const r = t.repeat && ["day", "week", "month", "weekdays"].includes(t.repeat.every) ? { every: t.repeat.every, n: Math.min(365, Math.max(1, Number(t.repeat.n) || 1)) } : null;
  const num = (v, d = null) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Number(v) : d);
  return {
    id: typeof t.id === "string" && /^[\w-]{1,40}$/.test(t.id) ? t.id : newId() + i, v: SCHEMA, list: listById(t.list) ? t.list : (listById("quick") ? "quick" : LISTS[0].id), title,
    notes: String(t.notes || "").slice(0, 5000), created: time(t.created) || new Date().toISOString(), updated: time(t.updated) || new Date().toISOString(),
    due: day(t.due), day: day(t.day), repeat: r, progress: Math.max(0, Math.min(100, num(t.progress, 0))), priority: Math.max(0, Math.min(3, num(t.priority, 0))),
    estimate_min: num(t.estimate_min) != null ? Math.max(0, Math.min(10080, num(t.estimate_min))) : null,
    actual_min: num(t.actual_min) != null && t.done_at ? Math.max(0, Math.min(10080, num(t.actual_min))) : null,
    done_at: time(t.done_at), deleted_at: time(t.deleted_at),
    log: Array.isArray(t.log) ? t.log.filter((l) => day(l?.done)).slice(-400).map((l) => ({ at: time(l.at) || "", done: l.done, ...(num(l.est) != null ? { est: num(l.est) } : {}), ...(num(l.act) != null ? { act: num(l.act) } : {}) })) : [],
    steps: Array.isArray(t.steps) ? t.steps.filter((s) => s && String(s.text || "").trim()).slice(0, 50).map((s, j) => ({ id: typeof s.id === "string" && /^[\w-]{1,40}$/.test(s.id) ? s.id : `s${j}`, text: String(s.text).trim().slice(0, 200), done: !!s.done })) : [],
    order: num(t.order, i), day_order: num(t.day_order, i),
    ...(t.ext && typeof t.ext.uid === "string" ? { ext: { src: "calendar", uid: t.ext.uid.slice(0, 300), start: day(t.ext.start), time: typeof t.ext.time === "string" && /^\d{2}:\d{2}$/.test(t.ext.time) ? t.ext.time : null } } : {}),
  };
}

/** What changed between two task lists, for the history log: [{ op, id, title, fields }]. */
export function diffTasks(before, after) {
  const a = new Map(before.map((t) => [t.id, t])), out = [];
  for (const t of after) {
    const o = a.get(t.id);
    if (!o) { out.push({ op: "create", id: t.id, title: t.title }); continue; }
    a.delete(t.id);
    const fields = Object.keys(t).filter((k) => k !== "updated" && JSON.stringify(t[k]) !== JSON.stringify(o[k]));
    if (fields.length) out.push({ op: "update", id: t.id, title: t.title, fields: Object.fromEntries(fields.map((k) => [k, t[k]])) });
  }
  for (const t of a.values()) out.push({ op: "purge", id: t.id, title: t.title });
  return out;
}
