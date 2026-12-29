// Planner page state, icons and server calls (split from app.mjs).
import * as core from "./core.mjs";
import { html, svg, nothing } from "/shared/js/view.mjs";
import { toast } from "/shared/js/feedback.mjs";
import { VIEWS, history } from "./app-changes.mjs";
import { render } from "./app-draw.mjs";
import { createSaver, bindLeave, fitsKeepalive } from "/shared/js/saver.mjs";
import { t as tl } from "./i18n.mjs";
import { diffSince, snapshot } from "./patch.mjs";


/** @param {string} id @returns {any} */
export const $ = (id) => document.getElementById(id);
export const ROW = "application/x-row-key"; // the shared drag.mjs row type: dragging a task onto a list in the side bar moves it
export const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(`planner.${k}`)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(`planner.${k}`, JSON.stringify(v)); } catch {} } };

export const state = { profiles: [], profile: null, tasks: [], lists: core.DEFAULT_LISTS, view: store.get("view", "day"), sel: null, editing: null, showDone: false, doneLimit: 100, q: "", today: core.isoDay(), collapsed: new Set(store.get("collapsed", [])), sorts: store.get("sorts", {}), filters: core.FILTERS, weekStart: core.weekStart(core.isoDay()) };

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
export const icon = (n, cls = "") => html`<svg class=${cls} viewBox="0 0 24 24" aria-hidden="true">${P[n] || nothing}</svg>`;

// ---------- server ----------
export async function api(path, body, { keepalive = false } = {}) {
  const r = await fetch(path, body === undefined ? {} : { method: "POST", keepalive, headers: { "content-type": "application/json", "x-planner-app": "1" }, body: typeof body === "string" ? body : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Request failed (${r.status})`), { status: r.status, data: j });
  return j;
}
// Saves are quiet and batched (shared/js/saver.mjs). Each carries `base`, the version this page last saw; if another
// tab changed the data in between, the server answers 409 and the page reloads the latest instead of overwriting it.
const writer = Math.random().toString(36).slice(2);
let label = "";
// only the tasks that changed since the last confirmed save travel, so a long history never fills the request
let sent = snapshot([]);
function payload() {
  const now = snapshot(state.tasks);
  return { now, body: JSON.stringify({ profile: state.profile, base: state.saved, writer, lists: state.lists, filters: state.filters, ...diffSince(sent, state.tasks, now), label }) };
}
const saver = createSaver({
  delay: 250,
  retry: { first: 1000, max: 30000 },
  classify: (e) => (e.status === 409 ? "conflict" : "error"),
  send: async () => { const { now, body } = payload(); state.saved = (await api("api/tasks", body, { keepalive: fitsKeepalive(body) })).saved; sent = now; },
  onConflict: async () => {
    await load(state.profile);
    history.reset();
    render();
    toast(tl("yourPlannerWasChangedSomewhere"), { tone: "warn", timeout: 6000 });
  },
  // once per run of failures, not at every try
  onResult: (result, { error, fails }) => { if (result === "error" && fails === 1) toast(`${tl("notSavedRetrying")}: ${error.message}`, { tone: "bad" }); },
});
export function save(what) { label = what; saver.touch(); }
export const flush = () => saver.flush();
export const unsaved = () => saver.unsaved;
/** Closing the tab: a small list is sent with keepalive; a large one cannot be, so the browser asks first. */
export function bindUnload() {
  bindLeave({
    risk: () => saver.unsaved && !fitsKeepalive(payload().body),
    leave: () => {
      if (!saver.waiting) return;
      const { body } = payload();
      if (fitsKeepalive(body)) api("api/tasks", body, { keepalive: true }).catch(() => {});
    },
  });
}
export async function load(id) {
  const s = await api(`api/state${id ? `?profile=${encodeURIComponent(id)}` : ""}`);
  Object.assign(state, { profiles: s.profiles, profile: s.profile, tasks: s.tasks, lists: core.setLists(s.lists), filters: core.setFilters(s.filters), saved: s.saved, templates: s.templates, sel: null, editing: null, q: "" });
  sent = snapshot(state.tasks);
  if (!VIEWS().some((v) => v.id === state.view)) state.view = "day";
}
