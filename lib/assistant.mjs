// "Ask Claude" inside Planner: the person's own message runs through Claude with the Planner tools (lib/tools.mjs).
// Each person brings their own Claude API key (console.anthropic.com → API keys), stored encrypted on the server;
// the page never sees it. Free and open-source friendly: nobody pays for anyone else's use.
// The official SDK is loaded on first use, so Planner itself still runs without it (npm install adds it).
import { makeTools } from "./tools.mjs";

export const MODEL = "claude-opus-5-5";
let sdk = null;
async function loadSdk() {
  if (sdk) return sdk;
  try {
    const [{ default: Anthropic }, { betaTool }] = await Promise.all([import("@anthropic-ai/sdk"), import("@anthropic-ai/sdk/helpers/beta/json-schema")]);
    return (sdk = { Anthropic, betaTool });
  } catch {
    const e = new Error("The Claude SDK is not installed. Run: npm install (in the planner folder), then restart Planner.");
    e.status = 501;
    throw e;
  }
}

function systemPrompt(today, name) {
  return `You are the assistant inside Planner, a personal task app. You help ${name || "the person"} plan and keep their tasks.
Today is ${today} (${new Date(today).toLocaleDateString("en-GB", { weekday: "long" })}); dates are YYYY-MM-DD in their time zone.
Start with planner_overview unless the request is trivial. Use list ids from it; lists nest (e.g. Military › Vault).
When you add tasks, put each in the best-fitting list, give realistic estimates (estimate_min) and checklist steps when the work has parts.
When planning a day, use plan_tasks with the ids in the order they should be done.
The calendar is read-only: you can read events with calendar_events, never write them.
Do what was asked without asking for confirmation, except before moving more than 10 tasks or moving tasks to the bin when not asked.
Finish with a short summary in the person's language: what you changed, as a plain list. No tables, no headings.`;
}

/** Runs one request. history: [{ role: "user"|"assistant", text }]. Returns { reply, tools: [names], changed }. */
export async function ask({ apiKey, store, history, today, name }) {
  const { Anthropic, betaTool } = await loadSdk();
  const client = new Anthropic({ apiKey, maxRetries: 2, timeout: 120_000 });
  const used = [];
  let changed = false;
  const tools = makeTools(store).map((t) => betaTool({
    name: t.name, description: t.description, inputSchema: t.inputSchema,
    run: async (input) => {
      used.push(t.name);
      try {
        const out = await t.run(input || {});
        if (!t.readOnly) changed = true;
        return JSON.stringify(out);
      } catch (e) { return `Error: ${e.message}`; }
    },
  }));
  const messages = history.slice(-20).map((m) => ({ role: m.role, content: String(m.text).slice(0, 8000) }));
  try {
    const final = await client.beta.messages.toolRunner({
      model: MODEL,
      max_tokens: 16000,
      thinking: { type: "adaptive" },
      output_config: { effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default", // a declined request is re-run on a fallback model instead of stopping
      system: systemPrompt(today, name),
      tools,
      max_iterations: 15,
      messages,
    });
    if (final.stop_reason === "refusal") return { reply: "Claude declined this request. Try asking it differently.", tools: used, changed };
    const reply = final.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
    return { reply: reply || (changed ? "Done." : "No reply."), tools: used, changed };
  } catch (e) {
    // most specific first: a wrong key, rate or credit limits, then server and network trouble
    const msg = e instanceof Anthropic.AuthenticationError ? "The Claude API key was not accepted. Check it in ⋯ → Claude assistant."
      : e instanceof Anthropic.PermissionDeniedError ? "This API key may not use this model. Check your Claude Console account."
      : e instanceof Anthropic.RateLimitError ? "Claude is busy or your usage limit was reached. Try again in a minute."
      : e instanceof Anthropic.BadRequestError && /credit/i.test(e.message) ? "Your Claude API account has no credit left (console.anthropic.com → Billing)."
      : e instanceof Anthropic.APIConnectionError ? "Claude could not be reached. Check the internet connection."
      : e instanceof Anthropic.APIError && e.status >= 500 ? "Claude is unavailable right now. Try again shortly."
      : e?.message || "Claude could not be reached.";
    const err = new Error(msg);
    err.status = e instanceof Anthropic.AuthenticationError ? 400 : 502;
    err.partial = { tools: used, changed };
    throw err;
  }
}

/** A cheap check that a key works: lists the models it can use. */
export async function testKey(apiKey) {
  const { Anthropic } = await loadSdk();
  const client = new Anthropic({ apiKey, maxRetries: 0, timeout: 15_000 });
  const m = await client.models.retrieve(MODEL);
  return m.display_name || MODEL;
}
