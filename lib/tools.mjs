// The Planner tools an assistant can use. One definition, two front doors:
//   mcp.mjs        Claude Desktop / Claude Code / any MCP client (stdio)
//   lib/assistant  the "Ask Claude" panel inside the page (Claude API, the person's own key)
// A store gives the tools the person's data: { load() -> { profile, lists, filters, tasks, saved },
// save(state, tasks, label), events?() -> calendar events }. Nothing is deleted for good: the most a tool does is
// move a task to the bin (kept 30 days, restorable). Every change is logged as "assistant: ...".
import * as core from "../js/core.mjs";

const PRI = { none: 0, low: 1, medium: 2, high: 3 };
const day = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "YYYY-MM-DD" };

export const brief = (t) => ({
  id: t.id, title: t.title, list: core.listPath(t.list), list_id: t.list, priority: core.PRIORITY[t.priority || 0].toLowerCase(),
  due: t.due, planned_day: t.day, repeat: t.repeat ? core.repeatText(t.repeat) : null, progress: t.progress,
  estimate_min: t.estimate_min, steps: (t.steps || []).map((s) => ({ id: s.id, text: s.text, done: s.done })),
  done: !!t.done_at, in_bin: !!t.deleted_at, ...(t.notes ? { notes: t.notes } : {}), ...(t.ext ? { from_calendar: true } : {}),
});
const listIdFrom = (v) => (v ? (core.listById(v)?.id || core.findList(String(v).replace(/^#/, ""))?.id || null) : null);
const findTask = (s, id) => { const t = s.tasks.find((x) => x.id === id); if (!t) throw new Error(`No task with id ${id}. Use list_tasks to find ids.`); return t; };
const fail = (msg) => { throw new Error(msg); };

export function makeTools(store) {
  const load = async () => { const s = await store.load(); core.setLists(s.lists); core.setFilters(s.filters); return s; };
  const today = () => core.isoDay();
  const save = (s, tasks, label) => store.save(s, tasks, label);
  return [
    {
      name: "planner_overview",
      description: "Start here. Today's date, the list tree (with ids), saved filters, counts, today's plan (My Day), anything late, and calendar events of the next 7 days if a calendar is linked.",
      inputSchema: { type: "object", properties: {} },
      readOnly: true,
      run: async () => {
        const s = await load(), d = today(), c = core.counts(s.tasks, d);
        const events = store.events ? (await store.events().catch(() => [])).filter((e) => e.start >= d && e.start <= core.addDays(d, 7)) : [];
        return {
          today: d, weekday: core.parseDay(d).toLocaleDateString("en-GB", { weekday: "long" }), profile: s.profile,
          lists: core.listTree().map(({ list: l, depth }) => ({ id: l.id, path: core.listPath(l.id), depth, priority: core.PRIORITY[l.priority || 0].toLowerCase(), open: c[l.id] || 0, ...(core.listRepeat(l.id) ? { new_tasks_repeat: core.repeatText(core.listRepeat(l.id)) } : {}) })),
          filters: core.FILTERS.map((f) => ({ id: f.id, name: f.name, rule: core.describeFilter(f), open: c[`f:${f.id}`] })),
          my_day: core.viewTasks(s.tasks, "day", { today: d }).map(brief),
          late: s.tasks.filter((t) => core.isOverdue(t, d)).length,
          day_progress: core.dayProgress(s.tasks, d),
          calendar_next_7_days: events.map((e) => ({ uid: e.uid, title: e.title, day: e.start, time: e.time, end_time: e.endTime, location: e.location })),
        };
      },
    },
    {
      name: "list_tasks",
      description: "Tasks in one view. view: 'day' (My Day), 'week' (a week plan by day), 'done', 'trash', a list id (includes its sub-lists), or 'f:<filter id>'. Or search every list with query.",
      inputSchema: { type: "object", properties: {
        view: { type: "string", description: "day | week | done | trash | <list id> | f:<filter id>" },
        query: { type: "string", description: "Words to find in titles, notes and list names (searches every list)" },
        include_done: { type: "boolean" },
        sort: { type: "string", enum: ["manual", "priority", "due"] },
        week_of: { ...day, description: "For view 'week': any date in that week (default today)" },
      } },
      readOnly: true,
      run: async (a) => {
        const s = await load(), d = today();
        if (a.view === "week" && !a.query) {
          return core.weekPlan(s.tasks, core.weekStart(a.week_of || d), d).map((x) => ({ day: x.day, minutes_planned: x.minutes, tasks: x.tasks.filter((t) => !t._round).map(brief) }))
            .concat([{ day: null, note: "Not planned yet (no date)", tasks: core.unplanned(s.tasks).slice(0, 50).map(brief) }]);
        }
        const view = a.view ? (a.view.startsWith("f:") || ["day", "done", "trash"].includes(a.view) ? a.view : listIdFrom(a.view)) : "day";
        if (!view) fail(`Unknown view or list: ${a.view}`);
        return core.viewTasks(s.tasks, view, { today: d, done: !!a.include_done, sort: a.sort || "manual", q: a.query || "" }).slice(0, 200).map(brief);
      },
    },
    {
      name: "add_task",
      description: "Add a task. 'text' understands Planner quick-add: '#list' (start of any list name, e.g. #vault #bc #pv), today/tomorrow/fri/2026-12-24, 'every week', '~30m', '!1' (high) '!2' '!3'. Explicit fields win over what is read from text. For several tasks, call this once per task.",
      inputSchema: { type: "object", required: ["text"], properties: {
        text: { type: "string", description: "e.g. 'Agenda BC vergadering #bc fri !1 ~45m'" },
        list: { type: "string", description: "List id or name" }, due: day, planned_day: { ...day, description: "Put it on this day's plan (My Day / week)" },
        priority: { type: "string", enum: ["none", "low", "medium", "high"] }, notes: { type: "string" },
        steps: { type: "array", items: { type: "string" }, description: "Checklist steps" }, estimate_min: { type: "number" },
      } },
      run: async (a) => {
        const s = await load(), d = today();
        const q = core.parseQuick(a.text, { today: d });
        if (!q.title) fail("The text has no title left after reading tags and dates.");
        if (a.list) q.list = listIdFrom(a.list) || fail(`Unknown list: ${a.list}`);
        if (a.due) q.due = a.due;
        if (a.planned_day) q.day = a.planned_day;
        if (a.priority) q.priority = PRI[a.priority];
        if (a.notes) q.notes = String(a.notes).slice(0, 5000);
        if (a.estimate_min != null) q.estimate_min = a.estimate_min;
        let t = core.newTask({ ...q, order: Date.now(), day_order: Date.now() }, { now: new Date(), today: d });
        for (const st of a.steps || []) t = core.addStep(t, st);
        await save(s, [...s.tasks, t], `added ${t.title}`);
        return { added: brief(t) };
      },
    },
    {
      name: "update_task",
      description: "Change a task: title, list, due (null clears), planned_day (null unplans), priority, notes, estimate_min, progress (0-100), repeat ('day'|'weekdays'|'week'|'month'|null).",
      inputSchema: { type: "object", required: ["id"], properties: {
        id: { type: "string" }, title: { type: "string" }, list: { type: "string" },
        due: { type: ["string", "null"] }, planned_day: { type: ["string", "null"] },
        priority: { type: "string", enum: ["none", "low", "medium", "high"] }, notes: { type: "string" },
        estimate_min: { type: ["number", "null"] }, progress: { type: "number" },
        repeat: { type: ["string", "null"], enum: ["day", "weekdays", "week", "month", null] },
      } },
      run: async (a) => {
        const s = await load(), now = new Date();
        let t = { ...findTask(s, a.id) };
        if (a.title) t.title = String(a.title).trim().slice(0, 300);
        if (a.list) t.list = listIdFrom(a.list) || fail(`Unknown list: ${a.list}`);
        if ("due" in a) t.due = a.due;
        if ("planned_day" in a) t.day = a.planned_day;
        if (a.priority) t.priority = PRI[a.priority];
        if ("notes" in a) t.notes = String(a.notes || "");
        if ("estimate_min" in a) t.estimate_min = a.estimate_min;
        if ("repeat" in a) t.repeat = a.repeat ? { every: a.repeat, n: 1 } : null;
        t.updated = now.toISOString();
        if (a.progress != null) t = core.setProgress(t, a.progress, now);
        const clean = core.cleanTask(t);
        await save(s, s.tasks.map((x) => (x.id === a.id ? clean : x)), `changed ${clean.title}`);
        return { updated: brief(clean) };
      },
    },
    {
      name: "complete_task",
      description: "Mark a task done (a repeating task logs the round and moves to its next date), or undone with done=false.",
      inputSchema: { type: "object", required: ["id"], properties: { id: { type: "string" }, done: { type: "boolean" } } },
      run: async (a) => {
        const s = await load(), t = findTask(s, a.id);
        const next = a.done === false ? core.reopen(t) : core.complete(t, { now: new Date(), today: today(), actual: core.actualMinutes(s.tasks, t, new Date(), today()) });
        await save(s, s.tasks.map((x) => (x.id === a.id ? next : x)), `${a.done === false ? "reopened" : "done"} ${t.title}`);
        return { task: brief(next) };
      },
    },
    {
      name: "plan_tasks",
      description: "Plan tasks on a day (My Day for today, or any day in the week). Give ids in the order they should be done that day. A due date before that day moves along.",
      inputSchema: { type: "object", required: ["ids", "day"], properties: { ids: { type: "array", items: { type: "string" } }, day } },
      run: async (a) => {
        const s = await load(), now = new Date(), base = Date.now();
        a.ids.forEach((id) => findTask(s, id));
        const tasks = s.tasks.map((t) => { const i = a.ids.indexOf(t.id); return i < 0 ? t : { ...core.planOn(t, a.day, now), day_order: base + i }; });
        await save(s, tasks, `planned ${a.ids.length} on ${a.day}`);
        return { planned: a.ids.map((id) => brief(tasks.find((t) => t.id === id))) };
      },
    },
    {
      name: "checklist",
      description: "Edit a task's checklist: add steps, tick or untick a step, or remove one. Progress follows the ticked steps.",
      inputSchema: { type: "object", required: ["id", "action"], properties: {
        id: { type: "string" }, action: { type: "string", enum: ["add", "toggle", "remove"] },
        steps: { type: "array", items: { type: "string" }, description: "For add" }, step_id: { type: "string", description: "For toggle/remove" },
      } },
      run: async (a) => {
        const s = await load(), now = new Date();
        let t = findTask(s, a.id);
        if (a.action === "add") for (const st of a.steps || []) t = core.addStep(t, st, now);
        else {
          if (!(t.steps || []).some((x) => x.id === a.step_id)) fail("No such step id on that task.");
          t = a.action === "toggle" ? core.toggleStep(t, a.step_id, now) : core.removeStep(t, a.step_id, now);
        }
        await save(s, s.tasks.map((x) => (x.id === a.id ? t : x)), `checklist ${t.title}`);
        return { task: brief(t) };
      },
    },
    {
      name: "calendar_events",
      description: "Events from the person's linked calendar (e.g. Proton Calendar's share link) between two dates. Read-only: calendars can't be written from here.",
      inputSchema: { type: "object", properties: { from: day, to: day } },
      readOnly: true,
      run: async (a) => {
        if (!store.events) fail("No calendar is linked. The person can link one in Planner: ⋯ → Calendar.");
        const from = a.from || today(), to = a.to || core.addDays(from, 14);
        return (await store.events()).filter((e) => e.start >= from && e.start <= to);
      },
    },
    {
      name: "move_to_bin",
      description: "Move a task to the bin (kept 30 days; the person can restore it). Never deletes for good.",
      inputSchema: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
      run: async (a) => {
        const s = await load(), t = findTask(s, a.id);
        await save(s, s.tasks.map((x) => (x.id === a.id ? core.trash(x) : x)), `bin ${t.title}`);
        return { moved_to_bin: t.title };
      },
    },
  ];
}
