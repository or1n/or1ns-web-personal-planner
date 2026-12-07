# Planner

<!-- shared:begin -->
> **How this is made.** I'm a software developer (or1n). I build and learn in the open and use AI coding assistants, mainly Claude (Anthropic), to draft, review and explain code. I design, test and decide every change myself. This is stated openly.
<!-- shared:end -->

Your lists and a day list, per person, built on the shared UI in `../../../shared`. It runs locally and keeps its data on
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
  - **Time plan:** tasks with an estimate get a start and end time, in your order, from now; the bar shows when you will be done. When you tick one off, the time since the previous finish is what it took (the first of the day counts as its estimate), the times after it move, and the bar shows how far over or under plan you are. Finished tasks show planned → took; fix "Took (min)" in the details.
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

## Calendar: Proton Calendar (or any .ics link)

⋯ → **Calendar (Proton)**. Research (Nov 2026): Proton Calendar has **no public API and no CalDAV**, and Proton Mail Bridge
does not cover the calendar. So no app can log in to it or write to it. These two routes work, with no password:

1. **Proton → Planner (read):** in Proton Calendar on the web, open Settings → Calendars → your calendar → Share →
   Share with anyone → Create link (Full view). Paste that link in Planner. The link is a secret and is stored encrypted.
   Events then show in My Day and the Week, with **+** to turn one into a task. Tasks made from events follow later
   changes of title and date. Optionally, every event of the next 14 days becomes a task by itself.
   Planner re-reads the link every 10 minutes and on Refresh. The server only fetches public https addresses
   (no local network), with a 15 s timeout and a 5 MB limit.
2. **Planner → Proton (tasks in your calendar):** make a secret subscribe link in the same dialog. In Proton Calendar,
   choose + Add calendar → Add calendar from URL. Proton refreshes subscribed calendars every few hours on its own schedule.
   Proton's servers must be able to reach the link, so this needs Planner on a public address (see Publishing).
   Until then, **Download .ics** and import it (Proton: Settings → Import).

If Proton ever ships CalDAV or an API, `lib/` is the place for a two-way sync; tasks already keep `ext.uid` to match events.

## Publishing (free, open source)

Before Planner goes on a public address:
- add sign-in per person (for example passkeys or email links). Profiles are not accounts yet, and the server trusts this PC;
- run it behind HTTPS and add the public host to the shared `guard` allow-list;
- set `PLANNER_MASTER_KEY` and keep `data/` out of the web root and backups that others can read;
- add rate limits on `/api/settings`.
`server.mjs` already refuses other sites' requests, never serves `data/`, `lib/` or `node_modules/`, and keeps secrets out of the page.

## Calendars

Use **⋯ → Add to calendar (.ics)**. It makes a file with every open task that has a date, as all-day events with their repeat rule. Import it into:
- Google Calendar: Settings → Import & export
- Proton Calendar: Settings → Import
- Outlook or Apple Calendar.

The file is a one-time copy; see the roadmap for live sync.

## Roadmap (the data is ready for these)

1. ~~Plan the week~~, ~~subtasks/checklists~~ and ~~saved filters~~: done in v3.
2. **Time-blocking:** a start time and length per task. `estimate_min` exists. Then compare estimated and actual time, with a timer that writes the actual time.
3. **Live calendar sync:**
   - a subscribable `.ics` URL, which needs the server reachable by the calendar, so hosting with a secret link;
   - then two-way sync through the Google Calendar API, or CalDAV for Proton, Apple and Fastmail.
4. **Subtasks or checklist steps:** progress could come from the steps.
5. **Offline and installable:** a service worker, and IndexedDB as the local store. The manifest is already in place.
6. **Statistics:** from `events.jsonl` and the repeat logs: streaks, done per list per week, and estimate accuracy.
7. **Data access:** the clean JSON schema and change log are ready for an API.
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
