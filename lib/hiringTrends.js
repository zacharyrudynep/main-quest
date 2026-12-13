// lib/hiringTrends.js — who's hiring, and how fast.
//
// Every snapshot build records when each job was first and last seen (per studio), on disk
// next to the snapshot. From that it works out, per studio: open roles now, roles that
// appeared in the last 7 / 30 days, roles that closed in the last 30 days, and new roles per
// week for the last 12 weeks — written to a small summary file the /trends page reads.
//
// Until tracking has run for a while, "new" falls back to each job's posting date (only
// jobs that are still open can be counted that way, so older weeks read low at first).
// The month-over-month change (new in the last 30 days vs the 30 before) is only shown once
// tracking has 60 days of history — before that it would be guesswork.
import fs from "fs";
import path from "path";
import { COMPANIES_DATA } from "./companiesData";

const DIR = process.env.SNAPSHOT_FILE ? path.dirname(process.env.SNAPSHOT_FILE) : process.cwd();
const STATE_FILE = process.env.TRENDS_STATE_FILE || path.join(DIR, process.env.SNAPSHOT_FILE ? "mq_trends_state.json" : ".mq_trends_state.json");
const OUT_FILE = process.env.TRENDS_FILE || path.join(DIR, process.env.SNAPSHOT_FILE ? "mq_trends.json" : ".mq_trends.json");
const DAY = 86400000, WEEK = 7 * DAY;
const KEEP_CLOSED = 120 * DAY;   // forget closed jobs after this
const GONE_AFTER = 3 * 60 * 60 * 1000; // not seen for 3h of builds → treat as closed

const jobKey = (j) => String(j.id || `${j.title}|${j.location || ""}`).slice(0, 200);
const postedMs = (j) => { const t = j && j.posted ? Date.parse(j.posted) : NaN; return Number.isFinite(t) ? t : null; };

function readJson(f, dflt) { try { const o = JSON.parse(fs.readFileSync(f, "utf8")); return o && typeof o === "object" ? o : dflt; } catch (e) { return dflt; } }
function writeJson(f, o) { try { const tmp = f + ".tmp"; fs.writeFileSync(tmp, JSON.stringify(o)); fs.renameSync(tmp, f); return true; } catch (e) { return false; } }

let _studioInfo = null;
function studioInfo() {
  if (_studioInfo) return _studioInfo;
  _studioInfo = {};
  for (const [country, regions] of Object.entries(COMPANIES_DATA))
    for (const list of Object.values(regions))
      for (const c of list) {
        const i = _studioInfo[c.name] || (_studioInfo[c.name] = { tier: null, countries: [] });
        if (!i.tier && c.tier) i.tier = c.tier;
        if (!i.countries.includes(country)) i.countries.push(country);
      }
  return _studioInfo;
}

export function readTrends() { return readJson(OUT_FILE, null); }

// map: studio → jobs[] (the board being cached). Returns a short summary for logging.
export function updateTrends(map, now = Date.now()) {
  const st = readJson(STATE_FILE, { v: 1, startedAt: now, studios: {} });
  if (!st.startedAt) st.startedAt = now;
  const firstRun = !st.studios || !Object.keys(st.studios).length;
  st.studios = st.studios || {};

  // 1) record first/last seen. Entry: [firstSeen, lastSeen, postedAtFirstSight|0, existedAtStart(1|0)]
  for (const [name, jobs] of Object.entries(map)) {
    if (!Array.isArray(jobs)) continue;
    const rec = st.studios[name] || (st.studios[name] = {});
    for (const j of jobs) {
      const k = jobKey(j);
      const e = rec[k];
      if (e) e[1] = now;
      else rec[k] = [now, now, postedMs(j) || 0, firstRun ? 1 : 0];
    }
  }
  // 2) forget long-closed jobs / studios
  for (const [name, rec] of Object.entries(st.studios)) {
    for (const [k, e] of Object.entries(rec)) if (now - e[1] > KEEP_CLOSED) delete rec[k];
    if (!Object.keys(rec).length) delete st.studios[name];
  }
  writeJson(STATE_FILE, st);

  // 3) summary
  const info = studioInfo();
  const trackedDays = (now - st.startedAt) / DAY;
  const weekStart = (t) => { const d = new Date(t); d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.getTime(); }; // Monday
  const thisWeek = weekStart(now);
  const weeks = Array.from({ length: 12 }, (_, i) => thisWeek - (11 - i) * WEEK);
  const totals = { open: 0, new7: 0, new30: 0, prev30: 0, closed30: 0, weekly: new Array(12).fill(0) };
  const studios = [];
  for (const [name, rec] of Object.entries(st.studios)) {
    let open = 0, new7 = 0, new30 = 0, prev30 = 0, closed30 = 0;
    const weekly = new Array(12).fill(0);
    for (const e of Object.values(rec)) {
      const [first, last, posted, atStart] = e;
      const isOpen = now - last < GONE_AFTER;
      if (isOpen) open++;
      else if (now - last <= 30 * DAY) closed30++;
      // When did it appear? Tracked jobs: first seen. Jobs already there when tracking began:
      // their posting date (if the job site gives one), otherwise unknown.
      const appeared = atStart ? (posted || null) : first;
      if (!appeared) continue;
      const age = now - appeared;
      if (age <= 7 * DAY) new7++;
      if (age <= 30 * DAY) new30++;
      else if (age <= 60 * DAY) prev30++;
      const w = weeks.findIndex((ws, i) => appeared >= ws && appeared < (weeks[i + 1] || Infinity));
      if (w >= 0) weekly[w]++;
    }
    if (!open && !new30) continue;
    const i = info[name] || {};
    studios.push({ name, tier: i.tier || null, countries: (i.countries || []).slice(0, 4), open, new7, new30, prev30, closed30, weekly });
    totals.open += open; totals.new7 += new7; totals.new30 += new30; totals.prev30 += prev30; totals.closed30 += closed30;
    weekly.forEach((n, i2) => { totals.weekly[i2] += n; });
  }
  studios.sort((a, b) => b.new30 - a.new30 || b.open - a.open);
  const out = {
    builtAt: now, trackingSince: st.startedAt, trackedDays: Math.floor(trackedDays),
    changeReady: trackedDays >= 60,   // month-over-month change is meaningful from here on
    weeks, totals, studios,
  };
  writeJson(OUT_FILE, out);
  return { studios: studios.length, open: totals.open, new30: totals.new30, trackedDays: Math.floor(trackedDays) };
}