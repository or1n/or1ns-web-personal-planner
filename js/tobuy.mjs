// The "To buy" page (tobuy.html): products with shops, prices and links. Rules in tobuy-core.mjs; the server reads pasted links.
import { html, nothing, fresh } from "/shared/js/view.mjs";
import { toast, withBusy } from "/shared/js/feedback.mjs";
import { ask } from "/shared/js/dialog.mjs";
import { initTooltips } from "/shared/js/tooltip.mjs";
import { startLoad } from "/shared/js/loader.mjs";
import { showPageError } from "/shared/js/data-states.mjs";
import { createSaver } from "/shared/js/saver.mjs";
import { parseCents, centsText, formatCents } from "/shared/js/money.mjs";
import { bestOffer, byCategory, cleanProduct, newBuyId, totals } from "./tobuy-core.mjs";
import { hubNames } from "/shared/js/hub-names.mjs";
import { t as tl, locale } from "./i18n.mjs";

const $ = (id) => document.getElementById(id);
const state = { profile: null, name: "", saved: null, products: [], q: "", showBought: false, link: "", hubCats: {} };

async function api(path, body) {
  const r = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json", "x-planner-app": "1" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Request failed (${r.status})`), { status: r.status });
  return j;
}
async function load(id) {
  const s = await api(`api/buy${id ? `?profile=${encodeURIComponent(id)}` : ""}`);
  Object.assign(state, { profile: s.profile, name: s.name, saved: s.saved, products: s.products });
  hubNames(() => state.profile).then((n) => { state.hubCats = n.categories; });
}
const saver = createSaver({
  delay: 200,
  retry: { first: 1000, max: 30000 },
  classify: (e) => (e.status === 409 ? "conflict" : "error"),
  send: async () => { state.saved = (await api("api/buy", { profile: state.profile, base: state.saved, products: state.products })).saved; },
  onConflict: async () => { await load(state.profile); draw(); toast(tl("buyReloaded"), { tone: "warn" }); },
  onResult: (result, { error, fails }) => { if (result === "error" && fails === 1) toast(tl("buyNotSaved", { error: error.message }), { tone: "bad" }); },
});
function commit(products) { state.products = products; draw(); saver.touch(); }
const money = (cents, currency = "EUR") => formatCents(cents, locale(), currency);
const webLink = (u) => (/^https?:\/\//i.test(u) ? u : "");

// ---------- drawing ----------
function offerRow(o, best) {
  return html`<tr><td class="ui-user-text">${o.shop || "–"}</td>
    <td class="num">${o.priceCents === null ? "–" : money(o.priceCents, o.currency)}</td>
    <td>${best?.id === o.id ? html`<span class="badge badge--good">${tl("buyCheapest")}</span>` : ""}</td>
    <td class="r">${webLink(o.url) ? html`<a href="${webLink(o.url)}" target="_blank" rel="noopener noreferrer">${tl("buyOpenShop")}</a>` : ""}</td></tr>`;
}
function card(p) {
  const best = p.offers.length > 1 ? bestOffer(p) : null;
  return html`<article class="card-item" data-id="${p.id}">
    <div class="card-item__head"><strong class="ui-user-text">${p.name}</strong>
      <label class="check"><input type="checkbox" data-act="bought" ?checked=${!!p.bought}> ${tl("buyBought")}</label></div>
    ${p.note ? html`<p class="card-item__desc ui-user-text">${p.note}</p>` : nothing}
    ${p.offers.length ? html`<div class="table-wrap"><table class="ui-table"><tbody>${p.offers.map((o) => offerRow(o, best))}</tbody></table></div>` : html`<p class="small muted">${tl("buyNoOffers")}</p>`}
    <div class="card-item__foot"><button type="button" class="btn btn--ghost btn--sm" data-act="edit">${tl("buyEdit")}</button><button type="button" class="btn btn--ghost btn--sm" data-act="delete">${tl("buyDelete")}</button></div>
  </article>`;
}
function drawList() {
  const groups = byCategory(state.products, { showBought: state.showBought, q: state.q, locale: locale() });
  const sum = totals(state.products);
  fresh(html`<p class="small muted">${tl("buyTotalT", { open: sum.open, total: money(sum.cents) })}${sum.unpriced ? ` · ${tl("buyUnpricedT", { n: sum.unpriced })}` : ""}</p>
    ${!state.products.length ? html`<div class="empty"><strong>${tl("buyEmpty")}</strong><br>${tl("buyEmptyHint")}</div>` : !groups.length ? html`<div class="empty">${tl("buyFilteredOut")}</div>` : nothing}
    ${groups.map((g) => html`<section class="stack"><h3 class="ui-user-text">${g.category || tl("buyNoCategory")}</h3><div class="ui-auto-grid ui-auto-grid--wide">${g.items.map(card)}</div></section>`)}`, $("buy-list"));
}
function draw() {
  document.title = tl("toBuy");
  $("buy-sub").textContent = `${tl("toBuy")} · ${state.name}`;
  fresh(html`<a class="btn btn--ghost btn--sm" href="./?profile=${encodeURIComponent(state.profile)}">← ${tl("buyBackToTasks")}</a>`, $("buy-back"));
  fresh(html`
    <form class="ui-card ui-card--pad cluster" id="buy-add" autocomplete="off">
      <input class="input grow" id="buy-link" type="text" inputmode="url" maxlength="2000" placeholder="${tl("buyPasteLink")}" aria-label="${tl("buyLinkLabel")}" .value=${state.link}>
      <button type="submit" class="btn btn--primary" id="buy-read">${tl("buyReadLink")}</button>
      <button type="button" class="btn btn--ghost" data-act="new">${tl("buyByHand")}</button>
    </form>
    <div class="cluster">
      <label class="search-box"><input class="input" type="search" id="buy-search" placeholder="${tl("buySearch")}" aria-label="${tl("buySearch")}" .value=${state.q}></label>
      <label class="check"><input type="checkbox" id="buy-showbought" ?checked=${state.showBought}> ${tl("buyShowBought")}</label>
    </div>
    <div class="stack" id="buy-list"></div>`, $("buy"));
  drawList();
}

// ---------- the add and edit dialog ----------
const offerFields = (o, i) => html`<tr data-offer="${i}">
  <td><input class="input" name="shop" maxlength="80" list="hub-parties" aria-label="${tl("buyShop")}" .value=${o.shop}></td>
  <td><input class="input input--num" name="price" inputmode="decimal" maxlength="14" aria-label="${tl("buyPrice")}" .value=${o.price}></td>
  <td><input class="input" name="url" maxlength="2000" aria-label="${tl("buyLink")}" .value=${o.url}></td>
  <td class="r"><button type="button" class="icon-btn" data-drop="${i}" aria-label="${tl("buyRemoveOffer")}" title="${tl("buyRemoveOffer")}">×</button></td>
</tr>`;
async function productDialog(product, { id = null, message = "" } = {}) {
  const rows = (product.offers.length ? product.offers : [{}]).map((o) => ({ keep: o, shop: o.shop || "", price: centsText(o.priceCents), url: o.url || "" }));
  const own = Object.values(state.hubCats).map((c) => (document.documentElement.lang.startsWith("nl") ? c.nl : c.en));
  const categories = [...new Set([...state.products.map((p) => p.category), ...own].filter(Boolean))].sort();
  const done = ask({
    title: tl(id ? "buyEditProduct" : "buyNewProduct"), ok: tl("buySave"), cancel: tl("buyCancel"), wide: true, note: message,
    html: html`<div class="stack">
      <label class="field"><span class="field__label">${tl("buyProduct")}</span><input class="input" name="name" maxlength="200" list="hub-products" .value=${product.name || ""}></label>
      <label class="field"><span class="field__label">${tl("buyCategory")}</span><input class="input" name="category" maxlength="60" list="buy-cats" .value=${product.category || ""}><datalist id="buy-cats">${categories.map((c) => html`<option value="${c}"></option>`)}</datalist></label>
      <label class="field"><span class="field__label">${tl("buyNote")}</span><input class="input" name="note" maxlength="500" .value=${product.note || ""}></label>
      <div class="field"><span class="field__label">${tl("buyOffers")}</span><div class="table-wrap"><table class="ui-table"><thead><tr><th>${tl("buyShop")}</th><th>${tl("buyPrice")}</th><th>${tl("buyLink")}</th><th></th></tr></thead><tbody id="buy-offers"></tbody></table></div>
        <div class="cluster"><button type="button" class="btn btn--ghost btn--sm" data-add-offer>${tl("buyAddOffer")}</button></div></div>
    </div>`,
  });
  const d = /** @type {HTMLDialogElement} */ (document.querySelector("dialog.ask"));
  const box = /** @type {HTMLElement} */ (d.querySelector("#buy-offers"));
  const value = (el, name) => /** @type {HTMLInputElement} */ (el.querySelector(`[name=${name}]`)).value.trim();
  const keep = () => box.querySelectorAll("[data-offer]").forEach((el, i) => Object.assign(rows[i], { shop: value(el, "shop"), price: value(el, "price"), url: value(el, "url") }));
  const drawRows = () => fresh(rows.map(offerFields), box);
  drawRows();
  const ac = new AbortController();
  done.finally(() => ac.abort());
  d.addEventListener("click", (e) => {
    const target = /** @type {HTMLElement} */ (e.target);
    const drop = /** @type {HTMLElement} */ (target.closest("[data-drop]"));
    if (drop) { keep(); rows.splice(Number(drop.dataset.drop), 1); drawRows(); }
    else if (target.closest("[data-add-offer]")) { keep(); rows.push({ keep: {}, shop: "", price: "", url: "" }); drawRows(); }
  }, { signal: ac.signal });
  if (!(await done)) return;
  keep();
  const now = new Date().toISOString();
  const offers = rows.map((r) => {
    const cents = r.price ? parseCents(r.price) : null;
    if (cents === undefined) toast(tl("buyPriceBad"), { tone: "warn" });
    const priceCents = cents === undefined ? r.keep.priceCents ?? null : cents;
    return { ...r.keep, id: r.keep.id || newBuyId("o"), shop: r.shop, url: r.url, priceCents, checked: priceCents === r.keep.priceCents ? r.keep.checked : now };
  });
  const entered = { ...product, id: id || newBuyId("p"), name: value(d, "name"), category: value(d, "category"), note: value(d, "note"), offers, updated: now };
  const next = cleanProduct(entered);
  // nothing typed is lost: without a name the dialog comes back as it was
  if (!next) { toast(tl("buyNeedName"), { tone: "warn" }); return productDialog(entered, { id, message }); }
  commit(id ? state.products.map((p) => (p.id === id ? next : p)) : [next, ...state.products]);
}

async function addFromLink(button) {
  const url = state.link.trim();
  if (!url) return productDialog({ offers: [] });
  let found = null;
  await withBusy(button, tl("buyReading"), async () => {
    try { found = (await api("api/buy/read", { url })).product; } catch { found = null; }
  });
  const now = new Date().toISOString();
  state.link = "";
  $("buy-link") && (/** @type {HTMLInputElement} */ ($("buy-link")).value = "");
  if (!found) return productDialog({ offers: [{ url, checked: now }] }, { message: tl("buyCouldNotRead") });
  return productDialog({ name: found.name, category: found.category, offers: [{ shop: found.shop, priceCents: found.priceCents, currency: found.currency, url: found.url, checked: now }] });
}

// ---------- input ----------
function bind() {
  const main = $("buy");
  main.addEventListener("submit", (e) => { e.preventDefault(); addFromLink($("buy-read")); });
  main.addEventListener("input", (e) => {
    const el = /** @type {HTMLInputElement} */ (e.target);
    if (el.id === "buy-link") state.link = el.value;
    else if (el.id === "buy-search") { state.q = el.value; drawList(); }
    else if (el.id === "buy-showbought") { state.showBought = el.checked; drawList(); }
  });
  main.addEventListener("click", (e) => {
    const el = /** @type {HTMLElement} */ (/** @type {HTMLElement} */ (e.target).closest("[data-act]"));
    if (!el) return;
    if (el.dataset.act === "new") return void productDialog({ offers: [] });
    const id = /** @type {HTMLElement} */ (el.closest("[data-id]"))?.dataset.id;
    const p = state.products.find((x) => x.id === id);
    if (!p) return;
    if (el.dataset.act === "edit") return void productDialog(p, { id });
    const now = new Date().toISOString();
    if (el.dataset.act === "bought") return commit(state.products.map((x) => (x.id === id ? { ...x, bought: x.bought ? null : now, updated: now } : x)));
    if (el.dataset.act === "delete") {
      commit(state.products.filter((x) => x.id !== id));
      toast(tl("buyDeletedT", { name: p.name }), { tone: "info", timeout: 8000, action: { label: tl("buyUndo"), run: () => commit([p, ...state.products.filter((x) => x.id !== id)]) } });
    }
  });
  addEventListener("suite:prefs", () => draw());
  addEventListener("beforeunload", (e) => { if (saver.unsaved) { saver.flush(); e.preventDefault(); } });
}

initTooltips();
const boot = startLoad({ label: tl("toBuy") });
try {
  await load(new URLSearchParams(location.search).get("profile") || undefined);
  boot.done();
  bind();
  draw();
} catch (e) {
  boot.fail(e);
  showPageError(e, { message: tl("buyCouldNotLoad", { error: e.message }) });
}
