// /api/wrapped — a signed-in user's "Year Wrapped" (their year on Main Quest).
//   GET  ?year=2026            → { year, eligible, seen, stats }
//   POST { year, seen: true }  → marks that year's Wrapped as seen (so it stops popping up)
//
// Everything is computed from data we already keep: applications (applied date, status,
// studio), saved jobs, interview preps, AI tools used, and the user's own activity events
// (job views, searches, days active). Dates are counted in US Eastern time.
import { supabaseAdmin } from "../../lib/supabaseAdmin";

const TZ = "America/New_York";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const etParts = (iso) => {
  try {
    const p = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(iso));
    const g = (t) => (p.find((x) => x.type === t) || {}).value;
    return { y: Number(g("year")), m: Number(g("month")), d: g("day"), day: `${g("year")}-${g("month")}-${g("day")}` };
  } catch (e) { return null; }
};
const stageOf = (s) => { s = s || "applied"; if (s === "rejected" || s === "denied") return "denied"; if (s === "interview") return "interview"; if (s === "offer") return "offer"; return "applied"; };

// A title for the year, from what the user actually did.
function titleFor(s) {
  if (s.offers > 0) return { title: "The Victor", line: "You turned applications into offers. Quest complete." };
  if (s.interviews >= 3) return { title: "The Contender", line: "Interview after interview — studios want to talk to you." };
  if (s.interviews > 0) return { title: "The Rising Star", line: "You made it to the interview room. That's how it starts." };
  if (s.applications >= 50) return { title: "The Relentless", line: "Fifty-plus applications. Nobody out-hustled you this year." };
  if (s.applications >= 15) return { title: "The Adventurer", line: "You put yourself out there again and again." };
  if (s.applications > 0) return { title: "The Challenger", line: "You stepped into the arena. Next year, go further." };
  if (s.saves >= 10) return { title: "The Strategist", line: "You scouted the map and marked your targets." };
  return { title: "The Explorer", line: "You charted the world of game studios. Your quest is just beginning." };
}

async function safe(q) { try { const { data, error } = await q; return error ? null : data; } catch (e) { return null; } }

async function computeStats(uid, year) {
  const inYear = (iso) => { const p = iso && etParts(iso); return p && p.y === year ? p : null; };
  const startIso = new Date(Date.UTC(year, 0, 1, 0, 0, 0) - 5 * 3600 * 1000 - 86400000).toISOString(); // a day of slack around the ET boundary
  const endIso = new Date(Date.UTC(year + 1, 0, 1, 0, 0, 0) + 5 * 3600 * 1000 + 86400000).toISOString();

  const [apps, saved, preps, ai, prof] = await Promise.all([
    safe(supabaseAdmin.from("applications").select("job_id,job_title,company,status,applied_at,status_updated_at").eq("user_id", uid).limit(5000)),
    safe(supabaseAdmin.from("saved_jobs").select("job_id,saved_at").eq("user_id", uid).limit(5000)),
    safe(supabaseAdmin.from("interview_preps").select("*").eq("user_id", uid).limit(2000)),
    safe(supabaseAdmin.from("ai_transactions").select("*").eq("user_id", uid).gte("created_at", startIso).lt("created_at", endIso).limit(5000)),
    safe(supabaseAdmin.from("profiles").select("created_at,data").eq("id", uid).single()),
  ]);
  // The user's own activity events (views, searches, visits).
  let evs = [];
  for (let page = 0; page < 10; page++) {
    const rows = await safe(supabaseAdmin.from("events").select("type,company,created_at,meta").eq("meta->>uid", uid)
      .gte("created_at", startIso).lt("created_at", endIso).order("created_at", { ascending: true }).range(page * 5000, page * 5000 + 4999));
    if (!rows || !rows.length) break;
    evs = evs.concat(rows);
    if (rows.length < 5000) break;
  }

  // ── Applications ──
  const yApps = (apps || []).filter((a) => inYear(a.applied_at));
  const byStage = { applied: 0, interview: 0, offer: 0, denied: 0 };
  for (const a of yApps) byStage[stageOf(a.status)]++;
  const interviews = byStage.interview + byStage.offer; // an offer came through an interview
  const byMonth = new Array(12).fill(0);
  for (const a of yApps) { const p = inYear(a.applied_at); if (p) byMonth[p.m - 1]++; }
  const busiest = byMonth.reduce((b, n, i) => (n > b.n ? { n, i } : b), { n: 0, i: -1 });
  const studioCount = {};
  for (const a of yApps) if (a.company) studioCount[a.company] = (studioCount[a.company] || 0) + 1;
  const topStudios = Object.entries(studioCount).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([name, n]) => ({ name, n }));
  const firstApp = yApps.map((a) => a.applied_at).sort()[0] || null;

  // ── Activity ──
  const real = evs.filter((e) => !(e.meta && e.meta.bot));
  const views = real.filter((e) => e.type === "job_view").length;
  const searches = real.filter((e) => e.type === "search");
  const qCount = {};
  for (const e of searches) { const q = String((e.meta && e.meta.q) || "").trim().toLowerCase(); if (q.length >= 2) qCount[q] = (qCount[q] || 0) + 1; }
  const topSearch = (Object.entries(qCount).sort((a, b) => b[1] - a[1])[0] || [null])[0];
  const viewedStudios = new Set(real.filter((e) => e.type === "job_view" && e.company).map((e) => e.company));
  const days = new Set();
  for (const e of real) { const p = inYear(e.created_at); if (p) days.add(p.day); }
  for (const a of yApps) { const p = inYear(a.applied_at); if (p) days.add(p.day); }

  const saves = (saved || []).filter((s) => inYear(s.saved_at)).length;
  const prepCount = (preps || []).filter((p) => inYear(p.created_at || p.updated_at)).length;
  const aiOk = (ai || []).filter((t) => t.success !== false && inYear(t.created_at));
  // Resume tailoring was only logged as an AI transaction recently — also count the app's own "resume_tailor" events.
  const tailored = Math.max(aiOk.filter((t) => t.kind === "tailor").length, real.filter((e) => e.type === "resume_tailor").length);
  const aiUses = aiOk.length;

  const joined = prof && prof.created_at ? etParts(prof.created_at) : null;
  const stats = {
    applications: yApps.length,
    interviews, offers: byStage.offer, denied: byStage.denied,
    responseRate: yApps.length ? Math.round(((interviews + byStage.denied) / yApps.length) * 100) : 0,
    busiestMonth: busiest.i >= 0 ? { name: MONTHS[busiest.i], n: busiest.n } : null,
    byMonth,
    topStudios,
    firstApplication: firstApp ? { date: firstApp, title: (yApps.find((a) => a.applied_at === firstApp) || {}).job_title || "", company: (yApps.find((a) => a.applied_at === firstApp) || {}).company || "" } : null,
    views, searches: searches.length, topSearch, studiosExplored: Math.max(viewedStudios.size, Object.keys(studioCount).length),
    saves, daysActive: days.size,
    interviewPreps: prepCount, tailoredResumes: tailored, aiUses,
    memberSince: joined ? `${MONTHS[joined.m - 1]} ${joined.y}` : null,
    joinedThisYear: !!(joined && joined.y === year),
  };
  stats.badge = titleFor(stats);
  return { stats, seen: !!(prof && prof.data && prof.data.wrappedSeen && prof.data.wrappedSeen[year]), joinedYear: joined ? joined.y : null };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const token = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return res.status(401).json({ error: "Sign in first." });
  const { data: u } = await supabaseAdmin.auth.getUser(token).catch(() => ({ data: null }));
  const uid = u && u.user && u.user.id;
  if (!uid) return res.status(401).json({ error: "Sign in first." });

  if (req.method === "POST") {
    const b = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const year = Number(b.year);
    if (!(year >= 2024 && year <= 2100)) return res.status(400).json({ error: "year required" });
    try {
      const { data: cur } = await supabaseAdmin.from("profiles").select("data").eq("id", uid).single();
      const d = (cur && cur.data) || {};
      await supabaseAdmin.from("profiles").update({ data: { ...d, wrappedSeen: { ...(d.wrappedSeen || {}), [year]: Date.now() } } }).eq("id", uid);
    } catch (e) {}
    return res.status(200).json({ ok: true });
  }

  const year = Number(req.query.year) || new Date().getFullYear() - 1;
  if (!(year >= 2024 && year <= 2100)) return res.status(400).json({ error: "bad year" });
  const { stats, seen, joinedYear } = await computeStats(uid, year);
  // Worth showing if the account existed that year and did something on the site.
  const eligible = (!joinedYear || joinedYear <= year) && (stats.applications + stats.saves + stats.views + stats.searches + stats.daysActive) > 0;
  return res.status(200).json({ year, eligible, seen, stats });
}