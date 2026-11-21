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
import { mkdir, writeFile, appendFile, readFile, rename } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { send, readJson, serveFile, guard } from "../../shared/node/http.mjs";
import { writeAtomic, readJsonFile } from "../../shared/node/files.mjs";
import { cleanTask, cleanLists, cleanFilters, diffTasks, purgeTrash, toICS, setLists } from "./js/core.mjs";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)));
const SHARED = resolve(ROOT, "..", "..", "shared");
const DATA = join(ROOT, "data");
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
  return { lists, filters: cleanFilters(file.filters), tasks: (file.tasks || []).map(cleanTask).filter(Boolean) };
}
const readTasks = async (id) => (await readData(id)).tasks;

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
    const before = await readData(body.profile);
    const lists = setLists(Array.isArray(body.lists) ? cleanLists(body.lists) : before.lists);
    const tasks = purgeTrash(body.tasks.slice(0, 20000).map(cleanTask).filter(Boolean));
    const changes = diffTasks(before.tasks, tasks);
    const listsChanged = JSON.stringify(before.lists) !== JSON.stringify(lists);
    if (listsChanged) changes.push({ op: "lists", id: "-", title: `${lists.length} lists` });
    const filters = Array.isArray(body.filters) ? cleanFilters(body.filters) : before.filters;
    if (JSON.stringify(before.filters) !== JSON.stringify(filters)) changes.push({ op: "filters", id: "-", title: `${filters.length} filters` });
    await writeAtomic(tasksFile(body.profile), json({ v: 2, saved: new Date().toISOString(), lists, filters, tasks }));
    if (changes.length) {
      const at = new Date().toISOString(), why = str(body.label, 80);
      await appendFile(eventsFile(body.profile), changes.map((c) => JSON.stringify({ at, why, ...c })).join("\n") + "\n", "utf8");
    }
    return send(res, 200, { ok: true, count: tasks.length, changes: changes.length });
  }

  if (req.method === "GET" && p === "/api/events") {
    const id = q("profile");
    if (!/^[a-z0-9-]+$/.test(id || "")) return send(res, 400, { error: "Bad profile" });
    const text = await readFile(eventsFile(id), "utf8").catch(() => "");
    const lines = text.trim().split("\n").filter(Boolean).slice(-Math.min(1000, Number(q("limit")) || 200));
    return send(res, 200, { events: lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).reverse() });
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
  try {
    const blocked = guard(req, { port: PORT, header: HEADER });
    if (blocked) return send(res, 403, { error: blocked });
    const url = new URL(req.url, `http://localhost:${PORT}`);
    if (url.pathname.startsWith("/api/")) return await api(req, res, url);
    if (url.pathname.startsWith("/shared/")) {
      const rel = decodeURIComponent(url.pathname.slice("/shared/".length));
      if (!/^(design|js)\//.test(rel)) return send(res, 403, "Forbidden", "text/plain; charset=utf-8");
      return await serveFile(res, SHARED, rel);
    }
    let rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    if (!rel || rel.endsWith("/")) rel += "index.html";
    if (/^(data|tests)\//.test(rel) || /^(server|mcp)\.mjs$/.test(rel)) return send(res, 403, "Forbidden", "text/plain; charset=utf-8");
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
