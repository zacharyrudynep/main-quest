// lib/safeMode.js — the "egress safe mode" kill switch.
//
// When ON, the app stops every non-essential Supabase read so you can glide under the Free
// egress cap (or ride out a near-limit scare) with the site still up. It's controlled two
// ways, both independent of Supabase so they work even if the project is throttled:
//   1) EGRESS_SAFE_MODE=1 env var  → forces it on at boot (change needs a redeploy).
//   2) a flag file on the server   → toggled instantly from /break-glass or the admin, no
//      redeploy. Default path /tmp/mq_safe_mode (set SAFE_MODE_FILE to a persistent volume
//      path if you want it to survive redeploys).
import fs from "fs";

const FILE = process.env.SAFE_MODE_FILE || "/tmp/mq_safe_mode";
const envOn = () => process.env.EGRESS_SAFE_MODE === "1" || String(process.env.EGRESS_SAFE_MODE).toLowerCase() === "true";
let _cache = { on: null, at: 0 };
const TTL = 5000; // re-check the flag file at most every 5s (avoids a stat() per request)

export function isSafeMode() {
  if (envOn()) return true;
  const now = Date.now();
  if (_cache.on !== null && now - _cache.at < TTL) return _cache.on;
  let on = false;
  try { on = fs.existsSync(FILE); } catch (e) {}
  _cache = { on, at: now };
  return on;
}

// "env" = forced by env var (can't be toggled off from the UI), "toggle" = flag file, null = off.
export function safeModeSource() {
  if (envOn()) return "env";
  try { if (fs.existsSync(FILE)) return "toggle"; } catch (e) {}
  return null;
}

export function setSafeMode(on) {
  try {
    if (on) fs.writeFileSync(FILE, String(Date.now()));
    else { try { fs.unlinkSync(FILE); } catch (e) {} }
  } catch (e) {}
  _cache = { on: !!on, at: Date.now() };
  return isSafeMode();
}