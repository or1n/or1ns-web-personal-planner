// Export and import of everything (tasks, lists, filters) and the calendar feed link. No DOM.
import * as core from "./core.mjs";

export const exportData = (profile, { tasks, lists, filters }, now = new Date()) =>
  ({ app: "planner", schema: core.SCHEMA, exported: now.toISOString(), profile, lists, filters, tasks });

/** Merge a file into what is here: unknown lists and filters are added, tasks by id (the newer one wins). */
export function mergeImport(data, { tasks, lists, filters }) {
  const extra = (have, more) => (Array.isArray(more) ? more.filter((x) => x && !have.some((h) => h.id === x.id)) : []);
  const theirs = Array.isArray(data?.lists) && data.lists.length ? core.cleanLists(data.lists) : [];
  const allLists = core.cleanLists([...lists, ...extra(lists, theirs)]);
  const theirFilters = Array.isArray(data?.filters) ? core.cleanFilters(data.filters) : [];
  const allFilters = core.cleanFilters([...filters, ...extra(filters, theirFilters)]);
  const before = core.LISTS;
  core.setLists(allLists);   // cleanTask checks each task against the lists, so they come first
  let incoming;
  try { incoming = (Array.isArray(data) ? data : data?.tasks || []).map(core.cleanTask).filter(Boolean); }
  finally { core.setLists(before); }
  if (!incoming.length) throw new Error("No tasks found in that file.");
  const mine = new Map(tasks.map((t) => [t.id, t]));
  let added = 0, newer = 0;
  for (const t of incoming) {
    const m = mine.get(t.id);
    if (!m) { mine.set(t.id, t); added++; } else if (t.updated > m.updated) { mine.set(t.id, t); newer++; }
  }
  return { lists: allLists, filters: allFilters, tasks: [...mine.values()], added, newer, total: incoming.length };
}

/** The full subscribe link for a feed path from the server ("/api/feed/x.ics"), relative to the page. */
export const feedLink = (path, pageUrl) => (path ? new URL(path.replace(/^\/+/, ""), pageUrl).href : "");
