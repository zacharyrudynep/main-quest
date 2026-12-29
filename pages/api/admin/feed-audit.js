// /api/admin/feed-audit — owner-only "check every feed right now".
//   GET                     → { state, running }
//   POST { action:"start" } → re-check every configured feed (lib/studios.js) live
//   POST { action:"stop" }
//
// Each platform/slug is fetched through our own /api/jobs/ats (debug, no cache) and sorted
// into: ok · empty (board exists, 0 jobs) · moved (account redirects elsewhere — closed or
// moved platform) · dead (slug doesn't resolve) · blocked (rate-limited / site down) ·
// timeout. Runs in the background; progress is saved next to the snapshot so the page can
// be closed and reopened.
import fs from "fs";
import { requireAdmin } from "../../../lib/adminAuth";
import { ATS_STUDIOS } from "../../../lib/studios";

const FILE = (process.env.SNAPSHOT_FILE || "/tmp/mq_snapshot.json").replace(/[^/\\]+$/, "") + "mq_feed_audit.json";
const SLOW = new Set(["workday", "dayforce", "smartrecruiters", "avature", "phenom", "hrmos"]);
let RUN = null;

const readState = () => { try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch (e) { return null; } };
const writeState = (s) => { try { fs.writeFileSync(FILE + ".tmp", JSON.stringify(s)); fs.renameSync(FILE + ".tmp", FILE); } catch (e) {} };

function feeds() {
  const by = new Map();
  for (const [name, v] of Object.entries(ATS_STUDIOS || {})) {
    if (!v || !v.platform || !v.slug) continue;
    const key = `${v.platform}:${v.slug}`;
    if (!by.has(key)) by.set(key, { key, platform: v.platform, slug: v.slug, studios: [] });
    by.get(key).studios.push(name);
  }
  return [...by.values()];
}

async function check(f) {
  const q = `/api/jobs/ats?platform=${encodeURIComponent(f.platform)}&slug=${encodeURIComponent(f.slug)}&debug=1`;
  const t0 = Date.now();
  const bases = [`http://127.0.0.1:${process.env.PORT || 3000}`, process.env.NEXT_PUBLIC_SITE_URL || "https://mainquestjobs.com"];
  for (const b of bases) {
    try {
      const r = await fetch(b + q, { signal: AbortSignal.timeout(SLOW.has(f.platform) ? 180000 : 60000) });
      if (!r.ok) continue;
      const j = await r.json();
      const ms = Date.now() - t0;
      const atts = (j.attempts || []).filter((a) => a.url);
      const statuses = [...new Set(atts.map((a) => a.status || (a.error ? "network" : "")).filter(Boolean))].join("/");
      const n = (j.jobs && j.jobs.length) || 0;
      if (n > 0) return { status: "ok", count: n, ms, detail: j.partial ? `partial: ${n} of ${j.total}` : "" };
      if (j.upstreamUnavailable) {
        // One quiet retry a little later before calling it rate-limited.
        if (!f._retried) { f._retried = true; await new Promise((r) => setTimeout(r, 8000)); return check(f); }
        const viaW = atts.some((a) => a.via === "cloudflare-worker" || a.retriedVia);
        return { status: "blocked", count: 0, ms, detail: `site refused or failed (${statuses || "no response"})${viaW ? " — also via the Worker" : ""}` };
      }
      if (j.movedTo) return { status: "moved", count: 0, ms, detail: `redirects to ${j.movedTo}` };
      if (j.slugValid) return { status: "empty", count: 0, ms, detail: "board exists, 0 openings" };
      const note = atts.find((a) => a.note);
      return { status: "dead", count: 0, ms, detail: note ? note.note : `no board at this slug (${statuses || "no answer"})` };
    } catch (e) {
      if (e && (e.name === "TimeoutError" || e.name === "AbortError")) return { status: "timeout", count: 0, ms: Date.now() - t0, detail: "took too long" };
    }
  }
  return { status: "blocked", count: 0, ms: Date.now() - t0, detail: "couldn't reach our own ATS route" };
}

function start() {
  const list = feeds();
  const state = { status: "running", startedAt: Date.now(), updatedAt: Date.now(), finishedAt: null, total: list.length, results: [] };
  writeState(state);
  const me = (RUN = { stop: false });
  (async () => {
    let i = 0, last = 0;
    // Different platforms in parallel, but one feed at a time per platform with a short pause (rate limits).
    const busy = {};
    const worker = async () => {
      while (!me.stop) {
        let k = -1;
        for (let x = i; x < list.length; x++) if (!list[x].taken && (busy[list[x].platform] || 0) < 1) { k = x; break; }
        if (k < 0) { if (list.slice(i).every((f) => f.taken)) return; await new Promise((r) => setTimeout(r, 300)); continue; }
        const f = list[k]; f.taken = true; while (i < list.length && list[i].taken) i++;
        busy[f.platform] = (busy[f.platform] || 0) + 1;
        const res = await check(f);
        await new Promise((r) => setTimeout(r, 700)); // breathing room before the next feed on this platform
        busy[f.platform]--;
        state.results.push({ key: f.key, platform: f.platform, slug: f.slug, studios: f.studios, ...res, at: Date.now() });
        state.updatedAt = Date.now();
        if (Date.now() - last > 1500) { last = Date.now(); writeState(state); }
      }
    };
    try { await Promise.all(Array.from({ length: 6 }, worker)); } catch (e) { state.error = String(e && e.message || e).slice(0, 200); }
    state.status = me.stop ? "stopped" : "done";
    state.finishedAt = Date.now(); state.updatedAt = Date.now();
    writeState(state);
    if (RUN === me) RUN = null;
  })();
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const admin = await requireAdmin(req);
  if (!admin.ok) return res.status(401).json({ error: "Unauthorized." });
  if (req.method === "GET") {
    const state = readState();
    if (state && state.status === "running" && !RUN && Date.now() - (state.updatedAt || 0) > 4 * 60 * 1000) state.status = "interrupted";
    return res.status(200).json({ state, running: !!RUN, total: feeds().length });
  }
  if (req.method === "POST") {
    const b = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    if (b.action === "stop") { if (RUN) RUN.stop = true; return res.status(200).json({ ok: true }); }
    if (b.action === "start") {
      if (RUN) return res.status(409).json({ error: "An audit is already running." });
      start();
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: "Unknown action." });
  }
  return res.status(405).json({ error: "GET/POST only" });
}