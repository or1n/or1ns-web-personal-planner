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

![Planner with the example profile](docs/screenshots/00-app.png)

All screenshots use the built-in example profile "jane-doe": made-up lists and tasks. Open it with `?profile=jane-doe`; it does not change who is active.

**Stack.** Front end: plain ES modules drawn with lit-html (Trusted Types and a strict CSP), flat non-pixel theme. Back end: the Personal suite server (Node 26, `node:http`) on port 8780, saving to local JSON files. Secrets are encrypted with AES-256-GCM.

**Coding methods.** Plain ES modules with lit-html under Trusted Types, one versioned JSON file per profile, the shared guard and a per-app write header; the demo profile is built in.

<!-- showcase:end -->

Nested lists, a day plan, a week view, checklists and saved filters, per person. Runs on this PC; the data stays here.

## Screenshots

Dark theme, menu on the left, 1440 x 900. Demo profile jane-doe only; example email addresses are covered with black boxes.

Planner: lists on the left, My Day in the middle, with the demo profile Jane Doe.

<img src="docs/screenshots/planner.png" width="900" alt="Planner">

Wide screens: the same page at 1440 and 3840 wide.

<img src="docs/screenshots/planner-1440.png" width="900" alt="Planner at 1440 wide">

<img src="docs/screenshots/planner-3840.png" width="900" alt="Planner at 3840 wide">

## Features

### My Day
A day plan with a progress bar, planned times and the tasks you can pull in from your lists.

<img src="docs/screenshots/f1-my-day.png" width="900" alt="My Day">

### Lists and saved filters
Nested lists with their own colours and priority, and saved filters.

<img src="docs/screenshots/f2-lists-filters.png" width="240" alt="Lists and filters">

### Week
Drag tasks onto a day; tasks without a date wait underneath.

<img src="docs/screenshots/f3-week.png" width="900" alt="Week">

### A list
Everything in a list and its sub-lists, with due dates and estimates.

<img src="docs/screenshots/f4-list.png" width="900" alt="A list">

### Task details
Notes, steps, priority, estimate, repeat and the log of finished rounds.

<img src="docs/screenshots/f5-task-detail.png" width="400" alt="Task details">

### Calendars
Import and export of `.ics` files, and calendar feeds from links you add, fetched safely by the server.

### Your data
Separate data per person (profile), an audit trail of every create, update and purge, encrypted calendar links, and an installable app window.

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

## Your data and the example profile
A fresh clone needs no real data: the app opens the shipped example profile **Jane Doe (jane-doe)** (a made-up person with invented tasks). Your own data is saved outside this repository, in the Personal user data folder on your computer, and is never committed (`data/` is git-ignored; `tests/profile-guard.test.mjs` fails if a tracked file looks like saved profile data).


Layout: page width and breakpoints come from the shared library (container queries follow the menu); the app sets no width of its own.

Language and theme: English and Dutch through the suite toggle; the shell strings come from `shared/js/i18n-shell.mjs`, the language and theme choice from `shared/js/suite-prefs.mjs` (suite defaults in `shared/js/suite-config.mjs`), the same mechanism as Monoframe.

Language: the page text is in `js/i18n-strings.mjs` (English and Dutch, one key per string) and drawn with `t("key")` on the shared i18n module; the language is the suite's (`suite_lang` cookie, set before first paint by `/shared/js/boot-prefs.js`). `tests/i18n.test.mjs` checks that every key exists in both languages with the same placeholders, that none is unused, and that no new hard-coded English appears in the templates (`tests/i18n-allowlist.json`, may only shrink). Your own data is never translated.
