// Planner page menu and input (split from app.mjs).
import * as core from "./core.mjs";
import { initTheme } from "/shared/js/ui.mjs";
import { html, sty } from "/shared/js/view.mjs";
import { initTooltips } from "/shared/js/tooltip.mjs";
import { toast, initFeedback } from "/shared/js/feedback.mjs";
import { ask } from "/shared/js/dialog.mjs";
import { initReorder } from "/shared/js/drag.mjs";
import { $, ROW, api, pending, saveLabel, saveTimer, saving, state, store } from "./app-state.mjs";
import { byId, change, history, moveTo, planTask, prolong, purgeTask, reorder, restoreTask, setPct, stepAct, toggleDay, toggleDone, trashTask, update } from "./app-changes.mjs";
import { render, renderDetail, renderList, renderNav, renderWeek, select, setView } from "./app-draw.mjs";
import { filterDialog, listDialog, profileDialog, quickAdd, quickPreview } from "./app-lists.mjs";
import { calendarDialog } from "./app-calendar.mjs";

// ---------- menu: calendar, export, import, history, keys ----------
export function download(name, text, type) {
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const KEYS = [["N or /", "Add a task"], ["0 – 9", "My Day, then each list"], ["W", "The week: drag tasks onto days"], ["↑ ↓ or J K", "Select a task"], ["Enter", "Open its details"], ["F2", "Rename in the list"], ["X or Space", "Done / not done"], ["T", "Add to or remove from My Day"], ["P · Shift+P", "Later: tomorrow · next week"], ["[ ]", "Progress −10% · +10%"], ["R", "Repeat: none, day, weekday, week, month"], ["!", "Priority: none, low, medium, high"], ["F", "Search all lists"], ["Alt+↑ ↓", "Move up or down"], ["Delete", "Move to the bin (in the bin: delete for good)"], ["U", "Restore from the bin"], ["Ctrl+Z · Ctrl+Y", "Undo · redo"], ["Esc", "Close the details"], ["?", "This list"]];
const QUICK = [["#vault", "list, by the start of its name (#mil, #pv, #eng, #bc, #mono, #shop…)"], ["!1 · !2 · !3", "priority high · medium · low"], ["today · tomorrow · fri · 2026-12-24", "due date (today also puts it on My Day)"], ["every day · weekdays · weekly · monthly · every 2 weeks", "repeat"], ["~30m · ~1h30m", "estimate"]];
const showKeys = () => ask({ title: "Keyboard and quick add", ok: "Close", cancel: "", wide: true, html: html`<dl class="pl-keys">${KEYS.map(([k, v]) => html`<dt><kbd class="kbd">${k}</kbd></dt><dd>${v}</dd>`)}</dl>
  <h3 class="small" ${sty("margin-top:1rem")}>Quick add understands</h3><dl class="pl-keys">${QUICK.map(([k, v]) => html`<dt><code>${k}</code></dt><dd>${v}</dd>`)}</dl>` });
export async function menuAction(act) {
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

export function bind() {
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
