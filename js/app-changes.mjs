// Planner page changes, undo and the views to show (split from app.mjs).
import * as core from "./core.mjs";
import { html, sty } from "/shared/js/view.mjs";
import { toast } from "/shared/js/feedback.mjs";
import { ask } from "/shared/js/dialog.mjs";
import { createHistory } from "/shared/js/history.mjs";
import { icon, save, state } from "./app-state.mjs";
import { moveSel, render, sched } from "./app-draw.mjs";
import { t as tl, locale } from "./i18n.mjs";
import { priName, priorityText, repeatName } from "./labels.mjs";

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
/** An import: tasks, lists and filters in one undo step. */
export function changeAll(label, next) {
  history.record(label);
  state.lists = core.setLists(next.lists);
  state.filters = core.setFilters(next.filters);
  state.tasks = next.tasks;
  save(label);
  render();
}
export const byId = (id) => state.tasks.find((t) => t.id === id);
export const stepAct = (id, label, fn) => { const t = byId(id); if (t) update(id, `${t.title}: ${label}`, (x) => fn(x, new Date())); };
export function planTask(id, day) {
  const t = byId(id);
  if (!t || t.deleted_at) return;
  if (day === null) {
    if (t.due) { toast(tl("itHasADueDate"), { tone: "info", timeout: 4000 }); return; }
    return update(id, tl("aUnplannedT", { title: t.title }), (x) => core.unpickDay(x));
  }
  if (t.done_at) return;
  update(id, tl("plannedOnT", { title: t.title, day: fmtDay(day, { weekday: "long" }) }), (x) => core.planOn(x, day));
}
export const update = (id, label, fn) => change(label, (ts) => ts.map((t) => (t.id === id ? fn(t) : t)));
export const ctx = () => ({ now: new Date(), today: state.today });

export function toggleDone(id) {
  const t = byId(id);
  if (!t) return;
  if (t.done_at) return update(id, tl("aReopenedT", { title: t.title }), (x) => core.reopen(x));
  const now = new Date(), actual = core.actualMinutes(state.tasks, t, now, state.today);
  update(id, tl("doneT", { title: t.title }), (x) => core.complete(x, { now, today: state.today, actual }));
  if (t.estimate_min != null && actual != null && !t.repeat) toast(tl("tookOfPlannedT", { title: t.title, actual: minText(actual), est: minText(t.estimate_min) }), { tone: "good", timeout: 3000 });
  const after = byId(id);
  if (after?.repeat && !after.done_at) toast(tl("nextRoundT", { title: t.title, when: dueText(after.due).text.toLowerCase() }), { tone: "good", timeout: 2500 });
}
export function toggleDay(id) {
  const t = byId(id);
  if (!t) return;
  const on = core.isOnDay(t, state.today);
  if (on && !t.day && t.due && t.due <= state.today) { toast(tl("dueTodaySoItStays"), { tone: "info", timeout: 3500 }); return; }
  update(id, tl(on ? "aRemovedDayT" : "aAddedDayT", { title: t.title }), (x) => (on ? core.unpickDay(x) : core.pickForDay(x, state.today)));
}
export const prolong = (id, days = 1) => { const t = byId(id); if (t) update(id, tl(days === 1 ? "aTomorrowT" : "aLaterT", { title: t.title, n: days }), (x) => core.prolong(x, days, ctx())); };
export const setPct = (id, p) => { const t = byId(id); if (t) update(id, `${t.title}: ${Math.round(p)}%`, (x) => core.setProgress(x, p)); };
export function trashTask(id) {
  const t = byId(id);
  if (!t) return;
  moveSel(1);
  if (state.sel === id) state.sel = null;
  update(id, tl("aBinnedT", { title: t.title }), (x) => core.trash(x));
  toast(tl("inBinT", { title: t.title }), { tone: "info", timeout: 5000, action: { label: tl("undo"), run: () => history.undo() } });
}
export const restoreTask = (id) => { const t = byId(id); if (t) update(id, tl("aRestoredT", { title: t.title }), (x) => core.restore(x)); };
export async function purgeTask(id) {
  const t = byId(id);
  if (!t) return;
  if (!(await ask({ title: tl("deleteForGoodQ", { title: t.title }), text: tl("itLeavesTheBinYou"), ok: tl("delete"), tone: "danger" }))) return;
  change(tl("aDeletedT", { title: t.title }), (ts) => ts.filter((x) => x.id !== id));
}
export function cycleRepeat(id) {
  const order = [null, "day", "weekdays", "week", "month"];
  const t = byId(id);
  if (!t) return;
  const next = order[(order.indexOf(t.repeat?.every ?? null) + 1) % order.length];
  update(id, `${t.title}: ${next ? repeatName({ every: next }).toLowerCase() : tl("noRepeat")}`, (x) => ({ ...x, repeat: next ? { every: next, n: 1 } : null, due: next && !x.due ? state.today : x.due, updated: new Date().toISOString() }));
}
export function cyclePriority(id) {
  const t = byId(id);
  if (!t) return;
  const p = ((t.priority || 0) + 1) % 4;
  update(id, tl("aPriorityT", { title: t.title }), (x) => ({ ...x, priority: p, updated: new Date().toISOString() }));
  toast(priName(p), { timeout: 1200 });
}
export function moveTo(id, view) {
  const t = byId(id);
  if (!t) return;
  if (view === "day") { if (!core.isOnDay(t, state.today)) toggleDay(id); return; }
  if (view === "trash") return trashTask(id);
  if (!core.listById(view) || t.list === view) return;
  update(id, tl("aMovedToT", { title: t.title, name: core.listById(view).name }), (x) => ({ ...x, list: view, order: Date.now(), updated: new Date().toISOString() }));
  toast(tl("movedToT", { name: core.listById(view).name }), { tone: "good", timeout: 2000 });
}
/** Dragging and Alt+arrows change your own order, so only where that order is what is shown. */
export const canReorder = () => sortOf() === "manual" && !state.q && !["week", "trash", "done"].includes(state.view) && !state.view.startsWith("f:");
export function reorder(id, beforeId) {
  if (!canReorder()) return;
  const key = state.view === "day" ? "day_order" : "order";
  const rows = visible().filter((t) => t.id !== id);
  const at = beforeId ? rows.findIndex((t) => t.id === beforeId) : rows.length;
  rows.splice(at < 0 ? rows.length : at, 0, byId(id));
  const pos = new Map(rows.map((t, i) => [t.id, i]));
  change(tl("aMovedTask"), (ts) => ts.map((t) => (pos.has(t.id) ? { ...t, [key]: pos.get(t.id) } : t)));
}

// ---------- what to show ----------
// Keys: 0 My Day, 1–9 the top-level lists in their order.
export const VIEWS = () => [{ id: "day", name: tl("myDay"), icon: "sun", key: "0" }, { id: "week", name: tl("week"), icon: "week" }, ...core.listTree().map(({ list }) => list),
  ...core.FILTERS.map((f) => ({ id: `f:${f.id}`, name: f.name, icon: "filter", filter: f })), { id: "done", name: tl("done"), icon: "done" }, { id: "trash", name: tl("bin"), icon: "trash" }];
export const keyOf = (id) => { const i = core.childrenOf(null).findIndex((l) => l.id === id); return i >= 0 && i < 9 ? String(i + 1) : id === "day" ? "0" : id === "week" ? "W" : ""; };
export const viewOf = (id) => VIEWS().find((v) => v.id === id) || VIEWS()[0];
export const sortOf = () => state.sorts[state.view] || "manual";
export const DONE_PAGE = 100;
export const visible = () => core.capDone(allVisible(), state.doneLimit);
/** Every row of the view; visible() draws the done ones a page at a time. */
export const allVisible = () => state.view === "week" && !state.q ? core.weekPlan(state.tasks, state.weekStart, state.today).flatMap((d) => d.tasks).filter((t) => !t._round) : core.viewTasks(state.tasks, state.view, { today: state.today, done: state.showDone, sort: sortOf(), q: state.q });
export const PRI = [null, { cls: "low" }, { cls: "med" }, { cls: "high" }];

export const fmtDay = (d, opt) => core.parseDay(d).toLocaleDateString(locale(), opt);
export function dueText(due) {
  if (!due) return { text: "", cls: "" };
  const diff = Math.round((+core.parseDay(due) - +core.parseDay(state.today)) / 864e5);
  if (diff < 0) return { text: diff === -1 ? tl("yesterday") : tl("daysLateT", { n: -diff }), cls: "pl-chip--late" };
  if (diff === 0) return { text: tl("today"), cls: "pl-chip--today" };
  if (diff === 1) return { text: tl("tomorrow"), cls: "" };
  if (diff < 7) return { text: fmtDay(due, { weekday: "long" }), cls: "" };
  return { text: fmtDay(due, { day: "numeric", month: "short" }), cls: "" };
}
export const minText = (m) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);
export const hm = (d) => d.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export function rowHtml(t, { compact = false } = {}) {
  const l = /** @type {{ hue: number, name: string, short?: string }} */ (core.listById(t.list) || { hue: 0, name: "?" });
  const done = !!t.done_at, inTrash = !!t.deleted_at;
  const onDay = core.isOnDay(t, state.today);
  const due = dueText(t.due);
  const pri = PRI[t.priority || 0];
  const slot = !done && !compact && state.view === "day" && !state.q ? sched?.slots[t.id] : null;
  const chips = [
    pri && !done ? html`<span class="pl-chip pl-pri pl-pri--${pri.cls}" title="${tl("priorityTipT", { pri: priName(t.priority) })}">${"!".repeat(t.priority)}</span>` : "",
    state.view !== t.list || compact || state.q ? html`<span class="pl-chip pl-chip--list" title="${core.listPath(t.list)}">${l.short || l.name}</span>` : "",
    due.text && !done ? html`<span class="pl-chip ${due.cls}" title="${tl("dueTipT", { date: fmtDay(t.due, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) })}">${icon("cal")}${due.text}</span>` : "",
    t.repeat ? html`<span class="pl-chip" title="${repeatName(t.repeat)}${t.log?.length ? ` · ${tl("done").toLowerCase()} ${t.log.length}×` : ""}">${icon("repeat")}${t.log?.length || ""}</span>` : "",
    slot ? html`<span class="pl-chip pl-chip--time" title="${tl("plannedFromNowInYour")}">${hm(slot.start)}–${hm(slot.end)}</span>` : "",
    done && t.actual_min != null && t.estimate_min != null
      ? html`<span class="pl-chip ${t.actual_min > t.estimate_min ? "pl-chip--over" : "pl-chip--under"}" title="${tl("plannedTookT", { est: minText(t.estimate_min), took: minText(t.actual_min) })}">${icon("clock")}${minText(t.estimate_min)} → ${minText(t.actual_min)}</span>`
      : t.estimate_min ? html`<span class="pl-chip" title="${tl("estimate")}">${icon("clock")}${minText(t.estimate_min)}</span>` : "",
    t.steps?.length ? html`<span class="pl-chip" title="${tl("checklistStepsDone")}">☑ ${core.stepText(t)}</span>` : "",
    t.progress > 0 && !done && !t.steps?.length ? html`<span class="pl-chip pl-chip--pct" title="${tl("progress")}">${t.progress}%</span>` : "",
    t.notes ? html`<span class="pl-chip" title="${t.notes.slice(0, 200)}">≡</span>` : "",
  ].filter(Boolean);
  const acts = inTrash
    ? html`<button class="pl-act" data-a="restore" type="button" title="${tl("restoreU")}">${icon("restore")}</button><button class="pl-act pl-act--danger" data-a="purge" type="button" title="${tl("deleteForGoodDelete")}">${icon("x")}</button>`
    : compact
      ? html`<button class="pl-act is-on" data-a="day" type="button" title="${tl("addToMyDayT")}">${icon("sun")}</button>`
      : html`${done ? "" : html`<button class="pl-act${onDay ? " is-on" : ""}" data-a="day" type="button" title="${onDay ? tl("removeFromMyDayT") : tl("addToMyDayT")} (T)">${icon("sun")}</button>
         <button class="pl-act" data-a="later" type="button" title="${tl("laterOneDayOnP")}">${icon("later")}</button>`}
         <button class="pl-act pl-act--danger" data-a="trash" type="button" title="${tl("moveToTheBinDelete")}">${icon("trash")}</button>`;
  const title = state.editing === t.id
    ? html`<input class="pl-task__edit" data-edit value="${t.title}" maxlength="300" aria-label="${tl("taskName")}">`
    : html`<span class="pl-task__title">${t.title}</span>`;
  return html`<li class="pl-task list-hue${done ? " is-done" : ""}${state.sel === t.id && !compact ? " is-selected" : ""}" ${sty(`${core.colorStyle(t.list)}`)} data-key="${t.id}" aria-current="${state.sel === t.id}" draggable="${!compact && !inTrash}">
    <button class="pl-check" data-a="done" type="button" title="${done ? tl("notDoneYetT") : t.repeat ? tl("doneThisTimeXT") : tl("doneXT")}" aria-label="${done ? tl("markNotDoneT") : tl("markDoneT")}" ?disabled=${inTrash}>${icon("check")}</button>
    <div class="pl-task__main">${title}</div>
    <div class="pl-meta">${chips}</div>
    <div class="pl-acts">${acts}</div>
    ${t.progress > 0 && !done ? html`<span class="pl-task__progress" ${sty(`width:${t.progress}%`)}></span>` : ""}
  </li>`;
}
