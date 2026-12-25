// The request handler, called directly (no listening server) on a temporary data root.
import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { DATA } from "./temp-root.mjs";
import { staticRel } from "../lib/static.mjs";
const { handler } = await import("../server.mjs");

function call(url, body) {
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), {
    method: body === undefined ? "GET" : "POST", url, socket: { remoteAddress: "127.0.0.1" },
    headers: { host: "localhost:8780", "content-type": "application/json", "x-planner-app": "1" },
  });
  return new Promise((done, fail) => {
    const chunks = [], headers = {};
    const res = {
      statusCode: 200, headersSent: false,
      setHeader: (k, v) => { headers[k.toLowerCase()] = v; }, hasHeader: (k) => k.toLowerCase() in headers, getHeader: (k) => headers[k.toLowerCase()], removeHeader: (k) => { delete headers[k.toLowerCase()]; },
      writeHead(status) { this.statusCode = status; this.headersSent = true; return this; },
      write: (c) => chunks.push(Buffer.from(c)), on() {}, once() {}, emit() {},
      end(c) { if (c) chunks.push(Buffer.from(c)); const text = Buffer.concat(chunks).toString("utf8"); let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ } done({ status: this.statusCode, text, json }); },
    };
    handler(req, res).catch(fail);
  });
}

test("only the page's own files are served: case, backslash and encoded traversal are refused", async () => {
  await mkdir(DATA, { recursive: true });
  for (const p of ["/data/profiles.json", "/DATA/profiles.json", "/Data/profiles.json", "/data%5Cprofiles.json", "/data%5cprofiles.json",
    "/x%2f..%2fdata/profiles.json", "/js/..%2fdata%2fprofiles.json", "/js%5C..%5Cdata%5Cprofiles.json", "/js/..%2fserver.mjs",
    "/LIB/secrets.mjs", "/Server.mjs", "/server.mjs.", "/package.json", "/tests/core.test.mjs", "/data./profiles.json", "/data%20/profiles.json", "/%E0%A4%A", "/data::$DATA"]) {
    const r = await call(p);
    assert.equal(r.status, 403, p);
  }
  assert.equal((await call("/index.html")).status, 200);
  assert.equal(staticRel("/"), "index.html");
  for (const p of ["/js/app.mjs", "/css/app.css", "/assets/icon.svg", "/manifest.webmanifest"]) assert.equal(staticRel(p), p.slice(1));
});

test("a save keeps lists and filters, and a stale page is refused", async () => {
  const made = await call("/api/profiles", { action: "create", name: "Test" });
  const id = made.json.active;
  const lists = [{ id: "quick", name: "Quick" }, { id: "own", name: "Own" }];
  const tasks = [{ id: "t1", title: "A", list: "own" }];
  const first = await call("/api/tasks", { profile: id, base: null, writer: "a", lists, filters: [], tasks, label: "x" });
  assert.equal(first.status, 200);
  const stored = JSON.parse(await readFile(join(DATA, "profiles", id, "tasks.json"), "utf8"));
  assert.equal(stored.lists[1].id, "own");
  assert.equal(stored.tasks[0].list, "own");
  assert.equal((await call("/api/tasks", { profile: id, base: null, writer: "b", tasks: [] })).status, 409);
  // the same page's closing save may carry the old stamp of its own save in flight
  assert.equal((await call("/api/tasks", { profile: id, base: null, writer: "a", tasks })).status, 200);
});

test("a profile folder that exists is never reused, and an unreadable task file is an error", async () => {
  await mkdir(join(DATA, "profiles", "old"), { recursive: true });
  await writeFile(join(DATA, "profiles", "old", "tasks.json"), JSON.stringify({ tasks: [{ id: "k", title: "keep" }] }));
  const made = await call("/api/profiles", { action: "create", name: "Old" });
  assert.equal(made.json.active, "old-2");
  await mkdir(join(DATA, "profiles", "old-2x", "tasks.json"), { recursive: true });
  const db = JSON.parse(await readFile(join(DATA, "profiles.json"), "utf8"));
  db.profiles.push({ id: "old-2x", name: "Broken" });
  await writeFile(join(DATA, "profiles.json"), JSON.stringify(db));
  assert.equal((await call("/api/state?profile=old-2x")).status, 500);
});

test("a bad calendar link is not stored", async () => {
  const id = "old";
  const db = JSON.parse(await readFile(join(DATA, "profiles.json"), "utf8"));
  db.profiles.push({ id, name: "Cal" });
  await writeFile(join(DATA, "profiles.json"), JSON.stringify(db));
  const bad = await call("/api/settings", { profile: id, calendarUrl: "https://127.0.0.1/a.ics" });
  assert.equal(bad.status, 400);
  assert.equal((await call(`/api/settings?profile=${id}`)).json.calendar.linked, false);
});
