import { supabaseAdmin } from "../../../lib/supabaseAdmin";

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "").toLowerCase();
const top = (o, n = 10) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([label, count]) => ({ label, count }));
const rate = (num, den) => den ? Math.round((num / den) * 1000) / 10 : 0;

// Analytics days are bucketed in Eastern time, so a "day" runs midnight-to-midnight ET.
const TZ = "America/New_York";
const etDay = (d) => new Date(d).toLocaleDateString("en-CA", { timeZone: TZ }); // YYYY-MM-DD in ET
const addDays = (dayStr, n) => { const d = new Date(dayStr + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }; // step a date string (DST-safe)
const etMonthKeys = (n) => { const [Y, M] = etDay(Date.now()).split("-").map(Number); const out = []; for (let i = n - 1; i >= 0; i--) { const d = new Date(Date.UTC(Y, M - 1 - i, 1)); out.push(d.toISOString().slice(0, 7)); } return out; };

function buildRanges(byDay) {
  const today = etDay(Date.now());
  const daily = (n) => { const out = []; for (let i = n - 1; i >= 0; i--) { const k = addDays(today, -i); out.push({ date: k, count: byDay[k] || 0 }); } return out; };
  const monthly = (months) => etMonthKeys(months).map((key) => { let c = 0; for (const day in byDay) if (day.slice(0, 7) === key) c += byDay[day]; return { date: key, count: c }; });
  const keys = Object.keys(byDay).sort(); let lifeMonths = 12;
  if (keys.length) { const [fy, fm] = keys[0].split("-").map(Number); const [ny, nm] = today.split("-").map(Number); lifeMonths = Math.max(1, (ny - fy) * 12 + (nm - fm) + 1); }
  return { weekly: daily(7), monthly: daily(30), annually: monthly(12), lifetime: monthly(Math.min(lifeMonths, 120)) };
}

// Owner-only dashboard data, all computed natively from your own Supabase data.
export default async function handler(req, res) {
  try {
    const auth = req.headers.authorization || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (!token) return res.status(401).json({ error: "no token" });
    if (!ADMIN_EMAIL) return res.status(500).json({ error: "ADMIN_EMAIL not configured" });
    const { data: u, error: ue } = await supabaseAdmin.auth.getUser(token);
    const email = ((u && u.user && u.user.email) || "").toLowerCase();
    if (ue || !email || email !== ADMIN_EMAIL) return res.status(403).json({ error: "forbidden" });

    // ── Users + signups by day ──
    let totalUsers = 0;
    const signupsByDay = {};
    try {
      let page = 1;
      for (let i = 0; i < 20; i++) {
        const { data } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
        const users = (data && data.users) || [];
        totalUsers += users.length;
        for (const usr of users) { const d = usr.created_at ? etDay(usr.created_at) : ""; if (d) signupsByDay[d] = (signupsByDay[d] || 0) + 1; }
        if (users.length < 1000) break;
        page++;
      }
    } catch (e) {}

    // ── Profiles: premium, resumes, completion ──
    let premiumUsers = 0, resumesUploaded = 0, completeProfiles = 0, activeUsers = 0;
    const premMap = {};
    const segmentCounts = {}, heardCounts = {}, studentTrialUsers = { count: 0 };
    try {
      // Only the handful of fields these counters use — NOT the whole data blob (which
      // carries every user's résumé text, inbox and dedup arrays). Résumé presence is
      // judged by resumeFileName, so pasted-text-only résumés aren't counted.
      const { data: rows } = await supabaseAdmin.from("profiles")
        .select("id,is_premium,resumeFileName:data->>resumeFileName,role:data->role,experience:data->experience,skills:data->skills,segment:data->segment,heardAbout:data->heardAbout,studentTrialRedeemed:data->studentTrialRedeemed")
        .limit(100000);
      const profs = (rows || []).map(r => ({ id: r.id, is_premium: r.is_premium, data: r }));
      activeUsers = (profs || []).length;
      for (const p of profs || []) {
        premMap[p.id] = !!p.is_premium;
        if (p.is_premium) premiumUsers++;
        const d = p.data || {};
        if (d.resumeFileName || d.resumeText) resumesUploaded++;
        if (d.role && d.experience && (d.skills || d.resumeText)) completeProfiles++;
        if (d.segment) segmentCounts[d.segment] = (segmentCounts[d.segment] || 0) + 1;
        if (d.heardAbout) heardCounts[d.heardAbout] = (heardCounts[d.heardAbout] || 0) + 1;
        if (d.studentTrialRedeemed) studentTrialUsers.count++;
      }
    } catch (e) {}

    // ── Applications ──
    let totalApplications = 0;
    const appsByDay = {}, appsByCompany = {}, statusCounts = {};
    const outcome = { premium: { total: 0, response: 0, interview: 0, offer: 0 }, free: { total: 0, response: 0, interview: 0, offer: 0 } };
    try {
      const { data: apps } = await supabaseAdmin.from("applications").select("applied_at,company,status,user_id").limit(100000);
      totalApplications = (apps || []).length;
      for (const a of apps || []) {
        const d = a.applied_at ? etDay(a.applied_at) : ""; if (d) appsByDay[d] = (appsByDay[d] || 0) + 1;
        if (a.company) appsByCompany[a.company] = (appsByCompany[a.company] || 0) + 1;
        const st = a.status || "applied";
        statusCounts[st] = (statusCounts[st] || 0) + 1;
        const b = premMap[a.user_id] ? outcome.premium : outcome.free;
        b.total++;
        if (st === "response" || st === "interview" || st === "offer") b.response++;
        if (st === "interview" || st === "offer") b.interview++;
        if (st === "offer") b.offer++;
      }
    } catch (e) {}

    // ── Saved jobs ──
    let totalSaves = 0;
    const savesByJob = {};
    try {
      const { data: sv } = await supabaseAdmin.from("saved_jobs").select("job_title,company").limit(100000);
      totalSaves = (sv || []).length;
      for (const s of sv || []) { const label = `${s.company}|${s.job_title}`; savesByJob[label] = (savesByJob[label] || 0) + 1; }
    } catch (e) {}

    // ── Events (views, clicks, shares, searches) ──
    const eventTotals = {};
    const clicks = {}, shares = {}, views = {}, searches = {}, zeros = {}, shareMethods = {};
    try {
      const { data: evs } = await supabaseAdmin.from("events").select("type,job_key,company,meta").limit(100000);
      for (const e of evs || []) {
        eventTotals[e.type] = (eventTotals[e.type] || 0) + 1;
        const label = e.job_key || e.company || "";
        if (e.type === "job_apply_click" && label) clicks[label] = (clicks[label] || 0) + 1;
        else if (e.type === "job_view" && label) views[label] = (views[label] || 0) + 1;
        else if (e.type === "job_share") { if (label) shares[label] = (shares[label] || 0) + 1; const via = e.meta && e.meta.via; if (via) shareMethods[via] = (shareMethods[via] || 0) + 1; }
        else if (e.type === "search" && e.meta && e.meta.q) { const q = String(e.meta.q).toLowerCase(); searches[q] = (searches[q] || 0) + 1; if (e.meta.results === 0) zeros[q] = (zeros[q] || 0) + 1; }
      }
    } catch (e) {}

    // ── Lifetime users: high-water-mark of active accounts (never decreases on deletion) ──
    let lifetimeUsers = activeUsers;
    try {
      const { data: c } = await supabaseAdmin.from("app_counters").select("value").eq("key", "lifetime_signups").maybeSingle();
      const stored = (c && Number(c.value)) || 0;
      lifetimeUsers = Math.max(stored, activeUsers);
      if (lifetimeUsers > stored) await supabaseAdmin.from("app_counters").upsert({ key: "lifetime_signups", value: lifetimeUsers }, { onConflict: "key" });
    } catch (e) { lifetimeUsers = activeUsers; }

    // ── 30-day series ──
    const days = [];
    { const today = etDay(Date.now()); for (let i = 29; i >= 0; i--) days.push(addDays(today, -i)); }

    res.status(200).json({
      generatedAt: new Date().toISOString(),
      // Users
      totalUsers,
      activeUsers,
      lifetimeUsers,
      premiumUsers,
      freeUsers: Math.max(0, totalUsers - premiumUsers),
      premiumPct: totalUsers ? Math.round((premiumUsers / totalUsers) * 1000) / 10 : 0,
      resumesUploaded,
      completeProfiles,
      segmentSplit: Object.keys(segmentCounts).map((k) => ({ key: k, count: segmentCounts[k] })).sort((a, b) => b.count - a.count),
      heardSplit: Object.keys(heardCounts).map((k) => ({ key: k, count: heardCounts[k] })).sort((a, b) => b.count - a.count),
      studentTrials: studentTrialUsers.count,
      // Activity
      totalApplications,
      totalSaves,
      totalViews: eventTotals["job_view"] || 0,
      totalClicks: eventTotals["job_apply_click"] || 0,
      totalShares: eventTotals["job_share"] || 0,
      totalSearches: eventTotals["search"] || 0,
      // Series
      signupSeries: buildRanges(signupsByDay),
      appSeries: buildRanges(appsByDay),
      // Top lists
      topViewed: top(views),
      topClicked: top(clicks),
      topSaved: top(savesByJob),
      topShared: top(shares),
      topAppliedCompanies: top(appsByCompany),
      // Application outcomes
      statusDist: [["applied","Applied"],["response","Response"],["interview","Interview"],["offer","Offer"],["rejected","Rejected"],["no_response","No Response"]].map(([v,l])=>({label:l,count:statusCounts[v]||0})),
      responseRate: rate(outcome.premium.response + outcome.free.response, totalApplications),
      interviewRate: rate(outcome.premium.interview + outcome.free.interview, totalApplications),
      offerRate: rate(outcome.premium.offer + outcome.free.offer, totalApplications),
      outcomeByTier: {
        premium: { total: outcome.premium.total, responseRate: rate(outcome.premium.response, outcome.premium.total), interviewRate: rate(outcome.premium.interview, outcome.premium.total), offerRate: rate(outcome.premium.offer, outcome.premium.total) },
        free: { total: outcome.free.total, responseRate: rate(outcome.free.response, outcome.free.total), interviewRate: rate(outcome.free.interview, outcome.free.total), offerRate: rate(outcome.free.offer, outcome.free.total) },
      },
      shareMethods: top(shareMethods),
      topSearches: top(searches),
      zeroResultSearches: top(zeros),
      eventTotals,
    });
  } catch (e) {
    res.status(500).json({ error: "server error" });
  }
}