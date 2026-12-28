import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA } from "./temp-root.mjs";
import { bestOffer, byCategory, cleanProducts, cleanUrl, totals } from "../js/tobuy-core.mjs";
import { demoBuy } from "../js/demo.mjs";
import { staticRel } from "../lib/static.mjs";
const { apiRoutes, handler } = await import("../server.mjs");

test("only http links are kept and empty rows are dropped", () => {
  assert.equal(cleanUrl("javascript:alert(1)"), "");
  assert.equal(cleanUrl("www.shop.example/a"), "https://www.shop.example/a");
  const [p, ...rest] = cleanProducts([{ name: " Kettle ", offers: [{ url: "data:x" }, { shop: "A", priceCents: 1.5 }] }, { name: "" }, null]);
  assert.equal(rest.length, 0);
  assert.deepEqual([p.name, p.offers.length, p.offers[0].priceCents, p.offers[0].currency], ["Kettle", 1, null, "EUR"]);
});
test("cheapest euro offer, categories and the total", () => {
  const list = cleanProducts(demoBuy());
  assert.ok(list.length >= 3);
  const kettle = list.find((p) => p.offers.length > 1);
  assert.equal(bestOffer(kettle).priceCents, Math.min(...kettle.offers.map((o) => o.priceCents)));
  assert.ok(byCategory(list).every((g) => g.items.every((p) => !p.bought)));
  assert.ok(byCategory(list, { showBought: true }).flatMap((g) => g.items).length === list.length);
  assert.equal(totals(list).open, list.filter((p) => !p.bought).length);
});
test("the page and its routes exist", () => {
  assert.equal(staticRel("/tobuy.html"), "tobuy.html");
  const have = apiRoutes.list().map((r) => `${r.method} ${r.path}`);
  for (const p of ["GET /api/buy", "POST /api/buy", "POST /api/buy/read"]) assert.ok(have.includes(p), p);
});
test("save, read back, refuse a stale save and a bad link", async () => {
  const call = (url, body) => new Promise((done, fail) => {
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), {
      method: body === undefined ? "GET" : "POST", url, socket: { remoteAddress: "127.0.0.1" },
      headers: { host: "localhost:8780", "content-type": "application/json", "x-planner-app": "1" },
    });
    const chunks = [], headers = {};
    const res = {
      statusCode: 200, headersSent: false,
      setHeader: (k, v) => { headers[k.toLowerCase()] = v; }, hasHeader: (k) => k.toLowerCase() in headers, getHeader: (k) => headers[k.toLowerCase()], removeHeader: (k) => { delete headers[k.toLowerCase()]; },
      writeHead(status) { this.statusCode = status; this.headersSent = true; return this; },
      write: (c) => chunks.push(Buffer.from(c)), on() {}, once() {}, emit() {},
      end(c) { if (c) chunks.push(Buffer.from(c)); done({ status: this.statusCode, json: JSON.parse(Buffer.concat(chunks).toString("utf8")) }); },
    };
    handler(req, res).catch(fail);
  });
  const first = await call("/api/buy?profile=jane-doe");
  assert.equal(first.status, 200);
  assert.ok(first.json.products.length, "the example profile starts with examples");
  const save = await call("/api/buy", { profile: "jane-doe", base: null, products: [{ name: "Tape" }] });
  assert.equal(save.status, 200);
  assert.deepEqual((await call("/api/buy?profile=jane-doe")).json.products.map((p) => p.name), ["Tape"]);
  assert.equal((await call("/api/buy", { profile: "jane-doe", base: "2000-01-01T00:00:00.000Z", products: [] })).status, 409);
  assert.equal((await call("/api/buy", { profile: "nobody", products: [] })).status, 400);
  assert.equal((await call("/api/buy/read", { url: "file:///etc/passwd" })).status, 422);
  // the next save of the day keeps what was there; a damaged list is never saved over
  const folder = join(DATA, "profiles", "jane-doe"), file = join(folder, "tobuy.json");
  const { saved } = (await call("/api/buy?profile=jane-doe")).json;
  assert.equal((await call("/api/buy", { profile: "jane-doe", base: saved, products: [] })).status, 200);
  assert.equal(readdirSync(join(folder, "backups")).filter((n) => /^tobuy-\d{4}-\d{2}-\d{2}\.json$/.test(n)).length, 1);
  writeFileSync(file, "{half");
  assert.equal((await call("/api/buy", { profile: "jane-doe", products: [] })).status, 500);
  assert.equal(readFileSync(file, "utf8"), "{half");
});
