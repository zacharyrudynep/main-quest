// lib/board.js — the shared job-board assembly. buildJobMap() produces the exact
// same company->jobs snapshot that pages/index.js builds on the client, so the
// snapshot cron and the browser are interchangeable. The per-feed fetch is injected
// (browser fetch vs server fetch) via fetchRaw(platform, slug) => rawJobs[].
import { COMPANIES_DATA } from "./companiesData";
import { ATS_STUDIOS } from "./studios";
import { normalizeATSJob } from "./normalize";

const _BLOCKED_JOBS = new Set([
  "Crazy Maple Studio||Director, Brand Partnerships & Branded Content",
]);
const _isBlockedJob = (job) => !!job && _BLOCKED_JOBS.has(`${job.company}||${job.title}`);

// previous: optional { company: jobs[] } from the last good snapshot. When fetchRaw
// THROWS for a feed (job site throttled/down — not "0 jobs"), those studios keep their
// previous jobs instead of vanishing from the board until the next build.
export async function buildJobMap({ fetchRaw, concurrency = 12, onProgress, previous = null, onFeedError, onDedupe, onFeedResult } = {}) {
  // company -> { company, stateKey } (home-state drives placement; must match index.js)
  const coLookup = {};
  for (const [, states] of Object.entries(COMPANIES_DATA))
    for (const [state, companies] of Object.entries(states))
      for (const c of companies) { if (!coLookup[c.name]) coLookup[c.name] = { company: c, stateKey: state }; }

  // Group studios that share a platform+slug so a shared board is fetched once and
  // its postings are divided among the studios (a posting never shows under two).
  const entries = Object.entries(ATS_STUDIOS);
  const groups = {};
  for (const e of entries) { const [, { platform, slug }] = e; const key = platform + "\u241f" + String(slug); (groups[key] = groups[key] || []).push(e); }
  const groupList = Object.values(groups);

  const nameTokens = nm => String(nm || "").toLowerCase()
    .replace(/\b(studios?|games?|entertainment|interactive|software|digital|effects?|capital|circle|full|mobile|labs|works|media|inc|llc|ltd|the|group|co|corp)\b/g, " ")
    .split(/[^a-z0-9]+/).filter(t => t.length >= 3);
  const rawText = raw => {
    const L = raw.location;
    const locStr = typeof L === "string" ? L : (L && (L.name || L.location_str || [L.city, L.state].filter(Boolean).join(" ")) || "");
    return [raw.title, raw.text, raw.name, raw.brand, raw.team, raw.office, raw.locationsText, raw.department,
      raw.departments && JSON.stringify(raw.departments), raw.offices && JSON.stringify(raw.offices),
      raw.categories && (raw.categories.team || raw.categories.department), locStr]
      .filter(Boolean).join(" ").toLowerCase();
  };
  // A studio named in the job TITLE beats one named only in the location/department
  // ("Gameplay AI Engineer - Sledgehammer Games" @ "Toronto - Activision - Sledgehammer"
  // is Sledgehammer's, not Activision's). Tokens must start a word, so "ward" doesn't
  // match "award" and "raven" doesn't match "craven".
  const hit = (text, tk) => new RegExp(`(^|[^a-z0-9])${tk}`).test(text);
  // Some feeds name the studio explicitly (e.g. EA's department "EA Studios - Respawn");
  // the proxy passes that as __studioHint and it wins over word matching. Matches when the
  // hint and a member's name start/end the same way ("Respawn" ↔ "Respawn Entertainment",
  // "SPORTS" ↔ "EA Sports", "DICE Stockholm" ↔ "DICE").
  const squash = s => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const byHint = (raw, members) => {
    const h = squash(raw.__studioHint);
    if (h.length < 4) return null;
    for (const [nm] of members) {
      const m = squash(nm);
      if (m.length >= 3 && (h === m || h.startsWith(m) || m.startsWith(h) || m.endsWith(h))) return nm;
    }
    return null;
  };
  // Workday listings carry only title + city, so on shared boards some studios are only
  // recognisable by their office city. Used only when the studio is on that board and its
  // name isn't in the posting. Lower-case city text as Workday shows it.
  const STUDIO_PLACES = {
    "Elsewhere Entertainment": ["warsaw"],
    "Infinity Ward": ["woodland hills"],
    "Raven Software": ["middleton"],
    "Beenox": ["quebec"],
    "Demonware": ["vancouver", "dublin"],
    // ZeniMax's careers site (Phenom) lists jobs by city only
    "Machine Games": ["uppsala", "växjö", "vaxjo"],
    "ZeniMax Online Studios": ["hunt valley"],
    "Arkane Studios": ["lyon"],
    "Bethesda Game Studios": ["montreal", "montréal", "austin", "dallas"],
  };
  // Where a posting matches no studio it goes to the board's "home" studio: the member
  // whose name is the board's own name (the "tencent" in tencent:wd1:Tencent_Careers, the
  // "zenimax" in careers.zenimax.com/us/en),
  // otherwise the first one listed in studios.js.
  const homeStudio = (members) => {
    const sl = squash(members[0][1].slug);
    const own = members.find(([nm]) => { const m = squash(nm); return m.length >= 4 && sl.includes(m); });
    return own ? own[0] : members[0][0];
  };
  const pickStudio = (raw, members) => {
    const hinted = byHint(raw, members);
    if (hinted) return hinted;
    const text = rawText(raw);
    const title = String(raw.title || raw.text || raw.name || "").toLowerCase();
    let best = null, bestScore = 0;
    for (const [nm] of members) {
      let sc = 0;
      for (const tk of nameTokens(nm)) { if (hit(title, tk)) sc += 3; else if (hit(text, tk)) sc += 1; }
      if (sc > bestScore) { bestScore = sc; best = nm; }
    }
    if (bestScore > 0) return best;
    for (const [nm] of members) { const pl = STUDIO_PLACES[nm]; if (pl && pl.some(c => hit(text, c))) return nm; }
    const home = homeStudio(members);
    for (const nm of [home, ...members.map(([n]) => n).filter(n => n !== home)]) { const st = ((coLookup[nm] && coLookup[nm].stateKey) || "").toLowerCase(); if (st && st !== "remote" && text.includes(st)) return nm; }
    return home;
  };
  const normFor = (companyName, platform, rawJobs, slug) => {
    const found = coLookup[companyName];
    const company = found ? found.company : { name: companyName, url: "", email: null };
    const stateKey = found ? found.stateKey : "Remote";
    const jobs = rawJobs.map(j => normalizeATSJob(j, platform, company, stateKey, slug)).filter(j => j && !_isBlockedJob(j));
    return [companyName, jobs.length > 0 ? jobs : null];
  };
  // onFeedResult({ platform, slug, studios, raw, perStudio, ms, error }) — one call per feed
  // per build, for the feed health monitor (lib/feedHealth.js).
  const report = (r) => { if (onFeedResult) { try { onFeedResult(r); } catch (_) {} } };
  const fetchGroup = async (members) => {
    const [, { platform, slug }] = members[0];
    const studios = members.map(([nm]) => nm);
    const t0 = Date.now();
    let rawJobs = [];
    try { rawJobs = (await fetchRaw(platform, slug)) || []; }
    catch (e) {
      if (onFeedError) { try { onFeedError(platform, slug, studios, e); } catch (_) {} }
      report({ platform, slug, studios, raw: null, perStudio: null, ms: Date.now() - t0, error: String((e && e.message) || e).slice(0, 160) });
      return members.map(([nm]) => [nm, (previous && Array.isArray(previous[nm]) && previous[nm].length) ? previous[nm] : null]);
    }
    const ms = Date.now() - t0;
    let out;
    if (members.length === 1) out = [normFor(members[0][0], platform, rawJobs, slug)];
    else {
      const buckets = {}; for (const [nm] of members) buckets[nm] = [];
      for (const rj of rawJobs) { buckets[pickStudio(rj, members)].push(rj); }
      out = members.map(([nm]) => normFor(nm, platform, buckets[nm], slug));
    }
    const perStudio = {}; for (const [nm, jobs] of out) perStudio[nm] = Array.isArray(jobs) ? jobs.length : 0;
    report({ platform, slug, studios, raw: rawJobs.length, perStudio, ms, error: null });
    return out;
  };

  const map = {};
  let done = 0;
  for (let i = 0; i < groupList.length; i += concurrency) {
    const slice = groupList.slice(i, i + concurrency);
    const results = await Promise.all(slice.map(fetchGroup));
    for (const pairs of results) for (const [nm, jobs] of pairs) map[nm] = jobs;
    done += slice.length;
    if (onProgress) onProgress(Math.min(99, Math.round((done / groupList.length) * 100)));
  }
  const st = dedupeJobMap(map);
  if (onDedupe) { try { onDedupe(st); } catch (_) {} }
  return map;
}

// ── Duplicate clean-up (runs on every build, in place) ─────────────────────────────────
// 1. Test postings ("TEST TEST DO NOT APPLY") are dropped.
// 2. The same studio posting the same title at the same location more than once (reposts,
//    evergreen reqs) → one row: the newest, with `similarCount` = how many there were.
// 3. The same posting showing up under two studios (two directory entries pointing at the
//    same board, e.g. Wizcorp + Wicked Workshop) → kept only under the studio the posting
//    names, otherwise the first one. Only links that belong to a single posting count: a
//    generic careers-page link shared by many jobs is never treated as a duplicate.
const _TEST_POSTING = /\bdo not apply\b|\btest\s+test\b|^\s*test\s*$|\b(test|dummy)\s+(posting|job|requisition)\b|\bplease ignore\b/i;
const _dupNorm = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const _postedMs = (j) => { const v = j && (j.posted ?? j.postedAt ?? null); const t = typeof v === "number" ? v : Date.parse(v || ""); return Number.isFinite(t) ? t : -Infinity; };
const _linkKey = (j) => String((j && (j.applyUrl || j.url)) || "").replace(/[?#].*$/, "").replace(/\/+$/, "").toLowerCase();
export function dedupeJobMap(map) {
  const st = { testPostings: 0, sameStudio: 0, crossStudio: 0 };
  const names = Object.keys(map);
  // 1 + 2: within each studio
  for (const nm of names) {
    const list = map[nm];
    if (!Array.isArray(list) || !list.length) continue;
    const groups = new Map();
    for (const j of list) {
      if (_TEST_POSTING.test(j.title || "")) { st.testPostings++; continue; }
      const k = _dupNorm(j.title) + "|" + _dupNorm(j.location);
      const g = groups.get(k);
      if (g) g.push(j); else groups.set(k, [j]);
    }
    const out = [];
    for (const g of groups.values()) {
      if (g.length === 1) { out.push(g[0]); continue; }
      g.sort((a, b) => _postedMs(b) - _postedMs(a));
      st.sameStudio += g.length - 1;
      out.push({ ...g[0], similarCount: g.length });
    }
    map[nm] = out.length ? out : null;
  }
  // 3: across studios, by a posting-specific link
  const perStudioCount = new Map(); // link -> max uses inside one studio
  const owners = new Map();         // link -> [studio, ...] in feed order
  for (const nm of names) {
    const list = map[nm]; if (!Array.isArray(list)) continue;
    const local = new Map();
    for (const j of list) { const k = _linkKey(j); if (!k) continue; local.set(k, (local.get(k) || 0) + 1); }
    for (const [k, n] of local) {
      perStudioCount.set(k, Math.max(perStudioCount.get(k) || 0, n));
      const o = owners.get(k); if (o) o.push(nm); else owners.set(k, [nm]);
    }
  }
  const dropFrom = new Map(); // studio -> Set(link)
  for (const [k, studios] of owners) {
    if (studios.length < 2 || perStudioCount.get(k) > 1) continue;
    const job = map[studios[0]].find((j) => _linkKey(j) === k);
    const text = _dupNorm([job && job.title, job && job.summary, job && String(job.fullDescription || "").slice(0, 1500)].join(" "));
    const named = studios.find((nm) => { const n = _dupNorm(nm); return n.length >= 3 && (" " + text + " ").includes(" " + n + " "); });
    const keep = named || studios[0];
    for (const nm of studios) if (nm !== keep) { (dropFrom.get(nm) || dropFrom.set(nm, new Set()).get(nm)).add(k); st.crossStudio++; }
  }
  for (const [nm, links] of dropFrom) {
    const kept = map[nm].filter((j) => !links.has(_linkKey(j)));
    map[nm] = kept.length ? kept : null;
  }
  return st;
}