import { supabaseAdmin } from "../../../lib/supabaseAdmin";

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "").toLowerCase();
// Analytics days are bucketed in Eastern time (midnight-to-midnight ET).
const TZ = "America/New_York";
const etDay = (d) => new Date(d).toLocaleDateString("en-CA", { timeZone: TZ }); // YYYY-MM-DD in ET
const addDays = (dayStr, n) => { const d = new Date(dayStr + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const etMonthKeys = (n) => { const [Y, M] = etDay(Date.now()).split("-").map(Number); const out = []; for (let i = n - 1; i >= 0; i--) { const d = new Date(Date.UTC(Y, M - 1 - i, 1)); out.push(d.toISOString().slice(0, 7)); } return out; };
const pct = (n, d) => d ? Math.round((n / d) * 1000) / 10 : 0;
function dauRanges(dayVisitors) {
  const today = etDay(Date.now());
  const daily = (n) => { const out = []; for (let i = n - 1; i >= 0; i--) { const k = addDays(today, -i); out.push({ date: k, count: (dayVisitors[k] && dayVisitors[k].size) || 0 }); } return out; };
  const monthly = (months) => etMonthKeys(months).map((key) => { const set = new Set(); for (const day in dayVisitors) if (day.slice(0, 7) === key) for (const v of dayVisitors[day]) set.add(v); return { date: key, count: set.size }; });
  const keys = Object.keys(dayVisitors).sort(); let lifeMonths = 12;
  if (keys.length) { const [fy, fm] = keys[0].split("-").map(Number); const [ny, nm] = today.split("-").map(Number); lifeMonths = Math.max(1, (ny - fy) * 12 + (nm - fm) + 1); }
  return { weekly: daily(7), monthly: daily(30), annually: monthly(12), lifetime: monthly(Math.min(lifeMonths, 120)) };
}

// Owner-only engagement metrics, computed natively from the events table.
// Cached 5 min: it scans the whole events table, and reopening the tab re-requests it.
const CACHE_MS = 5 * 60 * 1000;
let _cache = { at: 0, body: null };
export default async function handler(req, res) {
  try {
    const auth = req.headers.authorization || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (!token) return res.status(401).json({ error: "no token" });
    if (!ADMIN_EMAIL) return res.status(500).json({ error: "ADMIN_EMAIL not configured" });
    const { data: u, error: ue } = await supabaseAdmin.auth.getUser(token);
    const em = ((u && u.user && u.user.email) || "").toLowerCase();
    if (ue || !em || em !== ADMIN_EMAIL) return res.status(403).json({ error: "forbidden" });

    if (_cache.body && Date.now() - _cache.at < CACHE_MS) return res.status(200).json(_cache.body);
    // Pull events that carry a visitor id.
    const { data: evs } = await supabaseAdmin.from("events").select("visitor,created_at,meta").not("visitor", "is", null).limit(200000);

    const visitorDays = {};   // visitor -> Set(day)
    const dayVisitors = {};   // day -> Set(visitor)
    const sessions = {};      // `${visitor}|${day}` -> { min, max }
    const dayAuthed = {};     // day -> Set(visitor) who had a signed-in event
    const dayLanding = {}, dayBoard = {};  // day -> Set(visitor) per page
    const countryVisitors = {};  // country -> Set(visitor)
    for (const e of evs || []) {
      const v = e.visitor; if (!v || !e.created_at) continue;
      const day = etDay(e.created_at);
      const ts = new Date(e.created_at).getTime();
      (visitorDays[v] = visitorDays[v] || new Set()).add(day);
      (dayVisitors[day] = dayVisitors[day] || new Set()).add(v);
      if (e.meta && e.meta.authed) (dayAuthed[day] = dayAuthed[day] || new Set()).add(v);
      if (e.meta && e.meta.page === "landing") (dayLanding[day] = dayLanding[day] || new Set()).add(v);
      if (e.meta && e.meta.page === "board") (dayBoard[day] = dayBoard[day] || new Set()).add(v);
      if (e.meta && e.meta.country) (countryVisitors[e.meta.country] = countryVisitors[e.meta.country] || new Set()).add(v);
      const key = v + "|" + day;
      const s = sessions[key] || (sessions[key] = { min: ts, max: ts });
      if (ts < s.min) s.min = ts; if (ts > s.max) s.max = ts;
    }

    const today = etDay(Date.now());
    const dataMaxDay = Object.keys(dayVisitors).sort().pop() || today;
    const days30 = []; for (let i = 29; i >= 0; i--) days30.push(addDays(today, -i));

    // First-seen per visitor
    const firstSeen = {};
    for (const v in visitorDays) firstSeen[v] = [...visitorDays[v]].sort()[0];

    // DAU series + new/returning split
    const dauSeries = days30.map((d) => ({ date: d, count: (dayVisitors[d] && dayVisitors[d].size) || 0 }));
    const newReturning = days30.map((d) => {
      let nw = 0, ret = 0;
      const set = dayVisitors[d];
      if (set) for (const v of set) { if (firstSeen[v] === d) nw++; else ret++; }
      return { date: d, new: nw, returning: ret };
    });

    // WAU / MAU (distinct visitors active in trailing 7 / 30 days)
    const distinctIn = (n) => {
      const from = addDays(today, -(n - 1));
      const set = new Set();
      for (const d in dayVisitors) if (d >= from && d <= today) for (const v of dayVisitors[d]) set.add(v);
      return set.size;
    };
    const wau = distinctIn(7), mau = distinctIn(30);
    const avgDau = Math.round(dauSeries.reduce((a, b) => a + b.count, 0) / 30 * 10) / 10;
    // Signed-in vs guest visitor split (a visitor is "signed in" on a day if any of their events that day were authed).
    const splitDaily = (n) => { const out = []; for (let i = n - 1; i >= 0; i--) { const k = addDays(today, -i); const a = (dayAuthed[k] && dayAuthed[k].size) || 0; const tot = (dayVisitors[k] && dayVisitors[k].size) || 0; out.push({ date: k, authed: a, guest: Math.max(0, tot - a) }); } return out; };
    const splitMonthly = (months) => etMonthKeys(months).map((key) => { const aSet = new Set(), tSet = new Set(); for (const day in dayVisitors) { if (day.slice(0, 7) !== key) continue; for (const v of dayVisitors[day]) tSet.add(v); if (dayAuthed[day]) for (const v of dayAuthed[day]) aSet.add(v); } return { date: key, authed: aSet.size, guest: Math.max(0, tSet.size - aSet.size) }; });
    const sKeys = Object.keys(dayVisitors).sort(); let sLM = 12; if (sKeys.length) { const [fy, fm] = sKeys[0].split("-").map(Number); const [ny, nm] = today.split("-").map(Number); sLM = Math.max(1, (ny - fy) * 12 + (nm - fm) + 1); }
    const visitorSplit = { weekly: splitDaily(7), monthly: splitDaily(30), annually: splitMonthly(12), lifetime: splitMonthly(Math.min(sLM, 120)) };
    const from30 = addDays(today, -29); const authed30 = new Set(); for (const d in dayAuthed) if (d >= from30 && d <= today) for (const v of dayAuthed[d]) authed30.add(v);
    const signedInVisitors = authed30.size; const guestVisitors = Math.max(0, mau - signedInVisitors);
    // Landing vs job-board page views (distinct visitors per page per day).
    const pgDaily = (n) => { const out = []; for (let i = n - 1; i >= 0; i--) { const k = addDays(today, -i); out.push({ date: k, landing: (dayLanding[k] && dayLanding[k].size) || 0, board: (dayBoard[k] && dayBoard[k].size) || 0 }); } return out; };
    const pgMonthly = (months) => etMonthKeys(months).map((key) => { const lSet = new Set(), bSet = new Set(); for (const day in dayLanding) if (day.slice(0, 7) === key) for (const v of dayLanding[day]) lSet.add(v); for (const day in dayBoard) if (day.slice(0, 7) === key) for (const v of dayBoard[day]) bSet.add(v); return { date: key, landing: lSet.size, board: bSet.size }; });
    const pageSplit = { weekly: pgDaily(7), monthly: pgDaily(30), annually: pgMonthly(12), lifetime: pgMonthly(Math.min(sLM, 120)) };
    const lSet30 = new Set(), bSet30 = new Set();
    for (const d in dayLanding) if (d >= from30 && d <= today) for (const v of dayLanding[d]) lSet30.add(v);
    for (const d in dayBoard) if (d >= from30 && d <= today) for (const v of dayBoard[d]) bSet30.add(v);
    const landingVisitors = lSet30.size, boardVisitors = bSet30.size;

    // Retention curve: of visitors first seen on day X, % active X+offset (only cohorts old enough)
    const offsets = [1, 3, 7, 14, 30];
    const retention = offsets.map((off) => {
      let eligible = 0, retained = 0;
      for (const v in visitorDays) {
        const target = addDays(firstSeen[v], off);
        if (target > dataMaxDay) continue;
        eligible++;
        if (visitorDays[v].has(target)) retained++;
      }
      return { label: `Day ${off}`, count: pct(retained, eligible) };
    });

    // Sessions (one per visitor per active day) + rough duration
    const sessKeys = Object.keys(sessions);
    const totalSessions = sessKeys.length;
    const totalVisitors = Object.keys(visitorDays).length;
    let durSum = 0, durN = 0;
    for (const k of sessKeys) { const d = (sessions[k].max - sessions[k].min) / 60000; if (d > 0) { durSum += d; durN++; } }

        const topCountries = Object.keys(countryVisitors)
      .map((c) => ({ country: c, count: countryVisitors[c].size }))
      .sort((a, b) => b.count - a.count).slice(0, 30);
    const geoKnown = topCountries.reduce((s, x) => s + x.count, 0);
    const body = {
      generatedAt: new Date().toISOString(),
      dau: dauSeries.length ? dauSeries[dauSeries.length - 1].count : 0,
      avgDau, wau, mau,
      topCountries, geoKnown,
      stickiness: pct(avgDau, mau),           // DAU/MAU %
      totalVisitors, totalSessions,
      sessionsPerVisitor: totalVisitors ? Math.round((totalSessions / totalVisitors) * 10) / 10 : 0,
      avgSessionMin: durN ? Math.round((durSum / durN) * 10) / 10 : 0,
      dauSeries: dauRanges(dayVisitors), newReturning, retention,
      visitorSplit, signedInVisitors, guestVisitors,
      pageSplit, landingVisitors, boardVisitors,
    };
    _cache = { at: Date.now(), body };
    res.status(200).json(body);
  } catch (e) {
    res.status(500).json({ error: "server error", detail: String((e && e.message) || e) });
  }
}