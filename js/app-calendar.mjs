// Planner page calendar settings and events (split from app.mjs).
import * as core from "./core.mjs";
import { html, fresh } from "/shared/js/view.mjs";
import { toast } from "/shared/js/feedback.mjs";
import { ask } from "/shared/js/dialog.mjs";
import { $, api, state } from "./app-state.mjs";
import { change, } from "./app-changes.mjs";
import { render, } from "./app-draw.mjs";
import { dismiss } from "./app-lists.mjs";
import { menuAction } from "./app-input.mjs";
import { feedLink } from "./transfer.mjs";
import { t as tl } from "./i18n.mjs";

// ---------- settings: linked calendar, feed ----------
const settings = { calendar: { linked: false, list: "quick", autoImport: false }, feed: null, dismissed: [] };
export async function loadSettings() {
  try { Object.assign(settings, await api(`api/settings?profile=${encodeURIComponent(state.profile)}`)); } catch {}
}
const saveSettings = async (patch) => { Object.assign(settings, await api("api/settings", { profile: state.profile, ...patch })); await loadSettings(); };

export async function calendarDialog() {
  const c = settings.calendar;
  const opt = (v, txt, sel) => html`<option value="${v}" ?selected=${v === sel}>${txt}</option>`;
  const feedAbs = feedLink(settings.feed, location.href);
  const done = ask({
    title: tl("calendarProtonCalendarOrAny"), ok: tl("save"), cancel: tl("close"), wide: true,
    html: html`<div class="stack pl-listedit">
      <h3 class="small">${tl("n1ProtonPlannerReadShow")}</h3>
      <p class="small">${tl("protonCalendarHasNoApi")}
        <strong>${tl("settingsCalendarsYourCalendarShare")}</strong>.</p>
      <label class="field"><span class="field__label">${tl("calendarLink")} ${c.linked ? `(linked: ${(c.host)})` : ""}</span><input class="input" name="url" type="password" autocomplete="off" spellcheck="false" placeholder="${c.linked ? "Leave empty to keep the linked calendar" : "https://calendar.proton.me/api/calendar/v1/url/…"}"></label>
      <div class="ui-cols ui-cols--tight ui-cols--pairs">
        <label class="field"><span class="field__label">${tl("newTasksFromEventsGo")}</span><select class="select" name="list">${core.listTree().map(({ list: l, depth }) => opt(l.id, "  ".repeat(depth) + l.name, c.list))}</select></label>
        <label class="check pl-check-row"><input type="checkbox" name="auto" ?checked=${c.autoImport}> ${tl("turnEveryEventOfThe")}</label>
      </div>
      <p class="small muted">${tl("eventsShowInMyDay")}</p>
      ${c.linked ? html`<div class="cluster"><button type="button" class="btn btn--ghost btn--sm" data-refresh>${tl("refreshNow")}</button><span class="grow"></span><button type="button" class="btn btn--ghost btn--sm pl-act--danger" data-unlink>${tl("unlinkCalendar")}</button></div>` : ""}
      <h3 class="small">${tl("n2PlannerProtonYourTasks")}</h3>
      <p class="small">${tl("protonCanSubscribeToA")} <strong>${tl("protonCalendarAddCalendarAdd")}</strong>${tl("itShowsYourOpenTasks")}</p>
      ${feedAbs ? html`<label class="field"><span class="field__label">${tl("yourSecretSubscribeLink")}</span><input class="input" readonly value="${feedAbs}" data-feed></label>` : ""}
      <div class="cluster"><button type="button" class="btn btn--ghost btn--sm" data-feed-new>${feedAbs ? "Make a new link (the old one stops)" : "Make a subscribe link"}</button>
        ${feedAbs ? html`<button type="button" class="btn btn--ghost btn--sm" data-copy>${tl("copy")}</button><button type="button" class="btn btn--ghost btn--sm pl-act--danger" data-feed-off>${tl("turnOff")}</button>` : ""}
        <span class="grow"></span><button type="button" class="btn btn--ghost btn--sm" data-ics>${tl("downloadIcs")}</button></div>
    </div>`,
  });
  const d = document.querySelector("dialog.ask");
  let after = null;
  const ac = new AbortController();
  done.finally(() => ac.abort());
  d.addEventListener("click", (e) => {
    if (/** @type {any} */ (e.target).closest("[data-refresh]")) { after = () => loadEvents({ force: true, say: true }); dismiss(d); }
    if (/** @type {any} */ (e.target).closest("[data-unlink]")) { after = async () => { await saveSettings({ calendarUrl: "" }); state.events = []; render(); toast(tl("calendarUnlinked"), { tone: "info" }); }; dismiss(d); }
    if (/** @type {any} */ (e.target).closest("[data-feed-new]")) { after = async () => { await saveSettings({ feed: "new" }); calendarDialog(); }; dismiss(d); }
    if (/** @type {any} */ (e.target).closest("[data-feed-off]")) { after = async () => { await saveSettings({ feed: "off" }); toast(tl("subscribeLinkTurnedOff"), { tone: "info" }); }; dismiss(d); }
    if (/** @type {any} */ (e.target).closest("[data-copy]")) navigator.clipboard?.writeText(/** @type {any} */ (d).querySelector("[data-feed]").value).then(() => toast(tl("linkCopied"), { tone: "good", timeout: 1500 }));
    if (/** @type {any} */ (e.target).closest("[data-ics]")) menuAction("ics");
  }, { signal: ac.signal });
  const ok = await done;
  try {
    if (after) return await after();
    if (!ok) return;
    const url = /** @type {any} */ (d).querySelector("[name=url]").value.trim();
    const patch = { calendarList: /** @type {any} */ (d).querySelector("[name=list]").value, autoImport: /** @type {any} */ (d).querySelector("[name=auto]").checked };
    if (url) { patch.calendarUrl = url; toast(tl("readingTheCalendar"), { timeout: 2000 }); }
    await saveSettings(patch);
    await loadEvents({ say: !!url });
  } catch (e) { toast(e.message, { tone: "bad", timeout: 8000 }); }
}

// ---------- calendar events in My Day and the Week ----------
export async function loadEvents({ force = false, say = false, poll = false } = {}) {
  if (poll) await loadSettings();
  if (!settings.calendar.linked) { state.events = []; return; }
  try {
    const before = JSON.stringify(state.events);
    const r = await api(`api/calendar/events?profile=${encodeURIComponent(state.profile)}${force ? "&force=1" : ""}`);
    state.events = r.events || [];
    // a quiet poll never redraws under someone's hands; the next draw shows the new events
    const busy = poll && !!document.activeElement?.closest?.("#detail, #list, #week, dialog");
    if (busy) return;
    // tasks made from events follow changes of title and date; with auto-import, new events become tasks
    const [synced, n] = core.syncFromEvents(state.tasks, state.events);
    const have = new Set(state.tasks.filter((t) => t.ext).map((t) => t.ext.uid));
    const fresh = settings.calendar.autoImport ? state.events.filter((e) => !have.has(e.uid) && !settings.dismissed?.includes(e.uid) && e.start >= state.today && e.start <= core.addDays(state.today, 14)) : [];
    if (n || fresh.length) {
      const list = core.listById(settings.calendar.list) ? settings.calendar.list : "quick";
      change(`Calendar: ${n} updated, ${fresh.length} added`, () => [...synced, ...fresh.map((e) => core.taskFromEvent(e, list))]);
    } else if (!poll || before !== JSON.stringify(state.events)) render();
    if (say) toast(`Calendar read: ${state.events.filter((e) => e.start >= state.today).length} upcoming events${n || fresh.length ? ` · ${n} tasks updated, ${fresh.length} added` : ""}.`, { tone: "good" });
  } catch (e) { if (say || force) toast(`Calendar: ${e.message}`, { tone: "bad", timeout: 7000 }); }
}
export const eventsOn = (day) => state.events.filter((e) => e.start <= day && e.end >= day);
export const importedUids = () => new Set(state.tasks.filter((t) => t.ext && !t.deleted_at).map((t) => t.ext.uid));
export function eventHtml(e, have) {
  const when = e.time ? `${e.time}${e.endTime ? `–${e.endTime}` : ""}` : "All day";
  const done = have.has(e.uid);
  return html`<li class="pl-ev" title="${[e.title, when, e.location, e.notes].filter(Boolean).join("\n")}">
    <span class="pl-ev__time">${when}</span><span class="pl-ev__title">${e.title}</span>
    ${done ? html`<span class="pl-ev__done" title="${tl("alreadyATask")}">✓</span>` : html`<button class="pl-act" type="button" data-ev-import="${e.uid}" title="${tl("makeItATask")}">+</button>`}</li>`;
}
function importEvent(uid) {
  const e = state.events.find((x) => x.uid === uid);
  if (!e || importedUids().has(uid)) return;
  const list = core.listById(settings.calendar.list) ? settings.calendar.list : "quick";
  const t = core.taskFromEvent(e, list);
  change(`From calendar: ${e.title}`, (ts) => [...ts, t]);
  toast(`“${e.title}” is now a task in ${core.listPath(list)}.`, { tone: "good", timeout: 2500 });
}
export function renderDayEvents() {
  const box = $("dayevents"), ev = state.view === "day" && !state.q ? eventsOn(state.today) : [];
  box.hidden = !ev.length;
  if (ev.length) { const have = importedUids(); fresh(ev.map((e) => eventHtml(e, have)), box); }
}

export function bindExtras() {
  for (const host of [$("dayevents"), $("week")]) host.addEventListener("click", (e) => { const u = /** @type {any} */ (e.target).closest("[data-ev-import]")?.dataset.evImport; if (u) { e.stopPropagation(); importEvent(u); } });
  // re-read the calendar every 10 minutes while the page is open and visible
  setInterval(() => { if (document.visibilityState === "visible") loadEvents({ poll: true }); }, 10 * 60e3);
}
