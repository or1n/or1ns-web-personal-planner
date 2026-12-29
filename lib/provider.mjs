// What the Personal hub may read from this app (docs: personal/hub/README.md): counts and dates only, never names, titles or amounts.
// Read only. `folder` is one profile's data folder; null when there is nothing there. Planner: open tasks and their due dates.
import { join } from "node:path";
import { readJsonFile } from "../../../shared/node/files.mjs";
import { searchList } from "../../../shared/js/text.mjs";

export async function overview(folder) {
  const data = await readJsonFile(join(folder, "tasks.json"), null);
  if (!data) return null;
  const open = (data.tasks || []).filter((t) => !t.done_at && !t.deleted_at);
  return { counts: [{ key: "openTasks", n: open.length }], due: open.filter((t) => t.due).map((t) => ({ date: String(t.due), key: "task" })) };
}

/** Search for the Personal hub: the titles of the matching records, newest first. Read only, declared fields. */
export async function search(folder, words, limit) {
  const data = await readJsonFile(join(folder, "tasks.json"), null), buy = await readJsonFile(join(folder, "tobuy.json"), null);
  const tasks = (data?.tasks || []).filter((t) => !t.deleted_at).map((t) => ({ type: "task", id: String(t.id), title: String(t.title), date: String(t.due || ""), hay: [t.title, t.notes] }));
  const products = (buy?.products || []).map((p) => ({ type: "toBuy", id: String(p.id), title: String(p.name), date: "", hay: [p.name, p.category, p.note, ...(p.offers || []).map((o) => o.shop)] }));
  return searchList([...tasks, ...products], words, limit);
}
