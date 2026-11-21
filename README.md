# Planner

Your lists and a day list, per person, built on the shared UI in `../../shared`. It runs locally and keeps its data on
this PC.

**Start:** double-click `Start Planner.cmd` (or run `node server.mjs`), then open http://localhost:8780.
**Test:** `node --test tests/core.test.mjs`

## What it does

- **Lists, as a tree you edit yourself** (per person):
  - Work · Military, with PV 101 Ststcie, Vault and Engineering inside
  - Work · Monoframe
  - Volunteer, with BC Helmbloem inside
  - Creative, Chores, Wishlist & shopping, To do quick, Ideas
  - Weekly and Daily: new tasks there repeat by themselves (lists inside inherit this).
  - **+ New list**, the pen on a list (or right-click it) or **Edit list**: name, place (any depth), colour, priority,
    default repeat, move up/down, add a list inside, delete. On delete, tasks move to the parent list and inner lists move up a level. Undo works.
  - A list shows its own tasks and those of every list inside it. The fold arrow hides inner lists.
  - **Colours:** only top-level lists pick a colour. Lists inside get lighter or darker shades of it (`core.listColor`), so a section stays one colour family.
- **Week (W):** seven day columns (Monday first, ‹ › to move between weeks) with open tasks on their planned or due day; late ones show on today.
  Drag a task onto a day to plan it, or back to **Not planned yet** (tasks without a date). Each day shows how many tasks and the minutes estimated. Finished tasks and repeat rounds show on the day they were done.
- **Filters:** saved views across lists, in the side bar under Filters. A filter picks lists (with their sub-lists), a minimum priority,
  a date rule (late, due today, within 7 days, has or has no date) and words. It starts with "High priority" and "Military this week".
- **Checklist:** steps inside a task. With steps, progress follows the ticked share; all ticked finishes the task, and a repeating task starts each round with fresh steps.
- **Priority** per task (none/low/medium/high; `!` key, `!1`–`!3` in quick add) and per list (suggested first on My Day).
- **Sort** per view (your order, priority, due date) and **search** across every list (F).
- **My Day:** the day list.
  - You pick tasks from any list (the sun button or T, or drag a task onto My Day).
  - Tasks due today or late show up there by themselves.
  - Anything left unfinished moves on to the next day.
  - Below the list, "Add from your lists" suggests tasks: those due soon first, then quick ones.
- **Per task:**
  - done or not done; a repeating task logs the round and moves to its next date;
  - progress in % (slider, 0/25/50/75/100, or the [ and ] keys); 100% finishes the task;
  - repeat: every day, every weekday, every week or every month;
  - later: tomorrow (P) or next week (Shift+P);
  - due date, an estimate in minutes and notes;
  - the bin: tasks are kept there for 30 days, then removed. Restore them, or delete them for good.
- **People:** each person has their own lists, day and bin, with a picture. Empty edges are cut off with shared `image.mjs`. The first profile is Orin.
- **Undo and redo** for every change (Ctrl+Z / Ctrl+Y), plus a change history on the server.

## Keyboard (press ? in the app)

N or / add · 0–9 views · ↑↓ / J K select · Enter details · F2 rename · X or Space done · T My Day · P / Shift+P later ·
[ ] progress · R repeat · ! priority · F search · Alt+↑↓ move · Delete bin · U restore · Esc close.

**Quick add** reads what you type: `Buy paint #creative fri every week ~1h30m`
- list: the start of any list name or word, e.g. `#mil`, `#vault`, `#eng`, `#pv`, `#bc`, `#mono`, `#shop`
- priority: `!1` high, `!2` medium, `!3` low
- date: `today`, `tomorrow`, a weekday, `next week` or `2026-12-24`
- repeat: `daily`, `weekdays`, `weekly`, `monthly` or `every 2 weeks`
- estimate: `~30m`

The hint next to the box shows how it was read before you press Enter.

## How it is built

| File | What |
| --- | --- |
| `js/core.mjs` | All rules, with no DOM: the list tree (`cleanLists` repairs loops and unknown parents), the task schema (file v2: `{ v, lists, tasks }`; v1 files upgrade on read), repeats, prolong, progress, bin, My Day, suggestions, quick-add parser, `.ics` export, `cleanTask` (checks every task), `diffTasks` (for the history). The same file runs in the browser, on the server and in the tests. |
| `js/app.mjs` | The page. Every change goes through `change(label, fn)`: one undo step, an instant redraw, then a quiet save. |
| `server.mjs` | Profiles, avatars, tasks, `events.jsonl` (append-only change log), `calendar.ics`. Uses the shared `http.mjs` guard, so it answers only on this PC and only to its own page. |
| `css/app.css` | Planner's own colours (ink and teal, gold for today) set through the shared tokens. Each list has a hue. |
| `data/` | Git-ignored. `profiles.json`, then `profiles/<id>/tasks.json` and `events.jsonl`. |

**From shared:**
- `tokens`, `layout`, `components`: including `.profile-btn`, `.avatar` and `.ico`, which were added to shared for this app.
- `ui` (theme), `tooltip`, `feedback` (toasts with Undo), `dialog`, `history` (undo), `drag` (reorder) and `image` (avatars).

## Assistants (MCP)

`mcp.mjs` is an MCP server (stdio, Node built-ins only). It lets Claude or any MCP client read and plan your tasks
through the running Planner server, so the page, undo and the change history stay in step. Changes show in the history
as "assistant: …". It never deletes for good; the most it does is move a task to the bin.

Tools: `planner_overview`, `list_tasks` (day, week, a list, a filter or search), `add_task` (quick-add text such as
`Agenda #bc fri !1 ~45m`, plus steps), `update_task`, `complete_task`, `plan_tasks` (put tasks on a day),
`checklist` (add, tick, remove steps), `move_to_bin`.

Connect it (the Planner server must be running):
- Claude Code: `claude mcp add planner -- node "C:/Users/orinm/work-files/web-apps/personal/planner/mcp.mjs"`
- Claude Desktop: Settings → Developer → Edit config, then add
  `"planner": { "command": "node", "args": ["C:/Users/orinm/work-files/web-apps/personal/planner/mcp.mjs"] }` under `mcpServers`.
- Options: `PLANNER_PROFILE` (a profile id; the default is the active one), `PLANNER_URL`.

Try asking: "Plan my week from my Military and BC tasks", "What is late?", "Add a checklist for the PV borrel".

## Calendars

Use **⋯ → Add to calendar (.ics)**. It makes a file with every open task that has a date, as all-day events with their repeat rule. Import it into:
- Google Calendar: Settings → Import & export
- Proton Calendar: Settings → Import
- Outlook or Apple Calendar.

The file is a one-time copy; see the roadmap for live sync.

## Roadmap (the data is ready for these)

1. ~~Plan the week~~, ~~subtasks/checklists~~, ~~saved filters~~ and ~~agent hooks (MCP)~~: done in v3.
2. **Time-blocking:** a start time and length per task. `estimate_min` exists. Then compare estimated and actual time, with a timer that writes the actual time.
3. **Live calendar sync:**
   - a subscribable `.ics` URL, which needs the server reachable by the calendar, so hosting with a secret link;
   - then two-way sync through the Google Calendar API, or CalDAV for Proton, Apple and Fastmail.
4. **Subtasks or checklist steps:** progress could come from the steps.
5. **Offline and installable:** a service worker, and IndexedDB as the local store. The manifest is already in place.
6. **Statistics:** from `events.jsonl` and the repeat logs: streaks, done per list per week, and estimate accuracy.
7. **Agent hooks:** the clean JSON schema and change log are ready for an API or MCP tool, so an assistant can add or plan tasks.
8. ~~Own lists~~: done in v2 (tree, colour, priority, per profile).
9. **Saved filters / smart lists:** e.g. "all high priority across Military", stored like lists with a query.
10. **Shared lists:** BC Helmbloem or PV with other people, which needs sync and an owner per list.

## Ideas taken from other apps

| Idea | From |
| --- | --- |
| My Day with suggestions | Microsoft To Do |
| Natural-language quick add and keyboard-first use | Todoist and Things |
| Daily planning from a backlog, and planned against done | Sunsama |
| Progress per task and repeat logs | TickTick habits |
| Activity history | Asana and ClickUp |
| Local-first data with export | Obsidian-style tools |
