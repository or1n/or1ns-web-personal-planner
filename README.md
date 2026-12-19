# Planner (or1ns-web-personal-planner)

**Lists, a day plan and a week plan, kept on this PC**

<!-- shared:begin -->
> **How this is made.** I'm a software developer (or1n). I build and learn in the open and use AI coding assistants, mainly Claude (Anthropic), to draft, review and explain code. I design, test and decide every change myself. This is stated openly.
<!-- shared:end -->

<!-- showcase:begin -->

[![Open repo](https://img.shields.io/badge/Open%20repo-or1ns--web--personal--planner-2ea043?style=for-the-badge&logo=github)](https://github.com/or1n/or1ns-web-personal-planner)

**MSClassic:** [Hub (Wiki)](https://github.com/or1n/or1ns-web-msclassic-hub) · [Sin Builder](https://github.com/or1n/or1ns-web-msclassic-sin-builder) · [Scroll Lab](https://github.com/or1n/or1ns-web-msclassic-scroll-lab) · [Market](https://github.com/or1n/or1ns-web-msclassic-market) · [NX Portfolio](https://github.com/or1n/or1ns-web-msclassic-nx-portfolio) · [Chrome extension](https://github.com/or1n/or1ns-web-msclassic-market-chromium-extension) · [Tray](https://github.com/or1n/or1ns-web-msclassic-tray)  
**Personal:** [Planner](https://github.com/or1n/or1ns-web-personal-planner) · [Resume Builder](https://github.com/or1n/or1ns-web-personal-resume) · [Invoices](https://github.com/or1n/or1ns-web-personal-invoices) · [Expense Splitter](https://github.com/or1n/or1ns-web-personal-splitter) · [App Inventory](https://github.com/or1n/or1ns-web-personal-app-inventory) · [Tray](https://github.com/or1n/or1ns-web-personal-tray)  
**Monoframe:** [Monoframe site](https://github.com/or1n/or1ns-web-monoframe)  
**Shared base:** [Shared UI/UX library](https://github.com/or1n/or1ns-web-shared)

**Theme.** A flat, non-pixel theme with its own loading screen (percent, time left). The pixel-art style is only for the MapleStory Classic web apps, MWatch and the Chrome extension.

### How Planner works

![How Planner works](docs/diagrams/how-it-works.svg)

### Screenshots

**Stack.** Front end: plain ES modules drawn with lit-html (Trusted Types and a strict CSP), flat non-pixel theme. Back end: the Personal suite server (Node 26, `node:http`) on port 8780, saving to local JSON files. Secrets are encrypted with AES-256-GCM.

#### My Day

Today's tasks, suggested first, with priority and progress (dummy data).

<img src="docs/screenshots/01-my-day.png" width="900" alt="My Day">

#### Lists and filters

Lists, filters and the week plan.

<img src="docs/screenshots/02-lists.png" width="240" alt="Lists and filters">

#### Light theme

The same page in the light theme.

<img src="docs/screenshots/99-light.png" width="900" alt="Light theme">

Dark theme, transparent PNG, one isolated element, rounded corners, tight crop; one light-theme shot per repo.

<!-- showcase:end -->

Nested lists, a day plan, a week view, checklists and saved filters, per person. Runs on this PC; the data stays here.

## Features

### Plan your tasks
- Nested lists and checklists.
- Quick add with a short syntax such as `#list !1 fri ~30m`.
- Repeating tasks.
- A trash that purges old items.

### Day and week
- A day plan (My Day) and a week view.
- Saved filters.

### Calendars
- Import and export of `.ics` files.
- Calendar feeds from links you add, fetched safely by the server.

### Your data
- Separate data per person (profile).
- Every create, update and purge is kept in an audit trail.
- Calendar links are stored encrypted.
- Installable as an app window.

## Quick start
1. Needs Node.js 20 or newer.
2. Double-click **`Start Planner.cmd`** (starts the Personal suite), then open http://localhost:8780/planner/.
3. Tests: `node --test tests/`

## How it works and how it is coded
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
