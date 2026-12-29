// Planner page drawing, selection and views (split from app.mjs).
import * as core from "./core.mjs";
import { choiceFilter } from "/shared/js/choice-filter.mjs";
import { segmented } from "/shared/js/segmented.mjs";
import { html, nothing, fresh, draw, repeat, sty } from "/shared/js/view.mjs";
import { $, icon, state, store } from "./app-state.mjs";
import { PRI, VIEWS, byId, fmtDay, hm, keyOf, minText, rowHtml, sortOf, viewOf, visible, allVisible, DONE_PAGE } from "./app-changes.mjs";
import { eventHtml, eventsOn, importedUids, renderDayEvents } from "./app-calendar.mjs";
import { t as tl, locale } from "./i18n.mjs";
import { filterText, priName, priorityText, repeatName, sortName } from "./labels.mjs";

export let sched = null; // My Day time plan, made fresh on each draw
// ---------- drawing ----------
export function renderNav() {
  const c = core.counts(state.tasks, state.today);
  const item = (v, depth = 0) => {
    const list = core.listById(v.id);
    const kids = list ? core.childrenOf(list.id).length : 0;
    const shut = state.collapsed.has(v.id);
    const mark = list ? html`<span class="pl-nav__dot list-hue" ${sty(`${core.colorStyle(list.id)}`)}></span>` : icon(v.icon, "pl-nav__icon");
    const n = v.id === "done" ? "" : c[v.id] || "";
    const late = v.id === "day" && c.overdue ? html`<span class="pl-nav__late" title="${tl("lateNT", { n: c.overdue })}">!</span>` : "";
    const key = keyOf(v.id);
    const twisty = kids ? html`<span class="pl-nav__twisty" data-twisty="${v.id}" role="button" tabindex="-1" aria-label="${tl(shut ? "openT" : "closeNameT", { name: v.name })}" aria-expanded="${!shut}">${shut ? "▸" : "▾"}</span>` : "";
    return html`<div class="pl-nav__row" ${sty(`--depth:${depth}`)} data-list=${(list) ? v.id : nothing}>
      <button class="pl-nav__item${v.id === "day" ? " pl-nav__item--day" : ""}" type="button" data-view="${v.id}"  aria-current=${(state.view === v.id && !state.q) ? "page" : nothing} title="${list ? core.listPath(v.id) : v.name}${key ? ` (${key})` : ""}${list ? " · " + tl("rightClickToEditT") : ""}">${mark}<span>${v.name} ${late}</span><span class="pl-nav__count">${n}</span><span class="pl-nav__key">${key}</span></button>
      ${twisty}${list ? html`<button class="pl-nav__edit" type="button" data-edit-list="${v.id}" aria-label="${tl("editNameT", { name: v.name })}" title="${tl("editNameColourPriorityPlace")}">${icon("pen")}</button>` : ""}${v.filter ? html`<button class="pl-nav__edit" type="button" data-edit-filter="${v.filter.id}" aria-label="${tl("editNameT", { name: v.name })}" title="${tl("editThisFilter")}">${icon("pen")}</button>` : ""}</div>`;
  };
  const tree = [];
  const walk = (parent, depth) => { for (const l of core.childrenOf(parent)) { tree.push(item(l, depth)); if (!state.collapsed.has(l.id)) walk(l.id, depth + 1); } };
  walk(null, 0);
  fresh([item(viewOf("day")), item(viewOf("week")), html`<div class="pl-nav__sep"></div>`, tree, html`<button class="pl-nav__add" type="button" data-new-list title="${tl("addAListOrSection")}">${tl("newList")}</button>`, html`<div class="pl-nav__sep"></div><p class="pl-nav__label small muted">${tl("filters")}</p>`, core.FILTERS.map((f) => item(viewOf(`f:${f.id}`))), html`<button class="pl-nav__add" type="button" data-new-filter title="${tl("aSavedViewAcrossLists")}">${tl("newFilter")}</button>`, html`<div class="pl-nav__sep"></div><a class="pl-nav__item" href="tobuy.html?profile=${encodeURIComponent(state.profile || "")}">${icon("bag", "pl-nav__icon")}<span>${tl("toBuy")}</span><span class="pl-nav__count"></span><span class="pl-nav__key"></span></a>`, item(viewOf("done")), item(viewOf("trash"))], $("nav"));
}

function renderHead(rows) {
  const v = viewOf(state.view), list = state.q ? null : core.listById(state.view);
  $("view-title").textContent = state.q ? tl("searchHeadT", { q: state.q }) : v.name;
  if (list) $("view-title").title = core.listPath(list.id);
  const filter = state.q ? null : v.filter, week = state.view === "week" && !state.q;
  const wEnd = core.addDays(state.weekStart, 6);
  const sub = state.q ? tl("foundT", { n: rows.length }) : filter ? `${filterText(filter)} · ${tl("openNT", { n: rows.length })}`
    : week ? `${fmtDay(state.weekStart, { day: "numeric", month: "short" })} – ${fmtDay(wEnd, { day: "numeric", month: "short", year: "numeric" })} · ${tl("dragOntoDay")}`
    : state.view === "day" ? fmtDay(state.today, { weekday: "long", day: "numeric", month: "long" })
    : state.view === "trash" ? tl("keptThirty") : state.view === "done" ? tl("finishedNewest")
    : `${tl("openNT", { n: rows.filter((t) => !t.done_at).length })}${list && core.childrenOf(list.id).length ? ` · ${tl("withListsT", { names: core.childrenOf(list.id).map((x) => x.name).join(", ") })}` : ""}${list && core.listRepeat(list.id) ? ` · ${tl("newRepeatT", { text: repeatName(core.listRepeat(list.id)).toLowerCase() })}` : ""}${list?.priority ? ` · ${priorityText(list.priority).toLowerCase()}` : ""}`;
  $("view-sub").textContent = sub;
  const ids = list ? new Set(core.descendants(list.id)) : null;
  const doneCount = list ? state.tasks.filter((t) => ids.has(t.list) && t.done_at && !t.deleted_at).length : 0;
  const search = html`<label class="search-box pl-search"><input class="input" type="search" id="search" placeholder="${tl("searchAllListsF")}" value="${state.q}" aria-label="${tl("searchAllLists")}"></label>`;
  const sort = !["trash", "done", "week"].includes(state.view) ? choiceFilter({ label: tl("sort"), inline: true, multi: false, chosen: [sortOf()], options: Object.keys(core.SORTS).map((k) => ({ value: k, label: sortName(k) })),
    onChange: ([k]) => { if (!k) return; state.sorts[state.view] = k; store.set("sorts", state.sorts); renderList(); } }) : "";
  const keepFocus = document.activeElement?.id === "search";
  fresh([search, sort, (list && doneCount ? html`<button class="chip${state.showDone ? " is-on" : ""}" type="button" data-tool="done" aria-pressed="${state.showDone}">${tl("showDoneNT", { n: doneCount })}</button>` : ""), (list ? html`<button class="btn btn--ghost btn--sm" type="button" data-edit-list="${list.id}">${icon("pen", "ico")}${tl("editList")}</button>` : ""), (filter ? html`<button class="btn btn--ghost btn--sm" type="button" data-edit-filter="${filter.id}">${icon("pen", "ico")}${tl("editFilter")}</button>` : ""), (week ? html`<div class="pl-weeknav"><button class="btn btn--ghost btn--sm" type="button" data-tool="wprev" aria-label="${tl("previousWeek")}">‹</button><button class="btn btn--ghost btn--sm" type="button" data-tool="wnow" ?disabled=${state.weekStart === core.weekStart(state.today)}>${tl("thisWeek")}</button><button class="btn btn--ghost btn--sm" type="button" data-tool="wnext" aria-label="${tl("nextWeek")}">›</button></div>` : ""), (state.view === "trash" && rows.length ? html`<button class="btn btn--ghost btn--sm" type="button" data-tool="empty">${tl("emptyTheBin")}</button>` : "")], $("view-tools"));
  if (keepFocus) { const s = $("search"); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
  const dp = $("dayprog");
  dp.hidden = state.view !== "day" || !!state.q;
  if (!dp.hidden) {
    const p = core.dayProgress(state.tasks, state.today);
    $("dayprog-fill").style.width = `${p.pct}%`;
    const s = sched, drift = s?.measured && s.drift ? ` · ${tl(s.drift > 0 ? "overPlanT" : "underPlanT", { time: minText(Math.abs(s.drift)) })}` : "";
    $("dayprog-text").textContent = p.total ? `${tl("dayDoneT", { done: p.done, total: p.total, pct: p.pct })}${s?.finish ? ` · ${tl("leftAroundT", { left: minText(s.planned), time: hm(s.finish) })}` : ""}${drift}` : tl("nothingPlanned");
  }
}

export function renderList() {
  const rows = visible();
  sched = core.daySchedule(state.tasks, state.today);
  renderHead(rows);
  const week = state.view === "week" && !state.q;
  $("list").hidden = week;
  $("week").hidden = !week;
  renderDayEvents();
  if (week) { $("empty").hidden = true; $("suggest").hidden = true; renderWeek(); return; }
  if (state.sel && !rows.some((t) => t.id === state.sel)) state.sel = null;
  const hidden = allVisible().length - rows.length;
  fresh([rows.map((t) => rowHtml(t)), hidden > 0 ? html`<li><button class="btn btn--ghost btn--sm" type="button" data-more>${tl("showMoreT", { n: Math.min(hidden, DONE_PAGE) })}</button></li>` : ""], $("list"));
  const empty = $("empty");
  empty.hidden = rows.length > 0;
  if (!rows.length) {
    const msg = { day: [tl("emptyDay"), tl("emptyDayHint")], trash: [tl("emptyBinMsg"), tl("emptyBinHint")], done: [tl("emptyDone"), tl("emptyDoneHint")] }[state.view]
      || [tl("emptyList"), tl("emptyListHintT", { example: tl(state.view === "shopping" ? "exCoffee" : "exPlan") })];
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
    <button class="pl-check" data-a="done" type="button" aria-label="${done ? tl("done") : tl("markDoneT")}" ?disabled=${t._round}>${icon("check")}</button>
    <span class="pl-card__title">${t.title}</span>${chips.length ? html`<span class="pl-meta">${chips}</span>` : ""}</li>`;
}
export function renderWeek() {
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
      ${past ? "" : html`<button class="pl-day__add" type="button" data-add-day="${d.day}" title="${tl("addATaskOnThis")}">+</button>`}</section>`;
  })}</div>
  <section class="pl-free" data-day="" aria-label="${tl("notPlannedYet")}"><h3 class="small">${tl("notPlannedYet")} <span class="muted">· ${free.length} ${tl("withoutADateDragOnto")}</span></h3>
    <ul class="pl-free__list">${free.slice(0, 60).map(cardHtml)}</ul>${free.length > 60 ? html`<p class="small muted">${tl("showingNOfTotal", { shown: 60, total: free.length })}</p>` : ""}</section>`, $("week"));
}

export function renderDetail() {
  const d = $("detail"), t = byId(state.sel);
  if (!t || t.deleted_at) { d.hidden = true; draw(nothing, d); return; }
  const l = core.listById(t.list), onDay = core.isOnDay(t, state.today);
  d.hidden = false;
  d.style.cssText = core.colorStyle(t.list);
  d.classList.add("list-hue");
  const steps = t.steps || [];
  const opt = (v, txt, cur) => html`<option value="${v}" .selected=${v === cur}>${txt}</option>`;
  const repeatOpts = [["", tl("doesNotRepeat")], ["day", tl("everyDay")], ["weekdays", tl("everyWeekday")], ["week", tl("everyWeek")], ["month", tl("everyMonth")]];
  // keyed by task: the same task is updated in place (focus and the caret stay), another task gets new fields
  const body = () => html`
    <div class="pl-detail__head"><span class="pl-chip pl-chip--list">${l?.name || "?"}</span>
      <button class="icon-btn" type="button" data-d="close" aria-label="${tl("closeTheDetailsEsc")}">${icon("x", "ico")}</button></div>
    <textarea class="pl-detail__title" data-f="title" rows="2" maxlength="300" aria-label="${tl("taskName")}" .value=${t.title ?? ""}></textarea>
    <div class="pl-detail__acts">
      <button class="btn ${t.done_at ? "btn--ghost" : "btn--primary"} btn--sm" type="button" data-d="done">${icon("check", "ico")}${t.done_at ? tl("notDone") : t.repeat ? tl("doneThisTime") : tl("done")}</button>
      ${t.done_at ? "" : html`<button class="btn btn--ghost btn--sm" type="button" data-d="day" aria-pressed="${onDay}">${icon("sun", "ico")}${onDay ? tl("onMyDay") : tl("addToMyDay")}</button>
      <button class="btn btn--ghost btn--sm" type="button" data-d="later">${icon("later", "ico")}${tl("tomorrow")}</button>`}
    </div>
    <div class="field"><span class="field__label">${tl("progress")}${steps.length ? ` · ${tl("fromChecklist")}` : ""}</span>
      <div class="pl-pct"><input type="range" min="0" max="100" step="5" .value=${String(t.progress)} data-f="progress" aria-label="${tl("progressInPercent")}" ?disabled=${steps.length}><output>${t.progress}%</output></div>
      ${steps.length ? "" : html`<div class="pl-pct__steps">${[0, 25, 50, 75, 100].map((p) => html`<button class="btn btn--ghost btn--sm" type="button" data-pct="${p}">${p}%</button>`)}</div>`}</div>
    <div class="field"><span class="field__label">${tl("checklist")}${steps.length ? ` · ${core.stepText(t)}` : ""}</span>
      <ul class="pl-steps">${repeat(steps, (s) => s.id, (s) => html`<li class="pl-step${s.done ? " is-done" : ""}" data-step="${s.id}">
        <input type="checkbox" data-step-toggle .checked=${s.done} aria-label="${tl("doneT", { title: s.text })}">
        <textarea class="pl-step__text" data-step-text rows="1" maxlength="200" aria-label="${tl("step")}" .value=${s.text ?? ""}></textarea>
        <button class="pl-act pl-act--danger" type="button" data-step-del title="${tl("removeThisStep")}">${icon("x")}</button></li>`)}</ul>
      <input class="input" data-step-new maxlength="200" placeholder="${tl("addAStepPressEnter")}" aria-label="${tl("addAChecklistStep")}"></div>
    <div class="ui-cols ui-cols--tight ui-cols--pairs">
      <label class="field"><span class="field__label">${tl("list")}</span><select class="select" data-f="list">${core.listTree().map(({ list: x, depth }) => opt(x.id, "  ".repeat(depth) + x.name, t.list))}</select></label>
      ${segmented({ label: tl("priority"), value: t.priority || 0, options: core.PRIORITY.map((_, i) => ({ value: i, title: priName(i), text: priName(i) })), onChange: (v) => $("detail").dispatchEvent(new CustomEvent("pl:set", { detail: { f: "priority", v } })) })}
    </div>
    <div class="ui-cols ui-cols--tight ui-cols--pairs">
      <label class="field"><span class="field__label">${tl("due")}</span><input class="input" type="date" data-f="due" .value=${t.due || ""}></label>
    </div>
    <div class="ui-cols ui-cols--tight ui-cols--pairs">
      <label class="field"><span class="field__label">${tl("repeat")}</span><select class="select" data-f="repeat">${repeatOpts.map(([v, x]) => opt(v, x, t.repeat?.every || ""))}</select></label>
      <label class="field"><span class="field__label">${tl("estimateMin")}</span><input class="input" type="number" min="0" max="10080" step="5" data-f="estimate_min" .value=${String(t.estimate_min ?? "")} placeholder="—"></label>
      ${t.done_at ? html`<label class="field"><span class="field__label">${tl("tookMin")}</span><input class="input" type="number" min="0" max="10080" step="5" data-f="actual_min" .value=${String(t.actual_min ?? "")} placeholder="—" title="${tl("measuredFromTheTaskFinished")}"></label>` : ""}
    </div>
    <label class="field"><span class="field__label">${tl("notes")}</span><textarea class="input" data-f="notes" maxlength="5000" placeholder="${tl("detailsLinksSteps")}" .value=${t.notes ?? ""}></textarea></label>
    ${t.log?.length ? html`<div class="field"><span class="field__label">${tl("done")} ${t.log.length}${tl("newestFirst")}</span><ul class="pl-detail__log small">${t.log.slice(-12).reverse().map((x) => html`<li>${fmtDay(x.done, { weekday: "short", day: "numeric", month: "short" })}</li>`)}</ul></div>` : ""}
    <p class="small muted">${tl("added")} ${new Date(t.created).toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short" })} ${tl("changed")} ${new Date(t.updated).toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short" })}</p>
    <button class="btn btn--ghost btn--sm pl-act--danger" type="button" data-d="trash">${icon("trash", "ico")}${tl("moveToTheBin")}</button>`;
  draw(repeat([t], (x) => x.id, body), d);
}

export function renderProfile() {
  const p = state.profiles.find((x) => x.id === state.profile);
  $("profile-name").textContent = p?.name || tl("profileL");
  $("profile-sub").textContent = `${state.profiles.length > 1 ? `${tl("people", { n: state.profiles.length })} · ` : ""}${tl("switchOrEdit")}`;
  fresh(avatarHtml(p), $("profile-avatar"));
}
export const avatarHtml = (p) => (p?.avatar ? html`<img class="avatar__img" src="api/avatar/${p.id}/${p.avatar}" alt="">` : html`<span class="avatar__letter">${(p?.name || "?")[0].toUpperCase()}</span>`);

export function render() { renderNav(); renderList(); renderDetail(); }

// ---------- selection and views ----------
export function select(id, { focus = false } = {}) {
  state.sel = id;
  state.editing = null;
  $("list").querySelectorAll(".pl-task").forEach((r) => { const on = r.dataset.key === id; r.classList.toggle("is-selected", on); r.setAttribute("aria-current", on); });
  $("list").querySelector(".is-selected")?.scrollIntoView({ block: "nearest" });
  if (state.view === "week") renderWeek();
  renderDetail();
  if (focus) $("detail").querySelector("[data-f=title]")?.focus();
}
export function moveSel(step) {
  const rows = visible();
  if (!rows.length) return;
  const i = rows.findIndex((t) => t.id === state.sel);
  const n = i < 0 ? (step > 0 ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, i + step));
  select(rows[n].id);
}
export function setView(id) {
  if (!VIEWS().some((v) => v.id === id)) return;
  state.view = id;
  state.q = "";
  state.sel = null;
  state.editing = null;
  state.showDone = false;
  state.doneLimit = DONE_PAGE;
  store.set("view", id);
  render();
}
