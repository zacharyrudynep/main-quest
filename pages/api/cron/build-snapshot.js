// GET /api/cron/build-snapshot — builds the whole job board server-side and writes
// the gzip snapshot to job_cache, so visitors load an instant cached board and never
// do the slow per-feed fetch themselves. Schedule it every ~10-12 min (under the
// cache's 15-min TTL) so the snapshot is always fresh.
import zlib from "zlib";
import { supabaseAdmin } from "../../../lib/supabaseAdmin";
import { buildJobMap } from "../../../lib/board";
import { applyFirstSeen } from "../../../lib/firstSeen";
import { heartbeat } from "../../../lib/heartbeat";
// Hand the fresh snapshot to the web server in-process so /api/jobs/cache serves it from
// RAM with no Supabase read (this cron runs in the same Next process). See snapshotStore.
import { setSnapshot, getSnapshot } from "../../../lib/snapshotStore";
import { createWorkdayEnricher } from "../../../lib/workdayDetails";
import { recordBuild } from "../../../lib/feedHealth";
import { updateTrends } from "../../../lib/hiringTrends";

export const config = { maxDuration: 120 };

export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.authorization || "";
  const authorized = secret && (auth === `Bearer ${secret}` || req.query.key === secret);
  if (secret && !authorized) return res.status(401).json({ error: "unauthorized" });

  const base = process.env.NEXT_PUBLIC_SITE_URL || "https://mainquestjobs.com";
  const started = Date.now();
  try {
    // Fetch one ATS feed's raw jobs through the site's own edge-cached proxy.
    // Workday descriptions: fetched once per posting and kept on disk; up to 120 new ones
    // per build (the rest fill in on later builds).
    const wd = createWorkdayEnricher({ budget: 120, concurrency: 3 });
    const fetchMs = {}; // "platform:slug" → ms spent fetching the board (for the health monitor)
    const fetchRaw = async (platform, slug) => {
      const t0 = Date.now();
      const ctrl = new AbortController();
      // Paged feeds (and Workday's throttle retries) need longer than single-request ones.
      const t = setTimeout(() => ctrl.abort(), /^(workday|dayforce|smartrecruiters|rippling|avature|phenom)$/.test(platform) ? 90000 : 28000);
      try {
        const r = await fetch(`${base}/api/jobs/ats?platform=${platform}&slug=${encodeURIComponent(slug)}`, { signal: ctrl.signal });
        // A failed fetch (throttled/down/timeout) THROWS so buildJobMap keeps that
        // studio's jobs from the previous snapshot; only a real 200 counts as "0 jobs".
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = await r.json();
        if (d && d.upstreamUnavailable) throw new Error("upstream unavailable"); // keep last good jobs
        const jobs = d.jobs || [];
        clearTimeout(t);
        fetchMs[`${platform}:${slug}`] = Date.now() - t0;
        return platform === "workday" ? await wd.enrich(jobs) : jobs;
      } finally { clearTimeout(t); }
    };

    // Last good snapshot (local copy, no egress) — the fallback for feeds that fail.
    let previous = null;
    try {
      const prev = getSnapshot();
      if (prev && prev.gz) previous = JSON.parse(zlib.gunzipSync(Buffer.from(prev.gz, "base64"), { maxOutputLength: 80 * 1024 * 1024 }).toString("utf8"));
    } catch (e) { previous = null; }
    const failedFeeds = [];
    let dedupeStats = null;
    const feedResults = [];
    const map = await buildJobMap({ fetchRaw, concurrency: 12, previous,
      onFeedError: (platform, slug) => failedFeeds.push(`${platform}:${slug}`),
      onDedupe: (st) => { dedupeStats = st; },
      onFeedResult: (r) => feedResults.push(r) });
    const wdDetails = wd.save();
    // Feed health monitor: per-feed history + alert email for new problems (never fails the build).
    let feedHealth = null;
    try { feedHealth = await recordBuild(feedResults, { fetchMs }); } catch (e) { feedHealth = { error: String(e.message || e).slice(0, 120) }; }
    const companies = Object.keys(map).length;
    // Guard against a thin/broken build overwriting a good snapshot.
    if (companies < 40) {
      await heartbeat("build-snapshot", false, `thin: ${companies} companies`);
      return res.status(200).json({ ok: false, skipped: true, note: `only ${companies} companies — not caching`, ms: Date.now() - started });
    }

    // Stamp first-seen pull-dates on undated jobs BEFORE caching. This cron is the
    // authoritative scan that writes the live snapshot, so the stamping must happen
    // here (the client POST path rarely runs — the cron keeps the cache fresh). If it
    // fails we still cache the unstamped map so the board never breaks.
    let stamped = false;
    try { await applyFirstSeen(map, "cron"); stamped = true; }
    catch (e) { await heartbeat("first-seen", false, String((e && e.message) || e).slice(0, 120)); }

    const gz = zlib.gzipSync(Buffer.from(JSON.stringify(map), "utf8")).toString("base64");
    // Feed the in-process store FIRST, before the DB write — so the board keeps serving a
    // fresh snapshot from memory even if Supabase is unavailable (e.g. throttled for egress).
    setSnapshot(gz, Date.now());
    // Hiring trends (first/last-seen per job → /trends). Never fails the build.
    let trends = null;
    try { trends = updateTrends(map); } catch (e) { trends = { error: String(e.message || e).slice(0, 120) }; }
    const { error } = await supabaseAdmin
      .from("job_cache")
      .upsert({ id: "live", data: { gz }, updated_at: new Date().toISOString() }, { onConflict: "id" });
    if (error) return res.status(500).json({ ok: false, error: error.message, served: true });

    await heartbeat("build-snapshot", true, `${companies} companies${stamped ? "" : " (unstamped)"}${failedFeeds.length ? `, ${failedFeeds.length} feed(s) kept from last build` : ""}`);
    return res.status(200).json({ ok: true, companies, stamped, bytes: gz.length, ms: Date.now() - started, keptFromLastBuild: failedFeeds, workdayDetails: wdDetails, duplicatesRemoved: dedupeStats, feedHealth, trends });
  } catch (e) {
    await heartbeat("build-snapshot", false, e.message);
    return res.status(500).json({ ok: false, error: e.message });
  }
}