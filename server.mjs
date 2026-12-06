// Local server for Planner. Node built-ins and the shared helpers only.
// Data lives in data/ (git-ignored):
//   profiles.json                       who uses it, with their picture
//   profiles/<id>/tasks.json            the tasks (schema in js/core.mjs)
//   profiles/<id>/events.jsonl          append-only history of every change (create, update, purge), for audit,
//                                       statistics and a later sync; one JSON object per line
// It answers only on this PC and only to its own page (shared guard).
//
// Run:   node server.mjs      then open http://localhost:8780
import { createServer } from "node:http";
import { shield } from "../../shared/node/guard.mjs";
import { userDataDir, startMirror, storageRoutes } from "../../shared/node/userdir.mjs";
import { mkdir, writeFile, appendFile, readFile, rename } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { send, readJson, serveFile, guard } from "../../shared/node/http.mjs";
import { writeAtomic, readJsonFile } from "../../shared/node/files.mjs";
import { lookup } from "node:dns/promises";
import { randomBytes } from "node:crypto";
import { cleanTask, cleanLists, cleanFilters, diffTasks, purgeTrash, toICS, setLists, parseICS, expandEvents, isoDay, addDays } from "./js/core.mjs";
import { secretStore } from "./lib/secrets.mjs";
import { ask as askClaude, testKey, MODEL } from "./lib/assistant.mjs";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)));
const SHARED = resolve(ROOT, "..", "..", "shared");
const LEGACY_DATA = join(ROOT, "data");
const DATA = userDataDir({ suite: "PersonalSuite", app: "planner", legacy: LEGACY_DATA });   // your data lives in your AppData (PersonalSuite); the old folder is only copied from, once
const STORE = { suite: "PersonalSuite", app: "planner", dir: DATA }; startMirror(STORE);
const PROFILES = join(DATA, "profiles.json");
const PDIR = join(DATA, "profiles");
const PORT = Number(process.env.PORT) || 8780;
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
    // first start: one profile for Orin
    db = { active: "orin", profiles: [{ id: "orin", name: "Orin", avatar: null, created: new Date().toISOString() }] };
    await mkdir(join(PDIR, "orin"), { recursive: true });
    await writeAtomic(tasksFile("orin"), json({ v: 2, lists: cleanLists(null), tasks: [] }));
    await writeAtomic(PROFILES, json(db));
  }
  db.profiles ||= [];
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
// (another tab, the assistant, MCP), the write is refused with 409 and the writer reloads, so nothing is overwritten.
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

async function api(req, res, url) {
  const { pathname: p } = url;
  const q = (k) => url.searchParams.get(k);

  if (req.method === "GET" && p === "/api/state") {
    const db = await readProfiles();
    const prof = db.profiles.find((x) => x.id === q("profile")) || db.profiles.find((x) => x.id === db.active) || db.profiles[0] || null;
    const data = prof ? await readData(prof.id) : { lists: cleanLists(null), filters: cleanFilters(undefined), tasks: [] };
    return send(res, 200, { profiles: db.profiles, profile: prof?.id || null, ...data });
  }

  if (req.method === "POST" && p === "/api/tasks") {
    // the page sends the whole list (small), the server checks every task, keeps 30 days of trash and logs what changed
    const body = await readJson(req);
    const db = await readProfiles();
    if (!db.profiles.some((x) => x.id === body.profile)) return send(res, 400, { error: "Pick or create a profile first" });
    if (!Array.isArray(body.tasks)) return send(res, 400, { error: "Bad task list" });
    return send(res, 200, await writeData(body.profile, body));
  }

  if (p === "/api/settings") {
    const db = await readProfiles();
    const b = req.method === "POST" ? await readJson(req) : null;
    const id = b ? b.profile : q("profile");
    if (!db.profiles.some((x) => x.id === id)) return send(res, 400, { error: "Pick a profile first" });
    const set = await readSettings(id);
    if (b) {
      if ("claudeKey" in b) {
        const k = str(b.claudeKey, 300).trim();
        if (k) {
          if (!/^sk-ant-[\w-]{20,}$/.test(k)) return send(res, 400, { error: "That does not look like a Claude API key (it starts with sk-ant-)." });
          try { await testKey(k); } catch (e) { return send(res, 400, { error: e.status === 501 ? e.message : "Claude did not accept this key. Check that it is active and has credit." }); }
        }
        await secrets.set(pdir(id), "claudeKey", k || null);
      }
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
    const key = await secrets.get(pdir(id), "claudeKey"), cal = await secrets.get(pdir(id), "calendarUrl"), feed = await secrets.get(pdir(id), "feedToken");
    return send(res, 200, {
      claude: { set: !!key, hint: secrets.hint(key), model: MODEL },
      calendar: { linked: !!cal, host: cal ? new URL(cal).host : null, list: set.calendarList, autoImport: set.autoImport },
      feed: feed ? `/api/feed/${feed}.ics` : null,
    });
  }

  if (req.method === "GET" && p === "/api/calendar/events") {
    const id = q("profile");
    if (!/^[a-z0-9-]+$/.test(id || "")) return send(res, 400, { error: "Bad profile" });
    const c = await calendarEvents(id, { force: q("force") === "1" });
    return send(res, 200, { linked: c.linked, fetched: c.fetched || null, events: c.events });
  }

  if (req.method === "POST" && p === "/api/assistant") {
    const body = await readJson(req);
    const db = await readProfiles();
    const prof = db.profiles.find((x) => x.id === body.profile);
    if (!prof) return send(res, 400, { error: "Pick a profile first" });
    const apiKey = await secrets.get(pdir(prof.id), "claudeKey");
    if (!apiKey) return send(res, 400, { error: "Add your Claude API key first: ⋯ → Claude assistant.", needKey: true });
    const history = (Array.isArray(body.messages) ? body.messages : []).filter((m) => ["user", "assistant"].includes(m?.role) && typeof m.text === "string" && m.text.trim());
    if (!history.length || history.at(-1).role !== "user") return send(res, 400, { error: "Type what Claude should do." });
    const store = {
      load: async () => ({ profile: prof.id, ...(await readData(prof.id)) }),
      save: (s, tasks, label) => writeData(prof.id, { lists: s.lists, filters: s.filters, tasks, base: s.saved, label: `assistant: ${label}`.slice(0, 80) }),
      events: async () => (await calendarEvents(prof.id)).events,
    };
    try { return send(res, 200, await askClaude({ apiKey, store, history, today: isoDay(), name: prof.name })); }
    catch (e) { return send(res, e.status || 502, { error: e.message, ...(e.partial || {}) }); }
  }

  if (req.method === "GET" && p === "/api/events") {
    const id = q("profile");
    if (!/^[a-z0-9-]+$/.test(id || "")) return send(res, 400, { error: "Bad profile" });
    const text = await readFile(eventsFile(id), "utf8").catch(() => "");
    const lines = text.trim().split("\n").filter(Boolean).slice(-Math.min(1000, Number(q("limit")) || 200));
    return send(res, 200, { events: lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).reverse() });
  }

  if (req.method === "GET" && /^\/api\/feed\/[\w-]{20,}\.ics$/.test(p)) {
    // a secret link a calendar app can subscribe to (Proton: Add calendar → From URL). It must be reachable by the
    // calendar's servers, so it only works once Planner is hosted; on this PC it serves downloads and tests.
    const token = p.slice("/api/feed/".length, -4);
    const db = await readProfiles();
    for (const prof of db.profiles) {
      if ((await secrets.get(pdir(prof.id), "feedToken")) !== token) continue;
      res.writeHead(200, { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      return res.end(toICS(await readTasks(prof.id), { name: `Planner · ${prof.name}` }));
    }
    return send(res, 404, { error: "Not found" });
  }

  if (req.method === "GET" && p === "/api/calendar.ics") {
    // every open task with a date, for Google Calendar, Proton Calendar, Outlook or Apple Calendar (import the file)
    const db = await readProfiles();
    const prof = db.profiles.find((x) => x.id === q("profile")) || db.profiles.find((x) => x.id === db.active);
    if (!prof) return send(res, 404, { error: "No profile" });
    res.writeHead(200, { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": `attachment; filename="planner-${prof.id}.ics"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    return res.end(toICS(await readTasks(prof.id), { name: `Planner · ${prof.name}` }));
  }

  if (req.method === "POST" && p === "/api/profiles") {
    const body = await readJson(req);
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
  }

  if (req.method === "POST" && p === "/api/avatar") {
    const body = await readJson(req);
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
  }
  if (req.method === "GET" && p.startsWith("/api/avatar/")) {
    const [id, file] = p.slice("/api/avatar/".length).split("/");
    if (!/^[a-z0-9-]+$/.test(id) || !/^avatar\.(png|jpg|webp|gif)$/.test(file || "")) return send(res, 404, { error: "Not found" });
    return await serveFile(res, join(PDIR, id), file);
  }
  return send(res, 404, { error: "Not found" });
}

const server = createServer(async (req, res) => {
  if (shield(req, res)) return;   // privacy headers, robots.txt, no scrapers, human-pace limit for anyone but this PC
  try {
    const blocked = guard(req, { port: PORT, header: HEADER });
    if (blocked) return send(res, 403, { error: blocked });
    const url = new URL(req.url, `http://localhost:${PORT}`);
    if (url.pathname.startsWith("/api/storage") && await storageRoutes(req, res, url.pathname, STORE, { send: (r, st, b) => send(r, st, b), readJson })) return;
    if (url.pathname.startsWith("/api/")) return await api(req, res, url);
    if (url.pathname.startsWith("/shared/")) {
      const rel = decodeURIComponent(url.pathname.slice("/shared/".length));
      if (!/^(design|js)\//.test(rel)) return send(res, 403, "Forbidden", "text/plain; charset=utf-8");
      return await serveFile(res, SHARED, rel);
    }
    let rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    if (!rel || rel.endsWith("/")) rel += "index.html";
    if (/^(data|tests|lib|node_modules)\//.test(rel) || /^package(-lock)?\.json$/.test(rel) || /^(server|mcp)\.mjs$/.test(rel)) return send(res, 403, "Forbidden", "text/plain; charset=utf-8");
    return await serveFile(res, ROOT, rel);
  } catch (err) {
    if (err.code === "ENOENT") return send(res, 404, "Not found", "text/plain; charset=utf-8");
    console.error(err);
    send(res, err.status || 500, { error: err.message });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Planner: http://localhost:${PORT}`);
  console.log(`Data folder: ${DATA}`);
});
