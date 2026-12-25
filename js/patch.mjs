// Saving only what changed: the page keeps a snapshot of the last confirmed save, the server merges the difference.

/** id -> the task as text, as last saved. */
export const snapshot = (tasks) => new Map(tasks.map((t) => [t.id, JSON.stringify(t)]));

/** The tasks that are new or different since `sent`, and the ids that are gone. */
export const diffSince = (sent, tasks, now = snapshot(tasks)) => ({
  changed: tasks.filter((t) => sent.get(t.id) !== now.get(t.id)),
  removed: [...sent.keys()].filter((id) => !now.has(id)),
});

/** The stored list with a difference applied. Safe to apply twice. */
export function applyPatch(stored, changed = [], removed = []) {
  const byId = new Map(stored.map((t) => [t.id, t]));
  for (const t of changed) if (t && typeof t.id === "string") byId.set(t.id, t);
  for (const id of removed) byId.delete(id);
  return [...byId.values()];
}
