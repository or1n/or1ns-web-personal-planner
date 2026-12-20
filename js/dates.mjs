// Planner dates: local calendar days as YYYY-MM-DD, and repeat rules. No DOM, no Node built-ins.
export const pad = (n) => String(n).padStart(2, "0");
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
