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
let MEM = null; // { gz, updatedAt(ms) }

// Called by the build-snapshot cron (and the client-POST fallback) right after it writes
// the snapshot to Supabase, so the web server has the fresh blob with no round trip.
export function setSnapshot(gz, updatedAtMs) {
  if (!gz) return;
  MEM = { gz, updatedAt: updatedAtMs || Date.now() };
  try { fs.writeFileSync(FILE, JSON.stringify(MEM)); } catch (e) { /* disk optional */ }
}

// Returns { gz, updatedAt } or null. In-process first (zero cost); then the on-disk copy
// (cheap, no egress) on a cold start; null if we have neither yet.
export function getSnapshot() {
  if (MEM && MEM.gz) return MEM;
  try {
    const obj = JSON.parse(fs.readFileSync(FILE, "utf8"));
    if (obj && obj.gz) { MEM = { gz: obj.gz, updatedAt: obj.updatedAt || 0 }; return MEM; }
  } catch (e) { /* no disk copy yet */ }
  return null;
}