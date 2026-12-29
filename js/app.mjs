// Planner page: starts the page. State and server calls: app-state.mjs; changes and undo: app-changes.mjs; drawing: app-draw.mjs;
// quick add, lists, filters and profiles: app-lists.mjs; menu and input: app-input.mjs; calendar: app-calendar.mjs. Rules live in core.mjs.
// Every change goes through change(label, fn): one undo step, an instant redraw, then a quiet save.

import { startLoad } from "/shared/js/loader.mjs";
import { showPageError } from "/shared/js/data-states.mjs";
import { toast } from "/shared/js/feedback.mjs";
import { $, load, state } from "./app-state.mjs";
import { render, renderProfile } from "./app-draw.mjs";
import { bind } from "./app-input.mjs";
import { bindKeys } from "./app-keys.mjs";
import { bindExtras, loadEvents, loadSettings } from "./app-calendar.mjs";
import { t as tl } from "./i18n.mjs";
import { drawTemplates } from "./app-templates.mjs";
import { wheelNumbers } from "/shared/js/number-field.mjs";

wheelNumbers();   // the mouse wheel changes a number field the pointer is over

// ---------- start ----------
state.events = [];
bind();
bindExtras();
bindKeys();
const bootLoad = startLoad({ label: "Planner" }); bootLoad.step(tl("loadingStep"), 0, 1, tl("loadingServer"));
try {
  await load(new URLSearchParams(location.search).get("profile") || undefined);   // ?profile=<id> opens that person without changing who is active
  bootLoad.done();
  renderProfile();
  render();
  drawTemplates();
  $("list").focus();
  await loadSettings();
  await loadEvents();
} catch (e) {
  bootLoad.fail(e);
  toast(tl("couldNotLoadT", { error: e.message }), { tone: "bad" });
  showPageError(e, { message: tl("couldNotLoadYourPlanner") });
}
