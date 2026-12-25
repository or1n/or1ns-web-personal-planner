// The change log (events.jsonl): kept small, rotated, and only its end is read.
import { appendFile, open, rename, stat } from "node:fs/promises";

export const MAX_LOG = 5 * 1024 * 1024;
const TAIL = 2 * 1024 * 1024;

/** A repeating task's history grows each round: log only the newest round, not the whole list again. */
export const slim = (c) => (c.fields?.log?.length > 1 ? { ...c, fields: { ...c.fields, log: c.fields.log.slice(-1) } } : c);

export async function appendEvents(file, rows, max = MAX_LOG) {
  const size = await stat(file).then((s) => s.size, () => 0);
  if (size > max) await rename(file, file.replace(/\.jsonl$/, ".1.jsonl")).catch(() => {});   // one older file is kept
  await appendFile(file, rows.map((r) => JSON.stringify(slim(r))).join("\n") + "\n", "utf8");
}

/** The newest `limit` entries, newest first. */
export async function tailEvents(file, limit) {
  let fh;
  try { fh = await open(file, "r"); } catch (e) { if (e.code === "ENOENT") return []; throw e; }
  try {
    const { size } = await fh.stat();
    const buf = Buffer.alloc(Math.min(size, TAIL));
    await fh.read(buf, 0, buf.length, size - buf.length);
    const lines = buf.toString("utf8").split("\n").filter(Boolean);
    if (size > buf.length) lines.shift();   // the first line is cut in half
    return lines.slice(-limit).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).reverse();
  } finally { await fh.close(); }
}
export const clampLimit = (v) => Math.max(1, Math.min(1000, Math.floor(Number(v)) || 200));
