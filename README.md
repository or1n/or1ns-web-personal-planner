# Planner (or1ns-web-personal-planner)

<!-- shared:begin -->
> **How this is made.** I'm a software developer (or1n). I build and learn in the open and use AI coding assistants, mainly Claude (Anthropic), to draft, review and explain code. I design, test and decide every change myself. This is stated openly.
<!-- shared:end -->

Nested lists, a day plan, a week view, checklists and saved filters, per person. Runs on this PC; the data stays here.

## Quick start
1. Needs Node.js 20 or newer.
2. Double-click **`Start Planner.cmd`** (starts the Personal suite), then open http://localhost:8780/planner/.
3. Tests: `node --test tests/`

## What is different in this repo
- **One rules file for browser, server and tests.** `js/core.mjs` (task model, repeats, quick-add parser `#list !1 fri ~30m`, diffs, trash purge, .ics export and import) has no DOM and no Node imports, so the same file runs in all three places.
- **Storage is per profile, with an audit trail.** `tasks.json` per profile (schema v2) plus an append-only `events.jsonl` of every create, update and purge. Writes are written atomically (`writeAtomic`), one at a time per server, and carry the `saved` stamp the page read; if another tab saved first the server answers 409 and the page reloads instead of overwriting.
- **Secrets are encrypted at rest.** Calendar links and similar settings go through `lib/secrets.mjs` (AES-256-GCM, random IV); the rest of the settings are plain JSON.
- **Server-side fetch of calendar URLs is guarded.** `server.mjs` resolves the host first and refuses private and link-local addresses (SSRF check), refuses redirects, times out after 15 s and keeps a small in-memory cache per profile.
- **Calendar feeds without a page.** `/api/feed/*` and `/api/calendar.ics` have no Referer, so the suite server hands them to the planner by name.
- **Installable page.** `manifest.webmanifest` makes it an app window; there is no service worker.
- **Shared UI.** Drawn with lit-html through `shared/js/view.mjs` (Trusted Types is on), styling from `shared/design`.

## Security
Served by the Personal suite on 127.0.0.1:8780. The shared guard runs first (CSP, rate limit for non-host clients), writes need the `x-planner-app` header and a local Origin.

## More
Full guide (calendar links, publishing, roadmap, ideas): [docs/GUIDE.md](docs/GUIDE.md)
