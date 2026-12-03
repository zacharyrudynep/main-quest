// lib/safeMode.js — the "egress safe mode" kill switch.
//
// When ON, the app stops every non-essential Supabase read so you can glide under the Free
// egress cap (or ride out a near-limit scare) with the site still up. Controlled two ways,
// both independent of Supabase so they work even if the project is throttled:
//   1) EGRESS_SAFE_MODE=1 env var  → forces it on (change needs a redeploy).
//   2) a flag file on disk          → toggled instantly from /break-glass, no redeploy.
//
// IMPORTANT (persistence): the flag file must live on a PERSISTENT, shared volume, or it is
// lost on every container restart/redeploy (and not shared across replicas). Set
// SAFE_MODE_FILE to a path on a mounted volume, e.g. /data/mq_safe_mode. The /tmp default is
// ephemeral — fine for a quick test, but a redeploy wipes it. Once it's on a real volume,
// turning it on STAYS on until you explicitly turn it off again.
import fs from "fs";

const FILE = process.env.SAFE_MODE_FILE || "/tmp/mq_safe_mode";
const envOn = () => process.env.EGRESS_SAFE_MODE === "1" || String(process.env.EGRESS_SAFE_MODE).toLowerCase() === "true";

// Cache the last known value; on a transient fs error we KEEP it rather than assume OFF, so
// a hiccup can never silently disable safe mode.
let _cache = { on: false, at: 0 };
const TTL = 5000;

function fileExists() { try { return fs.existsSync(FILE); } catch (e) { return null; } } // null = couldn't tell

export function isSafeMode() {
  if (envOn()) return true;
  const now = Date.now();
  if (now - _cache.at < TTL) return _cache.on;
  const ex = fileExists();
  const on = (ex === null) ? _cache.on : ex; // read error → preserve last known
  _cache = { on, at: now };
  return on;
}

export function safeModeSource() {
  if (envOn()) return "env";
  return isSafeMode() ? "toggle" : null;
}

export function setSafeMode(on) {
  try {
    if (on) fs.writeFileSync(FILE, String(Date.now()));
    else { try { fs.unlinkSync(FILE); } catch (e) {} }
  } catch (e) {}
  _cache = { on: !!on, at: Date.now() };
  return isSafeMode();
}