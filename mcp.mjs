#!/usr/bin/env node
// Planner MCP server: lets an assistant (Claude Desktop, Claude Code, any MCP client) read and plan your tasks.
// It speaks MCP over stdio (JSON-RPC 2.0, one message per line) with Node built-ins only, and goes through the
// running Planner server (http://localhost:8780), so the page, the undo history and events.jsonl stay in step.
// The tools are shared with the in-app assistant: lib/tools.mjs.
//
// Add to Claude Code:     claude mcp add planner -- node "<path>/personal/planner/mcp.mjs"
// Claude Desktop config:  { "mcpServers": { "planner": { "command": "node", "args": ["<path>/personal/planner/mcp.mjs"] } } }
// Options (env):          PLANNER_URL (default http://localhost:8780), PLANNER_PROFILE (default: the active profile)
import { createInterface } from "node:readline";
import { makeTools } from "./lib/tools.mjs";

const BASE = process.env.PLANNER_URL || "http://localhost:8780";
const PROFILE = process.env.PLANNER_PROFILE || "";
const VERSION = "1.1.0";

async function http(path, body) {
  let r;
  try {
    r = await fetch(BASE + path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json", "x-planner-app": "1" }, body: JSON.stringify(body) });
  } catch {
    throw new Error(`Planner is not running. Start it with "Start Planner.cmd" (${BASE}).`);
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Planner answered ${r.status}`);
  return j;
}
const store = {
  load: () => http(`/api/state${PROFILE ? `?profile=${encodeURIComponent(PROFILE)}` : ""}`),
  // base = the version it read: the server refuses the write if someone changed the data in between
  save: (s, tasks, label) => http("/api/tasks", { profile: s.profile, base: s.saved, lists: s.lists, filters: s.filters, tasks, label: `assistant: ${label}`.slice(0, 80) }),
  events: async () => (await http(`/api/calendar/events${PROFILE ? `?profile=${encodeURIComponent(PROFILE)}` : ""}`)).events,
};
const TOOLS = makeTools(store);

const text = (v) => ({ content: [{ type: "text", text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });
const out = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
async function handle(m) {
  const { id, method, params = {} } = m;
  if (method === "initialize") {
    return out({ id, result: { protocolVersion: params.protocolVersion || "2025-06-18", capabilities: { tools: {} },
      serverInfo: { name: "planner", version: VERSION },
      instructions: "Planner holds the user's tasks in nested lists, a day plan (My Day) and a week plan, and can read a linked calendar. Call planner_overview first and use list ids from it. Suggest a plan and ask before moving many tasks." } });
  }
  if (method?.startsWith("notifications/")) return;
  if (method === "ping") return out({ id, result: {} });
  if (method === "tools/list") {
    return out({ id, result: { tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, ...(t.readOnly ? { annotations: { readOnlyHint: true } } : {}) })) } });
  }
  if (method === "tools/call") {
    const tool = TOOLS.find((t) => t.name === params.name);
    if (!tool) return out({ id, error: { code: -32602, message: `Unknown tool ${params.name}` } });
    try { return out({ id, result: text(await tool.run(params.arguments || {})) }); }
    catch (e) { return out({ id, result: { ...text(`Error: ${e.message}`), isError: true } }); }
  }
  if (id !== undefined) out({ id, error: { code: -32601, message: `Method not found: ${method}` } });
}
const rl = createInterface({ input: process.stdin });
let chain = Promise.resolve(); // one call at a time, so two writes never race
rl.on("line", (line) => {
  if (!line.trim()) return;
  let m;
  try { m = JSON.parse(line); } catch { return out({ id: null, error: { code: -32700, message: "Parse error" } }); }
  chain = chain.then(() => handle(m)).catch((e) => process.stderr.write(`${e.stack}\n`));
});
