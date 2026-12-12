// lib/snapshotStore.js — a process-local cache of the gzipped job-board snapshot.
//
// WHY: the board snapshot is a multi-MB blob. Previously the web server re-read it from
// Supabase every time the build-snapshot cron rewrote it (~every 10-25 min) — on Free tier
// that one path alone could approach the 5 GB/month egress cap. But the cron runs in the
// SAME Next process as the web server (it's an HTTP route on this app), so it can hand the
// snapshot over in-memory. The web server then serves every visitor from RAM and touches
// Supabase for the snapshot essentially never (only a cold start before the first cron run).
//
// A small on-disk copy makes it survive a web-server restart without waiting for the next
// cron. Point SNAPSHOT_FILE at a mounted/persistent volume to also survive redeploys; the
// default /tmp path is wiped on redeploy, which just costs one Supabase read on next boot.
import fs from "fs";

const FILE = process.env.SNAPSHOT_FILE || "/tmp/mq_snapshot.json";
let MEM = null;        // { gz, updatedAt(ms) }
let _fileMtime = 0;    // mtime of the disk copy MEM was last synced with
let _statAt = 0;
const STAT_EVERY_MS = 5000;

// Next can bundle a separate copy of this module per route, so the in-memory MEM set by
// the cron isn't guaranteed to be the same MEM /api/jobs/cache or the SEO pages read. The
// disk copy is the shared source of truth: every reader checks (cheaply, at most every
// 5s) whether the file is newer than what it holds and reloads it. Without this, a route
// with a stale copy fell back to re-reading the multi-MB blob from Supabase.
function fileMtime() { try { return fs.statSync(FILE).mtimeMs; } catch (e) { return 0; } }

// Called by the build-snapshot cron (and the client-POST fallback) right after it writes
// the snapshot to Supabase, so the web server has the fresh blob with no round trip.
export function setSnapshot(gz, updatedAtMs) {
  if (!gz) return;
  MEM = { gz, updatedAt: updatedAtMs || Date.now() };
  try { const tmp = FILE + ".tmp"; fs.writeFileSync(tmp, JSON.stringify(MEM)); fs.renameSync(tmp, FILE); _fileMtime = fileMtime(); } catch (e) { /* disk optional */ }
}

// Returns { gz, updatedAt } or null. Memory first (zero cost), refreshed from the disk
// copy when another module instance/process wrote a newer one; null if we have neither.
export function getSnapshot() {
  const now = Date.now();
  if (MEM && MEM.gz && now - _statAt < STAT_EVERY_MS) return MEM;
  _statAt = now;
  const mt = fileMtime();
  if (mt && mt > _fileMtime) {
    try {
      const obj = JSON.parse(fs.readFileSync(FILE, "utf8"));
      if (obj && obj.gz && (!MEM || (obj.updatedAt || 0) >= (MEM.updatedAt || 0))) MEM = { gz: obj.gz, updatedAt: obj.updatedAt || 0 };
      _fileMtime = mt;
    } catch (e) { /* partial write or no copy yet — keep MEM */ }
  }
  return (MEM && MEM.gz) ? MEM : null;
}