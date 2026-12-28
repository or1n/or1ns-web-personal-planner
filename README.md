# Planner

**Lists, a day plan and a week plan, kept on your PC**

![Node 26](https://img.shields.io/badge/Node_26-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white) ![lit-html](https://img.shields.io/badge/lit--html-324FFF?style=flat-square&logo=lit&logoColor=white) ![no build step](https://img.shields.io/badge/no_build_step-555555?style=flat-square) [![Apache 2.0](https://img.shields.io/badge/licence-Apache_2.0-blue?style=flat-square)](LICENSE)

[What it does](#what-it-does) · [Features](#features) · [How it is built](#how-it-is-built) · [Run](#run) · [Security](#security) · [Credits](#credits-and-licence)

<img src="docs/screenshots/planner.png" width="900" alt="Planner">

## What it does

- Nested lists, checklists, repeats and saved filters.
- A My Day view and a week view with calendar feeds.
- A separate **To buy** list: products per category, several shop offers with price and link, and a bought mark; paste a product link to fill in the name, shop and price.
- Quick add: `#list !1 fri ~30m`.

Screenshots use the built-in demo profile `jane-doe`; dark theme.

### More screenshots

Wide screens: the same page at 1440 and 3840 wide.

<img src="docs/screenshots/planner-1440.png" width="900" alt="Planner">

<img src="docs/screenshots/planner-3840.png" width="900" alt="Planner">

## Features

| Feature | What you get |
| --- | --- |
| **My Day** | A day plan with a progress bar, planned times and the tasks you can pull in from your lists. |
| **Lists and saved filters** | Nested lists with their own colours and priority, and saved filters. |
| **Week** | Drag tasks onto a day; tasks without a date wait underneath. |
| **A list** | Everything in a list and its sub-lists, with due dates and estimates. |
| **Task details** | Notes, steps, priority, estimate, repeat and the log of finished rounds. |
| **Calendars** | Import and export of `.ics` files, and calendar feeds from links you add, fetched safely by the server. |
| **Your data** | Separate data per person (profile), an audit trail of every create, update and purge, encrypted calendar links, and an installable app window. |
| **Calendar feed** | A secret `.ics` link to your open tasks, which you can renew or switch off. |
| **Export and import** | All tasks as JSON. |

### Feature screenshots

<table>
<tr>
<td valign="top"><b>My Day</b><br><br><img src="docs/screenshots/f1-my-day.png" width="511" alt="My Day"></td>
<td valign="top"><b>Lists and saved filters</b><br><br><img src="docs/screenshots/f2-lists-filters.png" width="127" alt="Lists and saved filters"></td>
</tr>
</table>

**Week**

<img src="docs/screenshots/f3-week.png" width="511" alt="Week">

<table>
<tr>
<td valign="top"><b>A list</b><br><br><img src="docs/screenshots/f4-list.png" width="511" alt="A list"></td>
<td valign="top"><b>Task details</b><br><br><img src="docs/screenshots/f5-task-detail.png" width="234" alt="Task details"></td>
</tr>
</table>

## How it is built

<img src="docs/diagrams/how-it-works.svg" width="900" alt="How Planner works">

| Layer | How |
| --- | --- |
| **Front end** | Plain ES modules drawn with lit-html; Trusted Types and a strict Content-Security-Policy; styling from the shared library only; flat theme, English and Dutch |
| **Back end** | Personal suite server on port 8780, plain `node:http`, no packages |
| **Data** | One versioned JSON file per profile plus an append-only event log; atomic writes, and a 409 instead of an overwrite when another tab saved first |
| **Speed** | Fingerprinted files cached for a year, ETag revalidation (304), gzip and brotli |
| **Safety** | Shared server guard: security headers, cross-site write check, rate limit with timed blocks; secrets encrypted with AES-256-GCM; calendar fetches refuse private addresses |
| **Quality** | `node:test` files next to the code; type check, lint, raw-HTML and secret scan before every release |

### Coding notes

- **One rules file for browser, server and tests.** `js/core.mjs` (task model, repeats, quick-add parser `#list !1 fri ~30m`, diffs, trash purge, .ics export and import) has no DOM and no Node imports, so the same file runs in all three places.
- **Storage is per profile, with an audit trail.** `tasks.json` per profile (schema v2) plus an append-only `events.jsonl` of every create, update and purge. Writes are written atomically (`writeAtomic`), one at a time per server, and carry the `saved` stamp the page read; if another tab saved first the server answers 409 and the page reloads instead of overwriting.
- **Secrets are encrypted at rest.** Calendar links and similar settings go through `lib/secrets.mjs` (AES-256-GCM, random IV); the rest of the settings are plain JSON.
- **Server-side fetch of calendar URLs is guarded.** `server.mjs` resolves the host first and refuses private and link-local addresses (SSRF check), refuses redirects, times out after 15 s and keeps a small in-memory cache per profile.
- **Calendar feeds without a page.** `/api/feed/*` and `/api/calendar.ics` have no Referer, so the suite server hands them to the planner by name.
- **Installable page.** `manifest.webmanifest` makes it an app window; there is no service worker.
- **Shared UI.** Drawn with lit-html through `shared/js/view.mjs` (Trusted Types is on), styling from `shared/design`.

## Run

Needs Windows 11 or any OS with **Node 26**, inside the [web apps checkout](https://github.com/or1n/or1ns-web-apps) (it provides `shared/`).

Double-click `Start Planner.cmd`, or start the Personal suite, then open `http://localhost:8780/planner/`:

```powershell
node personal/tray/server.mjs
```

## Security

Listens on this PC only; writes need the app's own header and a local Origin. Your data is saved outside the repository.

Report a problem privately through this repository's GitHub security advisories.

## Related

**Personal suite:** [Resume Builder](https://github.com/or1n/or1ns-web-personal-resume) · [Invoices](https://github.com/or1n/or1ns-web-personal-invoices) · [Expense Splitter](https://github.com/or1n/or1ns-web-personal-splitter) · [Home Inventory](https://github.com/or1n/or1ns-web-personal-home-inventory) · [App Inventory](https://github.com/or1n/or1ns-web-personal-app-inventory) · [Tray](https://github.com/or1n/or1ns-web-personal-tray)

[All repositories](https://github.com/or1n/or1ns-web-apps) · [Shared UI library](https://github.com/or1n/or1ns-web-shared)

## Credits and licence

Code and design by or1n, under the [Apache License 2.0](LICENSE) ([NOTICE](NOTICE)). Third-party material is listed in [CREDITS.md](CREDITS.md) and keeps its own terms.

<!-- shared:begin -->
> [!NOTE]
> **How this is made.** I'm a software developer (or1n). I build and learn in the open and use AI coding assistants, mainly Claude (Anthropic), to draft, review and explain code. I design, test and decide every change myself.
<!-- shared:end -->
