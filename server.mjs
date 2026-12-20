// Local server for Planner. Node built-ins and the shared helpers only.
// Data lives in data/ (git-ignored):
//   profiles.json                       who uses it, with their picture
//   profiles/<id>/tasks.json            the tasks (schema in js/core.mjs)
//   profiles/<id>/events.jsonl          append-only history of every change (create, update, purge), for audit,
//                                       statistics and a later sync; one JSON object per line
// It answers only on this PC and only to its own page (shared guard).
//
// Served by the Personal suite only: http://localhost:8780/planner/
import { shield } from "../../shared/node/guard.mjs";
import { userDataDir, startMirror, storageRoutes } from "../../shared/node/userdir.mjs";
import { mkdir, writeFile, appendFile, readFile, rename } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { send, readJson, serveFile, guard, isSharedAsset } from "../../shared/node/http.mjs";
import { createRouteTable } from "../../shared/node/route-table.mjs";
import { s as sc } from "../../shared/node/schema.mjs";
import { serveAppFile } from "../../shared/node/asset-links.mjs";
import { writeAtomic, readJsonFile } from "../../shared/node/files.mjs";
import { lookup } from "node:dns/promises";
import { randomBytes } from "node:crypto";
import { cleanTask, cleanLists, cleanFilters, diffTasks, purgeTrash, toICS, setLists, parseICS, expandEvents, isoDay, addDays } from "./js/core.mjs";
import { demoData } from "./js/demo.mjs";
import { secretStore } from "./lib/secrets.mjs";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)));
const SHARED = resolve(ROOT, "..", "..", "shared");
const LEGACY_DATA = join(ROOT, "data");
const DATA = userDataDir({ suite: "PersonalSuite", app: "planner", legacy: LEGACY_DATA });   // your data lives in your AppData (PersonalSuite); the old folder is only copied from, once
const STORE = { suite: "PersonalSuite", app: "planner", dir: DATA }; startMirror(STORE);
const PROFILES = join(DATA, "profiles.json");
const PDIR = join(DATA, "profiles");
const PORT = Number(process.env.SUITE_PORT || process.env.PORT) || 8780;   // the Personal suite's port (one port per suite)
const HEADER = "x-planner-app";
const AVATAR_TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };

const str = (v, max = 200) => (typeof v === "string" ? v.slice(0, max) : "");
const cleanName = (v) => str(v, 24).replace(/[\u0000-\u001f<>]/g, "").trim();
const slugId = (name) => name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32);
const tasksFile = (id) => join(PDIR, id, "tasks.json");
const eventsFile = (id) => join(PDIR, id, "events.jsonl");
const json = (v) => JSON.stringify(v, null, 2) + "\n";

async function readProfiles() {
  let db = await readJsonFile(PROFILES, null);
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
    await writeAtomic(PROFILES, json(db));
  }
  return db;
}
// One file per person: { v, lists, tasks }. A v1 file (no lists) gets the starting lists; its tasks keep their list ids.
// The rules in core.mjs read the person's lists, so set them before checking tasks (one request at a time per file).
async function readData(id) {
  const file = await readJsonFile(tasksFile(id), { tasks: [] });
  const lists = setLists(cleanLists(file.lists));
  return { lists, filters: cleanFilters(file.filters), tasks: (file.tasks || []).map(cleanTask).filter(Boolean), saved: file.saved || null };
}
const readTasks = async (id) => (await readData(id)).tasks;

// Writes go one at a time per server. `base` is the `saved` stamp the writer read: if the file changed since
// (another tab, another tab), the write is refused with 409 and the writer reloads, so nothing is overwritten.
let queue = Promise.resolve();
const serial = (fn) => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };
const httpError = (status, message) => Object.assign(new Error(message), { status });
const writeData = (id, body) => serial(async () => {
  const before = await readData(id);
  if (body.base && before.saved && body.base !== before.saved) throw httpError(409, "Changed somewhere else; reloading.");
  const lists = setLists(Array.isArray(body.lists) ? cleanLists(body.lists) : before.lists);
  const tasks = purgeTrash(body.tasks.slice(0, 20000).map(cleanTask).filter(Boolean));
  const changes = diffTasks(before.tasks, tasks);
  if (JSON.stringify(before.lists) !== JSON.stringify(lists)) changes.push({ op: "lists", id: "-", title: `${lists.length} lists` });
  const filters = Array.isArray(body.filters) ? cleanFilters(body.filters) : before.filters;
  if (JSON.stringify(before.filters) !== JSON.stringify(filters)) changes.push({ op: "filters", id: "-", title: `${filters.length} filters` });
  const saved = new Date().toISOString();
  await writeAtomic(tasksFile(id), json({ v: 2, saved, lists, filters, tasks }));
  if (changes.length) await appendFile(eventsFile(id), changes.map((c) => JSON.stringify({ at: saved, why: str(body.label, 80), ...c })).join("\n") + "\n", "utf8");
  return { ok: true, count: tasks.length, changes: changes.length, saved };
});

// ---------- per-person settings: secrets encrypted (lib/secrets.mjs), the rest in settings.json ----------
const secrets = secretStore(DATA);
const pdir = (id) => join(PDIR, id);
const settingsFile = (id) => join(PDIR, id, "settings.json");
const readSettings = async (id) => ({ calendarList: "quick", autoImport: false, ...(await readJsonFile(settingsFile(id), {})) });

// ---------- a linked calendar (Proton Calendar share link, or any .ics URL), read-only ----------
const calCache = new Map();
const PRIVATE_IP = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1$|::$|f[cd]|fe80)/i;
async function checkCalendarUrl(raw) {
  let u;
  try { u = new URL(String(raw).trim().replace(/^webcal:/i, "https:")); } catch { throw httpError(400, "That is not a link. Paste the full https:// link."); }
  if (u.protocol !== "https:") throw httpError(400, "Use an https:// link.");
  // never let the server fetch something on this PC or the local network (SSRF)
  const { address } = await lookup(u.hostname).catch(() => { throw httpError(400, `Cannot find ${u.hostname}.`); });
  if (PRIVATE_IP.test(address)) throw httpError(400, "That link points inside this network.");
  return u.href;
}
async function calendarEvents(id, { force = false } = {}) {
  const url = await secrets.get(pdir(id), "calendarUrl");
  if (!url) return { linked: false, events: [] };
  const hit = calCache.get(id);
  if (!force && hit && hit.url === url && Date.now() - hit.at < 10 * 60e3) return hit;
  const r = await fetch(await checkCalendarUrl(url), { redirect: "error", signal: AbortSignal.timeout(15000), headers: { accept: "text/calendar" } })
    .catch(() => { throw httpError(502, "The calendar could not be reached."); });
  if (!r.ok) throw httpError(502, r.status === 404 ? "The calendar link no longer works. Make a new share link." : `The calendar answered ${r.status}.`);
  const text = (await r.text()).slice(0, 5_000_000);
  if (!/BEGIN:VCALENDAR/.test(text)) throw httpError(502, "That link did not return a calendar (.ics).");
  const today = isoDay();
  const v = { linked: true, url, at: Date.now(), fetched: new Date().toISOString(), events: expandEvents(parseICS(text), addDays(today, -31), addDays(today, 365)) };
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
      const u = str(b.calendarUrl, 2000).trim();
      await secrets.set(pdir(id), "calendarUrl", u ? await checkCalendarUrl(u) : null);
      calCache.delete(id);
      if (u) await calendarEvents(id, { force: true });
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
  });
};

export const apiRoutes = createRouteTable()
  .add({ method: "GET", path: "/api/state", summary: "The profiles and the chosen profile's lists, filters and tasks.", handler: async (req, res, c) => {
    const q = qOf(c);
    const db = await readProfiles();
    const prof = db.profiles.find((x) => x.id === q("profile")) || db.profiles.find((x) => x.id === db.active) || db.profiles[0] || null;
    const data = prof ? await readData(prof.id) : { lists: cleanLists(null), filters: cleanFilters(undefined), tasks: [] };
    return send(res, 200, { profiles: db.profiles, profile: prof?.id || null, ...data });
  } })
  .add({ method: "POST", path: "/api/tasks", limit: 4 * 1024 * 1024, body: OBJ(["profile", "tasks"]), summary: "Save the whole task list of a profile (every task is checked, 30 days of trash kept).", handler: async (req, res, c) => {
    // the page sends the whole list (small), the server checks every task, keeps 30 days of trash and logs what changed
    const body = c.body;
    const db = await readProfiles();
    if (!db.profiles.some((x) => x.id === body.profile)) return send(res, 400, { error: "Pick or create a profile first" });
    if (!Array.isArray(body.tasks)) return send(res, 400, { error: "Bad task list" });
    return send(res, 200, await writeData(body.profile, body));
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
    const text = await readFile(eventsFile(id), "utf8").catch(() => "");
    const lines = text.trim().split("\n").filter(Boolean).slice(-Math.min(1000, Number(q("limit")) || 200));
    return send(res, 200, { events: lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).reverse() });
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
    const prof = db.profiles.find((x) => x.id === q("profile")) || db.profiles.find((x) => x.id === db.active);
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
        while (find(id)) id = `${slugId(name) || "person"}-${n++}`;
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
      db.profiles = db.profiles.filter((y) => y !== x);
      if (db.active === x.id) db.active = db.profiles[0].id;
      await rename(join(PDIR, x.id), join(PDIR, `_removed-${x.id}-${Date.now()}`)).catch(() => {});
    } else return send(res, 400, { error: "Unknown action" });
    await writeAtomic(PROFILES, json(db));
    return send(res, 200, { ok: true, profiles: db.profiles, active: db.active });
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
    await writeAtomic(PROFILES, json(db));
    return send(res, 200, { ok: true, avatar: x.avatar });
  } })
  .add({ method: "GET", path: "/api/avatar/:id/:file", summary: "A profile picture.", handler: async (req, res, c) => {
    const { id, file } = c.params;
    if (!/^[a-z0-9-]+$/.test(id) || !/^avatar\.(png|jpg|webp|gif)$/.test(file || "")) return send(res, 404, { error: "Not found" });
    return await serveFile(res, join(PDIR, id), file);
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
    let rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    if (!rel || rel.endsWith("/")) rel += "index.html";
    if (/^(data|tests|lib|node_modules)\//.test(rel) || /^package(-lock)?\.json$/.test(rel) || /^server\.mjs$/.test(rel)) return send(res, 403, "Forbidden", "text/plain; charset=utf-8");
    return await serveAppFile(req, res, ROOT, rel, SHARED);
  } catch (err) {
    if (err.code === "ENOENT") return send(res, 404, "Not found", "text/plain; charset=utf-8");
    console.error(err);
    send(res, err.status || 500, { error: err.message });
  }
};

// run on its own, or mounted by the personal suite server (one port for every personal app)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log("Planner runs inside the Personal suite: start personal/tray/Start Personal.cmd, then open http://localhost:8780/planner/");
  process.exit(1);
}
