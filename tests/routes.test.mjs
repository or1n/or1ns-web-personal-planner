import test from "node:test";
import assert from "node:assert/strict";
import "./temp-root.mjs";
const { apiRoutes } = await import("../server.mjs");

test("planner API is a route table with a validator on every write", () => {
  const rows = apiRoutes.list();
  const have = rows.map((r) => `${r.method} ${r.path}`);
  for (const p of ["GET /api/state", "POST /api/tasks", "GET /api/settings", "POST /api/settings", "GET /api/calendar/events", "GET /api/events", "GET /api/calendar.ics", "POST /api/profiles", "POST /api/avatar", "GET /api/avatar/:id/:file"]) assert.ok(have.includes(p), p);
  assert.ok(rows.some((r) => r.path.startsWith("/api/feed/")));
  for (const r of rows.filter((x) => x.method === "POST")) assert.ok(r.hasBody, `${r.path} has a body validator`);
});
test("the feed route matches a token link only", async () => {
  const hit = [];
  const send = (_q, _r, st, b) => hit.push({ st, b });
  // a path that is not a feed token never reaches a handler
  assert.equal(await apiRoutes.dispatch({ method: "GET", headers: {} }, {}, "/api/feed/short.ics", { send, url: new URL("http://x/api/feed/short.ics") }), false);
  assert.equal(await apiRoutes.dispatch({ method: "DELETE", headers: {} }, {}, "/api/state", { send, url: new URL("http://x/api/state") }), false);
});
