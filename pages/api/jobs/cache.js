import zlib from "zlib";
import { supabaseAdmin } from "../../../lib/supabaseAdmin";
import { rateLimit, getClientIp } from "../../../lib/rateLimit";
// First-seen posted-date stamping lives in a shared module so the build-snapshot cron
// (the authoritative writer) and this client-POST fallback use the exact same logic.
import { applyFirstSeen, getFirstSeenDiag, SEEN_ID, REG_VERSION, GRACE_MS } from "../../../lib/firstSeen";
// Process-local snapshot cache shared with the build-snapshot cron (same Next process), so
// serving the board needs no Supabase read — see lib/snapshotStore.js.
import { getSnapshot, setSnapshot } from "../../../lib/snapshotStore";
import { isSafeMode } from "../../../lib/safeMode";

// Raise Next.js's default 1MB API body limit — the compressed snapshot can be a few MB.
// (Stays under Vercel's hard 4.5MB request cap.)
export const config = { api: { bodyParser: { sizeLimit: "4mb" } } };

// Shared 15-minute snapshot of the whole job board, stored gzip-compressed (base64) so it
// stays well under Vercel's 4.5MB request/response limit. The client compresses before POST
// and decompresses after GET; this route just stores/returns the compressed blob. Cache
// errors never break the board — the client falls back to a normal live fetch.
// 30 min so the board still treats the snapshot as fresh with the build-snapshot cron
// running every ~25 min (instead of every ~10). Job feeds barely change faster than
// that, so the only cost is new postings showing up a few minutes later — in exchange
// for ~2.5x fewer full board rebuilds (less server work + outbound ATS fetching).
const TTL_MS = 30 * 60 * 1000;

// The snapshot itself now lives in lib/snapshotStore (shared in-process with the cron that
// writes it), so the board is served from RAM/disk with no Supabase egress. We only reach
// back to Supabase as a cold-start / degraded fallback: when we have no local snapshot, or
// the local one is old enough that the cron may not be updating THIS process (e.g. it got
// split into a separate container). That fallback is throttled to once per MEM_TTL and is
// itself change-gated (reads the tiny updated_at before the heavy blob).
const MEM_TTL = 60 * 1000;
const STALE_FALLBACK_MS = 20 * 60 * 1000; // local snapshot older than this → try Supabase
let _fbUpdatedAt = 0;   // updated_at(ms) of the last blob we pulled from Supabase
let _fbCheckedAt = 0;   // last time we attempted the Supabase fallback
let _rawBuf = null, _rawFor = 0; // decoded gzip bytes of the current snapshot (for ?raw=1)

// Validate an incoming compressed snapshot before we store it, so a bad actor can't
// poison the shared cache. Layered + safe:
//  1) must be valid base64 and start with the gzip magic bytes (1f 8b),
//  2) if it decompresses in our runtime, it must be a non-empty object (the client
//     sends a company→jobs map), and it must not be a decompression bomb.
// If decompression throws for a non-size reason (runtime/env quirk), we DON'T block the
// write — steps (1) already rejected obvious garbage, and the happy path must never break.
function looksLikeSnapshot(gz) {
  let raw;
  try { raw = Buffer.from(gz, "base64"); } catch (e) { return false; }
  if (raw.length < 100) return false;
  if (raw[0] !== 0x1f || raw[1] !== 0x8b) return false; // not gzip
  try {
    const out = zlib.gunzipSync(raw, { maxOutputLength: 80 * 1024 * 1024 }); // bomb guard
    const parsed = JSON.parse(out.toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
    if (Object.keys(parsed).length < 10) return false;
  } catch (e) {
    const msg = String((e && (e.code || e.message)) || "");
    if (/TOO_LARGE|maxOutputLength|output length/i.test(msg)) return false; // decompression bomb
    // otherwise: environment couldn't decompress — magic-byte + length checks passed, allow.
  }
  return true;
}

export default async function handler(req, res) {
  try {
    if (req.method === "GET") {
      // Diagnostic: /api/jobs/cache?seen=1 reports the first-seen registry state so we
      // can confirm which version of this file is actually live and what it's doing.
      if (req.query && req.query.seen) {
        res.setHeader("Cache-Control", "no-store");
        try {
          const { data } = await supabaseAdmin.from("job_cache").select("data,updated_at").eq("id", SEEN_ID).single();
          const d = (data && data.data && typeof data.data === "object") ? data.data : {};
          const keys = (d.keys && typeof d.keys === "object") ? d.keys : {};
          let stamped = 0, baseline = 0;
          for (const k in keys) { const e = keys[k]; if (Array.isArray(e) && e[0] > 0) stamped++; else baseline++; }
          return res.status(200).json({
            fileVersion: REG_VERSION,                 // what the DEPLOYED code expects
            registryVersion: d.ver || null,           // what's actually stored
            baselineAt: d.baselineAt || null,
            graceMsLeft: d.baselineAt ? Math.max(0, GRACE_MS - (Date.now() - d.baselineAt)) : null,
            totalKeys: Object.keys(keys).length, stamped, baseline,
            registryUpdatedAt: data && data.updated_at,
            lastRun: getFirstSeenDiag(),                 // what the most recent stamping run (cron or POST) saw/did
          });
        } catch (e) { return res.status(200).json({ error: String((e && e.message) || e) }); }
      }
      // Let browsers (and any CDN in front) cache briefly too.
      res.setHeader("Cache-Control", "public, max-age=60, s-maxage=60");
      const now = Date.now();
      // 1) Serve from the process-local store (filled in-process by the cron). No egress.
      let snap = getSnapshot();
      const localAge = snap ? (now - snap.updatedAt) : Infinity;
      // 2) Fallback to Supabase ONLY when we have nothing local, or the local copy is stale
      //    enough that the cron may not be feeding this process. Throttled + change-gated.
      // Safe mode: never touch Supabase for the board — serve whatever's in the local store.
      if ((!snap || localAge > STALE_FALLBACK_MS) && (now - _fbCheckedAt) > MEM_TTL && !isSafeMode()) {
        _fbCheckedAt = now;
        try {
          const { data: meta, error: metaErr } = await supabaseAdmin.from("job_cache").select("updated_at").eq("id", "live").single();
          if (!metaErr || metaErr.code === "PGRST116") {
            const rowUpdated = (meta && meta.updated_at) ? new Date(meta.updated_at).getTime() : 0;
            // Only pull the heavy blob when it's actually newer than what we last fetched.
            if (rowUpdated > _fbUpdatedAt || !snap) {
              const { data, error } = await supabaseAdmin.from("job_cache").select("data,updated_at").eq("id", "live").single();
              if ((!error || error.code === "PGRST116") && data && data.data && data.data.gz) {
                _fbUpdatedAt = (data.updated_at) ? new Date(data.updated_at).getTime() : rowUpdated;
                setSnapshot(data.data.gz, _fbUpdatedAt); // populate the local store
                snap = getSnapshot();
              }
            }
          }
        } catch (e) { /* keep whatever the store has */ }
      }
      if (snap && snap.gz && snap.updatedAt) {
        const ageMs = Date.now() - snap.updatedAt;
        // ?raw=1 → the board itself as a normal gzip-encoded JSON response: the browser
        // unpacks it natively instead of decoding base64 + gunzipping in JavaScript.
        // Freshness travels in headers (X-MQ-Fresh / X-MQ-Age).
        if (req.query && req.query.raw === "1") {
          if (ageMs >= TTL_MS) { res.setHeader("X-MQ-Fresh", "0"); return res.status(200).json({ fresh: false, note: `stale (${Math.round(ageMs / 1000)}s)` }); }
          if (_rawFor !== snap.updatedAt) { _rawBuf = Buffer.from(snap.gz, "base64"); _rawFor = snap.updatedAt; }
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.setHeader("Content-Encoding", "gzip");
          res.setHeader("Vary", "Accept-Encoding");
          res.setHeader("X-MQ-Fresh", "1");
          res.setHeader("X-MQ-Age", String(ageMs));
          res.setHeader("Content-Length", String(_rawBuf.length));
          return res.status(200).end(_rawBuf);
        }
        if (ageMs < TTL_MS) return res.status(200).json({ fresh: true, gz: snap.gz, ageMs });
        return res.status(200).json({ fresh: false, note: `stale (${Math.round(ageMs / 1000)}s)` });
      }
      return res.status(200).json({ fresh: false, note: "no snapshot yet" });
    }
    if (req.method === "POST") {
      // Writes are rare (TTL-gated), so a tight per-IP cap is safe.
      const rl = await rateLimit(`jobcache:${getClientIp(req)}`, { limit: 10, windowSeconds: 60 });
      if (!rl.allowed) return res.status(429).json({ error: "rate_limited", retryAfter: rl.retryAfter });

      const b = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
      const gz = b.gz;
      if (typeof gz !== "string" || gz.length < 200) return res.status(400).json({ error: "bad payload" });
      if (gz.length > 4000000) return res.status(413).json({ error: `too large (${gz.length})` });
      if (!looksLikeSnapshot(gz)) return res.status(400).json({ error: "invalid snapshot" });
      const { data: cur } = await supabaseAdmin.from("job_cache").select("updated_at").eq("id", "live").single();
      if (cur && cur.updated_at && (Date.now() - new Date(cur.updated_at).getTime()) < TTL_MS) return res.status(200).json({ ok: true, skipped: true });

      // This write is the authoritative ~15-min "scan". Stamp first-seen dates on
      // undated jobs here, then store the stamped snapshot. Anything going wrong
      // (decompress, parse, registry I/O) falls back to the client's original gz
      // so the board is never broken by this feature. Each step is recorded in a
      // diagnostic that ?seen=1 surfaces (via the shared module's getFirstSeenDiag).
      // In practice the build-snapshot cron keeps the cache fresh, so this fallback
      // rarely fires — but when it does it uses the same stamping as the cron.
      let outGz = gz, stamped = false;
      try {
        const raw = Buffer.from(gz, "base64");
        const map = JSON.parse(zlib.gunzipSync(raw, { maxOutputLength: 80 * 1024 * 1024 }).toString("utf8"));
        await applyFirstSeen(map, "post");                // mutates map; throws on Supabase failure
        const reGz = zlib.gzipSync(Buffer.from(JSON.stringify(map))).toString("base64");
        if (reGz.length <= 4000000) { outGz = reGz; stamped = true; } // keep original if re-gzip overflows the cap
      } catch (e) { outGz = gz; stamped = false; }

      const { error: upErr } = await supabaseAdmin.from("job_cache").upsert({ id: "live", data: { gz: outGz }, updated_at: new Date().toISOString() }, { onConflict: "id" });
      if (upErr) return res.status(500).json({ error: "save failed: " + upErr.message });
      // Reflect the new snapshot in the process-local store immediately (no re-read needed).
      const upAt = Date.now();
      setSnapshot(outGz, upAt);
      _fbUpdatedAt = upAt;
      return res.status(200).json({ ok: true, savedBytes: outGz.length, stamped });
    }
    return res.status(405).json({ error: "GET or POST only" });
  } catch (e) {
    return res.status(200).json({ fresh: false, note: "handler error: " + String((e && e.message) || e) });
  }
}