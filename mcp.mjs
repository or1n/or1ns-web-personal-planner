#!/usr/bin/env node
// Planner MCP server: lets an assistant (Claude Desktop, Claude Code, any MCP client) read and plan your tasks.
// It speaks MCP over stdio (JSON-RPC 2.0, one message per line) with Node built-ins only, and goes through the
// running Planner server (http://localhost:8780), so the page, the undo history and events.jsonl stay in step.
// Nothing is deleted for good: the most it does is move a task to the bin (kept 30 days, restorable).
//
// Add to Claude Code:     claude mcp add planner -- node "<path>/personal/planner/mcp.mjs"
// Claude Desktop config:  { "mcpServers": { "planner": { "command": "node", "args": ["<path>/personal/planner/mcp.mjs"] } } }
// Options (env):          PLANNER_URL (default http://localhost:8780), PLANNER_PROFILE (default: the active profile)
import { createInterface } from "node:readline";
import * as core from "./js/core.mjs";

const BASE = process.env.PLANNER_URL || "http://localhost:8780";
const PROFILE = process.env.PLANNER_PROFILE || "";
const VERSION = "1.0.0";

// ---------- talking to the Planner server ----------
async function http(path, body) {
  let r;
  try {
    r = await fetch(BASE + path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json", "x-planner-app": "1" }, body: JSON.stringify(body) });
  } catch {
    throw new Error(`Planner is not running. Start it with "Start Planner.cmd" (${BASE}).`);
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Planner answered ${r.status}`);
  return j;
}
async function loadState() {
  const s = await http(`/api/state${PROFILE ? `?profile=${encodeURIComponent(PROFILE)}` : ""}`);
  core.setLists(s.lists);
  core.setFilters(s.filters);
  return s;
}
async function saveTasks(s, tasks, label) {
  await http("/api/tasks", { profile: s.profile, lists: s.lists, filters: s.filters, tasks, label: `assistant: ${label}`.slice(0, 80) });
}

// ---------- what the assistant sees ----------
const today = () => core.isoDay();
const brief = (t) => ({
  id: t.id, title: t.title, list: core.listPath(t.list), list_id: t.list, priority: core.PRIORITY[t.priority || 0].toLowerCase(),
  due: t.due, planned_day: t.day, repeat: t.repeat ? core.repeatText(t.repeat) : null, progress: t.progress,
  estimate_min: t.estimate_min, steps: (t.steps || []).map((s) => ({ id: s.id, text: s.text, done: s.done })),
  done: !!t.done_at, in_bin: !!t.deleted_at, ...(t.notes ? { notes: t.notes } : {}),
});
const text = (v) => ({ content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });
const listIdFrom = (v) => (v ? (core.listById(v)?.id || core.findList(String(v).replace(/^#/, ""))?.id || null) : null);
const findTask = (s, id) => { const t = s.tasks.find((x) => x.id === id); if (!t) throw new Error(`No task with id ${id}. Use list_tasks to find ids.`); return t; };
const day = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "YYYY-MM-DD" };
const PRI = { none: 0, low: 1, medium: 2, high: 3 };

// ---------- the tools ----------
const TOOLS = [
  {
    name: "planner_overview",
    description: "Start here. Today's date, the list tree (with ids), saved filters, counts, today's plan and anything late.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true },
    run: async () => {
      const s = await loadState(), d = today(), c = core.counts(s.tasks, d);
      return {
        today: d, profile: s.profile,
        lists: core.listTree().map(({ list: l, depth }) => ({ id: l.id, path: core.listPath(l.id), depth, priority: core.PRIORITY[l.priority || 0].toLowerCase(), open: c[l.id] || 0, ...(core.listRepeat(l.id) ? { new_tasks_repeat: core.repeatText(core.listRepeat(l.id)) } : {}) })),
        filters: core.FILTERS.map((f) => ({ id: f.id, name: f.name, rule: core.describeFilter(f), open: c[`f:${f.id}`] })),
        my_day: core.viewTasks(s.tasks, "day", { today: d }).map(brief),
        late: s.tasks.filter((t) => core.isOverdue(t, d)).length,
        day_progress: core.dayProgress(s.tasks, d),
      };
    },
  },
  {
    name: "list_tasks",
    description: "Tasks in one view. view: 'day' (My Day), 'week' (this week's plan by day), 'done', 'trash', a list id (includes its sub-lists), or 'f:<filter id>'. Or search every list with query.",
    inputSchema: { type: "object", properties: {
      view: { type: "string", description: "day | week | done | trash | <list id> | f:<filter id>", default: "day" },
      query: { type: "string", description: "Words to find in titles, notes and list names (searches every list)" },
      include_done: { type: "boolean", default: false },
      sort: { type: "string", enum: ["manual", "priority", "due"], default: "manual" },
      week_of: { ...day, description: "For view 'week': any date in the week (default today)" },
    } },
    annotations: { readOnlyHint: true },
    run: async (a) => {
      const s = await loadState(), d = today();
      if (a.view === "week" && !a.query) {
        return core.weekPlan(s.tasks, core.weekStart(a.week_of || d), d).map((x) => ({ day: x.day, minutes_planned: x.minutes, tasks: x.tasks.map(brief) }))
          .concat([{ day: null, note: "Not planned yet (no date)", tasks: core.unplanned(s.tasks).slice(0, 50).map(brief) }]);
      }
      const view = a.view ? (a.view.startsWith("f:") || ["day", "done", "trash"].includes(a.view) ? a.view : listIdFrom(a.view)) : "day";
      if (!view) throw new Error(`Unknown view or list: ${a.view}`);
      return core.viewTasks(s.tasks, view, { today: d, done: !!a.include_done, sort: a.sort || "manual", q: a.query || "" }).slice(0, 200).map(brief);
    },
  },
  {
    name: "add_task",
    description: "Add a task. 'text' understands Planner quick-add: '#list' (start of any list name, e.g. #vault #bc #pv), today/tomorrow/fri/2026-12-24, 'every week', '~30m', '!1' (high) '!2' '!3'. Explicit fields win over what is read from text.",
    inputSchema: { type: "object", required: ["text"], properties: {
      text: { type: "string", description: "e.g. 'Agenda BC vergadering #bc fri !1 ~45m'" },
      list: { type: "string", description: "List id or name" }, due: day, planned_day: { ...day, description: "Put it on this day's plan (My Day / week)" },
      priority: { type: "string", enum: ["none", "low", "medium", "high"] }, notes: { type: "string" },
      steps: { type: "array", items: { type: "string" }, description: "Checklist steps" }, estimate_min: { type: "number" },
    } },
    run: async (a) => {
      const s = await loadState(), d = today();
      const q = core.parseQuick(a.text, { today: d });
      if (!q.title) throw new Error("The text has no title left after reading tags and dates.");
      if (a.list) { const id = listIdFrom(a.list); if (!id) throw new Error(`Unknown list: ${a.list}`); q.list = id; }
      if (a.due) q.due = a.due;
      if (a.planned_day) q.day = a.planned_day;
      if (a.priority) q.priority = PRI[a.priority];
      if (a.notes) q.notes = String(a.notes).slice(0, 5000);
      if (a.estimate_min != null) q.estimate_min = a.estimate_min;
      let t = core.newTask({ ...q, order: Date.now(), day_order: Date.now() }, { now: new Date(), today: d });
      for (const st of a.steps || []) t = core.addStep(t, st);
      await saveTasks(s, [...s.tasks, t], `added ${t.title}`);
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
      const s = await loadState(), now = new Date();
      let t = { ...findTask(s, a.id) };
      if (a.title) t.title = String(a.title).trim().slice(0, 300);
      if (a.list) { const id = listIdFrom(a.list); if (!id) throw new Error(`Unknown list: ${a.list}`); t.list = id; }
      if ("due" in a) t.due = a.due;
      if ("planned_day" in a) t.day = a.planned_day;
      if (a.priority) t.priority = PRI[a.priority];
      if ("notes" in a) t.notes = String(a.notes || "");
      if ("estimate_min" in a) t.estimate_min = a.estimate_min;
      if ("repeat" in a) t.repeat = a.repeat ? { every: a.repeat, n: 1 } : null;
      t.updated = now.toISOString();
      if (a.progress != null) t = core.setProgress(t, a.progress, now);
      const clean = core.cleanTask(t);
      await saveTasks(s, s.tasks.map((x) => (x.id === a.id ? clean : x)), `changed ${clean.title}`);
      return { updated: brief(clean) };
    },
  },
  {
    name: "complete_task",
    description: "Mark a task done (a repeating task logs the round and moves to its next date), or undone with done=false.",
    inputSchema: { type: "object", required: ["id"], properties: { id: { type: "string" }, done: { type: "boolean", default: true } } },
    run: async (a) => {
      const s = await loadState(), t = findTask(s, a.id);
      const next = a.done === false ? core.reopen(t) : core.complete(t, { now: new Date(), today: today() });
      await saveTasks(s, s.tasks.map((x) => (x.id === a.id ? next : x)), `${a.done === false ? "reopened" : "done"} ${t.title}`);
      return { task: brief(next) };
    },
  },
  {
    name: "plan_tasks",
    description: "Plan tasks on a day (My Day for today, or any day in the week view). A due date before that day moves along.",
    inputSchema: { type: "object", required: ["ids", "day"], properties: { ids: { type: "array", items: { type: "string" } }, day } },
    run: async (a) => {
      const s = await loadState(), now = new Date(), ids = new Set(a.ids);
      a.ids.forEach((id) => findTask(s, id));
      const tasks = s.tasks.map((t) => (ids.has(t.id) ? core.planOn(t, a.day, now) : t));
      await saveTasks(s, tasks, `planned ${a.ids.length} on ${a.day}`);
      return { planned: tasks.filter((t) => ids.has(t.id)).map(brief) };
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
      const s = await loadState(), now = new Date();
      let t = findTask(s, a.id);
      if (a.action === "add") for (const st of a.steps || []) t = core.addStep(t, st, now);
      else {
        if (!(t.steps || []).some((x) => x.id === a.step_id)) throw new Error("No such step id on that task.");
        t = a.action === "toggle" ? core.toggleStep(t, a.step_id, now) : core.removeStep(t, a.step_id, now);
      }
      await saveTasks(s, s.tasks.map((x) => (x.id === a.id ? t : x)), `checklist ${t.title}`);
      return { task: brief(t) };
    },
  },
  {
    name: "move_to_bin",
    description: "Move a task to the bin (kept 30 days; the user can restore it). Never deletes for good.",
    inputSchema: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
    annotations: { destructiveHint: false },
    run: async (a) => {
      const s = await loadState(), t = findTask(s, a.id);
      await saveTasks(s, s.tasks.map((x) => (x.id === a.id ? core.trash(x) : x)), `bin ${t.title}`);
      return { moved_to_bin: t.title };
    },
  },
];

// ---------- MCP over stdio ----------
const out = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
async function handle(m) {
  const { id, method, params = {} } = m;
  if (method === "initialize") {
    return out({ id, result: { protocolVersion: params.protocolVersion || "2025-06-18", capabilities: { tools: {} },
      serverInfo: { name: "planner", version: VERSION },
      instructions: "Planner holds the user's tasks in nested lists, a day plan (My Day) and a week plan. Call planner_overview first. Use list ids from it. Prefer suggesting a plan and asking before moving many tasks." } });
  }
  if (method === "notifications/initialized" || method?.startsWith("notifications/")) return;
  if (method === "ping") return out({ id, result: {} });
  if (method === "tools/list") return out({ id, result: { tools: TOOLS.map(({ run, ...t }) => t) } });
  if (method === "tools/call") {
    const tool = TOOLS.find((t) => t.name === params.name);
    if (!tool) return out({ id, error: { code: -32602, message: `Unknown tool ${params.name}` } });
    try { return out({ id, result: text(await tool.run(params.arguments || {})) }); }
    catch (e) { return out({ id, result: { ...text(`Error: ${e.message}`), isError: true } }); }
  }
  if (id !== undefined) out({ id, error: { code: -32601, message: `Method not found: ${method}` } });
}
const rl = createInterface({ input: process.stdin });
let chain = Promise.resolve(); // one call at a time, so two writes never race
rl.on("line", (line) => {
  if (!line.trim()) return;
  let m;
  try { m = JSON.parse(line); } catch { return out({ id: null, error: { code: -32700, message: "Parse error" } }); }
  chain = chain.then(() => handle(m)).catch((e) => process.stderr.write(`${e.stack}\n`));
});
