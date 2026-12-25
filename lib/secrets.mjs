// Per-person secrets (the calendar link, the feed token), encrypted at rest with AES-256-GCM.
// The master key is made once in data/.master-key (git-ignored, never served). The page never gets a secret back:
// only whether it is set and its last 4 characters. On a shared host, set PLANNER_MASTER_KEY (64 hex chars) instead
// of the file, so the key and the data are not stored together.
// Only a missing file counts as "nothing yet": a read or decrypt error is thrown, so nothing is overwritten.
import { randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { writeAtomic } from "../../../shared/node/files.mjs";

const missing = (e) => { if (e.code !== "ENOENT") throw e; return null; };

export function secretStore(dataDir) {
  const keyFile = `${dataDir}/.master-key`;
  let key = null;
  async function readKey() {
    const text = await readFile(keyFile, "utf8").catch(missing);
    if (text == null) return null;
    const k = Buffer.from(text.trim(), "hex");
    if (k.length !== 32) throw new Error("The master key file is damaged.");
    return k;
  }
  async function master() {
    if (key) return key;
    if (/^[0-9a-f]{64}$/i.test(process.env.PLANNER_MASTER_KEY || "")) return (key = Buffer.from(process.env.PLANNER_MASTER_KEY, "hex"));
    let k = await readKey();
    if (!k) {
      k = randomBytes(32);
      await mkdir(dirname(keyFile), { recursive: true });
      try { await writeFile(keyFile, k.toString("hex"), { mode: 0o600, flag: "wx" }); }
      catch (e) { if (e.code !== "EEXIST") throw e; k = await readKey(); }
    }
    return (key = k);
  }
  const fileOf = (profileDir) => `${profileDir}/secrets.enc`;
  async function readAll(profileDir) {
    const text = await readFile(fileOf(profileDir), "utf8").catch(missing);
    if (text == null) return {};
    const [iv, tag, data] = text.split(".").map((x) => Buffer.from(x, "base64"));
    const d = createDecipheriv("aes-256-gcm", await master(), iv);
    d.setAuthTag(tag);
    return JSON.parse(Buffer.concat([d.update(data), d.final()]).toString("utf8"));
  }
  async function writeAll(profileDir, obj) {
    const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", await master(), iv);
    const data = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()]);
    await mkdir(profileDir, { recursive: true });
    await writeAtomic(fileOf(profileDir), [iv, c.getAuthTag(), data].map((b) => b.toString("base64")).join("."));
  }
  let queue = Promise.resolve();
  return {
    get: async (dir, name) => (await readAll(dir))[name] ?? null,
    set(dir, name, value) {
      const run = queue.then(async () => {
        const all = await readAll(dir);
        if (value == null || value === "") delete all[name]; else all[name] = value;
        await writeAll(dir, all);
      });
      queue = run.catch(() => {});
      return run;
    },
    hint: (v) => (v ? `…${String(v).slice(-4)}` : null),
  };
}
