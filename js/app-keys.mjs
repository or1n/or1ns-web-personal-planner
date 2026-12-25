// Planner keyboard: everything without the mouse (which key means what: keys.mjs).
import { $, state } from "./app-state.mjs";
import { VIEWS, byId, cyclePriority, cycleRepeat, keyOf, prolong, purgeTask, reorder, restoreTask, setPct, toggleDay, toggleDone, trashTask, visible } from "./app-changes.mjs";
import { moveSel, render, renderList, select, setView } from "./app-draw.mjs";
import { showKeys } from "./app-input.mjs";
import { keyAction } from "./keys.mjs";

function closeMenu() {
  $("more-menu").hidden = true;
  $("menu-btn").setAttribute("aria-expanded", "false");
  $("menu-btn").focus();
}
function moveInMenu(step) {
  const items = [...$("more-menu").querySelectorAll("button")], i = items.indexOf(document.activeElement);
  items[(i + step + items.length) % items.length].focus();
}
function shift(id, step) {
  const rows = visible(), i = rows.findIndex((t) => t.id === id), j = i + (step < 0 ? -1 : 2);
  if (i < 0 || j < 0 || j > rows.length) return;
  reorder(id, rows[j]?.id ?? null);
}
const ACTIONS = {
  closeMenu,
  menu: (_id, step) => moveInMenu(step),
  closeDetail: () => { state.sel = null; render(); $("list").focus(); },
  quick: () => $("quick-input").focus(),
  help: () => showKeys(),
  search: () => $("search")?.focus(),
  week: () => setView("week"),
  view: (_id, k) => { const v = VIEWS().find((x) => keyOf(x.id) === k); if (v) setView(v.id); },
  select: (_id, step) => moveSel(step),
  shift,
  open: (id) => select(id, { focus: true }),
  rename: (id) => { state.editing = id; renderList(); },
  restore: (id) => restoreTask(id),
  purge: (id) => purgeTask(id),
  done: (id) => toggleDone(id),
  day: (id) => toggleDay(id),
  later: (id, days) => prolong(id, days),
  progress: (id, by) => setPct(id, (byId(id)?.progress || 0) + by),
  repeat: (id) => cycleRepeat(id),
  priority: (id) => cyclePriority(id),
  trash: (id) => trashTask(id),
};

export function bindKeys() {
  document.addEventListener("keydown", (e) => {
    const el = /** @type {any} */ (e.target), t = state.sel ? byId(state.sel) : null;
    const hit = keyAction(e, {
      dialog: !!document.querySelector("dialog[open]"),
      typing: !!el.closest?.("input, textarea, select, [contenteditable]"),
      onControl: !!el.closest?.("button, a, summary"),
      menu: !$("more-menu").hidden,
      selected: !!t, trashed: !!t?.deleted_at,
    });
    if (!hit) return;
    e.preventDefault();
    ACTIONS[hit[0]](state.sel, hit[1]);
  });
}
