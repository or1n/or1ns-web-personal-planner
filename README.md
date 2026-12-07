# Planner (personal, local task and day planner)

<!-- shared:begin -->
> **How this is made.** I'm a software developer (or1n). I build and learn in the open and use AI coding assistants, mainly Claude (Anthropic), to draft, review and explain code. I design, test and decide every change myself. This is stated openly.
<!-- shared:end -->

Nested lists, a day plan, a week view, checklists and saved filters. Runs on this PC and keeps your data here.

## Quick start
1. Requires Node.js 20+.
2. Double-click **`Start Planner.cmd`**, then open http://localhost:8780.
3. Tests: `node --test tests/core.test.mjs`

## Features
- Nested lists with colours and default repeats
- My Day, Week (drag to plan), undo and history
- Checklists, priorities, quick add (`#list !1 fri ~30m`)
- Saved filters and calendar export (.ics)

## How it is built
- **Language:** JavaScript (ES modules), Node.js built-ins only. Rules live in `js/core.mjs` with no DOM, so they are tested on their own.
- **Storage:** JSON per profile, with an append-only change log.
- **Interface:** plain HTML/CSS using the shared web styling (`../../shared`).

## More
Full guide (calendar links, publishing, roadmap, ideas): [docs/GUIDE.md](docs/GUIDE.md)
