// The "To buy" list: pure rules, used by the server (checking what is stored) and the page.
// A product: { id, name, category, note, bought (ISO time or null), created, updated, offers: [{ id, shop, priceCents, currency, url, checked }] }
// Ids are stable, so other parts (the Personal hub, a task) can point at a product or an offer later.
export const MAX_PRODUCTS = 2000;
export const MAX_OFFERS = 20;

export const newBuyId = (prefix, now = Date.now()) => `${prefix}${now.toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const ID = /^[\w-]{1,40}$/;
const str = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
const stamp = (v) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);

/** Only http and https links are kept, so a stored link can never run anything. */
export function cleanUrl(v) {
  const s = typeof v === "string" ? v.trim().slice(0, 2000) : "";
  try { const u = new URL(/^www\./i.test(s) ? `https://${s}` : s); return u.protocol === "https:" || u.protocol === "http:" ? u.href : ""; } catch { return ""; }
}

export function cleanOffer(o) {
  if (!o || typeof o !== "object") return null;
  const url = cleanUrl(o.url), shop = str(o.shop, 80);
  const priceCents = Number.isInteger(o.priceCents) && o.priceCents >= 0 && o.priceCents < 1e11 ? o.priceCents : null;
  if (!url && !shop && priceCents === null) return null;
  return { id: ID.test(o.id) ? o.id : newBuyId("o"), shop, priceCents, currency: /^[A-Z]{3}$/.test(o.currency) ? o.currency : "EUR", url, checked: stamp(o.checked) };
}

export function cleanProduct(p, now = new Date()) {
  if (!p || typeof p !== "object") return null;
  const name = str(p.name, 200);
  if (!name) return null;
  const created = stamp(p.created) || now.toISOString();
  return {
    id: ID.test(p.id) ? p.id : newBuyId("p"), name, category: str(p.category, 60), note: str(p.note, 500),
    bought: stamp(p.bought), created, updated: stamp(p.updated) || created,
    offers: (Array.isArray(p.offers) ? p.offers : []).slice(0, MAX_OFFERS).map(cleanOffer).filter(Boolean),
  };
}
export const cleanProducts = (list) => (Array.isArray(list) ? list : []).slice(0, MAX_PRODUCTS).map((p) => cleanProduct(p)).filter(Boolean);

/** The cheapest priced offer in euros, or null (other currencies are not compared). */
export function bestOffer(p) {
  let best = null;
  for (const o of p.offers) if (o.priceCents !== null && o.currency === "EUR" && (!best || o.priceCents < best.priceCents)) best = o;
  return best;
}

/** Products per category (names sorted, "" last), each category's open products first. */
export function byCategory(products, { showBought = false, q = "", locale = "nl-NL" } = {}) {
  const needle = q.trim().toLowerCase();
  const rows = products.filter((p) => (showBought || !p.bought) && (!needle || [p.name, p.category, p.note, ...p.offers.map((o) => o.shop)].join(" ").toLowerCase().includes(needle)));
  const groups = new Map();
  for (const p of rows) { if (!groups.has(p.category)) groups.set(p.category, []); groups.get(p.category).push(p); }
  return [...groups].sort(([a], [b]) => Number(!a) - Number(!b) || a.localeCompare(b, locale))
    .map(([category, items]) => ({ category, items: items.sort((a, b) => Number(!!a.bought) - Number(!!b.bought) || a.name.localeCompare(b.name, locale)) }));
}

/** What is still to buy, at the cheapest known prices. */
export function totals(products) {
  let open = 0, cents = 0, unpriced = 0;
  for (const p of products) {
    if (p.bought) continue;
    open++;
    const b = bestOffer(p);
    if (b) cents += b.priceCents; else unpriced++;
  }
  return { open, cents, unpriced };
}
