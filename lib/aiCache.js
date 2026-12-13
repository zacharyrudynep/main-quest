// lib/aiCache.js — small on-disk cache for AI results, so asking for the exact same thing
// twice (same resume + same job + same keywords, or the same company blurb) returns the
// saved answer instead of paying Gemini again. Entries live as one JSON file each in a
// folder next to the snapshot (the persistent /data volume) and expire after `ttlDays`.
// Best-effort: any disk problem just means "not cached".
import fs from "fs";
import path from "path";
import crypto from "crypto";

const DIR = process.env.AI_CACHE_DIR
  || (process.env.SNAPSHOT_FILE ? path.join(path.dirname(process.env.SNAPSHOT_FILE), "mq_ai_cache") : path.join(process.cwd(), ".mq_ai_cache"));
const MAX_FILES = 5000;

export const aiCacheKey = (...parts) => crypto.createHash("sha256").update(parts.map((p) => (typeof p === "string" ? p : JSON.stringify(p ?? null))).join("\u0000")).digest("hex");

const fileFor = (key) => path.join(DIR, `${String(key).replace(/[^a-f0-9]/gi, "").slice(0, 64)}.json`);

export function aiCacheGet(key) {
  try {
    const o = JSON.parse(fs.readFileSync(fileFor(key), "utf8"));
    if (!o || !o.exp || o.exp < Date.now()) return null;
    return o.v;
  } catch (e) { return null; }
}

export function aiCacheSet(key, value, ttlDays = 30) {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    const f = fileFor(key), tmp = f + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify({ exp: Date.now() + ttlDays * 86400000, v: value }));
    fs.renameSync(tmp, f);
    if (Math.random() < 0.02) prune();
  } catch (e) { /* not cached — fine */ }
}

// Drop expired entries; if still over MAX_FILES, drop the oldest.
function prune() {
  try {
    const now = Date.now();
    const files = fs.readdirSync(DIR).filter((n) => n.endsWith(".json")).map((n) => {
      const p = path.join(DIR, n);
      try { const st = fs.statSync(p); const o = JSON.parse(fs.readFileSync(p, "utf8")); return { p, t: st.mtimeMs, exp: (o && o.exp) || 0 }; } catch (e) { return { p, t: 0, exp: 0 }; }
    });
    const live = [];
    for (const f of files) { if (f.exp < now) { try { fs.unlinkSync(f.p); } catch (e) {} } else live.push(f); }
    if (live.length > MAX_FILES) live.sort((a, b) => a.t - b.t).slice(0, live.length - MAX_FILES).forEach((f) => { try { fs.unlinkSync(f.p); } catch (e) {} });
  } catch (e) {}
}