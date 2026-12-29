// Deadline templates above the list, where the server offers them (a business suite).
import { render } from "/shared/js/view.mjs";
import { templateBar } from "/shared/js/template-bar.mjs";
import { toast } from "/shared/js/feedback.mjs";
import { api, load, state } from "./app-state.mjs";
import { render as redraw } from "./app-draw.mjs";
import { t as tl, locale } from "./i18n.mjs";

export function drawTemplates() {
  const host = /** @type {HTMLElement} */ (document.getElementById("templates"));
  host.hidden = !state.templates?.length;
  if (host.hidden) return;
  const names = { incometax: tl("tplIncomeTax"), insurance: tl("tplInsurance"), reminders: tl("tplReminders") };
  render(templateBar({ templates: state.templates.map((x) => ({ ...x, label: names[x.id] })), labels: { title: tl("tplTitle"), date: tl("tplDate"), add: tl("tplAdd") }, onAdd: add }), host);
}

async function add(template, date) {
  try {
    const r = await api("api/templates", { profile: state.profile, template, date, lang: String(locale()).slice(0, 2) });
    await load(state.profile);
    redraw();
    toast(tl("tplAdded", { n: r.added }), { tone: "good" });
  } catch (e) { toast(e.message, { tone: "bad" }); }
}
addEventListener("suite:prefs", () => queueMicrotask(drawTemplates));
