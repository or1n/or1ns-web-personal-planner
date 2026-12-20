// Planner page quick add, lists, filters and profiles (split from app.mjs).
import * as core from "./core.mjs";
import { html, sty } from "/shared/js/view.mjs";
import { toast } from "/shared/js/feedback.mjs";
import { ask } from "/shared/js/dialog.mjs";
import { trimImage } from "/shared/js/image.mjs";
import { $, api, load, saving, state, store } from "./app-state.mjs";
import { byId, change, changeFilters, changeLists, ctx, dueText, history, minText, update, visible } from "./app-changes.mjs";
import { avatarHtml, render, renderProfile, select, setView } from "./app-draw.mjs";
import { loadEvents, loadSettings } from "./app-calendar.mjs";

// ---------- quick add ----------
export function quickPreview() {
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
export function quickAdd(e) {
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
export const dismiss = (d) => d.querySelector("button[value=cancel]")?.click();
const HUES = [0, 25, 45, 90, 140, 175, 200, 230, 265, 300, 330];
export async function listDialog(id = null, parent = null) {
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
export async function filterDialog(id = null) {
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
export async function profileDialog({ create = false } = {}) {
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
