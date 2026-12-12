// /api/admin/ats-detect — owner-only ATS detection runs (see lib/atsDetect.js).
//   GET                         → { state, running }  (progress + every result row so far)
//   POST { action:"start" }     → start a fresh run over every studio with no feed yet
//   POST { action:"resume" }    → continue an interrupted run (skips studios already done)
//   POST { action:"stop" }      → stop after the in-flight pages finish
//
// The run happens in the background inside this server process; progress is written to
// a JSON file on the persistent volume (next to the snapshot), so the page can be closed
// and reopened, and a run cut off by a redeploy can be resumed. No Supabase reads.
import fs from "fs";
import { requireAdmin } from "../../../lib/adminAuth";
import { COMPANIES_DATA } from "../../../lib/companiesData";
import { ATS_STUDIOS } from "../../../lib/studios";
import { runDetection } from "../../../lib/atsDetect";

const FILE = process.env.ATS_DETECT_FILE
  || ((process.env.SNAPSHOT_FILE || "/tmp/mq_snapshot.json").replace(/[^/\\]+$/, "") + "mq_ats_detect.json");
const STALE_MS = 3 * 60 * 1000; // "running" with no progress for this long = interrupted

let RUN = null; // { stop:boolean } while a run is active in THIS process

function readState() {
  try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch (e) { return null; }
}
function writeState(s) {
  try { const tmp = FILE + ".tmp"; fs.writeFileSync(tmp, JSON.stringify(s)); fs.renameSync(tmp, FILE); } catch (e) {}
}

// Every directory studio (unique name) that has no ATS feed configured yet.
function targets() {
  const have = new Set(Object.keys(ATS_STUDIOS).map((n) => n.toLowerCase()));
  const seen = new Set(), out = [];
  for (const regions of Object.values(COMPANIES_DATA))
    for (const list of Object.values(regions))
      for (const c of list) {
        const k = String(c.name || "").toLowerCase();
        if (!k || seen.has(k) || have.has(k)) continue;
        seen.add(k);
        out.push({ name: c.name, url: c.url || "" });
      }
  return out;
}

// Confirm a platform/slug through our own ATS proxy (same check as /verify).
// Big paged boards (Workday, Dayforce, SmartRecruiters) can take well over a minute to
// page through, so they get a longer wait; a timeout is reported as "slow", not invalid.
const SLOW = new Set(["workday", "dayforce", "smartrecruiters"]);
async function verify(platform, slug) {
  const q = `/api/jobs/ats?platform=${encodeURIComponent(platform)}&slug=${encodeURIComponent(slug)}&debug=1`;
  const bases = [`http://127.0.0.1:${process.env.PORT || 3000}`, process.env.NEXT_PUBLIC_SITE_URL || "https://mainquestjobs.com"];
  const ms = SLOW.has(platform) ? 170000 : 45000;
  let timedOut = false;
  for (const b of bases) {
    try {
      const r = await fetch(b + q, { signal: AbortSignal.timeout(ms) });
      if (!r.ok) continue;
      const j = await r.json();
      return { valid: !!(j.slugValid || (j.jobs && j.jobs.length)), count: (j.jobs && j.jobs.length) || 0 };
    } catch (e) {
      if (e && (e.name === "TimeoutError" || e.name === "AbortError")) { timedOut = true; break; } // don't wait twice
    }
  }
  return { valid: false, count: 0, timeout: timedOut };
}

function start(resume) {
  const prev = resume ? readState() : null;
  const done = new Set(((prev && prev.results) || []).map((r) => r.name.toLowerCase()));
  const all = targets();
  const todo = all.filter((c) => !done.has(c.name.toLowerCase()));
  const state = {
    status: "running",
    startedAt: (prev && prev.startedAt) || Date.now(),
    updatedAt: Date.now(),
    finishedAt: null,
    total: all.length,
    results: (prev && prev.results) || [],
  };
  writeState(state);
  RUN = { stop: false };
  const me = RUN;
  let lastWrite = 0;
  (async () => {
    try {
      await runDetection(todo, {
        verify,
        shouldStop: () => me.stop,
        onRow: (row) => {
          state.results.push(row);
          state.updatedAt = Date.now();
          if (Date.now() - lastWrite > 2000) { lastWrite = Date.now(); writeState(state); }
        },
      });
      state.status = me.stop ? "stopped" : "done";
    } catch (e) {
      state.status = "stopped";
      state.error = String((e && e.message) || e).slice(0, 200);
    }
    state.finishedAt = Date.now();
    state.updatedAt = Date.now();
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
    if (state && state.status === "running" && !RUN && Date.now() - (state.updatedAt || 0) > STALE_MS) {
      state.status = "interrupted"; // e.g. the server restarted mid-run
    }
    return res.status(200).json({ state, running: !!RUN, pending: targets().length });
  }

  if (req.method === "POST") {
    const b = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    if (b.action === "stop") {
      if (RUN) RUN.stop = true;
      return res.status(200).json({ ok: true, stopping: !!RUN });
    }
    if (b.action === "start" || b.action === "resume") {
      if (RUN) return res.status(409).json({ error: "A detection run is already in progress." });
      start(b.action === "resume");
      return res.status(200).json({ ok: true, started: true });
    }
    return res.status(400).json({ error: "Unknown action." });
  }
  res.setHeader("Allow", "GET, POST");
  return res.status(405).json({ error: "GET/POST only" });
}