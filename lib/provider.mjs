// What the Personal hub may read from this app (docs: personal/hub/README.md): counts and dates only, never names, titles or amounts.
// Read only. `folder` is one profile's data folder; null when there is nothing there. Planner: open tasks and their due dates.
import { join } from "node:path";
import { readJsonFile } from "../../../shared/node/files.mjs";

export async function overview(folder) {
  const data = await readJsonFile(join(folder, "tasks.json"), null);
  if (!data) return null;
  const open = (data.tasks || []).filter((t) => !t.done_at && !t.deleted_at);
  return { counts: [{ key: "openTasks", n: open.length }], due: open.filter((t) => t.due).map((t) => ({ date: String(t.due), key: "task" })) };
}
