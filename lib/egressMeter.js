// lib/egressMeter.js — a hard egress budget for every SERVER-side Supabase call.
//
// WHY: Supabase Free has no spend cap you can set; when the project goes over 5 GB of
// egress in a billing cycle it gets restricted and the site breaks. This meter counts
// the bytes of every response Supabase sends back to this server (DB, Auth, RPC — the
// service-role client in lib/supabaseAdmin.js routes all of them through meteredFetch),
// and when a daily or per-cycle budget is crossed it flips EGRESS SAFE MODE on by itself.
// Safe mode stops every non-essential read (board fallback, SEO snapshot fallback, alert
// crons, apply counts), so usage flattens out instead of running into the hard cap.
//
// What it does NOT see: queries the BROWSER makes directly to Supabase (sign-in, the
// user's own profile/applications/saved jobs on page load). Those are small per visit,
// which is why the default monthly budget leaves ~1.5 GB of headroom under the 5 GB cap.
//
// Config (all optional, set in Coolify env vars):
//   EGRESS_DAILY_MB    daily budget, default 150   (UTC day, matches Supabase's usage graph)
//   EGRESS_MONTHLY_MB  per-cycle budget, default 3500
//   EGRESS_CYCLE_DAY   day of month your Supabase billing cycle starts, default 1
//   EGRESS_METER_FILE  where the counters persist; put it on the persistent volume
//                      (e.g. /data/mq_egress.json). Defaults next to SAFE_MODE_FILE.
//
// Auto-release: a DAILY trip turns safe mode back off at the next UTC day (if the cycle
// budget is still fine); a CYCLE trip turns it off when the next billing cycle starts.
// Only trips the meter caused are auto-released — a manual "Turn ON" stays on.
// If you manually turn safe mode OFF after a trip, the meter respects that override until
// the period that tripped it rolls over.
import fs from "fs";
import path from "path";
import { isSafeMode, setSafeMode, safeModeSource } from "./safeMode";

const MB = 1024 * 1024;
const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };
const DAILY_BYTES = () => num(process.env.EGRESS_DAILY_MB, 150) * MB;
const CYCLE_BYTES = () => num(process.env.EGRESS_MONTHLY_MB, 3500) * MB;
const CYCLE_DAY = () => Math.min(28, Math.max(1, Math.floor(num(process.env.EGRESS_CYCLE_DAY, 1))));
const FILE = process.env.EGRESS_METER_FILE
  || path.join(path.dirname(process.env.SAFE_MODE_FILE || "/tmp/mq_safe_mode"), "mq_egress.json");
const SAVE_EVERY_MS = 15000;

const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);
function cycleKey(ms) {
  const d = new Date(ms), cd = CYCLE_DAY();
  let y = d.getUTCFullYear(), m = d.getUTCMonth();
  if (d.getUTCDate() < cd) { m -= 1; if (m < 0) { m = 11; y -= 1; } }
  return `${y}-${String(m + 1).padStart(2, "0")}-${String(cd).padStart(2, "0")}`; // cycle start date
}

// State lives in the shared file. Each module instance (Next may bundle a separate copy of
// this module per route) only holds UNSAVED bytes in `pending` and merges them into the
// file on save — fs calls are synchronous and Node is single-threaded, so instances in the
// same process never lose each other's counts.
// File shape: { day, dayBytes, cycle, cycleBytes, byKind:{}, trip:{reason,period,at}|null, override:{reason,period}|null }
let S = null;                       // last state read from / written to the file
let pending = { bytes: 0, byKind: {} };
let _savedAt = 0;

function fresh(now) { return { day: utcDay(now), dayBytes: 0, cycle: cycleKey(now), cycleBytes: 0, byKind: {}, trip: null, override: null }; }

function readFile() {
  try { const o = JSON.parse(fs.readFileSync(FILE, "utf8")); return { ...fresh(Date.now()), ...o, byKind: o.byKind || {} }; }
  catch (e) { return null; }
}

// Roll day/cycle counters on `s` and auto-release trips the meter itself caused.
function roll(s, now) {
  const day = utcDay(now), cyc = cycleKey(now);
  let changed = false;
  if (s.cycle !== cyc) { s.cycle = cyc; s.cycleBytes = 0; s.byKind = {}; changed = true; }
  if (s.day !== day) { s.day = day; s.dayBytes = 0; changed = true; }
  if (changed) {
    if (s.override && s.override.period !== (s.override.reason === "daily" ? s.day : s.cycle)) s.override = null;
    if (s.trip) {
      const still = s.trip.reason === "daily" ? s.trip.period === s.day : s.trip.period === s.cycle;
      if (!still) {
        // Only release if safe mode is on because of us (file toggle, not the env var).
        if (isSafeMode() && safeModeSource() === "toggle") setSafeMode(false);
        s.trip = null;
      }
    }
  }
  return changed;
}

// Merge this instance's pending bytes into the file (read → roll → add → write).
function sync(force) {
  const now = Date.now();
  if (!force && now - _savedAt < SAVE_EVERY_MS) return S;
  _savedAt = now;
  const s = readFile() || S || fresh(now);
  roll(s, now);
  s.dayBytes += pending.bytes; s.cycleBytes += pending.bytes;
  for (const k in pending.byKind) s.byKind[k] = (s.byKind[k] || 0) + pending.byKind[k];
  pending = { bytes: 0, byKind: {} };
  maybeTrip(s, now);
  try { fs.writeFileSync(FILE, JSON.stringify(s)); } catch (e) { /* persistence optional */ }
  S = s;
  return S;
}

function maybeTrip(s, now) {
  if (s.trip) return;
  let reason = null;
  if (s.cycleBytes >= CYCLE_BYTES()) reason = "cycle";
  else if (s.dayBytes >= DAILY_BYTES()) reason = "daily";
  if (!reason) return;
  const period = reason === "daily" ? s.day : s.cycle;
  if (s.override && s.override.reason === reason && s.override.period === period) return; // admin said keep going
  if (isSafeMode()) return; // already on (manual or env) — nothing to do
  setSafeMode(true);
  s.trip = { reason, period, at: now };
  try { console.warn(`[egress] budget exceeded (${reason}): day=${(s.dayBytes / MB).toFixed(1)}MB cycle=${(s.cycleBytes / MB).toFixed(1)}MB -> safe mode ON`); } catch (e) {}
}

// Classify a Supabase URL for the per-kind breakdown (which table / auth / rpc).
function kindOf(url) {
  try {
    const u = new URL(url);
    const p = u.pathname;
    if (p.startsWith("/rest/v1/rpc/")) return "rpc:" + p.slice(13);
    if (p.startsWith("/rest/v1/")) return "db:" + p.slice(9).split("/")[0];
    if (p.startsWith("/auth/")) return "auth";
    if (p.startsWith("/storage/")) return "storage";
    return "other";
  } catch (e) { return "other"; }
}

export function recordBytes(bytes, kind) {
  if (!(bytes > 0)) return;
  pending.bytes += bytes;
  pending.byKind[kind] = (pending.byKind[kind] || 0) + bytes;
  // Sync on the timer, or immediately if this instance's view says a budget may be crossed.
  const s = S || readFile() || fresh(Date.now());
  const projectedDay = (s.day === utcDay(Date.now()) ? s.dayBytes : 0) + pending.bytes;
  const projectedCycle = s.cycleBytes + pending.bytes;
  sync(projectedDay >= DAILY_BYTES() || projectedCycle >= CYCLE_BYTES());
}

// fetch wrapper handed to createClient({ global: { fetch } }). Counts response bytes:
// Content-Length when present (≈ the compressed wire size Supabase bills), otherwise the
// measured body of a clone. Never throws or alters the response.
export async function meteredFetch(input, init) {
  const res = await fetch(input, init);
  try {
    const url = typeof input === "string" ? input : (input && input.url) || "";
    const kind = kindOf(url);
    const len = Number(res.headers.get("content-length"));
    if (Number.isFinite(len) && len > 0) recordBytes(len + 300, kind); // +~headers
    else if (res.body) {
      res.clone().arrayBuffer().then((b) => recordBytes(b.byteLength + 300, kind)).catch(() => {});
    } else recordBytes(300, kind);
  } catch (e) { /* metering must never break a request */ }
  return res;
}

// Called when the admin manually turns safe mode OFF while a trip is active: don't
// re-trip for the rest of that period.
export function acknowledgeOverride() {
  const s = sync(true);
  if (s.trip) {
    s.override = { reason: s.trip.reason, period: s.trip.period }; s.trip = null;
    try { fs.writeFileSync(FILE, JSON.stringify(s)); } catch (e) {}
  }
}

export function egressStatus() {
  const s = sync(true);
  const top = Object.entries(s.byKind).sort((a, b) => b[1] - a[1]).slice(0, 12)
    .map(([k, v]) => ({ kind: k, mb: Math.round((v / MB) * 10) / 10 }));
  return {
    day: s.day, dayMB: Math.round((s.dayBytes / MB) * 10) / 10, dailyBudgetMB: DAILY_BYTES() / MB,
    cycleStart: s.cycle, cycleMB: Math.round((s.cycleBytes / MB) * 10) / 10, cycleBudgetMB: CYCLE_BYTES() / MB,
    trip: s.trip, override: s.override, top, file: FILE,
  };
}