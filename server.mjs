// Local server for Planner. Node built-ins and the shared helpers only.
// Data lives in the PersonalSuite data folder (shared/node/userdir.mjs), never in the repository:
//   profiles.json                       who uses it, with their picture
//   profiles/<id>/tasks.json            the tasks (schema in js/core.mjs)
//   profiles/<id>/events.jsonl          append-only history of every change (create, update, purge), for audit,
//                                       statistics and a later sync; one JSON object per line
// It answers only on this PC and only to its own page (shared guard).
//
// Served by the Personal suite only: http://localhost:8780/planner/
import { chosenProfile } from "../../shared/node/active-profile.mjs";
import { dirname } from "node:path";
import { shield } from "../../shared/node/guard.mjs";
import { appData, appStore, hasFeature, instancePort } from "../../shared/node/instance.mjs";
import { startMirror, storageRoutes } from "../../shared/node/userdir.mjs";
import { mkdir, writeFile, readFile, rename } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { send, readJson, serveFile, guard, isSharedAsset } from "../../shared/node/http.mjs";
import { createRouteTable } from "../../shared/node/route-table.mjs";
import { s as sc } from "../../shared/node/schema.mjs";
import { serveAppFile } from "../../shared/node/asset-links.mjs";
import { writeAtomic, readJsonFile } from "../../shared/node/files.mjs";
import { backupDaily } from "../../shared/node/backup.mjs";
import { randomBytes } from "node:crypto";
import { newTask, cleanTask, cleanLists, cleanFilters, diffTasks, purgeTrash, toICS, setLists, parseICS, expandEvents, isoDay, addDays } from "./js/core.mjs";
import { demoData, demoBuy } from "./js/demo.mjs";
import { cleanProducts, MAX_PRODUCTS } from "./js/tobuy-core.mjs";
import { readProductLink } from "../../shared/node/page-meta.mjs";
import { applyPatch } from "./js/patch.mjs";
import { secretStore } from "./lib/secrets.mjs";
import { staticRel } from "./lib/static.mjs";
import { calendarUrl, fetchCalendar } from "./lib/calendar.mjs";
import { appendEvents, tailEvents, clampLimit } from "./lib/eventlog.mjs";
import { TEMPLATES, deadlineTasks } from "./lib/deadlines.mjs";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)));
const SHARED = resolve(ROOT, "..", "..", "shared");
const DATA = appData("planner");
/** The suite's chosen profile, else the planner's own. */
const activeId = (db) => chosenProfile(dirname(DATA)) ?? db.active;   // your data lives in your PersonalSuite data folder (shared/node/userdir.mjs)
const STORE = appStore("planner", DATA); startMirror(STORE);
const PROFILES = join(DATA, "profiles.json");
const PDIR = join(DATA, "profiles");
const PORT = instancePort();   // the Personal suite's port (one port per suite)
const HEADER = "x-planner-app";
// deadline templates remind of the business suite's overdue invoices; only a suite with the feature loads them
const invoicesApp = hasFeature("deadlines") ? await import(`../../mono-backoffice/apps/invoices/server.mjs`) : null;
const bookRows = invoicesApp ? (await import("../bookkeeping/lib/routes.mjs")).invoiceRow : null;
const AVATAR_TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };

const str = (v, max = 200) => (typeof v === "string" ? v.slice(0, max) : "");
const cleanName = (v) => str(v, 24).replace(/[\u0000-\u001f<>]/g, "").trim();
const slugId = (name) => name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32);
const tasksFile = (id) => join(PDIR, id, "tasks.json");
const buyFile = (id) => join(PDIR, id, "tobuy.json");
const eventsFile = (id) => join(PDIR, id, "events.jsonl");
const json = (v) => JSON.stringify(v, null, 2) + "\n";

// Only a missing file means "nothing yet". A locked or unreadable one is an error, so it is never overwritten with an empty list.
async function readStored(file, fallback) {
  let text;
  try { text = await readFile(file, "utf8"); } catch (e) { if (e.code === "ENOENT") return fallback; throw e; }
  try { return JSON.parse(text.replace(/^\uFEFF/, "")); } catch { return readJsonFile(file, fallback); }   // damaged: keeps a .corrupt copy
}

async function readProfiles() {
  let db = await readStored(PROFILES, null);
  if (!db) {
    // first start (a fresh clone has no data): only the shipped example profile jane-doe, added below; your own profile is made in the app
    db = { active: "jane-doe", profiles: [] };
  }
  db.profiles ||= [];
  // The example profile (a made-up person) is added once, so there is always something to look at and to photograph.
  if (!db.profiles.some((p) => p.id === "jane-doe") && !db.demoDone) {
    db.demoDone = true;
    await mkdir(join(PDIR, "jane-doe"), { recursive: true });
    await writeAtomic(tasksFile("jane-doe"), json(demoData()));
    db.profiles.push({ id: "jane-doe", name: "Jane Doe", avatar: null, created: new Date().toISOString() });
    backupDaily(PROFILES);
    await writeAtomic(PROFILES, json(db));
  }
  return db;
}
// One file per person: { v, lists, tasks }. A v1 file (no lists) gets the starting lists; its tasks keep their list ids.
// The rules in core.mjs read the person's lists, so set them before checking tasks (one request at a time per file).
async function readData(id) {
  const file = await readStored(tasksFile(id), { tasks: [] });
  const lists = setLists(cleanLists(file.lists));
  return { lists, filters: cleanFilters(file.filters), tasks: (file.tasks || []).map(cleanTask).filter(Boolean), saved: file.saved || null };
}
const readTasks = async (id) => (await readData(id)).tasks;

// Writes go one at a time per server. `base` is the `saved` stamp the writer read: if the file changed since
// (another tab, another tab), the write is refused with 409 and the writer reloads, so nothing is overwritten.
let queue = Promise.resolve();
const serial = (fn) => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };
const httpError = (status, message) => Object.assign(new Error(message), { status });
const lastWrite = new Map();   // profile -> { saved, writer }: a page's closing save may follow its own save still in flight
const writeData = (id, body) => serial(async () => {
  const before = await readData(id);
  const last = lastWrite.get(id), own = !!body.writer && last?.writer === body.writer && last?.saved === before.saved;
  if (before.saved && body.base !== before.saved && !own) throw httpError(409, "Changed somewhere else; reloading.");
  const all = Array.isArray(body.tasks) ? body.tasks : applyPatch(before.tasks, body.changed, body.removed);
  if (all.length > 20000) throw httpError(413, "Too many tasks (over 20000); empty the bin or remove old ones.");
  const lists = setLists(Array.isArray(body.lists) ? cleanLists(body.lists) : before.lists);
  const tasks = purgeTrash(all.map(cleanTask).filter(Boolean));
  const changes = diffTasks(before.tasks, tasks);
  if (JSON.stringify(before.lists) !== JSON.stringify(lists)) changes.push({ op: "lists", id: "-", title: `${lists.length} lists` });
  const filters = Array.isArray(body.filters) ? cleanFilters(body.filters) : before.filters;
  if (JSON.stringify(before.filters) !== JSON.stringify(filters)) changes.push({ op: "filters", id: "-", title: `${filters.length} filters` });
  const saved = new Date().toISOString();
  backupDaily(tasksFile(id));
  await writeAtomic(tasksFile(id), json({ v: 2, saved, lists, filters, tasks }));
  lastWrite.set(id, { saved, writer: str(body.writer, 40) });
  if (changes.length) await appendEvents(eventsFile(id), changes.map((c) => ({ at: saved, why: str(body.label, 80), ...c })));
  await rememberDismissed(id, before.tasks, tasks);
  return { ok: true, count: tasks.length, changes: changes.length, saved };
});

// ---------- the "To buy" list: profiles/<id>/tobuy.json ({ v, saved, products }, js/tobuy-core.mjs) ----------
async function readBuy(id) {
  const file = await readStored(buyFile(id), null);
  if (!file) return { saved: null, products: id === "jane-doe" ? cleanProducts(demoBuy()) : [] };
  return { saved: file.saved || null, products: cleanProducts(file.products) };
}
const writeBuy = (id, body) => serial(async () => {
  const before = await readBuy(id);
  if (before.saved && body.base !== before.saved) throw httpError(409, "Changed somewhere else; reloading.");
  if (body.products.length > MAX_PRODUCTS) throw httpError(413, "Too many products; remove old ones.");
  const saved = new Date().toISOString();
  await mkdir(join(PDIR, id), { recursive: true });
  backupDaily(buyFile(id));
  await writeAtomic(buyFile(id), json({ v: 1, saved, products: cleanProducts(body.products) }));
  return { ok: true, saved };
});

// ---------- per-person settings: secrets encrypted (lib/secrets.mjs), the rest in settings.json ----------
const secrets = secretStore(DATA);
const pdir = (id) => join(PDIR, id);
const settingsFile = (id) => join(PDIR, id, "settings.json");
const readSettings = async (id) => ({ calendarList: "quick", autoImport: false, dismissed: [], ...(await readStored(settingsFile(id), {})) });
// calendar tasks removed for good are remembered, so auto-import does not bring them back
async function rememberDismissed(id, before, after) {
  const kept = new Set(after.map((t) => t.id));
  const gone = before.filter((t) => t.ext?.uid && !kept.has(t.id)).map((t) => t.ext.uid);
  if (!gone.length) return;
  const set = await readSettings(id);
  set.dismissed = [...new Set([...set.dismissed, ...gone])].slice(-500);
  await writeAtomic(settingsFile(id), json(set));
}

// ---------- a linked calendar (Proton Calendar share link, or any .ics URL), read-only ----------
const calCache = new Map();
function asEvents(url, text) {
  const today = isoDay();
  return { linked: true, url, at: Date.now(), fetched: new Date().toISOString(), events: expandEvents(parseICS(text), addDays(today, -31), addDays(today, 365)) };
}
async function calendarEvents(id, { force = false } = {}) {
  const url = await secrets.get(pdir(id), "calendarUrl");
  if (!url) return { linked: false, events: [] };
  const hit = calCache.get(id);
  if (!force && hit && hit.url === url && Date.now() - hit.at < 10 * 60e3) return hit;
  const v = asEvents(url, await fetchCalendar(url));
  calCache.set(id, v);
  return v;
}

// C12: Planner's API on a route table (same answers and status codes as the old if-chain; the table reads and shape-checks the body)
const OBJ = (/** @type {string[]} */ fields) => sc.object(Object.fromEntries(fields.map((k) => [k, sc.optional(sc.any())])));
const qOf = (/** @type {any} */ c) => (/** @type {string} */ k) => c.url.searchParams.get(k);
const settingsRoute = async (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ c) => {
  const q = qOf(c);
  const db = await readProfiles();
  const b = req.method === "POST" ? c.body : null;
  const id = b ? b.profile : q("profile");
  if (!db.profiles.some((x) => x.id === id)) return send(res, 400, { error: "Pick a profile first" });
  const set = await readSettings(id);
  if (b) {
    if ("calendarUrl" in b) {
      // read the new link first: a bad one is not stored
      const raw = str(b.calendarUrl, 2000).trim();
      const u = raw ? calendarUrl(raw).href : null;
      const v = u ? asEvents(u, await fetchCalendar(u)) : null;
      await secrets.set(pdir(id), "calendarUrl", u);
      if (v) calCache.set(id, v); else calCache.delete(id);
    }
    if (typeof b.calendarList === "string") set.calendarList = b.calendarList.slice(0, 40);
    if (typeof b.autoImport === "boolean") set.autoImport = b.autoImport;
    if (b.feed === "new") await secrets.set(pdir(id), "feedToken", randomBytes(24).toString("base64url"));
    if (b.feed === "off") await secrets.set(pdir(id), "feedToken", null);
    await writeAtomic(settingsFile(id), json(set));
  }
  const cal = await secrets.get(pdir(id), "calendarUrl"), feed = await secrets.get(pdir(id), "feedToken");
  return send(res, 200, {
    calendar: { linked: !!cal, host: cal ? new URL(cal).host : null, list: set.calendarList, autoImport: set.autoImport },
    feed: feed ? `/api/feed/${feed}.ics` : null,
    dismissed: set.dismissed,
  });
};

export const apiRoutes = createRouteTable()
  .add({ method: "GET", path: "/api/state", summary: "The profiles and the chosen profile's lists, filters and tasks.", handler: async (req, res, c) => {
    const q = qOf(c);
    const db = await readProfiles();
    const prof = db.profiles.find((x) => x.id === q("profile")) || db.profiles.find((x) => x.id === activeId(db)) || db.profiles[0] || null;
    const data = prof ? await readData(prof.id) : { lists: cleanLists(null), filters: cleanFilters(undefined), tasks: [] };
    return send(res, 200, { profiles: db.profiles, profile: prof?.id || null, ...data, ...(hasFeature("deadlines") ? { templates: TEMPLATES } : {}) });
  } })
  .add({ method: "POST", path: "/api/tasks", limit: 4 * 1024 * 1024, body: OBJ(["profile", "tasks", "changed", "removed", "base", "writer", "lists", "filters", "label"]), summary: "Save a profile's tasks: the changed and removed ones, or the whole list (every task is checked, 30 days of trash kept).", handler: async (req, res, c) => {
    // the page sends what changed since its last save, the server checks every task, keeps 30 days of trash and logs what changed
    const body = c.body;
    const db = await readProfiles();
    if (!db.profiles.some((x) => x.id === body.profile)) return send(res, 400, { error: "Pick or create a profile first" });
    if (!Array.isArray(body.tasks) && !(Array.isArray(body.changed) && Array.isArray(body.removed))) return send(res, 400, { error: "Bad task list" });
    return send(res, 200, await writeData(body.profile, body));
  } })
  .add({ method: "GET", path: "/api/buy", summary: "A profile's To buy list (?profile=, default the active one).", handler: async (req, res, c) => {
    const db = await readProfiles();
    const id = qOf(c)("profile");
    const prof = db.profiles.find((x) => x.id === id) || db.profiles.find((x) => x.id === activeId(db)) || db.profiles[0];
    if (!prof) return send(res, 404, { error: "No profile" });
    return send(res, 200, { profile: prof.id, name: prof.name, ...await readBuy(prof.id) });
  } })
  .add({ method: "POST", path: "/api/buy", limit: 1024 * 1024, body: OBJ(["profile", "base", "products"]), summary: "Save a profile's To buy list (every product is checked).", handler: async (req, res, c) => {
    const body = c.body;
    const db = await readProfiles();
    if (!db.profiles.some((x) => x.id === body.profile)) return send(res, 400, { error: "Pick or create a profile first" });
    if (!Array.isArray(body.products)) return send(res, 400, { error: "Bad product list" });
    return send(res, 200, await writeBuy(body.profile, body));
  } })
  .add({ method: "POST", path: "/api/buy/read", limit: 4096, body: OBJ(["url"]), summary: "Read the name, price and shop from a pasted product link ({ url }).", handler: async (req, res, c) => {
    try { return send(res, 200, { product: await readProductLink(str(c.body.url, 2000)) }); }
    catch (e) {
      req.suite?.log?.("info", "planner: a product link could not be read: " + e.message);
      return send(res, 422, { error: "That page could not be read" });
    }
  } })
  .add({ method: "GET", path: "/api/settings", summary: "A profile's calendar link state and feed link.", handler: settingsRoute })
  .add({ method: "POST", path: "/api/settings", body: OBJ(["profile", "calendarUrl", "calendarList", "autoImport", "feed"]), summary: "Change a profile's calendar link, list, auto-import or feed link.", handler: settingsRoute })
  .add({ method: "GET", path: "/api/calendar/events", summary: "The linked calendar's events (?profile=, force=1 refetches).", handler: async (req, res, c) => {
    const q = qOf(c);
    const id = q("profile");
    if (!/^[a-z0-9-]+$/.test(id || "")) return send(res, 400, { error: "Bad profile" });
    const cal = await calendarEvents(id, { force: q("force") === "1" });
    return send(res, 200, { linked: cal.linked, fetched: cal.fetched || null, events: cal.events });
  } })
  .add({ method: "GET", path: "/api/events", summary: "The profile's change log, newest first (?profile=, limit up to 1000).", handler: async (req, res, c) => {
    const q = qOf(c);
    const id = q("profile");
    if (!/^[a-z0-9-]+$/.test(id || "")) return send(res, 400, { error: "Bad profile" });
    return send(res, 200, { events: await tailEvents(eventsFile(id), clampLimit(q("limit"))) });
  } })
  .add({ method: "GET", path: "/api/feed/:token([\\w-]{20,}).ics", summary: "A secret calendar feed link (.ics) of a profile's open tasks.", handler: async (req, res, c) => {
    // a secret link a calendar app can subscribe to (Proton: Add calendar → From URL). It must be reachable by the
    // calendar's servers, so it only works once Planner is hosted; on this PC it serves downloads and tests.
    const token = c.params.token;
    const db = await readProfiles();
    for (const prof of db.profiles) {
      if ((await secrets.get(pdir(prof.id), "feedToken")) !== token) continue;
      res.writeHead(200, { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      return res.end(toICS(await readTasks(prof.id), { name: `Planner · ${prof.name}` }));
    }
    return send(res, 404, { error: "Not found" });
  } })
  .add({ method: "GET", path: "/api/calendar.ics", summary: "Every open task with a date as a calendar file to import.", handler: async (req, res, c) => {
    // every open task with a date, for Google Calendar, Proton Calendar, Outlook or Apple Calendar (import the file)
    const q = qOf(c);
    const db = await readProfiles();
    const prof = db.profiles.find((x) => x.id === q("profile")) || db.profiles.find((x) => x.id === activeId(db));
    if (!prof) return send(res, 404, { error: "No profile" });
    res.writeHead(200, { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": `attachment; filename="planner-${prof.id}.ics"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    return res.end(toICS(await readTasks(prof.id), { name: `Planner · ${prof.name}` }));
  } })
  .add({ method: "POST", path: "/api/profiles", body: OBJ(["action", "id", "name"]), summary: "Create, rename, select or delete a profile ({ action, id, name }).", handler: async (req, res, c) => {
    const body = c.body;
    const db = await readProfiles();
    const find = (id) => db.profiles.find((x) => x.id === id);
    if (body.action === "create" || body.action === "rename") {
      const name = cleanName(body.name);
      if (!name) return send(res, 400, { error: "Enter a name" });
      if (db.profiles.some((x) => x.name.toLowerCase() === name.toLowerCase() && x.id !== body.id)) return send(res, 409, { error: `${name} already has a profile` });
      if (body.action === "rename") { const x = find(body.id); if (!x) return send(res, 404, { error: "No such profile" }); x.name = name; }
      else {
        let id = slugId(name) || "person", n = 2;
        while (find(id) || existsSync(join(PDIR, id))) id = `${slugId(name) || "person"}-${n++}`;   // never reuse a folder that holds data
        db.profiles.push({ id, name, avatar: null, created: new Date().toISOString() });
        await mkdir(join(PDIR, id), { recursive: true });
        await writeAtomic(tasksFile(id), json({ v: 2, lists: cleanLists(null), tasks: [] }));
        db.active = id;
      }
    } else if (body.action === "select") {
      if (!find(body.id)) return send(res, 404, { error: "No such profile" });
      db.active = body.id;
    } else if (body.action === "delete") {
      // leaves the list; the folder is kept on disk (renamed), so nothing is lost by a mistake
      const x = find(body.id);
      if (!x) return send(res, 404, { error: "No such profile" });
      if (db.profiles.length < 2) return send(res, 400, { error: "Keep at least one profile" });
      try { await rename(join(PDIR, x.id), join(PDIR, `_removed-${x.id}-${Date.now()}`)); }
      catch (e) { if (e.code !== "ENOENT") return send(res, 409, { error: "The folder is in use; close what holds it and try again." }); }
      db.profiles = db.profiles.filter((y) => y !== x);
      if (db.active === x.id) db.active = db.profiles[0].id;
    } else return send(res, 400, { error: "Unknown action" });
    backupDaily(PROFILES);
    await writeAtomic(PROFILES, json(db));
    return send(res, 200, { ok: true, profiles: db.profiles, active: activeId(db) });
  } })
  .add({ method: "POST", path: "/api/avatar", limit: 2.5 * 1024 * 1024, body: OBJ(["id", "dataUrl"]), summary: "Set a profile's picture ({ id, dataUrl }: PNG, JPG, WebP or GIF up to 1.5 MB).", handler: async (req, res, c) => {
    const body = c.body;
    const db = await readProfiles();
    const x = db.profiles.find((y) => y.id === body.id);
    if (!x) return send(res, 404, { error: "No such profile" });
    const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(String(body.dataUrl || ""));
    if (!m) return send(res, 400, { error: "Use a PNG, JPG, WebP or GIF picture" });
    const buf = Buffer.from(m[2], "base64");
    if (buf.length > 1_500_000) return send(res, 413, { error: "Picture is too big (max 1.5 MB)" });
    const file = `avatar.${AVATAR_TYPES[m[1]]}`;
    await mkdir(join(PDIR, x.id), { recursive: true });
    await writeFile(join(PDIR, x.id, file), buf);
    x.avatar = `${file}?v=${Date.now().toString(36)}`;
    backupDaily(PROFILES);
    await writeAtomic(PROFILES, json(db));
    return send(res, 200, { ok: true, avatar: x.avatar });
  } })
  .add({ method: "GET", path: "/api/avatar/:id/:file", summary: "A profile picture.", handler: async (req, res, c) => {
    const { id, file } = c.params;
    if (!/^[a-z0-9-]+$/.test(id) || !/^avatar\.(png|jpg|webp|gif)$/.test(file || "")) return send(res, 404, { error: "Not found" });
    return await serveFile(res, join(PDIR, id), file);
  } });

// the example profile's invoices live under the invoices app's example profile; every other planner profile is the business's own
const invoicesOf = async (profile) => (await invoicesApp.readInvoices(profile)).map((i) => bookRows(i));
if (invoicesApp) apiRoutes.add({ method: "POST", path: "/api/templates", limit: 1024, body: OBJ(["profile", "template", "date", "lang"]), summary: "Add the tasks of a deadline template ({ profile, template, date, lang }).", handler: async (req, res, c) => {
  const { profile, template, date = "", lang = "en" } = c.body;
  const db = await readProfiles();
  if (!db.profiles.some((x) => x.id === profile)) return send(res, 400, { error: "Pick or create a profile first" });
  if (!TEMPLATES.some((t) => t.id === template) || (date && !/^20\d\d-\d\d-\d\d$/.test(date))) return send(res, 400, { error: "Unknown template or date" });
  const before = await readData(profile);
  const overdue = template === "reminders" ? (await invoicesOf(profile)).filter((i) => i.state === "overdue") : [];
  const have = new Set(before.tasks.filter((t) => !t.done_at && !t.deleted_at).map((t) => t.id));
  const fresh = deadlineTasks(template, { date, lang, today: isoDay(), overdue }).filter((t) => !have.has(t.id));
  if (fresh.length) {
    const ids = new Set(fresh.map((t) => t.id));
    await writeData(profile, { base: before.saved, label: "template", tasks: [...before.tasks.filter((t) => !ids.has(t.id)), ...fresh.map((t) => ({ ...newTask(t), id: t.id }))] });
  }
  return send(res, 200, { added: fresh.length });
} });

/** Answers every /api/ request: a route of the table, or 404. */
async function api(req, res, url) {
  if (await apiRoutes.dispatch(req, res, url.pathname, { send: (_q, r, st, b) => send(r, st, b), url })) return;
  return send(res, 404, { error: "Not found" });
}

export const handler = async (req, res) => {
  if (shield(req, res)) return;   // privacy headers, robots.txt, no scrapers, human-pace limit for anyone but this PC
  try {
    const blocked = guard(req, { port: PORT, header: HEADER });
    if (blocked) return send(res, 403, { error: blocked });
    const url = new URL(req.url, "http://x");
    if (url.pathname.startsWith("/api/storage") && await storageRoutes(req, res, url.pathname, STORE, { send: (r, st, b) => send(r, st, b), readJson })) return;
    if (url.pathname.startsWith("/api/")) return await api(req, res, url);
    if (url.pathname.startsWith("/shared/")) {
      const rel = decodeURIComponent(url.pathname.slice("/shared/".length));
      if (!isSharedAsset(rel)) return send(res, 403, "Forbidden", "text/plain; charset=utf-8");
      return await serveFile(res, SHARED, rel);
    }
    const rel = staticRel(url.pathname);
    if (!rel) return send(res, 403, "Forbidden", "text/plain; charset=utf-8");
    return await serveAppFile(req, res, ROOT, rel, SHARED);
  } catch (err) {
    if (err.code === "ENOENT") return send(res, 404, "Not found", "text/plain; charset=utf-8");
    if (req.suite?.log) req.suite.log("error", `planner: ${err.stack || err.message}`); else console.error(err);
    send(res, err.status || 500, { error: err.status ? err.message : "Something went wrong on the server." });
  }
};

// run on its own, or mounted by the personal suite server (one port for every personal app)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log("Planner runs inside the Personal suite: start personal/tray/Start Personal.cmd, then open http://localhost:" + PORT + "/planner/");
  process.exit(1);
}
