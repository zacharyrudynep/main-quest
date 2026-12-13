// lib/workdayDetails.js — job descriptions (and real posting dates) for Workday jobs.
//
// Workday's job list gives only title, city and "Posted 30+ Days Ago". The description sits
// behind one extra request per posting. Fetching all ~1,000 every build would hammer
// Workday (it throttles hard), so each posting's detail is fetched ONCE and kept on disk;
// every build only fetches postings it hasn't seen yet, up to a budget, and the rest fill in
// over the next builds. Used only by the snapshot build (server side).
//
// Goes through the same Cloudflare Worker as the Workday job lists when WORKDAY_PROXY_URL /
// WORKDAY_PROXY_KEY are set (the Worker must allow GET on Workday's /job/ paths — see
// cloudflare/workday-proxy.js).
import fs from "fs";
import path from "path";

const FILE = process.env.WD_DETAIL_FILE
  || (process.env.SNAPSHOT_FILE ? path.join(path.dirname(process.env.SNAPSHOT_FILE), "mq_wd_details.json") : path.join(process.cwd(), ".mq_wd_details.json"));
const MAX_DESC = 12000;           // characters of description HTML kept per posting
const KEEP_UNSEEN_DAYS = 14;      // drop cached postings not seen in any build for this long

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readCache() {
  try { const j = JSON.parse(fs.readFileSync(FILE, "utf8")); return j && typeof j === "object" ? j : {}; } catch (e) { return {}; }
}

// One enricher per snapshot build.
//   const wd = createWorkdayEnricher({ budget: 200 });
//   rawJobs = await wd.enrich(rawJobs);   // per Workday feed
//   wd.save();                           // after the build
export function createWorkdayEnricher({ budget = 200, concurrency = 3, timeoutMs = 15000 } = {}) {
  const cache = readCache();
  const seenNow = new Set();
  const proxyUrl = process.env.WORKDAY_PROXY_URL || "";
  const proxyKey = process.env.WORKDAY_PROXY_KEY || "";
  let left = budget, running = 0, throttled = false;
  const stats = { cached: 0, fetched: 0, failed: 0, skipped: 0 };
  const queue = [];

  const getDetail = async (url) => {
    const signal = AbortSignal.timeout(timeoutMs);
    const r = proxyUrl && proxyKey
      ? await fetch(proxyUrl, { method: "POST", signal, headers: { "Content-Type": "application/json", "x-mq-key": proxyKey }, body: JSON.stringify({ url, method: "GET" }) })
      : await fetch(url, { signal, headers: { Accept: "application/json", "Accept-Language": "en-US,en;q=0.9", "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36" } });
    // 429 = Workday is throttling us; 401/403 from the Worker = old Worker without the
    // job-detail route (or a wrong key). Either way, stop for this build.
    if (r.status === 429 || r.status === 401 || r.status === 403) { throttled = true; return null; }
    if (!r.ok) return null;
    const j = await r.json().catch(() => null);
    const i = j && j.jobPostingInfo;
    if (!i) return null;
    return {
      d: String(i.jobDescription || "").slice(0, MAX_DESC),
      s: i.startDate || null,
      l: i.location || null,
      al: Array.isArray(i.additionalLocations) ? i.additionalLocations.slice(0, 8) : [],
    };
  };

  // tiny semaphore shared by every feed in the build
  const slot = async () => { while (running >= concurrency) await sleep(50); running++; };
  const free = () => { running--; };

  const fetchOne = async (key) => {
    await slot();
    try {
      if (throttled || left <= 0) { stats.skipped++; return; }
      left--;
      const det = await getDetail(key).catch(() => null);
      if (det) { cache[key] = { ...det, at: Date.now(), seen: Date.now() }; stats.fetched++; }
      else stats.failed++;
    } finally { free(); }
  };

  return {
    async enrich(rawJobs) {
      if (!Array.isArray(rawJobs)) return rawJobs;
      const keys = rawJobs.map((j) => (j && j.__wdBase && j.externalPath) ? j.__wdBase + j.externalPath : null);
      const missing = [...new Set(keys.filter((k) => k && !cache[k]))];
      if (missing.length && !throttled && left > 0) await Promise.all(missing.map(fetchOne));
      return rawJobs.map((j, n) => {
        const k = keys[n];
        if (!k) return j;
        seenNow.add(k);
        const det = cache[k];
        if (!det) return j;
        det.seen = Date.now();
        stats.cached++;
        return { ...j, __wdDetail: det };
      });
    },
    save() {
      const cutoff = Date.now() - KEEP_UNSEEN_DAYS * 86400000;
      const out = {};
      for (const [k, v] of Object.entries(cache)) if (seenNow.has(k) || (v && v.seen > cutoff)) out[k] = v;
      try {
        const tmp = FILE + ".tmp";
        fs.writeFileSync(tmp, JSON.stringify(out));
        fs.renameSync(tmp, FILE);
      } catch (e) { stats.saveError = String(e.message || e).slice(0, 120); }
      return { ...stats, throttled, stored: Object.keys(out).length };
    },
    stats: () => ({ ...stats, throttled, left }),
  };
}