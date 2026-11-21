// Per-person secrets (the Claude API key, the calendar link), encrypted at rest with AES-256-GCM.
// The master key is made once in data/.master-key (git-ignored, never served). The page never gets a secret back:
// only whether it is set and its last 4 characters. On a shared host, set PLANNER_MASTER_KEY (64 hex chars) instead
// of the file, so the key and the data are not stored together.
import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

export function secretStore(dataDir) {
  const keyFile = `${dataDir}/.master-key`;
  let key = null;
  async function master() {
    if (key) return key;
    if (/^[0-9a-f]{64}$/i.test(process.env.PLANNER_MASTER_KEY || "")) return (key = Buffer.from(process.env.PLANNER_MASTER_KEY, "hex"));
    try { key = Buffer.from((await readFile(keyFile, "utf8")).trim(), "hex"); }
    catch {
      key = randomBytes(32);
      await mkdir(dirname(keyFile), { recursive: true });
      await writeFile(keyFile, key.toString("hex"), { mode: 0o600 });
    }
    return key;
  }
  const fileOf = (profileDir) => `${profileDir}/secrets.enc`;
  async function readAll(profileDir) {
    try {
      const [iv, tag, data] = (await readFile(fileOf(profileDir), "utf8")).split(".").map((x) => Buffer.from(x, "base64"));
      const d = createDecipheriv("aes-256-gcm", await master(), iv);
      d.setAuthTag(tag);
      return JSON.parse(Buffer.concat([d.update(data), d.final()]).toString("utf8"));
    } catch { return {}; }
  }
  async function writeAll(profileDir, obj) {
    const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", await master(), iv);
    const data = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()]);
    await mkdir(profileDir, { recursive: true });
    await writeFile(fileOf(profileDir), [iv, c.getAuthTag(), data].map((b) => b.toString("base64")).join("."), { mode: 0o600 });
  }
  return {
    get: async (dir, name) => (await readAll(dir))[name] ?? null,
    set: async (dir, name, value) => { const all = await readAll(dir); if (value == null || value === "") delete all[name]; else all[name] = value; await writeAll(dir, all); },
    hint: (v) => (v ? `…${String(v).slice(-4)}` : null),
  };
}
