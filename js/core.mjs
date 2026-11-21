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
//     order, day_order: numbers for manual sort }

export const SCHEMA = 1;

/** The lists. Daily and Weekly repeat by default; My Day is the day list built from the others. */
export const LISTS = [
  { id: "work-military", name: "Work · Military", short: "Military", hue: 140, icon: "shield" },
  { id: "work-monoframe", name: "Work · Monoframe", short: "Monoframe", hue: 210, icon: "frame" },
  { id: "creative", name: "Creative", hue: 290, icon: "brush" },
  { id: "chores", name: "Chores", hue: 30, icon: "home" },
  { id: "shopping", name: "Wishlist & shopping", short: "Shopping", hue: 340, icon: "bag" },
  { id: "quick", name: "To do quick", short: "Quick", hue: 55, icon: "bolt" },
  { id: "weekly", name: "Weekly", hue: 180, icon: "repeat", repeat: { every: "week", n: 1 } },
  { id: "daily", name: "Daily", hue: 100, icon: "repeat", repeat: { every: "day", n: 1 } },
  { id: "ideas", name: "Ideas", hue: 260, icon: "bulb" },
];
export const listById = (id) => LISTS.find((l) => l.id === id) || null;

// ---------- dates (local calendar days as "YYYY-MM-DD") ----------
const pad = (n) => String(n).padStart(2, "0");
export const isoDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseDay = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
export const addDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return isoDay(d); };
export const addMonths = (s, n) => {
  const d = parseDay(s), day = d.getDate();
  d.setDate(1); d.setMonth(d.getMonth() + n);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return isoDay(d);
};
export const weekday = (s) => parseDay(s).getDay(); // 0 = Sunday

/** The next date a repeating task is due after `from`. */
export function nextDue(repeat, from) {
  if (!repeat) return null;
  const n = Math.max(1, repeat.n || 1);
  if (repeat.every === "day") return addDays(from, n);
  if (repeat.every === "week") return addDays(from, 7 * n);
  if (repeat.every === "month") return addMonths(from, n);
  if (repeat.every === "weekdays") { let d = addDays(from, 1); while ([0, 6].includes(weekday(d))) d = addDays(d, 1); return d; }
  return null;
}

export const REPEAT_LABEL = { day: "Every day", week: "Every week", month: "Every month", weekdays: "Every weekday" };
export const repeatText = (r) => (!r ? "" : r.n > 1 ? `Every ${r.n} ${r.every === "day" ? "days" : r.every === "week" ? "weeks" : "months"}` : REPEAT_LABEL[r.every] || "");

// ---------- creating and changing tasks (each returns a new object; nothing is changed in place) ----------
let seq = 0;
export const newId = (now = Date.now()) => `t${now.toString(36)}${(seq++ % 1296).toString(36).padStart(2, "0")}${Math.random().toString(36).slice(2, 5)}`;

export function newTask(fields = {}, { now = new Date(), today = isoDay(now) } = {}) {
  const list = listById(fields.list) ? fields.list : "quick";
  const repeat = fields.repeat === undefined ? listById(list).repeat || null : fields.repeat;
  return {
    id: newId(now.getTime()), v: SCHEMA, list, title: String(fields.title || "").trim().slice(0, 300), notes: fields.notes || "",
    created: now.toISOString(), updated: now.toISOString(),
    due: fields.due ?? (repeat ? today : null), day: fields.day ?? null, repeat,
    progress: 0, estimate_min: fields.estimate_min ?? null, done_at: null, deleted_at: null, log: [],
    order: fields.order ?? Date.now(), day_order: fields.day_order ?? Date.now(),
  };
}

const touch = (t, patch, now = new Date()) => ({ ...t, ...patch, updated: now.toISOString() });

/** Finish a task. A repeating one logs the round and moves to its next date with progress back at 0. */
export function complete(t, { now = new Date(), today = isoDay(now) } = {}) {
  if (t.repeat) {
    const base = t.due && t.due > today ? t.due : today;
    return touch(t, { progress: 0, day: null, due: nextDue(t.repeat, base), log: [...(t.log || []), { at: now.toISOString(), done: today }].slice(-400) }, now);
  }
  return touch(t, { done_at: now.toISOString(), progress: 100 }, now);
}
export const reopen = (t, now = new Date()) => touch(t, { done_at: null, progress: t.progress >= 100 ? 0 : t.progress }, now);

/** Move it later by `days`: its due date (from today if overdue) and its day-list date. */
export function prolong(t, days = 1, { now = new Date(), today = isoDay(now) } = {}) {
  const from = (d) => addDays(d && d > today ? d : today, days);
  return touch(t, { due: t.due || !t.day ? from(t.due) : t.due, day: t.day ? from(t.day) : null }, now);
}

export const setProgress = (t, p, now = new Date()) => {
  const progress = Math.max(0, Math.min(100, Math.round(Number(p) || 0)));
  return progress >= 100 && !t.repeat ? touch(t, { progress, done_at: now.toISOString() }, now) : touch(t, { progress }, now);
};
export const trash = (t, now = new Date()) => touch(t, { deleted_at: now.toISOString() }, now);
export const restore = (t, now = new Date()) => touch(t, { deleted_at: null }, now);
export const pickForDay = (t, day, now = new Date()) => touch(t, { day, day_order: Date.now() }, now);
export const unpickDay = (t, now = new Date()) => touch(t, { day: null }, now);

/** Trash older than `days` is removed for good. */
export const purgeTrash = (tasks, { now = new Date(), days = 30 } = {}) =>
  tasks.filter((t) => !t.deleted_at || now - new Date(t.deleted_at) < days * 864e5);

// ---------- what shows where ----------
export const isOpen = (t) => !t.deleted_at && !t.done_at;
/** On the day list: picked for this day or before (it carries over), or due by then. */
export const isOnDay = (t, day) => isOpen(t) && ((t.day && t.day <= day) || (t.due && t.due <= day));
export const isOverdue = (t, today) => isOpen(t) && !!t.due && t.due < today;

export function viewTasks(tasks, view, { today, done = false } = {}) {
  if (view === "trash") return tasks.filter((t) => t.deleted_at).sort((a, b) => b.deleted_at.localeCompare(a.deleted_at));
  if (view === "day") return tasks.filter((t) => isOnDay(t, today)).sort((a, b) => (a.day_order ?? 0) - (b.day_order ?? 0));
  if (view === "done") return tasks.filter((t) => !t.deleted_at && t.done_at).sort((a, b) => b.done_at.localeCompare(a.done_at));
  return tasks.filter((t) => t.list === view && !t.deleted_at && (done || !t.done_at)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

/** Open tasks from the lists worth adding to today: due soon first, then quick ones, then the rest. */
export function suggestions(tasks, today, limit = 30) {
  const soon = addDays(today, 3);
  const score = (t) => (t.due && t.due <= soon ? 0 : t.list === "quick" ? 1 : t.list === "ideas" || t.list === "shopping" ? 3 : 2);
  return tasks.filter((t) => isOpen(t) && !isOnDay(t, today)).sort((a, b) => score(a) - score(b) || (a.due || "9").localeCompare(b.due || "9")).slice(0, limit);
}

export function counts(tasks, today) {
  const c = { day: 0, trash: 0, overdue: 0 };
  for (const l of LISTS) c[l.id] = 0;
  for (const t of tasks) {
    if (t.deleted_at) { c.trash++; continue; }
    if (t.done_at) continue;
    c[t.list] = (c[t.list] || 0) + 1;
    if (isOnDay(t, today)) c.day++;
    if (isOverdue(t, today)) c.overdue++;
  }
  return c;
}

/** Today's progress: finished today (incl. repeating rounds) against all that was on the day. */
export function dayProgress(tasks, today) {
  let open = 0, done = 0, partial = 0;
  for (const t of tasks) {
    if (t.deleted_at) continue;
    if (t.done_at?.slice(0, 10) === today || (t.log || []).some((l) => l.done === today)) { done++; continue; }
    if (isOnDay(t, today)) { open++; partial += (t.progress || 0) / 100; }
  }
  const total = open + done;
  return { open, done, total, pct: total ? Math.round(((done + partial) / total) * 100) : 0 };
}

// ---------- quick add: "Buy paint #creative tomorrow every week ~30m" ----------
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
export function parseQuick(text, { today = isoDay(), list = null } = {}) {
  let s = ` ${String(text || "")} `;
  const out = {};
  const take = (re, fn) => { s = s.replace(re, (...m) => { fn(...m); return " "; }); };
  // "#list" only counts when it names a list; otherwise it stays part of the title
  s = s.replace(/\s#([\w-]+)/i, (m, k) => {
    const key = k.toLowerCase();
    const l = LISTS.find((x) => x.id === key || x.id.endsWith(`-${key}`) || x.id.startsWith(key) || (x.short || x.name).toLowerCase().startsWith(key));
    if (!l) return m;
    out.list = l.id;
    return " ";
  });
  const keep = [];
  s = s.replace(/#[\w-]+/g, (m) => { keep.push(m); return `\u0000${keep.length - 1}\u0000`; });
  take(/\s(?:every\s+day|daily)(?=\s)/i, () => { out.repeat = { every: "day", n: 1 }; });
  take(/\s(?:every\s+weekday|weekdays)(?=\s)/i, () => { out.repeat = { every: "weekdays", n: 1 }; });
  take(/\s(?:every\s+week|weekly)(?=\s)/i, () => { out.repeat = { every: "week", n: 1 }; });
  take(/\s(?:every\s+month|monthly)(?=\s)/i, () => { out.repeat = { every: "month", n: 1 }; });
  take(/\severy\s+(\d+)\s+(day|week|month)s?(?=\s)/i, (_, n, u) => { out.repeat = { every: u.toLowerCase(), n: Number(n) }; });
  take(/\s~(?:(\d+)h)?(?:(\d+)m)?(?=\s)/i, (m, h, mi) => { if (h || mi) out.estimate_min = Number(h || 0) * 60 + Number(mi || 0); });
  take(/\s(today|tod)(?=\s)/i, () => { out.due = today; out.day = today; });
  take(/\s(tomorrow|tmr|tom)(?=\s)/i, () => { out.due = addDays(today, 1); });
  take(/\s(next\s+week)(?=\s)/i, () => { out.due = addDays(today, 7); });
  take(/\s(\d{4}-\d{2}-\d{2})(?=\s)/, (_, d) => { out.due = d; });
  take(/\s(mon|tue|wed|thu|fri|sat|sun)[a-z]*(?=\s)/i, (_, d) => {
    let x = addDays(today, 1);
    while (DAYS[weekday(x)] !== d.toLowerCase()) x = addDays(x, 1);
    out.due = x;
  });
  out.title = s.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[i]).replace(/\s+/g, " ").trim();
  if (!out.list && list && listById(list)) out.list = list;
  return out;
}

// ---------- export to a calendar (.ics): Google Calendar, Proton Calendar, Outlook, Apple ----------
const icsText = (s) => String(s || "").replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, "\\n");
export function toICS(tasks, { name = "Planner", now = new Date() } = {}) {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const rule = { day: "DAILY", week: "WEEKLY", month: "MONTHLY" };
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//web-apps//planner//EN", "CALSCALE:GREGORIAN", `X-WR-CALNAME:${icsText(name)}`];
  for (const t of tasks) {
    if (!isOpen(t) || !t.due) continue;
    const d = t.due.replace(/-/g, "");
    lines.push("BEGIN:VEVENT", `UID:${t.id}@planner.local`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${addDays(t.due, 1).replace(/-/g, "")}`,
      `SUMMARY:${icsText(t.title)}`, `CATEGORIES:${icsText(listById(t.list)?.name || t.list)}`);
    if (t.notes) lines.push(`DESCRIPTION:${icsText(t.notes)}`);
    if (t.repeat) lines.push(t.repeat.every === "weekdays" ? "RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" : `RRULE:FREQ=${rule[t.repeat.every]};INTERVAL=${t.repeat.n || 1}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}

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
    id: /^[\w-]{1,40}$/.test(t.id) ? t.id : newId() + i, v: SCHEMA, list: listById(t.list) ? t.list : "quick", title,
    notes: String(t.notes || "").slice(0, 5000), created: time(t.created) || new Date().toISOString(), updated: time(t.updated) || new Date().toISOString(),
    due: day(t.due), day: day(t.day), repeat: r, progress: Math.max(0, Math.min(100, num(t.progress, 0))),
    estimate_min: num(t.estimate_min) != null ? Math.max(0, Math.min(10080, num(t.estimate_min))) : null,
    done_at: time(t.done_at), deleted_at: time(t.deleted_at),
    log: Array.isArray(t.log) ? t.log.filter((l) => day(l?.done)).slice(-400).map((l) => ({ at: time(l.at) || "", done: l.done })) : [],
    order: num(t.order, i), day_order: num(t.day_order, i),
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
