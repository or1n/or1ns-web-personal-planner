// Planner page changes, undo and the views to show (split from app.mjs).
import * as core from "./core.mjs";
import { html, sty } from "/shared/js/view.mjs";
import { toast } from "/shared/js/feedback.mjs";
import { ask } from "/shared/js/dialog.mjs";
import { createHistory } from "/shared/js/history.mjs";
import { icon, save, state } from "./app-state.mjs";
import { moveSel, render, sched } from "./app-draw.mjs";

// ---------- changes (tasks and lists together, so undo covers both) ----------
export const history = createHistory({ limit: 100, get: () => ({ tasks: state.tasks, lists: state.lists, filters: state.filters }), set: (v) => { state.tasks = v.tasks; state.lists = core.setLists(v.lists); state.filters = core.setFilters(v.filters); save("undo/redo"); render(); } });
export function change(label, fn) {
  history.record(label);
  state.tasks = fn(state.tasks);
  save(label);
  render();
}
export function changeLists(label, fn, taskFn = (ts) => ts) {
  history.record(label);
  state.lists = core.setLists(fn(state.lists.map((l) => ({ ...l }))));
  state.tasks = taskFn(state.tasks);
  save(label);
  render();
}
export function changeFilters(label, fn) {
  history.record(label);
  state.filters = core.setFilters(fn(state.filters.map((f) => ({ ...f }))));
  save(label);
  render();
}
export const byId = (id) => state.tasks.find((t) => t.id === id);
export const stepAct = (id, label, fn) => { const t = byId(id); if (t) update(id, `${t.title}: ${label}`, (x) => fn(x, new Date())); };
export function planTask(id, day) {
  const t = byId(id);
  if (!t || t.deleted_at) return;
  if (day === null) {
    if (t.due) { toast("It has a due date, so it stays planned. Clear the due date in its details to unplan it.", { tone: "info", timeout: 4000 }); return; }
    return update(id, `Unplanned ${t.title}`, (x) => core.unpickDay(x));
  }
  if (t.done_at) return;
  update(id, `Planned ${t.title} on ${fmtDay(day, { weekday: "long" })}`, (x) => core.planOn(x, day));
}
export const update = (id, label, fn) => change(label, (ts) => ts.map((t) => (t.id === id ? fn(t) : t)));
export const ctx = () => ({ now: new Date(), today: state.today });

export function toggleDone(id) {
  const t = byId(id);
  if (!t) return;
  if (t.done_at) return update(id, `Reopened ${t.title}`, (x) => core.reopen(x));
  const now = new Date(), actual = core.actualMinutes(state.tasks, t, now, state.today);
  update(id, `Done: ${t.title}`, (x) => core.complete(x, { now, today: state.today, actual }));
  if (t.estimate_min != null && actual != null && !t.repeat) toast(`${t.title}: took ${minText(actual)} of ${minText(t.estimate_min)} planned. Times after it moved.`, { tone: "good", timeout: 3000 });
  const after = byId(id);
  if (after?.repeat && !after.done_at) toast(`${t.title}: next ${dueText(after.due).text.toLowerCase()}.`, { tone: "good", timeout: 2500 });
}
export function toggleDay(id) {
  const t = byId(id);
  if (!t) return;
  const on = core.isOnDay(t, state.today);
  if (on && !t.day && t.due && t.due <= state.today) { toast("Due today, so it stays on My Day. Use Later (P) to move it.", { tone: "info", timeout: 3500 }); return; }
  update(id, on ? `Removed ${t.title} from My Day` : `Added ${t.title} to My Day`, (x) => (on ? core.unpickDay(x) : core.pickForDay(x, state.today)));
}
export const prolong = (id, days = 1) => { const t = byId(id); if (t) update(id, `Moved ${t.title} ${days === 1 ? "to tomorrow" : `${days} days later`}`, (x) => core.prolong(x, days, ctx())); };
export const setPct = (id, p) => { const t = byId(id); if (t) update(id, `${t.title}: ${Math.round(p)}%`, (x) => core.setProgress(x, p)); };
export function trashTask(id) {
  const t = byId(id);
  if (!t) return;
  moveSel(1);
  if (state.sel === id) state.sel = null;
  update(id, `Moved ${t.title} to the bin`, (x) => core.trash(x));
  toast(`“${t.title}” is in the bin.`, { tone: "info", timeout: 5000, action: { label: "Undo", run: () => history.undo() } });
}
export const restoreTask = (id) => { const t = byId(id); if (t) update(id, `Restored ${t.title}`, (x) => core.restore(x)); };
export async function purgeTask(id) {
  const t = byId(id);
  if (!t) return;
  if (!(await ask({ title: `Delete “${t.title}” for good?`, text: "It leaves the bin. You can still undo this right after (Ctrl+Z).", ok: "Delete", tone: "danger" }))) return;
  change(`Deleted ${t.title}`, (ts) => ts.filter((x) => x.id !== id));
}
function cycleRepeat(id) {
  const order = [null, "day", "weekdays", "week", "month"];
  const t = byId(id);
  if (!t) return;
  const next = order[(order.indexOf(t.repeat?.every ?? null) + 1) % order.length];
  update(id, `${t.title}: ${next ? core.REPEAT_LABEL[next].toLowerCase() : "no repeat"}`, (x) => ({ ...x, repeat: next ? { every: next, n: 1 } : null, due: next && !x.due ? state.today : x.due, updated: new Date().toISOString() }));
}
export function moveTo(id, view) {
  const t = byId(id);
  if (!t) return;
  if (view === "day") { if (!core.isOnDay(t, state.today)) toggleDay(id); return; }
  if (view === "trash") return trashTask(id);
  if (!core.listById(view) || t.list === view) return;
  update(id, `Moved ${t.title} to ${core.listById(view).name}`, (x) => ({ ...x, list: view, order: Date.now(), updated: new Date().toISOString() }));
  toast(`Moved to ${core.listById(view).name}.`, { tone: "good", timeout: 2000 });
}
export function reorder(id, beforeId) {
  const key = state.view === "day" ? "day_order" : "order";
  const rows = visible().filter((t) => t.id !== id);
  const at = beforeId ? rows.findIndex((t) => t.id === beforeId) : rows.length;
  rows.splice(at < 0 ? rows.length : at, 0, byId(id));
  const pos = new Map(rows.map((t, i) => [t.id, i]));
  change("Moved a task", (ts) => ts.map((t) => (pos.has(t.id) ? { ...t, [key]: pos.get(t.id) } : t)));
}

// ---------- what to show ----------
// Keys: 0 My Day, 1–9 the top-level lists in their order.
export const VIEWS = () => [{ id: "day", name: "My Day", icon: "sun", key: "0" }, { id: "week", name: "Week", icon: "week" }, ...core.listTree().map(({ list }) => list),
  ...core.FILTERS.map((f) => ({ id: `f:${f.id}`, name: f.name, icon: "filter", filter: f })), { id: "done", name: "Done", icon: "done" }, { id: "trash", name: "Bin", icon: "trash" }];
export const keyOf = (id) => { const i = core.childrenOf(null).findIndex((l) => l.id === id); return i >= 0 && i < 9 ? String(i + 1) : id === "day" ? "0" : id === "week" ? "W" : ""; };
export const viewOf = (id) => VIEWS().find((v) => v.id === id) || VIEWS()[0];
export const sortOf = () => state.sorts[state.view] || "manual";
export const visible = () => state.view === "week" && !state.q ? core.weekPlan(state.tasks, state.weekStart, state.today).flatMap((d) => d.tasks).filter((t) => !t._round) : core.viewTasks(state.tasks, state.view, { today: state.today, done: state.showDone, sort: sortOf(), q: state.q });
export const PRI = [null, { cls: "low", txt: "Low" }, { cls: "med", txt: "Medium" }, { cls: "high", txt: "High" }];

export const fmtDay = (d, opt) => core.parseDay(d).toLocaleDateString("en-GB", opt);
export function dueText(due) {
  if (!due) return { text: "", cls: "" };
  const diff = Math.round((+core.parseDay(due) - +core.parseDay(state.today)) / 864e5);
  if (diff < 0) return { text: diff === -1 ? "Yesterday" : `${-diff} days late`, cls: "pl-chip--late" };
  if (diff === 0) return { text: "Today", cls: "pl-chip--today" };
  if (diff === 1) return { text: "Tomorrow", cls: "" };
  if (diff < 7) return { text: fmtDay(due, { weekday: "long" }), cls: "" };
  return { text: fmtDay(due, { day: "numeric", month: "short" }), cls: "" };
}
export const minText = (m) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);
export const hm = (d) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export function rowHtml(t, { compact = false } = {}) {
  const l = /** @type {{ hue: number, name: string, short?: string }} */ (core.listById(t.list) || { hue: 0, name: "?" });
  const done = !!t.done_at, inTrash = !!t.deleted_at;
  const onDay = core.isOnDay(t, state.today);
  const due = dueText(t.due);
  const pri = PRI[t.priority || 0];
  const slot = !done && !compact && state.view === "day" && !state.q ? sched?.slots[t.id] : null;
  const chips = [
    pri && !done ? html`<span class="pl-chip pl-pri pl-pri--${pri.cls}" title="Priority: ${pri.txt} (! to change)">${"!".repeat(t.priority)}</span>` : "",
    state.view !== t.list || compact || state.q ? html`<span class="pl-chip pl-chip--list" title="${core.listPath(t.list)}">${l.short || l.name}</span>` : "",
    due.text && !done ? html`<span class="pl-chip ${due.cls}" title="Due ${fmtDay(t.due, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}">${icon("cal")}${due.text}</span>` : "",
    t.repeat ? html`<span class="pl-chip" title="${core.repeatText(t.repeat)}${t.log?.length ? ` · done ${t.log.length}×` : ""}">${icon("repeat")}${t.log?.length || ""}</span>` : "",
    slot ? html`<span class="pl-chip pl-chip--time" title="Planned from now, in your order">${hm(slot.start)}–${hm(slot.end)}</span>` : "",
    done && t.actual_min != null && t.estimate_min != null
      ? html`<span class="pl-chip ${t.actual_min > t.estimate_min ? "pl-chip--over" : "pl-chip--under"}" title="Planned ${minText(t.estimate_min)}, took ${minText(t.actual_min)}">${icon("clock")}${minText(t.estimate_min)} → ${minText(t.actual_min)}</span>`
      : t.estimate_min ? html`<span class="pl-chip" title="Estimate">${icon("clock")}${minText(t.estimate_min)}</span>` : "",
    t.steps?.length ? html`<span class="pl-chip" title="Checklist steps done">☑ ${core.stepText(t)}</span>` : "",
    t.progress > 0 && !done && !t.steps?.length ? html`<span class="pl-chip pl-chip--pct" title="Progress">${t.progress}%</span>` : "",
    t.notes ? html`<span class="pl-chip" title="${t.notes.slice(0, 200)}">≡</span>` : "",
  ].filter(Boolean);
  const acts = inTrash
    ? html`<button class="pl-act" data-a="restore" type="button" title="Restore (U)">${icon("restore")}</button><button class="pl-act pl-act--danger" data-a="purge" type="button" title="Delete for good (Delete)">${icon("x")}</button>`
    : compact
      ? html`<button class="pl-act is-on" data-a="day" type="button" title="Add to My Day (T)">${icon("sun")}</button>`
      : html`${done ? "" : html`<button class="pl-act${onDay ? " is-on" : ""}" data-a="day" type="button" title="${onDay ? "Remove from My Day" : "Add to My Day"} (T)">${icon("sun")}</button>
         <button class="pl-act" data-a="later" type="button" title="Later: one day on (P), a week with Shift+P">${icon("later")}</button>`}
         <button class="pl-act pl-act--danger" data-a="trash" type="button" title="Move to the bin (Delete)">${icon("trash")}</button>`;
  const title = state.editing === t.id
    ? html`<input class="pl-task__edit" data-edit value="${t.title}" maxlength="300" aria-label="Task name">`
    : html`<span class="pl-task__title">${t.title}</span>`;
  return html`<li class="pl-task list-hue${done ? " is-done" : ""}${state.sel === t.id && !compact ? " is-selected" : ""}" ${sty(`${core.colorStyle(t.list)}`)} data-key="${t.id}" role="option" aria-selected="${state.sel === t.id}" draggable="${!compact && !inTrash}">
    <button class="pl-check" data-a="done" type="button" title="${done ? "Not done yet" : t.repeat ? "Done for this time (X)" : "Done (X)"}" aria-label="${done ? "Mark as not done" : "Mark as done"}" ?disabled=${inTrash}>${icon("check")}</button>
    <div class="pl-task__main">${title}</div>
    <div class="pl-meta">${chips}</div>
    <div class="pl-acts">${acts}</div>
    ${t.progress > 0 && !done ? html`<span class="pl-task__progress" ${sty(`width:${t.progress}%`)}></span>` : ""}
  </li>`;
}
