// lib/alertJobs.js — the job list every alert/digest cron matches against.
//
// WHY THIS EXISTS (the "same jobs keep coming back" bug):
//  1) The crons used to re-fetch every ATS feed themselves (lib/atsLite) and match the
//     WHOLE board on every run. Any job that had ever matched kept matching forever, so
//     the only thing stopping a repeat was the per-user seen/emailed lists — which are
//     capped (1500 / 800). Broad alerts match thousands of jobs, so the oldest keys
//     kept falling off the end of those lists and the same jobs came back as "new",
//     in the inbox and by email.
//  2) atsLite didn't split shared ATS boards between studios (e.g. Epic / Psyonix /
//     Mediatonic share one Greenhouse board), so one posting arrived under several
//     studio names — several different keys for the same job.
//
// THE FIX: alerts only consider jobs that are actually NEW — posted (or, for feeds with
// no real date, first seen on our board) within the last ALERT_FRESH_DAYS. A job can
// only ever alert during that window, and the seen/emailed lists easily hold one
// window's worth of matches, so nothing can cycle back. Jobs come from the board's own
// snapshot (same studio split + company names as the board, first-seen dates applied),
// read locally from lib/snapshotStore — no ATS refetch and no Supabase egress.
import zlib from "zlib";
import { getSnapshot } from "./snapshotStore";

export const ALERT_FRESH_DAYS = 7;

let _memo = { updatedAt: -1, all: null };

// Returns { jobs, snapshotAgeMs } or null when no local snapshot exists yet.
// jobs: [{ company, title, location, url, isRemote, postedMs }] — fresh jobs only,
// one entry per company|title (a role posted in several cities counts once).
export function freshBoardJobs(days = ALERT_FRESH_DAYS) {
  const snap = getSnapshot();
  if (!snap || !snap.gz) return null;
  if (_memo.updatedAt !== snap.updatedAt || !_memo.all) {
    let map;
    try { map = JSON.parse(zlib.gunzipSync(Buffer.from(snap.gz, "base64"), { maxOutputLength: 80 * 1024 * 1024 }).toString("utf8")); }
    catch (e) { return null; }
    const all = [];
    for (const name of Object.keys(map)) {
      const arr = map[name];
      if (!Array.isArray(arr)) continue;
      for (const j of arr) {
        if (!j || !j.title || j.isOpenApp) continue;
        const postedMs = j.posted ? new Date(j.posted).getTime() : NaN;
        all.push({
          company: j.company || name,
          title: j.title,
          location: j.location || j.locationLabel || "",
          url: j.applyUrl || j.url || "",
          isRemote: !!j.isRemote,
          postedMs: Number.isFinite(postedMs) ? postedMs : null,
        });
      }
    }
    _memo = { updatedAt: snap.updatedAt, all };
  }
  const cutoff = Date.now() - days * 86400000;
  const seen = new Set();
  const jobs = [];
  for (const j of _memo.all) {
    if (j.postedMs == null || j.postedMs < cutoff) continue; // undated-and-old or older than the window → never alerts
    const k = `${j.company}|${j.title}`.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    jobs.push(j);
  }
  return { jobs, snapshotAgeMs: Date.now() - snap.updatedAt };
}