// Planner quick add: turns one line of text into a task (title, #list, date, repeat, estimate).
import { addDays, isoDay, weekday } from "./dates.mjs";
import { LISTS, listById } from "./core.mjs";

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
/** "#vault", "#pv", "#bc", "#mil": the list whose id, name or a word of it starts with the key (exact matches win). */
export function findList(key) {
  const k = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!k) return null;
  const flat = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const words = (l) => [l.id, l.name, l.short].filter(Boolean).flatMap((s) => String(s).toLowerCase().split(/[^a-z0-9]+/)).filter(Boolean);
  return LISTS.find((l) => flat(l.id) === k || flat(l.name) === k || flat(l.short) === k)
    || LISTS.find((l) => flat(l.name).startsWith(k) || flat(l.short).startsWith(k) || flat(l.id).startsWith(k))
    || LISTS.find((l) => words(l).some((w) => w.startsWith(k))) || null;
}
export function parseQuick(text, { today = isoDay(), list = null } = {}) {
  let s = ` ${String(text || "")} `;
  const out = {};
  const take = (re, fn) => { s = s.replace(re, (...m) => { fn(...m); return " "; }); };
  // priority like Todoist: !1 high, !2 medium, !3 low (or !high, !med, !low)
  take(/\s!(1|2|3|high|hi|med|medium|low)(?=\s)/i, (_, p) => { out.priority = { 1: 3, high: 3, hi: 3, 2: 2, med: 2, medium: 2, 3: 1, low: 1 }[p.toLowerCase()]; });
  // "#list" only counts when it names a list; otherwise it stays part of the title
  s = s.replace(/\s#([\w-]+)/i, (m, k) => {
    const l = findList(k);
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
  take(/\s(mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)(?=\s)/i, (_, d) => {
    let x = addDays(today, 1);
    while (DAYS[weekday(x)] !== d.slice(0, 3).toLowerCase()) x = addDays(x, 1);
    out.due = x;
  });
  out.title = s.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[i]).replace(/\s+/g, " ").trim();
  if (!out.list && list && listById(list)) out.list = list;
  return out;
}
