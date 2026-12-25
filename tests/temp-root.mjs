// A throwaway data root for tests that import server.mjs. The app folder is made first, so nothing is copied in
// from an older location: a test never sees stored data.
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const ROOT = mkdtempSync(join(tmpdir(), "planner-test-"));
export const DATA = join(ROOT, "PersonalSuite", "planner");
mkdirSync(DATA, { recursive: true });
process.env.MSC_DATA_ROOT = ROOT;
delete process.env.PLANNER_MASTER_KEY;
process.on("exit", () => rmSync(ROOT, { recursive: true, force: true }));
