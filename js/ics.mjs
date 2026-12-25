// Planner calendar files: export tasks to .ics and read a shared .ics. No DOM, no Node built-ins.
import { addDays, addMonths, isoDay, pad, parseDay, weekday } from "./dates.mjs";
import { isOpen, listPath, newTask, touch, weekStart } from "./core.mjs";

const icsText = (s) => String(s || "").replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, "\\n");
export function toICS(tasks, { name = "Planner", now = new Date() } = {}) {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const rule = { day: "DAILY", week: "WEEKLY", month: "MONTHLY" };
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//web-apps//planner//EN", "CALSCALE:GREGORIAN", `X-WR-CALNAME:${icsText(name)}`];
  for (const t of tasks) {
    if (!isOpen(t) || !t.due) continue;
    const d = t.due.replace(/-/g, "");
    lines.push("BEGIN:VEVENT", `UID:${t.id}@planner.local`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${addDays(t.due, 1).replace(/-/g, "")}`,
      `SUMMARY:${icsText(t.title)}`, `CATEGORIES:${icsText(listPath(t.list) || t.list)}`);
    if (t.notes) lines.push(`DESCRIPTION:${icsText(t.notes)}`);
    if (t.repeat) lines.push(t.repeat.every === "weekdays" ? "RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" : `RRULE:FREQ=${rule[t.repeat.every]};INTERVAL=${t.repeat.n || 1}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}

// ---------- reading a calendar (.ics), e.g. Proton Calendar's share link ----------
// Events come out as { uid, title, start: "YYYY-MM-DD", time: "HH:MM" | null, endTime, end, location, notes, allDay }.
// Times are shown in this computer's time zone (UTC "Z" times are converted; TZID times are taken as written,
// which is right when the calendar and this PC share a zone). Repeats (RRULE: daily, weekly with BYDAY, monthly,
// yearly, with INTERVAL, COUNT, UNTIL and EXDATE) are expanded inside the window you ask for.
const unescapeICS = (s) => s.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");
function icsWhen(prop) {
  if (!prop) return null;
  const v = prop.value.trim();
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v);
  if (!m) return null;
  if (!m[4]) return { day: `${m[1]}-${m[2]}-${m[3]}`, time: null };
  if (m[7]) { const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])); return { day: isoDay(d), time: `${pad(d.getHours())}:${pad(d.getMinutes())}` }; }
  return { day: `${m[1]}-${m[2]}-${m[3]}`, time: `${m[4]}:${m[5]}` };
}
export function parseICS(text) {
  const lines = String(text || "").replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "").split(/\r?\n/);
  const out = [];
  let ev = null, nested = 0;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") { ev = {}; nested = 0; continue; }
    // a VALARM inside the event has its own DESCRIPTION: skip nested parts
    if (ev && line.startsWith("BEGIN:")) { nested++; continue; }
    if (nested) { if (line.startsWith("END:")) nested--; continue; }
    if (line === "END:VEVENT") { if (ev) out.push(ev); ev = null; continue; }
    if (!ev) continue;
    const i = line.indexOf(":");
    if (i < 0) continue;
    const [name, ...params] = line.slice(0, i).split(";");
    const key = name.toUpperCase(), value = line.slice(i + 1);
    if (key === "EXDATE") (ev.EXDATE ||= []).push(...value.split(","));
    else ev[key] = { value, params };
  }
  const events = out.map((e) => {
    const s = icsWhen(e.DTSTART), en = icsWhen(e.DTEND);
    if (!s) return null;
    // an all-day DTEND is exclusive: a one-day event ends the next day
    const end = en ? (en.time ? en.day : addDays(en.day, -1)) : s.day;
    return { uid: e.UID?.value || `${s.day}-${e.SUMMARY?.value || ""}`, title: unescapeICS(e.SUMMARY?.value || "(no title)").slice(0, 300),
      start: s.day, time: s.time, end: end < s.day ? s.day : end, endTime: en?.time || null, allDay: !s.time,
      location: e.LOCATION ? unescapeICS(e.LOCATION.value).slice(0, 200) : "", notes: e.DESCRIPTION ? unescapeICS(e.DESCRIPTION.value).slice(0, 2000) : "",
      rrule: e.RRULE?.value || null, exdates: (e.EXDATE || []).map((x) => icsWhen({ value: x })?.day).filter(Boolean),
      status: e.STATUS?.value || "", recur: e["RECURRENCE-ID"] ? icsWhen(e["RECURRENCE-ID"])?.day : null };
  }).filter(Boolean);
  // a moved or cancelled round of a series (RECURRENCE-ID) replaces that day of the series
  for (const o of /** @type {any[]} */ (events)) {
    if (!o.recur) continue;
    for (const m of events) if (m.rrule && !m.recur && m.uid === o.uid) m.exdates.push(o.recur);
    o.series = o.uid; o.uid = `${o.uid}@${o.recur}`; o.rrule = null;
  }
  return events.filter((e) => e.status.toUpperCase() !== "CANCELLED");
}
/** The days of period k of a repeat, and the day that period starts. */
function period(e, r, every, specs, k) {
  const on = (d) => !specs || specs.some((s) => s.wd === weekday(d));
  if (r.FREQ === "DAILY") { const d = addDays(e.start, every * k); return { at: d, days: on(d) ? [d] : [] }; }
  if (r.FREQ === "WEEKLY") {
    if (!specs) { const d = addDays(e.start, 7 * every * k); return { at: d, days: [d] }; }
    const wk = addDays(weekStart(e.start), 7 * every * k);
    return { at: wk, days: Array.from({ length: 7 }, (_, i) => addDays(wk, i)).filter(on) };
  }
  if (r.FREQ === "MONTHLY" && specs) {
    const first = addMonths(`${e.start.slice(0, 7)}-01`, every * k);
    const month = Array.from({ length: 31 }, (_, i) => addDays(first, i)).filter((d) => d.slice(0, 7) === first.slice(0, 7));
    const days = specs.flatMap((s) => { const all = month.filter((d) => weekday(d) === s.wd); return s.n ? all.slice(s.n > 0 ? s.n - 1 : s.n).slice(0, 1) : all; });
    return { at: first, days: [...new Set(days)].sort() };
  }
  // months and years are counted from the start, so the 31st does not drift to the 28th
  const d = addMonths(e.start, (r.FREQ === "YEARLY" ? 12 : 1) * every * k);
  return { at: d, days: [d] };
}
/** Every event day between from and to, repeats expanded (max 400 shown per series). */
export function expandEvents(events, from, to) {
  const out = [];
  const DAYS2 = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
  for (const e of events) {
    if (!e.rrule) { if (e.end >= from && e.start <= to) out.push(e); continue; }
    const r = Object.fromEntries(e.rrule.split(";").map((p) => p.split("=")).map(([k, v]) => [k.toUpperCase(), v]));
    const every = Math.max(1, Number(r.INTERVAL) || 1), until = r.UNTIL ? icsWhen({ value: r.UNTIL })?.day : null, count = Number(r.COUNT) || 0;
    const specs = r.BYDAY ? r.BYDAY.split(",").map((x) => ({ n: Number(x.slice(0, -2)) || 0, wd: DAYS2.indexOf(x.slice(-2)) })).filter((s) => s.wd >= 0) : null;
    const known = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(r.FREQ);
    const len = Math.round((+parseDay(e.end) - +parseDay(e.start)) / 864e5);
    let n = 0, shown = 0;
    // n counts every round since the start (for COUNT); only the rounds inside the window count towards the cap
    const emit = (day) => {
      n++;
      if (e.exdates.includes(day) || addDays(day, len) < from) return;
      shown++;
      out.push({ ...e, uid: `${e.uid}@${day}`, series: e.uid, start: day, end: addDays(day, len) });
    };
    if (!known) { if (e.start <= to) emit(e.start); continue; }
    for (let k = 0; k < 40000 && shown < 400; k++) {
      const p = period(e, r, every, specs, k);
      if (p.at > to || (until && p.at > until)) break;
      for (const d of p.days) if (d >= e.start && d <= to && (!until || d <= until) && (!count || n < count) && shown < 400) emit(d);
      if (count && n >= count) break;
    }
  }
  return out.sort((a, b) => a.start.localeCompare(b.start) || (a.time || "").localeCompare(b.time || ""));
}
/** A task made from a calendar event; ext links it back, so a later sync can update it. */
export function taskFromEvent(e, list, { now = new Date() } = {}) {
  const when = e.time ? `${e.time}${e.endTime ? `–${e.endTime}` : ""}` : "";
  const t = newTask({ title: e.title, list, due: e.start, notes: [when && `Time: ${when}`, e.location && `Where: ${e.location}`, e.notes].filter(Boolean).join("\n") }, { now });
  return { ...t, repeat: null, ext: { src: "calendar", uid: e.uid, start: e.start, time: e.time || null } };
}
/** Apply calendar changes to tasks made from it: new title or date. Returns [tasks, changed count]. */
export function syncFromEvents(tasks, events, { now = new Date() } = {}) {
  const byUid = new Map(events.map((e) => [e.uid, e]));
  let changed = 0;
  const out = tasks.map((t) => {
    const e = t.ext?.src === "calendar" ? byUid.get(t.ext.uid) : null;
    if (!e || t.done_at || t.deleted_at) return t;
    if (e.title === t.title && e.start === t.ext.start && (e.time || null) === t.ext.time) return t;
    changed++;
    return touch(t, { title: e.title, due: t.due === t.ext.start ? e.start : t.due, ext: { ...t.ext, start: e.start, time: e.time || null } }, now);
  });
  return [out, changed];
}
