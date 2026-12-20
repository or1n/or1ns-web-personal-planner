// Planner page: state, rendering and input. Rules live in core.mjs; look and components in /shared.
// Every change goes through change(label, fn): one undo step, an instant redraw, then a quiet save
// (the server checks it and writes the change history).
import * as core from "./core.mjs";
import { initTheme } from "/shared/js/ui.mjs";
import { html, svg, nothing, fresh, sty } from "/shared/js/view.mjs";
import { startLoad } from "/shared/js/loader.mjs";
import { initTooltips } from "/shared/js/tooltip.mjs";
import { toast, initFeedback } from "/shared/js/feedback.mjs";
import { ask } from "/shared/js/dialog.mjs";
import { createHistory } from "/shared/js/history.mjs";
import { initReorder } from "/shared/js/drag.mjs";
import { trimImage } from "/shared/js/image.mjs";

/** @param {string} id @returns {any} */
const $ = (id) => document.getElementById(id);
const ROW = "application/x-row-key"; // the shared drag.mjs row type: dragging a task onto a list in the side bar moves it
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(`planner.${k}`)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(`planner.${k}`, JSON.stringify(v)); } catch {} } };

const state = { profiles: [], profile: null, tasks: [], lists: core.DEFAULT_LISTS, view: store.get("view", "day"), sel: null, editing: null, showDone: false, q: "", today: core.isoDay(), collapsed: new Set(store.get("collapsed", [])), sorts: store.get("sorts", {}), filters: core.FILTERS, weekStart: core.weekStart(core.isoDay()) };

// ---------- icons (stroke, currentColor) ----------
const P = {
  sun: svg`<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>`,
  check: svg`<path d="m5 12 5 5L20 7"/>`, trash: svg`<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>`,
  restore: svg`<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>`, later: svg`<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>`,
  repeat: svg`<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>`,
  cal: svg`<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>`, shield: svg`<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/>`,
  frame: svg`<rect x="3" y="3" width="18" height="18"/><path d="M3 9h18M9 21V9"/>`, brush: svg`<path d="M14 4l6 6-9 9H5v-6z"/><path d="M12 6l6 6"/>`,
  home: svg`<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/>`, bag: svg`<path d="M5 8h14l-1 13H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>`,
  bolt: svg`<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>`, bulb: svg`<path d="M9 18h6M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/>`,
  done: svg`<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>`, filter: svg`<path d="M3 5h18l-7 8v6l-4 2v-8z"/>`, week: svg`<rect x="3" y="5" width="18" height="16"/><path d="M3 10h18M8 10v11M13 10v11M18 10v11"/>`, pen: svg`<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13 7 4 4"/>`, x: svg`<path d="M6 6l12 12M18 6 6 18"/>`, clock: svg`<circle cx="12" cy="12" r="9"/><path d="M12 7v5h4"/>`,
};
const icon = (n, cls = "") => html`<svg class=${cls} viewBox="0 0 24 24" aria-hidden="true">${P[n] || nothing}</svg>`;

// ---------- server ----------
async function api(path, body) {
  const r = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json", "x-planner-app": "1" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Request failed (${r.status})`), { status: r.status, data: j });
  return j;
}
// Saves are quiet and batched (250 ms). Each carries `base`, the version this page last saw; if another
// tab changed the data in between, the server answers 409 and the page reloads the latest instead of overwriting it.
let saveTimer = 0, saveLabel = "", /** @type {Promise<unknown>} */ saving = Promise.resolve(), pending = false;
function save(label) {
  saveLabel = label;
  pending = true;
  clearTimeout(saveTimer);
  saveTimer = /** @type {any} */ (setTimeout)(flush, 250);
}
function flush() {
  clearTimeout(saveTimer);
  if (!pending) return saving;
  pending = false;
  const label = saveLabel;
  saving = saving.then(() => api("/api/tasks", { profile: state.profile, base: state.saved, lists: state.lists, filters: state.filters, tasks: state.tasks, label }))
    .then((r) => { state.saved = r.saved; })
    .catch(async (e) => {
      if (e.status !== 409) return toast(`Not saved: ${e.message}`, { tone: "bad" });
      await load(state.profile);
      history.reset();
      render();
      toast("Your planner was changed somewhere else (another tab), so the latest version is shown.", { tone: "warn", timeout: 6000 });
    });
  return saving;
}
async function load(id) {
  const s = await api(`/api/state${id ? `?profile=${encodeURIComponent(id)}` : ""}`);
  Object.assign(state, { profiles: s.profiles, profile: s.profile, tasks: s.tasks, lists: core.setLists(s.lists), filters: core.setFilters(s.filters), saved: s.saved, sel: null, editing: null, q: "" });
  if (!VIEWS().some((v) => v.id === state.view)) state.view = "day";
}

// ---------- changes (tasks and lists together, so undo covers both) ----------
const history = createHistory({ limit: 100, get: () => ({ tasks: state.tasks, lists: state.lists, filters: state.filters }), set: (v) => { state.tasks = v.tasks; state.lists = core.setLists(v.lists); state.filters = core.setFilters(v.filters); save("undo/redo"); render(); } });
function change(label, fn) {
  history.record(label);
  state.tasks = fn(state.tasks);
  save(label);
  render();
}
function changeLists(label, fn, taskFn = (ts) => ts) {
  history.record(label);
  state.lists = core.setLists(fn(state.lists.map((l) => ({ ...l }))));
  state.tasks = taskFn(state.tasks);
  save(label);
  render();
}
function changeFilters(label, fn) {
  history.record(label);
  state.filters = core.setFilters(fn(state.filters.map((f) => ({ ...f }))));
  save(label);
  render();
}
const byId = (id) => state.tasks.find((t) => t.id === id);
const stepAct = (id, label, fn) => { const t = byId(id); if (t) update(id, `${t.title}: ${label}`, (x) => fn(x, new Date())); };
function planTask(id, day) {
  const t = byId(id);
  if (!t || t.deleted_at) return;
  if (day === null) {
    if (t.due) { toast("It has a due date, so it stays planned. Clear the due date in its details to unplan it.", { tone: "info", timeout: 4000 }); return; }
    return update(id, `Unplanned ${t.title}`, (x) => core.unpickDay(x));
  }
  if (t.done_at) return;
  update(id, `Planned ${t.title} on ${fmtDay(day, { weekday: "long" })}`, (x) => core.planOn(x, day));
}
const update = (id, label, fn) => change(label, (ts) => ts.map((t) => (t.id === id ? fn(t) : t)));
const ctx = () => ({ now: new Date(), today: state.today });

function toggleDone(id) {
  const t = byId(id);
  if (!t) return;
  if (t.done_at) return update(id, `Reopened ${t.title}`, (x) => core.reopen(x));
  const now = new Date(), actual = core.actualMinutes(state.tasks, t, now, state.today);
  update(id, `Done: ${t.title}`, (x) => core.complete(x, { now, today: state.today, actual }));
  if (t.estimate_min != null && actual != null && !t.repeat) toast(`${t.title}: took ${minText(actual)} of ${minText(t.estimate_min)} planned. Times after it moved.`, { tone: "good", timeout: 3000 });
  const after = byId(id);
  if (after?.repeat && !after.done_at) toast(`${t.title}: next ${dueText(after.due).text.toLowerCase()}.`, { tone: "good", timeout: 2500 });
}
function toggleDay(id) {
  const t = byId(id);
  if (!t) return;
  const on = core.isOnDay(t, state.today);
  if (on && !t.day && t.due && t.due <= state.today) { toast("Due today, so it stays on My Day. Use Later (P) to move it.", { tone: "info", timeout: 3500 }); return; }
  update(id, on ? `Removed ${t.title} from My Day` : `Added ${t.title} to My Day`, (x) => (on ? core.unpickDay(x) : core.pickForDay(x, state.today)));
}
const prolong = (id, days = 1) => { const t = byId(id); if (t) update(id, `Moved ${t.title} ${days === 1 ? "to tomorrow" : `${days} days later`}`, (x) => core.prolong(x, days, ctx())); };
const setPct = (id, p) => { const t = byId(id); if (t) update(id, `${t.title}: ${Math.round(p)}%`, (x) => core.setProgress(x, p)); };
function trashTask(id) {
  const t = byId(id);
  if (!t) return;
  moveSel(1);
  if (state.sel === id) state.sel = null;
  update(id, `Moved ${t.title} to the bin`, (x) => core.trash(x));
  toast(`“${t.title}” is in the bin.`, { tone: "info", timeout: 5000, action: { label: "Undo", run: () => history.undo() } });
}
const restoreTask = (id) => { const t = byId(id); if (t) update(id, `Restored ${t.title}`, (x) => core.restore(x)); };
async function purgeTask(id) {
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
function moveTo(id, view) {
  const t = byId(id);
  if (!t) return;
  if (view === "day") { if (!core.isOnDay(t, state.today)) toggleDay(id); return; }
  if (view === "trash") return trashTask(id);
  if (!core.listById(view) || t.list === view) return;
  update(id, `Moved ${t.title} to ${core.listById(view).name}`, (x) => ({ ...x, list: view, order: Date.now(), updated: new Date().toISOString() }));
  toast(`Moved to ${core.listById(view).name}.`, { tone: "good", timeout: 2000 });
}
function reorder(id, beforeId) {
  const key = state.view === "day" ? "day_order" : "order";
  const rows = visible().filter((t) => t.id !== id);
  const at = beforeId ? rows.findIndex((t) => t.id === beforeId) : rows.length;
  rows.splice(at < 0 ? rows.length : at, 0, byId(id));
  const pos = new Map(rows.map((t, i) => [t.id, i]));
  change("Moved a task", (ts) => ts.map((t) => (pos.has(t.id) ? { ...t, [key]: pos.get(t.id) } : t)));
}

// ---------- what to show ----------
// Keys: 0 My Day, 1–9 the top-level lists in their order.
const VIEWS = () => [{ id: "day", name: "My Day", icon: "sun", key: "0" }, { id: "week", name: "Week", icon: "week" }, ...core.listTree().map(({ list }) => list),
  ...core.FILTERS.map((f) => ({ id: `f:${f.id}`, name: f.name, icon: "filter", filter: f })), { id: "done", name: "Done", icon: "done" }, { id: "trash", name: "Bin", icon: "trash" }];
const keyOf = (id) => { const i = core.childrenOf(null).findIndex((l) => l.id === id); return i >= 0 && i < 9 ? String(i + 1) : id === "day" ? "0" : id === "week" ? "W" : ""; };
const viewOf = (id) => VIEWS().find((v) => v.id === id) || VIEWS()[0];
const sortOf = () => state.sorts[state.view] || "manual";
const visible = () => state.view === "week" && !state.q ? core.weekPlan(state.tasks, state.weekStart, state.today).flatMap((d) => d.tasks).filter((t) => !t._round) : core.viewTasks(state.tasks, state.view, { today: state.today, done: state.showDone, sort: sortOf(), q: state.q });
const PRI = [null, { cls: "low", txt: "Low" }, { cls: "med", txt: "Medium" }, { cls: "high", txt: "High" }];

const fmtDay = (d, opt) => core.parseDay(d).toLocaleDateString("en-GB", opt);
function dueText(due) {
  if (!due) return { text: "", cls: "" };
  const diff = Math.round((+core.parseDay(due) - +core.parseDay(state.today)) / 864e5);
  if (diff < 0) return { text: diff === -1 ? "Yesterday" : `${-diff} days late`, cls: "pl-chip--late" };
  if (diff === 0) return { text: "Today", cls: "pl-chip--today" };
  if (diff === 1) return { text: "Tomorrow", cls: "" };
  if (diff < 7) return { text: fmtDay(due, { weekday: "long" }), cls: "" };
  return { text: fmtDay(due, { day: "numeric", month: "short" }), cls: "" };
}
const minText = (m) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}` : `${m}m`);
const hm = (d) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
let sched = null; // My Day time plan, made fresh on each draw

function rowHtml(t, { compact = false } = {}) {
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

// ---------- drawing ----------
function renderNav() {
  const c = core.counts(state.tasks, state.today);
  const item = (v, depth = 0) => {
    const list = core.listById(v.id);
    const kids = list ? core.childrenOf(list.id).length : 0;
    const shut = state.collapsed.has(v.id);
    const mark = list ? html`<span class="pl-nav__dot list-hue" ${sty(`${core.colorStyle(list.id)}`)}></span>` : icon(v.icon, "pl-nav__icon");
    const n = v.id === "done" ? "" : c[v.id] || "";
    const late = v.id === "day" && c.overdue ? html`<span class="pl-nav__late" title="${c.overdue} late">!</span>` : "";
    const key = keyOf(v.id);
    const twisty = kids ? html`<span class="pl-nav__twisty" data-twisty="${v.id}" role="button" tabindex="-1" aria-label="${shut ? "Open" : "Close"} ${v.name}" aria-expanded="${!shut}">${shut ? "▸" : "▾"}</span>` : "";
    return html`<div class="pl-nav__row" ${sty(`--depth:${depth}`)} data-list=${(list) ? v.id : nothing}>
      <button class="pl-nav__item${v.id === "day" ? " pl-nav__item--day" : ""}" type="button" data-view="${v.id}"  aria-current=${(state.view === v.id && !state.q) ? "page" : nothing} title="${list ? core.listPath(v.id) : v.name}${key ? ` (${key})` : ""}${list ? " · right-click to edit" : ""}">${mark}<span>${v.name} ${late}</span><span class="pl-nav__count">${n}</span><span class="pl-nav__key">${key}</span></button>
      ${twisty}${list ? html`<button class="pl-nav__edit" type="button" data-edit-list="${v.id}" aria-label="Edit ${v.name}" title="Edit: name, colour, priority, place">${icon("pen")}</button>` : ""}${v.filter ? html`<button class="pl-nav__edit" type="button" data-edit-filter="${v.filter.id}" aria-label="Edit ${v.name}" title="Edit this filter">${icon("pen")}</button>` : ""}</div>`;
  };
  const tree = [];
  const walk = (parent, depth) => { for (const l of core.childrenOf(parent)) { tree.push(item(l, depth)); if (!state.collapsed.has(l.id)) walk(l.id, depth + 1); } };
  walk(null, 0);
  fresh([item(viewOf("day")), item(viewOf("week")), html`<div class="pl-nav__sep"></div>`, tree, html`<button class="pl-nav__add" type="button" data-new-list title="Add a list or section">+ New list</button>`, html`<div class="pl-nav__sep"></div><p class="pl-nav__label small muted">Filters</p>`, core.FILTERS.map((f) => item(viewOf(`f:${f.id}`))), html`<button class="pl-nav__add" type="button" data-new-filter title="A saved view across lists: by list, priority, date or words">+ New filter</button>`, html`<div class="pl-nav__sep"></div>`, item(viewOf("done")), item(viewOf("trash"))], $("nav"));
}

function renderHead(rows) {
  const v = viewOf(state.view), list = state.q ? null : core.listById(state.view);
  $("view-title").textContent = state.q ? `Search: “${state.q}”` : v.name;
  if (list) $("view-title").title = core.listPath(list.id);
  const filter = state.q ? null : v.filter, week = state.view === "week" && !state.q;
  const wEnd = core.addDays(state.weekStart, 6);
  const sub = state.q ? `${rows.length} found in every list` : filter ? `${core.describeFilter(filter)} · ${rows.length} open`
    : week ? `${fmtDay(state.weekStart, { day: "numeric", month: "short" })} – ${fmtDay(wEnd, { day: "numeric", month: "short", year: "numeric" })} · drag tasks onto a day`
    : state.view === "day" ? fmtDay(state.today, { weekday: "long", day: "numeric", month: "long" })
    : state.view === "trash" ? "Kept for 30 days, then removed." : state.view === "done" ? "Finished tasks, newest first."
    : `${rows.filter((t) => !t.done_at).length} open${list && core.childrenOf(list.id).length ? ` · with ${core.childrenOf(list.id).map((x) => x.name).join(", ")}` : ""}${list && core.listRepeat(list.id) ? ` · new tasks repeat ${core.repeatText(core.listRepeat(list.id)).toLowerCase()}` : ""}${list?.priority ? ` · ${core.PRIORITY[list.priority].toLowerCase()} priority` : ""}`;
  $("view-sub").textContent = sub;
  const ids = list ? new Set(core.descendants(list.id)) : null;
  const doneCount = list ? state.tasks.filter((t) => ids.has(t.list) && t.done_at && !t.deleted_at).length : 0;
  const search = html`<label class="search-box pl-search"><input class="input" type="search" id="search" placeholder="Search all lists (F)" value="${state.q}" aria-label="Search all lists"></label>`;
  const sort = !["trash", "done", "week"].includes(state.view) ? html`<label class="pl-sort small muted">Sort <select class="select" data-tool="sort" aria-label="Sort the tasks">${Object.entries(core.SORTS).map(([k, txt]) => html`<option value="${k}" ?selected=${sortOf() === k}>${txt}</option>`)}</select></label>` : "";
  const keepFocus = document.activeElement?.id === "search";
  fresh([search, sort, (list && doneCount ? html`<button class="chip${state.showDone ? " is-on" : ""}" type="button" data-tool="done" aria-pressed="${state.showDone}">Show done (${doneCount})</button>` : ""), (list ? html`<button class="btn btn--ghost btn--sm" type="button" data-edit-list="${list.id}">${icon("pen", "ico")}Edit list</button>` : ""), (filter ? html`<button class="btn btn--ghost btn--sm" type="button" data-edit-filter="${filter.id}">${icon("pen", "ico")}Edit filter</button>` : ""), (week ? html`<div class="pl-weeknav"><button class="btn btn--ghost btn--sm" type="button" data-tool="wprev" aria-label="Previous week">‹</button><button class="btn btn--ghost btn--sm" type="button" data-tool="wnow" ?disabled=${state.weekStart === core.weekStart(state.today)}>This week</button><button class="btn btn--ghost btn--sm" type="button" data-tool="wnext" aria-label="Next week">›</button></div>` : ""), (state.view === "trash" && rows.length ? html`<button class="btn btn--ghost btn--sm" type="button" data-tool="empty">Empty the bin</button>` : "")], $("view-tools"));
  if (keepFocus) { const s = $("search"); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
  const dp = $("dayprog");
  dp.hidden = state.view !== "day" || !!state.q;
  if (!dp.hidden) {
    const p = core.dayProgress(state.tasks, state.today);
    $("dayprog-fill").style.width = `${p.pct}%`;
    const s = sched, drift = s?.measured && s.drift ? ` · ${minText(Math.abs(s.drift))} ${s.drift > 0 ? "over" : "under"} plan so far` : "";
    $("dayprog-text").textContent = p.total ? `${p.done} of ${p.total} done · ${p.pct}%${s?.finish ? ` · ${minText(s.planned)} left, done around ${hm(s.finish)}` : ""}${drift}` : "Nothing planned";
  }
}

function renderList() {
  const rows = visible();
  sched = core.daySchedule(state.tasks, state.today);
  renderHead(rows);
  const week = state.view === "week" && !state.q;
  $("list").hidden = week;
  $("week").hidden = !week;
  renderDayEvents();
  if (week) { $("empty").hidden = true; $("suggest").hidden = true; renderWeek(); return; }
  if (state.sel && !rows.some((t) => t.id === state.sel)) state.sel = null;
  fresh(rows.map((t) => rowHtml(t)), $("list"));
  const empty = $("empty");
  empty.hidden = rows.length > 0;
  if (!rows.length) {
    const msg = { day: ["Your day is empty.", "Pick tasks below, or type one above and press Enter."], trash: ["The bin is empty.", "Deleted tasks wait here for 30 days."], done: ["Nothing finished yet.", "Tick a task off and it shows here."] }[state.view]
      || ["Nothing here yet.", `Press N and type, for example “${state.view === "shopping" ? "Coffee beans" : "Write plan"}”.`];
    fresh(html`<strong>${msg[0]}</strong><span>${msg[1]}</span>`, empty);
  }
  const sug = $("suggest");
  sug.hidden = state.view !== "day";
  if (!sug.hidden) {
    const s = core.suggestions(state.tasks, state.today, 12);
    sug.hidden = !s.length;
    fresh(s.map((t) => rowHtml(t, { compact: true })), $("suggest-list"));
  }
  const ed = $("list").querySelector("[data-edit]");
  if (ed) { ed.focus(); ed.select(); }
}

// the week: seven day columns, then the tasks without a date to drag in
function cardHtml(t) {
  const pri = PRI[t.priority || 0], done = !!t.done_at;
  const chips = [pri && !done ? html`<span class="pl-chip pl-pri pl-pri--${pri.cls}">${"!".repeat(t.priority)}</span>` : "",
    t.estimate_min && !done ? html`<span class="pl-chip">${minText(t.estimate_min)}</span>` : "",
    t.steps?.length ? html`<span class="pl-chip">☑ ${core.stepText(t)}</span>` : "", t.repeat ? html`<span class="pl-chip">${icon("repeat")}</span>` : ""].filter(Boolean);
  return html`<li class="pl-card list-hue${done ? " is-done" : ""}${state.sel === t.id && !t._round ? " is-selected" : ""}" ${sty(`${core.colorStyle(t.list)}`)} data-key="${t.id}" ?data-round=${t._round} draggable="${!done}" title="${core.listPath(t.list)}">
    <button class="pl-check" data-a="done" type="button" aria-label="${done ? "Done" : "Mark as done"}" ?disabled=${t._round}>${icon("check")}</button>
    <span class="pl-card__title">${t.title}</span>${chips.length ? html`<span class="pl-meta">${chips}</span>` : ""}</li>`;
}
function renderWeek() {
  const days = core.weekPlan(state.tasks, state.weekStart, state.today);
  const free = core.unplanned(state.tasks).sort((a, b) => (b.priority || 0) - (a.priority || 0) || (core.listById(b.list)?.priority || 0) - (core.listById(a.list)?.priority || 0));
  if (state.sel && !state.tasks.some((t) => t.id === state.sel && !t.deleted_at)) state.sel = null;
  const have = importedUids();
  fresh(html`<div class="pl-week">${days.map((d) => {
    const past = d.day < state.today, today = d.day === state.today, open = d.tasks.filter((t) => !t.done_at).length;
    const ev = eventsOn(d.day);
    return html`<section class="pl-day${today ? " is-today" : ""}${past ? " is-past" : ""}" data-day="${d.day}" aria-label="${fmtDay(d.day, { weekday: "long", day: "numeric", month: "long" })}">
      <header class="pl-day__head"><strong>${fmtDay(d.day, { weekday: "short" })}</strong> <span>${fmtDay(d.day, { day: "numeric", month: "short" })}</span>
        <span class="pl-day__sum small muted">${open ? `${open}${d.minutes ? ` · ${(minText(d.minutes))}` : ""}` : ""}</span></header>
      ${ev.length ? html`<ul class="pl-events">${ev.map((e) => eventHtml(e, have))}</ul>` : ""}
      <ul class="pl-day__list">${d.tasks.map(cardHtml)}</ul>
      ${past ? "" : html`<button class="pl-day__add" type="button" data-add-day="${d.day}" title="Add a task on this day">+</button>`}</section>`;
  })}</div>
  <section class="pl-free" data-day="" aria-label="Not planned yet"><h3 class="small">Not planned yet <span class="muted">· ${free.length} without a date · drag onto a day, or back here to unplan</span></h3>
    <ul class="pl-free__list">${free.slice(0, 60).map(cardHtml)}</ul></section>`, $("week"));
}

function renderDetail() {
  const d = $("detail"), t = byId(state.sel);
  if (!t || t.deleted_at) { d.hidden = true; fresh("", d); return; }
  const l = core.listById(t.list), onDay = core.isOnDay(t, state.today);
  d.hidden = false;
  d.style.cssText = core.colorStyle(t.list);
  d.classList.add("list-hue");
  const steps = t.steps || [];
  const opt = (v, txt, cur) => html`<option value="${v}" ?selected=${v === cur}>${txt}</option>`;
  const repeatOpts = [["", "Does not repeat"], ["day", "Every day"], ["weekdays", "Every weekday"], ["week", "Every week"], ["month", "Every month"]];
  fresh(html`
    <div class="pl-detail__head"><span class="pl-chip pl-chip--list">${l.name}</span>
      <button class="icon-btn" type="button" data-d="close" aria-label="Close the details (Esc)">${icon("x", "ico")}</button></div>
    <textarea class="pl-detail__title" data-f="title" rows="2" maxlength="300" aria-label="Task name" .value=${t.title ?? ""}></textarea>
    <div class="pl-detail__acts">
      <button class="btn ${t.done_at ? "btn--ghost" : "btn--primary"} btn--sm" type="button" data-d="done">${icon("check", "ico")}${t.done_at ? "Not done" : t.repeat ? "Done this time" : "Done"}</button>
      ${t.done_at ? "" : html`<button class="btn btn--ghost btn--sm" type="button" data-d="day" aria-pressed="${onDay}">${icon("sun", "ico")}${onDay ? "On My Day" : "Add to My Day"}</button>
      <button class="btn btn--ghost btn--sm" type="button" data-d="later">${icon("later", "ico")}Tomorrow</button>`}
    </div>
    <div class="field"><span class="field__label">Progress${steps.length ? " · from the checklist" : ""}</span>
      <div class="pl-pct"><input type="range" min="0" max="100" step="5" value="${t.progress}" data-f="progress" aria-label="Progress in percent" ?disabled=${steps.length}><output>${t.progress}%</output></div>
      ${steps.length ? "" : html`<div class="pl-pct__steps">${[0, 25, 50, 75, 100].map((p) => html`<button class="btn btn--ghost btn--sm" type="button" data-pct="${p}">${p}%</button>`)}</div>`}</div>
    <div class="field"><span class="field__label">Checklist${steps.length ? ` · ${core.stepText(t)}` : ""}</span>
      <ul class="pl-steps">${steps.map((s) => html`<li class="pl-step${s.done ? " is-done" : ""}" data-step="${s.id}">
        <input type="checkbox" data-step-toggle ?checked=${s.done} aria-label="Done: ${s.text}">
        <textarea class="pl-step__text" data-step-text rows="1" maxlength="200" aria-label="Step" .value=${s.text ?? ""}></textarea>
        <button class="pl-act pl-act--danger" type="button" data-step-del title="Remove this step">${icon("x")}</button></li>`)}</ul>
      <input class="input" data-step-new maxlength="200" placeholder="+ Add a step, press Enter" aria-label="Add a checklist step"></div>
    <div class="pl-detail__row">
      <label class="field"><span class="field__label">List</span><select class="select" data-f="list">${core.listTree().map(({ list: x, depth }) => opt(x.id, "  ".repeat(depth) + x.name, t.list))}</select></label>
      <label class="field"><span class="field__label">Priority</span><select class="select" data-f="priority">${core.PRIORITY.map((x, i) => opt(String(i), x, String(t.priority || 0)))}</select></label>
    </div>
    <div class="pl-detail__row">
      <label class="field"><span class="field__label">Due</span><input class="input" type="date" data-f="due" value="${t.due || ""}"></label>
    </div>
    <div class="pl-detail__row">
      <label class="field"><span class="field__label">Repeat</span><select class="select" data-f="repeat">${repeatOpts.map(([v, x]) => opt(v, x, t.repeat?.every || ""))}</select></label>
      <label class="field"><span class="field__label">Estimate (min)</span><input class="input" type="number" min="0" max="10080" step="5" data-f="estimate_min" value="${t.estimate_min ?? ""}" placeholder="—"></label>
      ${t.done_at ? html`<label class="field"><span class="field__label">Took (min)</span><input class="input" type="number" min="0" max="10080" step="5" data-f="actual_min" value="${t.actual_min ?? ""}" placeholder="—" title="Measured from the task finished before it; fix it here"></label>` : ""}
    </div>
    <label class="field"><span class="field__label">Notes</span><textarea class="input" data-f="notes" maxlength="5000" placeholder="Details, links, steps…" .value=${t.notes ?? ""}></textarea></label>
    ${t.log?.length ? html`<div class="field"><span class="field__label">Done ${t.log.length}× (newest first)</span><ul class="pl-detail__log small">${t.log.slice(-12).reverse().map((x) => html`<li>${fmtDay(x.done, { weekday: "short", day: "numeric", month: "short" })}</li>`)}</ul></div>` : ""}
    <p class="small muted">Added ${new Date(t.created).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })} · changed ${new Date(t.updated).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</p>
    <button class="btn btn--ghost btn--sm pl-act--danger" type="button" data-d="trash">${icon("trash", "ico")}Move to the bin</button>`, d);
}

function renderProfile() {
  const p = state.profiles.find((x) => x.id === state.profile);
  $("profile-name").textContent = p?.name || "Profile";
  $("profile-sub").textContent = `${state.profiles.length > 1 ? `${state.profiles.length} people · ` : ""}switch or edit`;
  fresh(avatarHtml(p), $("profile-avatar"));
}
const avatarHtml = (p) => (p?.avatar ? html`<img class="avatar__img" src="/api/avatar/${p.id}/${p.avatar}" alt="">` : html`<span class="avatar__letter">${(p?.name || "?")[0].toUpperCase()}</span>`);

function render() { renderNav(); renderList(); renderDetail(); }

// ---------- selection and views ----------
function select(id, { focus = false } = {}) {
  state.sel = id;
  state.editing = null;
  $("list").querySelectorAll(".pl-task").forEach((r) => { const on = r.dataset.key === id; r.classList.toggle("is-selected", on); r.setAttribute("aria-selected", on); });
  $("list").querySelector(".is-selected")?.scrollIntoView({ block: "nearest" });
  if (state.view === "week") renderWeek();
  renderDetail();
  if (focus) $("detail").querySelector("[data-f=title]")?.focus();
}
function moveSel(step) {
  const rows = visible();
  if (!rows.length) return;
  const i = rows.findIndex((t) => t.id === state.sel);
  const n = i < 0 ? (step > 0 ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, i + step));
  select(rows[n].id);
}
function setView(id) {
  if (!VIEWS().some((v) => v.id === id)) return;
  state.view = id;
  state.q = "";
  state.sel = null;
  state.editing = null;
  state.showDone = false;
  store.set("view", id);
  render();
}

// ---------- quick add ----------
function quickPreview() {
  const v = $("quick-input").value;
  const q = core.parseQuick(v, { today: state.today, list: core.listById(state.view) ? state.view : null });
  const parts = [];
  if (q.list) parts.push(core.listPath(q.list));
  else if (v.trim()) parts.push(state.view === "day" ? "My Day · To do quick" : "To do quick");
  if (q.due) parts.push(dueText(q.due).text);
  if (q.repeat) parts.push(core.repeatText(q.repeat));
  if (q.estimate_min) parts.push(minText(q.estimate_min));
  if (q.priority) parts.push(`${core.PRIORITY[q.priority]} priority`);
  $("quick-hint").textContent = v.trim() ? `→ ${parts.join(" · ")}` : "";
}
function quickAdd(e) {
  e.preventDefault();
  const input = $("quick-input");
  const q = core.parseQuick(input.value, { today: state.today, list: core.listById(state.view) ? state.view : null });
  if (!q.title) return;
  if (state.view === "day" && !q.day && !q.due) q.day = state.today; // typed on My Day without a date: it is for today
  const t = core.newTask({ ...q, order: Date.now(), day_order: Date.now() }, ctx());
  change(`Added ${t.title}`, (ts) => [...ts, t]);
  input.value = "";
  quickPreview();
  if (!visible().some((x) => x.id === t.id)) toast(`Added to ${core.listById(t.list).name}.`, { tone: "good", timeout: 2200, action: { label: "Show", run: () => { setView(t.list); select(t.id); } } });
  else select(t.id);
}

// ---------- lists: add, edit, move, recolour, delete ----------
// Close the shared dialog through its Cancel button: the answer is then settled at once (a bare close() can settle late).
const dismiss = (d) => d.querySelector("button[value=cancel]")?.click();
const HUES = [0, 25, 45, 90, 140, 175, 200, 230, 265, 300, 330];
async function listDialog(id = null, parent = null) {
  const l = id ? core.listById(id) : null;
  const blocked = new Set(l ? core.descendants(l.id) : []);
  const parents = core.listTree().filter(({ list }) => !blocked.has(list.id));
  const cur = l?.parent ?? parent;
  const hue = l?.hue ?? HUES[core.LISTS.length % HUES.length];
  const repeatOpts = [["", "No"], ["day", "Every day"], ["weekdays", "Every weekday"], ["week", "Every week"], ["month", "Every month"]];
  const opt = (v, txt, sel) => html`<option value="${v}" ?selected=${v === sel}>${txt}</option>`;
  const done = ask({
    title: l ? `Edit ${l.name}` : "New list", ok: l ? "Save" : "Create", cancel: "Cancel",
    html: html`<div class="stack pl-listedit">
      <label class="field"><span class="field__label">Name</span><input class="input" name="name" maxlength="40" value="${l?.name || ""}" placeholder="e.g. BC Helmbloem" required></label>
      <label class="field"><span class="field__label">Inside</span><select class="select" name="parent"><option value="">— top level —</option>${parents.map(({ list: x, depth }) => opt(x.id, "  ".repeat(depth) + x.name, cur))}</select></label>
      <p class="small muted" data-shade ?hidden=${!(cur)}>Colour: a shade of its top list's colour, set there, so a whole section stays one colour family.</p>
      <div class="field" data-colour ?hidden=${cur}><span class="field__label">Colour (lists inside get shades of it)</span><div class="pl-swatches" role="radiogroup">${HUES.map((h) => html`<label class="pl-swatch list-hue" ${sty(`--h:${h}`)} title="Hue ${h}"><input type="radio" name="hue" value="${h}" ?checked=${h === hue} aria-label="Colour ${h}"></label>`)}
        <label class="pl-swatch pl-swatch--any list-hue" title="Any hue"><input type="range" name="huefine" min="0" max="359" value="${hue}" aria-label="Any colour"></label></div></div>
      <div class="pl-detail__row">
        <label class="field"><span class="field__label">Priority</span><select class="select" name="priority">${core.PRIORITY.map((x, i) => opt(String(i), x, String(l?.priority || 0)))}</select></label>
        <label class="field"><span class="field__label">New tasks repeat</span><select class="select" name="repeat">${repeatOpts.map(([v, x]) => opt(v, x, l?.repeat?.every || ""))}</select></label>
      </div>
      <p class="small muted">Lists can hold lists, as deep as you like. A list shows its own tasks and those of every list inside it. Higher priority lists are suggested first on My Day.</p>
      ${l ? html`<div class="row"><button type="button" class="btn btn--ghost btn--sm" data-move="-1">↑ Move up</button><button type="button" class="btn btn--ghost btn--sm" data-move="1">↓ Move down</button><button type="button" class="btn btn--ghost btn--sm" data-sub>+ List inside</button>
        <span class="spacer"></span><button type="button" class="btn btn--ghost btn--sm pl-act--danger" data-del>Delete list</button></div>` : ""}
    </div>`,
  });
  const d = document.querySelector("dialog.ask");
  const ac = new AbortController();
  done.finally(() => ac.abort());
  const paint = (h) => /** @type {any} */ (d).querySelector(".pl-swatch--any").style.setProperty("--h", h);
  paint(hue);
  d.addEventListener("input", (e) => {
    if (/** @type {any} */ (e.target).name === "huefine") { d.querySelectorAll("[name=hue]").forEach((r) => (/** @type {any} */ (r).checked = false)); paint(/** @type {any} */ (e.target).value); }
    if (/** @type {any} */ (e.target).name === "hue") { /** @type {any} */ (d).querySelector("[name=huefine]").value = /** @type {any} */ (e.target).value; paint(/** @type {any} */ (e.target).value); }
  }, { signal: ac.signal });
  d.addEventListener("change", (e) => {
    if (/** @type {any} */ (e.target).name !== "parent") return;
    /** @type {any} */ (d).querySelector("[data-colour]").hidden = !!/** @type {any} */ (e.target).value;
    /** @type {any} */ (d).querySelector("[data-shade]").hidden = !/** @type {any} */ (e.target).value;
  }, { signal: ac.signal });
  d.addEventListener("click", (e) => {
    const mv = /** @type {any} */ (e.target).closest("[data-move]")?.dataset.move;
    if (mv) { moveList(l.id, Number(mv)); return; }
    // close this dialog first, then open the next one once it is fully done
    if (/** @type {any} */ (e.target).closest("[data-sub]")) { after = () => listDialog(null, l.id); dismiss(d); return; }
    if (/** @type {any} */ (e.target).closest("[data-del]")) { after = () => deleteList(l.id); dismiss(d); }
  }, { signal: ac.signal });
  let after = null;
  const ok = await done;
  if (after) { await new Promise((r) => setTimeout(r, 0)); return after(); }
  if (!ok) return;
  const f = (n) => /** @type {HTMLInputElement} */ (d.querySelector(`[name=${n}]`));
  const name = f("name").value.replace(/\s+/g, " ").trim().slice(0, 40);
  if (!name) { toast("Enter a name.", { tone: "warn" }); return; }
  const vals = { name, parent: f("parent").value || null, hue: Number(f("huefine").value), priority: Number(f("priority").value), repeat: f("repeat").value ? { every: f("repeat").value, n: 1 } : null };
  if (l) changeLists(`List ${name}`, (ls) => ls.map((x) => (x.id === l.id ? { ...x, ...vals, short: x.name === name ? x.short : undefined } : x)));
  else {
    let nid = core.slug(name) || "list", n = 2;
    while (core.listById(nid) || ["day", "done", "trash"].includes(nid)) nid = `${core.slug(name) || "list"}-${n++}`;
    const order = Math.max(0, ...core.childrenOf(vals.parent).map((x) => x.order || 0)) + 1;
    changeLists(`New list ${name}`, (ls) => [...ls, { id: nid, ...vals, order }]);
    if (vals.parent) { state.collapsed.delete(vals.parent); store.set("collapsed", [...state.collapsed]); }
    setView(nid);
  }
}
function moveList(id, step) {
  const l = core.listById(id), sib = core.childrenOf(l.parent ?? null);
  const i = sib.findIndex((x) => x.id === id), j = i + step;
  if (j < 0 || j >= sib.length) return;
  const ids = sib.map((x) => x.id);
  [ids[i], ids[j]] = [ids[j], ids[i]];
  changeLists(`Moved ${l.name}`, (ls) => ls.map((x) => (ids.includes(x.id) ? { ...x, order: ids.indexOf(x.id) + 1 } : x)));
}
async function deleteList(id) {
  const l = core.listById(id);
  if (core.LISTS.length < 2) { toast("Keep at least one list.", { tone: "warn" }); return; }
  const to = l.parent || (id === "quick" ? core.LISTS.find((x) => x.id !== id && !x.parent).id : "quick");
  const kids = core.childrenOf(id).length;
  const n = state.tasks.filter((t) => t.list === id && !t.deleted_at).length;
  const toName = core.listById(to)?.name || "To do quick";
  if (!(await ask({ title: `Delete ${l.name}?`, tone: "danger", ok: "Delete list",
    text: `${n ? `${n > 1 ? `Its ${n} tasks move` : "Its task moves"} to ${toName}. ` : ""}${kids ? `The ${kids} list${kids > 1 ? "s" : ""} inside move up one level. ` : ""}You can undo this (Ctrl+Z).` }))) return;
  changeLists(`Deleted list ${l.name}`, (ls) => ls.filter((x) => x.id !== id).map((x) => (x.parent === id ? { ...x, parent: l.parent || null } : x)),
    (ts) => ts.map((t) => (t.list === id ? { ...t, list: to, updated: new Date().toISOString() } : t)));
  if (state.view === id) setView(to);
}
// ---------- saved filters ----------
async function filterDialog(id = null) {
  const f = id ? core.filterById(id) : { name: "", lists: [], minPriority: 0, when: "any", q: "" };
  const opt = (v, txt, sel) => html`<option value="${v}" ?selected=${v === sel}>${txt}</option>`;
  const done = ask({
    title: id ? `Edit ${f.name}` : "New filter", ok: id ? "Save" : "Create", cancel: "Cancel",
    html: html`<div class="stack pl-listedit">
      <label class="field"><span class="field__label">Name</span><input class="input" name="name" maxlength="40" value="${f.name}" placeholder="e.g. BC this week" required></label>
      <div class="field"><span class="field__label">Lists (each with the lists inside; none ticked = every list)</span>
        <div class="pl-checks">${core.listTree().map(({ list: l, depth }) => html`<label class="pl-checkrow list-hue" ${sty(`${core.colorStyle(l.id)};--depth:${depth}`)}><input type="checkbox" name="lists" value="${l.id}" ?checked=${f.lists.includes(l.id)}><span class="pl-nav__dot"></span>${l.name}</label>`)}</div></div>
      <div class="pl-detail__row">
        <label class="field"><span class="field__label">Priority at least</span><select class="select" name="minPriority">${core.PRIORITY.map((x, i) => opt(String(i), i ? x : "Any", String(f.minPriority)))}</select></label>
        <label class="field"><span class="field__label">When</span><select class="select" name="when">${Object.entries(core.WHEN).map(([k, x]) => opt(k, x, f.when))}</select></label>
      </div>
      <label class="field"><span class="field__label">Words (optional)</span><input class="input" name="q" maxlength="100" value="${f.q}" placeholder="e.g. vergadering"></label>
      ${id ? html`<div class="row"><span class="spacer"></span><button type="button" class="btn btn--ghost btn--sm pl-act--danger" data-del>Delete filter</button></div>` : ""}
    </div>`,
  });
  const d = document.querySelector("dialog.ask");
  let del = false;
  const ac = new AbortController();
  done.finally(() => ac.abort());
  d.addEventListener("click", (e) => { if (/** @type {any} */ (e.target).closest("[data-del]")) { del = true; dismiss(d); } }, { signal: ac.signal });
  const ok = await done;
  if (del) {
    changeFilters(`Deleted filter ${f.name}`, (fs) => fs.filter((x) => x.id !== id));
    if (state.view === `f:${id}`) setView("day");
    toast(`Filter “${f.name}” deleted. Your tasks are untouched.`, { tone: "info", action: { label: "Undo", run: () => history.undo() } });
    return;
  }
  if (!ok) return;
  const name = /** @type {any} */ (d).querySelector("[name=name]").value.replace(/\s+/g, " ").trim().slice(0, 40);
  if (!name) { toast("Enter a name.", { tone: "warn" }); return; }
  const vals = { name, lists: [...d.querySelectorAll("[name=lists]:checked")].map((x) => /** @type {any} */ (x).value), minPriority: Number(/** @type {any} */ (d).querySelector("[name=minPriority]").value), when: /** @type {any} */ (d).querySelector("[name=when]").value, q: /** @type {any} */ (d).querySelector("[name=q]").value.trim() };
  if (id) return changeFilters(`Filter ${name}`, (fs) => fs.map((x) => (x.id === id ? { ...x, ...vals } : x)));
  let nid = core.slug(name) || "filter", n = 2;
  while (core.filterById(nid)) nid = `${core.slug(name) || "filter"}-${n++}`;
  changeFilters(`New filter ${name}`, (fs) => [...fs, { id: nid, ...vals }]);
  setView(`f:${nid}`);
}

function cyclePriority(id) {
  const t = byId(id);
  const p = ((t.priority || 0) + 1) % 4;
  update(id, `${t.title}: priority`, (x) => ({ ...x, priority: p, updated: new Date().toISOString() }));
  toast(`Priority: ${core.PRIORITY[p]}`, { timeout: 1200 });
}

// ---------- profiles ----------
async function profileDialog({ create = false } = {}) {
  const p = create ? null : state.profiles.find((x) => x.id === state.profile);
  const others = state.profiles.filter((x) => x.id !== p?.id);
  const done = ask({
    title: create ? "New person" : "Your profile", ok: create ? "Create" : "Save", cancel: "Close",
    html: html`<div class="stack">
      ${others.length || !create ? html`<div><p class="small muted">Switch to</p><div class="profile-list">${others.map((x) => html`<button type="button" class="profile-chip" data-switch="${x.id}"><span class="avatar">${avatarHtml(x)}</span>${x.name}</button>`)}
        ${create ? "" : html`<button type="button" class="profile-chip profile-chip--new" data-new>+ New person</button>`}</div></div>` : ""}
      <div class="profile-edit">
        <label class="avatar avatar--big" title="Upload a picture">${p ? avatarHtml(p) : html`<span class="avatar__letter">+</span>`}
          <input type="file" name="avatar" accept="image/png,image/jpeg,image/webp,image/gif" hidden></label>
        <label class="field"><span class="field__label">Name</span><input class="input" name="name" value="${p?.name || ""}" maxlength="24" placeholder="e.g. Orin" required></label>
      </div>
      <p class="small muted">Every person has their own lists, day and bin. Click the circle for a picture (up to 1.5 MB); empty edges are cut off.</p>
      ${p && state.profiles.length > 1 ? html`<button type="button" class="btn btn--ghost btn--sm pl-act--danger" data-delete>Remove this person</button>` : ""}
    </div>`,
  });
  const d = /** @type {HTMLDialogElement} */ (document.querySelector("dialog.ask"));
  let picked = null;
  const ac = new AbortController();
  done.finally(() => ac.abort());
  d.addEventListener("change", async (e) => {
    if (/** @type {any} */ (e.target).name !== "avatar" || !/** @type {any} */ (e.target).files[0]) return;
    try { picked = await trimImage(/** @type {any} */ (e.target).files[0], { pad: 2, max: 256, square: true }); } catch (err) { toast(err.message, { tone: "bad" }); return; }
    const label = /** @type {any} */ (e.target).closest("label");
    label.querySelector(".avatar__img, .avatar__letter")?.remove();
    { const im = document.createElement("img"); im.className = "avatar__img"; im.src = picked; im.alt = ""; label.prepend(im); }
  }, { signal: ac.signal });
  d.addEventListener("click", (e) => {
    const sw = /** @type {any} */ (e.target).closest("[data-switch]");
    if (sw) { d.close(); switchProfile(sw.dataset.switch); return; }
    if (/** @type {any} */ (e.target).closest("[data-new]")) { d.close(); setTimeout(() => profileDialog({ create: true }), 50); return; }
    if (/** @type {any} */ (e.target).closest("[data-delete]")) {
      d.close();
      setTimeout(async () => {
        if (!(await ask({ title: `Remove ${p.name}?`, text: "The person leaves the list. Their files stay in data/profiles/ (renamed), so nothing is lost.", ok: "Remove", tone: "danger" }))) return;
        const r = await api("/api/profiles", { action: "delete", id: p.id });
        await switchProfile(r.active);
      }, 50);
    }
  }, { signal: ac.signal });
  if (!(await done)) return;
  const name = /** @type {any} */ (d).querySelector("[name=name]").value.trim();
  if (!name) { toast("Enter a name.", { tone: "warn" }); return; }
  try {
    const r = await api("/api/profiles", { action: create ? "create" : "rename", id: p?.id, name });
    const id = create ? r.active : p.id;
    if (picked) await api("/api/avatar", { id, dataUrl: picked });
    await switchProfile(id);
    toast(create ? `Welcome, ${name}.` : "Saved.", { tone: "good" });
  } catch (err) { toast(err.message, { tone: "bad" }); }
}
async function switchProfile(id) {
  await saving;
  if (id) await api("/api/profiles", { action: "select", id });
  await load(id);
  history.reset();
  renderProfile();
  render();
  await loadSettings();
  await loadEvents();
}

// ---------- menu: calendar, export, import, history, keys ----------
function download(name, text, type) {
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const KEYS = [["N or /", "Add a task"], ["0 – 9", "My Day, then each list"], ["W", "The week: drag tasks onto days"], ["↑ ↓ or J K", "Select a task"], ["Enter", "Open its details"], ["F2", "Rename in the list"], ["X or Space", "Done / not done"], ["T", "Add to or remove from My Day"], ["P · Shift+P", "Later: tomorrow · next week"], ["[ ]", "Progress −10% · +10%"], ["R", "Repeat: none, day, weekday, week, month"], ["!", "Priority: none, low, medium, high"], ["F", "Search all lists"], ["Alt+↑ ↓", "Move up or down"], ["Delete", "Move to the bin (in the bin: delete for good)"], ["U", "Restore from the bin"], ["Ctrl+Z · Ctrl+Y", "Undo · redo"], ["Esc", "Close the details"], ["?", "This list"]];
const QUICK = [["#vault", "list, by the start of its name (#mil, #pv, #eng, #bc, #mono, #shop…)"], ["!1 · !2 · !3", "priority high · medium · low"], ["today · tomorrow · fri · 2026-12-24", "due date (today also puts it on My Day)"], ["every day · weekdays · weekly · monthly · every 2 weeks", "repeat"], ["~30m · ~1h30m", "estimate"]];
const showKeys = () => ask({ title: "Keyboard and quick add", ok: "Close", cancel: "", wide: true, html: html`<dl class="pl-keys">${KEYS.map(([k, v]) => html`<dt><kbd class="kbd">${k}</kbd></dt><dd>${v}</dd>`)}</dl>
  <h3 class="small" ${sty("margin-top:1rem")}>Quick add understands</h3><dl class="pl-keys">${QUICK.map(([k, v]) => html`<dt><code>${k}</code></dt><dd>${v}</dd>`)}</dl>` });
async function menuAction(act) {
  $("more-menu").hidden = true;
  $("menu-btn").setAttribute("aria-expanded", "false");
  if (act === "keys") return showKeys();
  if (act === "calendar") return calendarDialog();
  if (act === "ics") {
    await saving;
    location.href = `/api/calendar.ics?profile=${encodeURIComponent(state.profile)}`;
    toast("Calendar file saved. Import it in Google Calendar (Settings → Import) or Proton Calendar (Import). Tasks with a due date show as all-day events.", { tone: "good", timeout: 9000 });
    return;
  }
  if (act === "export") {
    const p = state.profiles.find((x) => x.id === state.profile);
    download(`planner-${p.id}-${state.today}.json`, JSON.stringify({ app: "planner", schema: core.SCHEMA, exported: new Date().toISOString(), profile: p.name, tasks: state.tasks }, null, 2), "application/json");
    return;
  }
  if (act === "import") return $("import-file").click();
  if (act === "history") {
    const { events } = await api(`/api/events?profile=${encodeURIComponent(state.profile)}&limit=300`);
    const opName = { create: "Added", update: "Changed", purge: "Deleted" };
    return ask({ title: "Change history", ok: "Close", cancel: "", wide: true, html: events.length
      ? html`<p class="small muted">Every change is kept in data/profiles/${state.profile}/events.jsonl.</p><ul class="pl-history">${events.map((e) => html`<li><span class="muted">${new Date(e.at).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })}</span><span>${opName[e.op] || e.op}</span><span>${e.title}${e.fields ? html` <span class="muted">· ${Object.keys(e.fields).join(", ")}</span>` : ""}</span></li>`)}</ul>`
      : html`<p>No changes yet.</p>` });
  }
}
async function importFile(file) {
  try {
    const data = JSON.parse(await file.text());
    const incoming = (Array.isArray(data) ? data : data.tasks || []).map(core.cleanTask).filter(Boolean);
    if (!incoming.length) throw new Error("No tasks found in that file.");
    const mine = new Map(state.tasks.map((t) => [t.id, t]));
    let added = 0, newer = 0;
    for (const t of incoming) {
      const m = mine.get(t.id);
      if (!m) { mine.set(t.id, t); added++; } else if (t.updated > m.updated) { mine.set(t.id, t); newer++; }
    }
    change(`Imported ${file.name}`, () => [...mine.values()]);
    toast(`Imported: ${added} new, ${newer} updated, ${incoming.length - added - newer} already up to date.`, { tone: "good" });
  } catch (e) { toast(`Import failed: ${e.message}`, { tone: "bad" }); }
}

// ---------- input ----------
function onListClick(e, { compact = false } = {}) {
  const row = /** @type {any} */ (e.target).closest(".pl-task");
  if (!row) return;
  const id = row.dataset.key, a = /** @type {any} */ (e.target).closest("[data-a]")?.dataset.a;
  if (a === "done") return toggleDone(id);
  if (a === "day") return toggleDay(id);
  if (a === "later") return prolong(id, e.shiftKey ? 7 : 1);
  if (a === "trash") return trashTask(id);
  if (a === "restore") return restoreTask(id);
  if (a === "purge") return purgeTask(id);
  if (/** @type {any} */ (e.target).closest("[data-edit]")) return;
  if (compact) return toggleDay(id);
  if (state.sel !== id) select(id);
}
function commitEdit(input, keep) {
  const id = input.closest(".pl-task")?.dataset.key, v = input.value.trim();
  state.editing = null;
  const t = byId(id);
  if (keep && t && v && v !== t.title) update(id, `Renamed ${t.title}`, (x) => ({ ...x, title: v.slice(0, 300), updated: new Date().toISOString() }));
  else renderList();
  $("list").focus();
}

function bind() {
  initTheme({ button: $("theme-btn"), icon: $("theme-icon"), key: "planner.theme" });
  initTooltips();
  initFeedback();
  history.bindButtons($("undo-btn"), $("redo-btn"));
  history.bindKeys();

  $("quick").addEventListener("submit", quickAdd);
  $("quick-input").addEventListener("input", quickPreview);
  $("quick-input").addEventListener("keydown", (e) => { if (e.key === "Escape") { /** @type {any} */ (e.target).value = ""; quickPreview(); $("list").focus(); } });
  $("nav").addEventListener("click", (e) => {
    const tw = /** @type {any} */ (e.target).closest("[data-twisty]")?.dataset.twisty;
    if (tw) { state.collapsed.has(tw) ? state.collapsed.delete(tw) : state.collapsed.add(tw); store.set("collapsed", [...state.collapsed]); renderNav(); return; }
    const ed = /** @type {any} */ (e.target).closest("[data-edit-list]")?.dataset.editList;
    if (ed) return listDialog(ed);
    const ef = /** @type {any} */ (e.target).closest("[data-edit-filter]")?.dataset.editFilter;
    if (ef) return filterDialog(ef);
    if (/** @type {any} */ (e.target).closest("[data-new-filter]")) return filterDialog();
    if (/** @type {any} */ (e.target).closest("[data-new-list]")) return listDialog();
    const b = /** @type {any} */ (e.target).closest("[data-view]"); if (b) setView(b.dataset.view);
  });
  $("nav").addEventListener("contextmenu", (e) => { const r = /** @type {any} */ (e.target).closest("[data-list]"); if (r) { e.preventDefault(); listDialog(r.dataset.list); } });

  // drag a task onto a list or My Day in the side bar
  const navTarget = (e) => (e.dataTransfer?.types.includes(ROW) ? /** @type {any} */ (e.target).closest("[data-view]") : null);
  $("nav").addEventListener("dragover", (e) => { const b = navTarget(e); if (!b) return; e.preventDefault(); $("nav").querySelectorAll(".is-over").forEach((x) => x !== b && x.classList.remove("is-over")); b.classList.add("is-over"); });
  $("nav").addEventListener("dragleave", (e) => /** @type {any} */ (e.target).closest?.("[data-view]")?.classList.remove("is-over"));
  $("nav").addEventListener("drop", (e) => { const b = navTarget(e); if (!b) return; e.preventDefault(); b.classList.remove("is-over"); moveTo(e.dataTransfer.getData(ROW), b.dataset.view); });
  initReorder($("list"), { row: ".pl-task", key: "key", onMove: reorder, enabled: () => !["trash", "done"].includes(state.view) });

  $("list").addEventListener("click", (e) => onListClick(e));
  $("suggest-list").addEventListener("click", (e) => onListClick(e, { compact: true }));
  $("list").addEventListener("dblclick", (e) => { const r = /** @type {any} */ (e.target).closest(".pl-task"); if (r && /** @type {any} */ (e.target).closest(".pl-task__main")) { state.sel = r.dataset.key; state.editing = r.dataset.key; renderList(); } });
  $("list").addEventListener("keydown", (e) => { if (!/** @type {any} */ (e.target).matches("[data-edit]")) return; if (e.key === "Enter") { e.preventDefault(); commitEdit(e.target, true); } if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); commitEdit(e.target, false); } });
  $("list").addEventListener("focusout", (e) => { if (/** @type {any} */ (e.target).matches("[data-edit]") && state.editing) commitEdit(e.target, true); });
  $("view-tools").addEventListener("click", async (e) => {
    const ed = /** @type {any} */ (e.target).closest("[data-edit-list]")?.dataset.editList;
    if (ed) return listDialog(ed);
    const ef = /** @type {any} */ (e.target).closest("[data-edit-filter]")?.dataset.editFilter;
    if (ef) return filterDialog(ef);
    const t = /** @type {any} */ (e.target).closest("[data-tool]")?.dataset.tool;
    if (t === "wprev" || t === "wnext" || t === "wnow") {
      state.weekStart = t === "wnow" ? core.weekStart(state.today) : core.addDays(state.weekStart, t === "wprev" ? -7 : 7);
      return renderList();
    }
    if (t === "done") { state.showDone = !state.showDone; renderList(); }
    if (t === "empty") {
      const n = state.tasks.filter((x) => x.deleted_at).length;
      if (await ask({ title: `Empty the bin (${n})?`, text: "These tasks are deleted for good. You can still undo this right after (Ctrl+Z).", ok: "Empty the bin", tone: "danger" })) change("Emptied the bin", (ts) => ts.filter((x) => !x.deleted_at));
    }
  });

  $("view-tools").addEventListener("change", (e) => {
    if (/** @type {any} */ (e.target).dataset.tool !== "sort") return;
    state.sorts[state.view] = /** @type {any} */ (e.target).value; store.set("sorts", state.sorts); renderList();
  });
  let qTimer;
  $("view-tools").addEventListener("input", (e) => {
    if (/** @type {any} */ (e.target).id !== "search") return;
    clearTimeout(qTimer);
    qTimer = setTimeout(() => { state.q = /** @type {any} */ (e.target).value.trim(); state.sel = null; render(); }, 120);
  });
  $("view-tools").addEventListener("keydown", (e) => { if (/** @type {any} */ (e.target).id === "search" && e.key === "Escape") { e.stopPropagation(); state.q = ""; render(); $("list").focus(); } });

  // the week: click to select, tick to finish, drag between days (or back to "not planned")
  const wk = $("week");
  wk.addEventListener("click", (e) => {
    const add = /** @type {any} */ (e.target).closest("[data-add-day]")?.dataset.addDay;
    if (add) { $("quick-input").value = ` ${add}`; $("quick-input").focus(); $("quick-input").setSelectionRange(0, 0); quickPreview(); return; }
    const card = /** @type {any} */ (e.target).closest(".pl-card");
    if (!card || card.hasAttribute("data-round")) return;
    if (/** @type {any} */ (e.target).closest("[data-a=done]")) return toggleDone(card.dataset.key);
    state.sel = card.dataset.key; renderWeek(); renderDetail();
  });
  wk.addEventListener("dragstart", (e) => {
    const card = /** @type {any} */ (e.target).closest(".pl-card");
    if (!card) return;
    e.dataTransfer.setData(ROW, card.dataset.key);
    e.dataTransfer.effectAllowed = "move";
    card.classList.add("is-dragging");
  });
  wk.addEventListener("dragend", () => wk.querySelectorAll(".is-dragging, .is-over").forEach((x) => x.classList.remove("is-dragging", "is-over")));
  const dropZone = (e) => (e.dataTransfer?.types.includes(ROW) ? /** @type {any} */ (e.target).closest("[data-day]") : null);
  wk.addEventListener("dragover", (e) => { const z = dropZone(e); if (!z || z.classList.contains("is-past")) return; e.preventDefault(); wk.querySelectorAll(".is-over").forEach((x) => x !== z && x.classList.remove("is-over")); z.classList.add("is-over"); });
  wk.addEventListener("drop", (e) => { const z = dropZone(e); if (!z) return; e.preventDefault(); z.classList.remove("is-over"); planTask(e.dataTransfer.getData(ROW), z.dataset.day || null); });

  // details panel: text saves when you leave the field, choices at once
  const d = $("detail");
  d.addEventListener("click", (e) => {
    const id = state.sel, a = /** @type {any} */ (e.target).closest("[data-d]")?.dataset.d, pct = /** @type {any} */ (e.target).closest("[data-pct]")?.dataset.pct;
    if (pct != null) return setPct(id, Number(pct));
    const step = /** @type {any} */ (e.target).closest("[data-step]")?.dataset.step;
    if (step && /** @type {any} */ (e.target).closest("[data-step-del]")) return stepAct(id, "removed a step", (x, now) => core.removeStep(x, step, now));
    if (a === "close") { state.sel = null; render(); $("list").focus(); }
    if (a === "done") toggleDone(id);
    if (a === "day") toggleDay(id);
    if (a === "later") prolong(id, 1);
    if (a === "trash") trashTask(id);
  });
  d.addEventListener("input", (e) => { if (/** @type {any} */ (e.target).dataset.f === "progress") e.target.nextElementSibling.textContent = `${/** @type {any} */ (e.target).value}%`; });
  d.addEventListener("change", (e) => {
    const f = /** @type {any} */ (e.target).dataset.f, id = state.sel, t = byId(id);
    const step = /** @type {any} */ (e.target).closest("[data-step]")?.dataset.step;
    if (step && /** @type {any} */ (e.target).matches("[data-step-toggle]")) return stepAct(id, "ticked a step", (x, now) => core.toggleStep(x, step, now));
    if (step && /** @type {any} */ (e.target).matches("[data-step-text]")) return stepAct(id, "renamed a step", (x, now) => core.renameStep(x, step, /** @type {any} */ (e.target).value, now));
    if (!f || !t) return;
    let v = /** @type {any} */ (e.target).value;
    if (f === "progress") return setPct(id, Number(v));
    if (f === "title") { v = v.replace(/\s+/g, " ").trim(); if (!v) { /** @type {any} */ (e.target).value = t.title; return; } }
    if (f === "repeat") v = v ? { every: v, n: 1 } : null;
    if (f === "due") v = v || null;
    if (f === "priority") v = Number(v);
    if (f === "estimate_min" || f === "actual_min") v = v === "" ? null : Math.max(0, Math.min(10080, Number(v)));
    if (JSON.stringify(v) === JSON.stringify(t[f])) return;
    update(id, `${t.title}: ${f.replace("_min", "")}`, (x) => ({ ...x, [f]: v, ...(f === "repeat" && v && !x.due ? { due: state.today } : {}), ...(f === "list" ? { order: Date.now() } : {}), updated: new Date().toISOString() }));
  });
  d.addEventListener("keydown", (e) => {
    if (/** @type {any} */ (e.target).dataset.f === "title" && e.key === "Enter") { e.preventDefault(); e.target.blur(); }
    if (/** @type {any} */ (e.target).matches("[data-step-text]") && e.key === "Enter") { e.preventDefault(); e.target.blur(); }
    if (/** @type {any} */ (e.target).matches("[data-step-new]") && e.key === "Enter") {
      e.preventDefault();
      const v = /** @type {any} */ (e.target).value.trim();
      if (!v) return;
      stepAct(state.sel, "added a step", (x, now) => core.addStep(x, v, now));
      $("detail").querySelector("[data-step-new]")?.focus();
    }
  });

  // menu
  $("menu-btn").addEventListener("click", () => { const m = $("more-menu"); m.hidden = !m.hidden; $("menu-btn").setAttribute("aria-expanded", String(!m.hidden)); if (!m.hidden) m.querySelector("button").focus(); });
  $("more-menu").addEventListener("click", (e) => { const b = /** @type {any} */ (e.target).closest("[data-act]"); if (b) menuAction(b.dataset.act); });
  document.addEventListener("pointerdown", (e) => { if (!/** @type {any} */ (e.target).closest("#more-menu, #menu-btn")) { $("more-menu").hidden = true; $("menu-btn").setAttribute("aria-expanded", "false"); } });
  $("import-file").addEventListener("change", (e) => { if (/** @type {any} */ (e.target).files[0]) importFile(/** @type {any} */ (e.target).files[0]); /** @type {any} */ (e.target).value = ""; });
  $("profile-btn").addEventListener("click", () => profileDialog());

  // keyboard: everything without the mouse (not while typing, not with a dialog open)

  // a new day: My Day moves on by itself
  setInterval(() => {
    const d = core.isoDay();
    if (d !== state.today) { state.today = d; render(); }
    else if (state.view === "day" && !state.editing && document.visibilityState === "visible" && !document.activeElement?.closest?.("#detail, #list")) renderList(); // times follow the clock
  }, 60000);
  // closing the tab within the save delay still saves (keepalive outlives the page)
  addEventListener("pagehide", () => {
    if (!pending) return;
    clearTimeout(saveTimer);
    fetch("/api/tasks", { method: "POST", keepalive: true, headers: { "content-type": "application/json", "x-planner-app": "1" }, body: JSON.stringify({ profile: state.profile, base: state.saved, lists: state.lists, filters: state.filters, tasks: state.tasks, label: saveLabel }) });
  });
}

// ---------- settings: linked calendar, feed ----------
const settings = { calendar: { linked: false, list: "quick", autoImport: false }, feed: null };
async function loadSettings() {
  try { Object.assign(settings, await api(`/api/settings?profile=${encodeURIComponent(state.profile)}`)); } catch {}
}
const saveSettings = async (patch) => { Object.assign(settings, await api("/api/settings", { profile: state.profile, ...patch })); await loadSettings(); };

async function calendarDialog() {
  const c = settings.calendar;
  const opt = (v, txt, sel) => html`<option value="${v}" ?selected=${v === sel}>${txt}</option>`;
  const feedAbs = settings.feed ? html`${location.origin}${settings.feed}` : "";
  const done = ask({
    title: "Calendar (Proton Calendar or any .ics link)", ok: "Save", cancel: "Close", wide: true,
    html: html`<div class="stack pl-listedit">
      <h3 class="small">1 · Proton → Planner (read, show, turn into tasks)</h3>
      <p class="small">Proton Calendar has no API and no CalDAV, so apps cannot log in to it. Proton can share a calendar as a private, read-only link; Planner reads that link. In Proton Calendar on the web:
        <strong>Settings → Calendars → (your calendar) → Share → Share with anyone → Create link → Full view → Copy link</strong>.</p>
      <label class="field"><span class="field__label">Calendar link ${c.linked ? `(linked: ${(c.host)})` : ""}</span><input class="input" name="url" type="password" autocomplete="off" spellcheck="false" placeholder="${c.linked ? "Leave empty to keep the linked calendar" : "https://calendar.proton.me/api/calendar/v1/url/…"}"></label>
      <div class="pl-detail__row">
        <label class="field"><span class="field__label">New tasks from events go to</span><select class="select" name="list">${core.listTree().map(({ list: l, depth }) => opt(l.id, "  ".repeat(depth) + l.name, c.list))}</select></label>
        <label class="check pl-check-row"><input type="checkbox" name="auto" ?checked=${c.autoImport}> Turn every event of the next 14 days into a task by itself</label>
      </div>
      <p class="small muted">Events show in My Day and the Week (with + to make a task). Tasks made from events follow later changes of time and title. The link is a secret: it is stored encrypted on this server. Proton updates what it shares within minutes; Planner re-reads it every 10 minutes and on “Refresh”.</p>
      ${c.linked ? html`<div class="row"><button type="button" class="btn btn--ghost btn--sm" data-refresh>Refresh now</button><span class="spacer"></span><button type="button" class="btn btn--ghost btn--sm pl-act--danger" data-unlink>Unlink calendar</button></div>` : ""}
      <h3 class="small">2 · Planner → Proton (your tasks in your calendar)</h3>
      <p class="small">Proton can subscribe to a calendar link: <strong>Proton Calendar → + Add calendar → Add calendar from URL</strong>. It shows your open tasks with a due date as all-day events and refreshes them every few hours (Proton's schedule). Proton must be able to reach the link, so this works once Planner runs on a public address (see README → Publishing). Until then: download the .ics and import it in Proton (Settings → Import).</p>
      ${feedAbs ? html`<label class="field"><span class="field__label">Your secret subscribe link</span><input class="input" readonly value="${feedAbs}" data-feed></label>` : ""}
      <div class="row"><button type="button" class="btn btn--ghost btn--sm" data-feed-new>${feedAbs ? "Make a new link (the old one stops)" : "Make a subscribe link"}</button>
        ${feedAbs ? html`<button type="button" class="btn btn--ghost btn--sm" data-copy>Copy</button><button type="button" class="btn btn--ghost btn--sm pl-act--danger" data-feed-off>Turn off</button>` : ""}
        <span class="spacer"></span><button type="button" class="btn btn--ghost btn--sm" data-ics>Download .ics</button></div>
    </div>`,
  });
  const d = document.querySelector("dialog.ask");
  let after = null;
  const ac = new AbortController();
  done.finally(() => ac.abort());
  d.addEventListener("click", (e) => {
    if (/** @type {any} */ (e.target).closest("[data-refresh]")) { after = () => loadEvents({ force: true, say: true }); dismiss(d); }
    if (/** @type {any} */ (e.target).closest("[data-unlink]")) { after = async () => { await saveSettings({ calendarUrl: "" }); state.events = []; render(); toast("Calendar unlinked.", { tone: "info" }); }; dismiss(d); }
    if (/** @type {any} */ (e.target).closest("[data-feed-new]")) { after = async () => { await saveSettings({ feed: "new" }); calendarDialog(); }; dismiss(d); }
    if (/** @type {any} */ (e.target).closest("[data-feed-off]")) { after = async () => { await saveSettings({ feed: "off" }); toast("Subscribe link turned off.", { tone: "info" }); }; dismiss(d); }
    if (/** @type {any} */ (e.target).closest("[data-copy]")) navigator.clipboard?.writeText(/** @type {any} */ (d).querySelector("[data-feed]").value).then(() => toast("Link copied.", { tone: "good", timeout: 1500 }));
    if (/** @type {any} */ (e.target).closest("[data-ics]")) menuAction("ics");
  }, { signal: ac.signal });
  const ok = await done;
  try {
    if (after) return await after();
    if (!ok) return;
    const url = /** @type {any} */ (d).querySelector("[name=url]").value.trim();
    const patch = { calendarList: /** @type {any} */ (d).querySelector("[name=list]").value, autoImport: /** @type {any} */ (d).querySelector("[name=auto]").checked };
    if (url) { patch.calendarUrl = url; toast("Reading the calendar…", { timeout: 2000 }); }
    await saveSettings(patch);
    await loadEvents({ say: !!url });
  } catch (e) { toast(e.message, { tone: "bad", timeout: 8000 }); }
}

// ---------- calendar events in My Day and the Week ----------
state.events = [];
async function loadEvents({ force = false, say = false } = {}) {
  if (!settings.calendar.linked) { state.events = []; return; }
  try {
    const r = await api(`/api/calendar/events?profile=${encodeURIComponent(state.profile)}${force ? "&force=1" : ""}`);
    state.events = r.events || [];
    // tasks made from events follow changes of title and date; with auto-import, new events become tasks
    const [synced, n] = core.syncFromEvents(state.tasks, state.events);
    const have = new Set(state.tasks.filter((t) => t.ext).map((t) => t.ext.uid));
    const fresh = settings.calendar.autoImport ? state.events.filter((e) => !have.has(e.uid) && e.start >= state.today && e.start <= core.addDays(state.today, 14)) : [];
    if (n || fresh.length) {
      const list = core.listById(settings.calendar.list) ? settings.calendar.list : "quick";
      change(`Calendar: ${n} updated, ${fresh.length} added`, () => [...synced, ...fresh.map((e) => core.taskFromEvent(e, list))]);
    } else render();
    if (say) toast(`Calendar read: ${state.events.filter((e) => e.start >= state.today).length} upcoming events${n || fresh.length ? ` · ${n} tasks updated, ${fresh.length} added` : ""}.`, { tone: "good" });
  } catch (e) { if (say || force) toast(`Calendar: ${e.message}`, { tone: "bad", timeout: 7000 }); }
}
const eventsOn = (day) => state.events.filter((e) => e.start <= day && e.end >= day);
const importedUids = () => new Set(state.tasks.filter((t) => t.ext && !t.deleted_at).map((t) => t.ext.uid));
function eventHtml(e, have) {
  const when = e.time ? `${e.time}${e.endTime ? `–${e.endTime}` : ""}` : "All day";
  const done = have.has(e.uid);
  return html`<li class="pl-ev" title="${[e.title, when, e.location, e.notes].filter(Boolean).join("\n")}">
    <span class="pl-ev__time">${when}</span><span class="pl-ev__title">${e.title}</span>
    ${done ? html`<span class="pl-ev__done" title="Already a task">✓</span>` : html`<button class="pl-act" type="button" data-ev-import="${e.uid}" title="Make it a task">+</button>`}</li>`;
}
function importEvent(uid) {
  const e = state.events.find((x) => x.uid === uid);
  if (!e || importedUids().has(uid)) return;
  const list = core.listById(settings.calendar.list) ? settings.calendar.list : "quick";
  const t = core.taskFromEvent(e, list);
  change(`From calendar: ${e.title}`, (ts) => [...ts, t]);
  toast(`“${e.title}” is now a task in ${core.listPath(list)}.`, { tone: "good", timeout: 2500 });
}
function renderDayEvents() {
  const box = $("dayevents"), ev = state.view === "day" && !state.q ? eventsOn(state.today) : [];
  box.hidden = !ev.length;
  if (ev.length) { const have = importedUids(); fresh(ev.map((e) => eventHtml(e, have)), box); }
}

function bindExtras() {
  for (const host of [$("dayevents"), $("week")]) host.addEventListener("click", (e) => { const u = /** @type {any} */ (e.target).closest("[data-ev-import]")?.dataset.evImport; if (u) { e.stopPropagation(); importEvent(u); } });
  // re-read the calendar every 10 minutes while the page is open and visible
  setInterval(() => { if (document.visibilityState === "visible") loadEvents(); }, 10 * 60e3);
}

// ---------- start ----------
bind();
bindExtras();
const bootLoad = startLoad({ label: "Planner" }); bootLoad.step("Reading your tasks and lists", 0, 1, "Server: reading your saved planner");
try {
  await load(new URLSearchParams(location.search).get("profile") || undefined);   // ?profile=<id> opens that person without changing who is active
  bootLoad.done();
  renderProfile();
  render();
  $("list").focus();
  await loadSettings();
  await loadEvents();
} catch (e) {
  bootLoad.fail(e);
  toast(`Could not load: ${e.message}`, { tone: "bad" });
}
