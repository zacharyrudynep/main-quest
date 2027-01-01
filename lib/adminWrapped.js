// lib/adminWrapped.js — the site's "Year in Review" for the admin (Admin Wrapped).
//
// computeSiteYear(year) builds every site-level stat for one calendar year (US Eastern):
// audience & visits, signups & plans, engagement, applications, AI use, revenue, and the
// job board. saveSiteYear() freezes that into its own row in `job_cache`
// (id "admin_wrapped_<year>") so the numbers survive later data clean-ups (deleted
// accounts, pruned events) and years can be compared side by side. No schema change.
//
// A finished year is saved automatically the first time it's requested after it ends
// (and by the Jan 1 wrapped-email cron). The year in progress is computed live.
import Stripe from "stripe";
import { supabaseAdmin } from "./supabaseAdmin";
import { readTrends } from "./hiringTrends";
import { COMPANIES_DATA } from "./companiesData";

export const ROW_PREFIX = "admin_wrapped_";
export const SCHEMA = 1;
const TZ = "America/New_York";
const SESSION_GAP_MS = 30 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const _fmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
function etParts(t) {
  const d = t instanceof Date ? t : new Date(t);
  if (!Number.isFinite(d.getTime())) return null;
  const p = _fmt.formatToParts(d); const g = (k) => (p.find((x) => x.type === k) || {}).value;
  return { y: Number(g("year")), m: Number(g("month")), day: `${g("year")}-${g("month")}-${g("day")}` };
}
export function etYearNow() { return etParts(Date.now()).y; }
const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : 0);
const money = (n) => Math.round(n * 100) / 100;
const topN = (o, n = 10) => Object.entries(o).sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, n).map(([label, count]) => ({ label, count }));
const bump = (o, k, n = 1) => { if (k) o[k] = (o[k] || 0) + n; };
const months0 = () => new Array(12).fill(0);
const bestMonth = (arr) => { let i = -1, n = 0; arr.forEach((v, j) => { if (v > n) { n = v; i = j; } }); return i >= 0 ? { month: MONTHS[i], count: n } : null; };
const bestDay = (o) => { let d = null, n = 0; for (const k in o) if (o[k] > n) { n = o[k]; d = k; } return d ? { date: d, count: n } : null; };

// Year window in UTC with a day of slack each side; rows are then filtered by ET year.
const bounds = (year) => ({
  startIso: new Date(Date.UTC(year, 0, 1) - 86400000).toISOString(),
  endIso: new Date(Date.UTC(year + 1, 0, 1) + 86400000).toISOString(),
});

// Page through a table in 1000-row chunks (PostgREST's usual max) by created/date column.
async function pageAll(table, cols, dateCol, startIso, endIso, extra) {
  const out = []; let cursor = startIso, first = true;
  for (let i = 0; i < 2000; i++) {
    let q = supabaseAdmin.from(table).select(cols).lt(dateCol, endIso).order(dateCol, { ascending: true }).limit(1000);
    q = first ? q.gte(dateCol, cursor) : q.gt(dateCol, cursor);
    if (extra) q = extra(q);
    const { data, error } = await q;
    if (error) throw new Error(`${table}: ${error.message}`);
    if (!data || !data.length) break;
    out.push(...data);
    if (data.length < 1000) break;
    cursor = data[data.length - 1][dateCol]; first = false;
  }
  return out;
}
async function tryPage(...a) { try { return await pageAll(...a); } catch (e) { return null; } }

// ───────────────────────── sections ─────────────────────────

async function usersSection(year) {
  const signupsByMonth = months0(), signupDays = {};
  let totalAtEnd = 0, signups = 0, allUsers = 0;
  const yearIds = new Set();
  const endMs = Date.UTC(year + 1, 0, 1, 5);
  for (let page = 1; page <= 100; page++) {
    const { data } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
    const list = (data && data.users) || [];
    for (const u of list) {
      allUsers++;
      const t = u.created_at ? new Date(u.created_at).getTime() : NaN;
      if (Number.isFinite(t) && t < endMs) totalAtEnd++;
      const p = u.created_at && etParts(u.created_at);
      if (p && p.y === year) { signups++; signupsByMonth[p.m - 1]++; bump(signupDays, p.day); yearIds.add(u.id); }
    }
    if (list.length < 1000) break;
  }
  // Plans + how the year's new members found us.
  const plans = {}, heard = {}, segment = {};
  let premiumNow = 0, students = 0, newPremium = 0;
  try {
    const { data: rows } = await supabaseAdmin.from("profiles")
      .select("id,is_premium,plan,heardAbout:data->heardAbout,segment:data->segment,studentTrialRedeemed:data->studentTrialRedeemed").limit(100000);
    for (const r of rows || []) {
      const plan = r.plan || (r.is_premium ? "premium" : "basic");
      bump(plans, plan);
      if (r.is_premium || (plan && plan !== "basic" && plan !== "free")) premiumNow++;
      if (r.studentTrialRedeemed) students++;
      if (yearIds.has(r.id)) {
        if (r.heardAbout) bump(heard, String(r.heardAbout));
        if (r.segment) bump(segment, String(r.segment));
        if (r.is_premium || (plan && plan !== "basic" && plan !== "free")) newPremium++;
      }
    }
  } catch (e) {}
  let lifetime = allUsers;
  try {
    const { data: c } = await supabaseAdmin.from("app_counters").select("value").eq("key", "lifetime_signups").maybeSingle();
    lifetime = Math.max(Number(c && c.value) || 0, allUsers);
  } catch (e) {}
  return {
    signups, signupsByMonth, bestSignupMonth: bestMonth(signupsByMonth), bestSignupDay: bestDay(signupDays),
    totalUsersAtYearEnd: totalAtEnd, lifetimeSignups: lifetime,
    paidMembersAtSnapshot: premiumNow, newMembersStillPaid: newPremium, paidConversionOfNew: pct(newPremium, signups),
    studentTrials: students, planMix: topN(plans, 8), heardAbout: topN(heard, 10), segments: topN(segment, 8),
  };
}

async function eventsSection(year) {
  const { startIso, endIso } = bounds(year);
  const evs = await tryPage("events", "type,visitor,company,job_key,created_at,meta", "created_at", startIso, endIso);
  if (!evs) return { available: false };
  const byVisitor = new Map();
  const visitsByMonth = months0(), visitDays = {}, types = {}, countries = {}, searches = {}, zero = {}, viewedStudios = {}, clickedStudios = {}, viewedJobs = {}, shareVia = {};
  const authedVisitors = new Set(), activeUsers = new Set();
  let botEvents = 0, events = 0;
  for (const e of evs) {
    const p = etParts(e.created_at); if (!p || p.y !== year) continue;
    const m = e.meta && typeof e.meta === "object" ? e.meta : {};
    if (m.bot) { botEvents++; continue; }
    events++;
    bump(types, e.type || "other");
    if (m.uid) activeUsers.add(m.uid);
    if (e.type === "job_view") { bump(viewedStudios, e.company); if (e.job_key) { const [c, t] = String(e.job_key).split("|"); bump(viewedJobs, t && c ? `${t} — ${c}` : e.job_key); } }
    else if (e.type === "job_apply_click") bump(clickedStudios, e.company);
    else if (e.type === "job_share") bump(shareVia, m.via);
    else if (e.type === "search" && m.q) { const q = String(m.q).trim().toLowerCase(); if (q.length >= 2) { bump(searches, q); if (m.results === 0) bump(zero, q); } }
    if (e.visitor) {
      const ts = new Date(e.created_at).getTime();
      const r = byVisitor.get(e.visitor) || { ts: [], days: new Set() };
      r.ts.push(ts); r.days.add(p.day); byVisitor.set(e.visitor, r);
      if (m.authed) authedVisitors.add(e.visitor);
      if (m.country) { (countries[m.country] = countries[m.country] || new Set()).add(e.visitor); }
    }
  }
  let visits = 0, returning = 0, sessionMin = 0, sessionN = 0;
  for (const r of byVisitor.values()) {
    r.ts.sort((a, b) => a - b);
    let start = r.ts[0], last = r.ts[0];
    const close = () => { visits++; const p = etParts(start); visitsByMonth[p.m - 1]++; bump(visitDays, p.day); const d = (last - start) / 60000; if (d > 0) { sessionMin += d; sessionN++; } };
    for (let i = 1; i < r.ts.length; i++) { if (r.ts[i] - last > SESSION_GAP_MS) { close(); start = r.ts[i]; } last = r.ts[i]; }
    close();
    if (r.days.size >= 2) returning++;
  }
  const visitors = byVisitor.size;
  const daysWithData = Object.keys(visitDays).length;
  return {
    available: true,
    uniqueVisitors: visitors, visits, visitsByMonth, bestVisitMonth: bestMonth(visitsByMonth), bestVisitDay: bestDay(visitDays),
    avgVisitsPerDay: daysWithData ? Math.round((visits / daysWithData) * 10) / 10 : 0,
    returningVisitorPct: pct(returning, visitors), signedInVisitors: authedVisitors.size, activeMembers: activeUsers.size,
    avgVisitMinutes: sessionN ? Math.round((sessionMin / sessionN) * 10) / 10 : 0,
    events, botEventsFiltered: botEvents,
    jobViews: types.job_view || 0, applyClicks: types.job_apply_click || 0, shares: types.job_share || 0, searches: types.search || 0,
    eventTypes: topN(types, 25),
    topCountries: Object.entries(countries).map(([label, s]) => ({ label, count: s.size })).sort((a, b) => b.count - a.count).slice(0, 12),
    topSearches: topN(searches, 12), zeroResultSearches: topN(zero, 8),
    topViewedStudios: topN(viewedStudios, 10), topClickedStudios: topN(clickedStudios, 10), topViewedJobs: topN(viewedJobs, 10), shareMethods: topN(shareVia, 6),
  };
}

async function applicationsSection(year) {
  const { startIso, endIso } = bounds(year);
  const apps = await tryPage("applications", "user_id,company,status,applied_at", "applied_at", startIso, endIso);
  const saves = await tryPage("saved_jobs", "user_id,saved_at", "saved_at", startIso, endIso);
  const preps = await tryPage("interview_preps", "user_id,created_at", "created_at", startIso, endIso);
  const ai = await tryPage("ai_transactions", "user_id,kind,success,created_at", "created_at", startIso, endIso);
  const inY = (t) => { const p = t && etParts(t); return p && p.y === year ? p : null; };
  const out = {};
  if (apps) {
    const byMonth = months0(), status = {}, studios = {}, users = new Set();
    let resp = 0, intv = 0, offer = 0, n = 0;
    for (const a of apps) {
      const p = inY(a.applied_at); if (!p) continue;
      n++; byMonth[p.m - 1]++; users.add(a.user_id); bump(studios, a.company);
      const s = a.status || "applied"; bump(status, s);
      if (s === "response" || s === "interview" || s === "offer" || s === "rejected" || s === "denied") resp++;
      if (s === "interview" || s === "offer") intv++;
      if (s === "offer") offer++;
    }
    Object.assign(out, {
      applications: n, applicationsByMonth: byMonth, bestApplicationMonth: bestMonth(byMonth), applicants: users.size,
      appsPerApplicant: users.size ? Math.round((n / users.size) * 10) / 10 : 0,
      responseRate: pct(resp, n), interviewRate: pct(intv, n), offers: offer, offerRate: pct(offer, n),
      statusMix: topN(status, 8), topAppliedStudios: topN(studios, 10),
    });
  }
  if (saves) out.saves = saves.filter((s) => inY(s.saved_at)).length;
  if (preps) out.interviewPreps = preps.filter((p) => inY(p.created_at)).length;
  if (ai) {
    const kinds = {}, users = new Set(); let ok = 0, failed = 0;
    for (const t of ai) { if (!inY(t.created_at)) continue; if (t.success === false) { failed++; continue; } ok++; bump(kinds, t.kind || "other"); users.add(t.user_id); }
    Object.assign(out, { aiUses: ok, aiFailedNotCharged: failed, aiUsers: users.size, aiByTool: topN(kinds, 10) });
  }
  return out;
}

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "").toLowerCase();
const EXCLUDE = new Set([ADMIN_EMAIL, ...String(process.env.REVENUE_EXCLUDE_EMAILS || "").split(",")].map((x) => x.trim().toLowerCase()).filter(Boolean));
const START_STR = /^\d{4}-\d{2}-\d{2}$/.test(String(process.env.REVENUE_START || "").trim()) ? String(process.env.REVENUE_START).trim() : "";
const START_TS = START_STR ? Math.floor(new Date(START_STR + "T05:00:00Z").getTime() / 1000) : 0;
const emailOf = (x) => { const c = x.customer && typeof x.customer === "object" ? x.customer : null; return String((c && c.email) || (x.billing_details && x.billing_details.email) || x.receipt_email || x.customer_email || "").toLowerCase(); };
const isTest = (x) => x.livemode === false || (START_TS && x.created < START_TS) || EXCLUDE.has(emailOf(x));

async function revenueSection(year) {
  if (!process.env.STRIPE_SECRET_KEY) return { configured: false };
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  const gte = Math.floor(Date.UTC(year, 0, 1, 5) / 1000), lt = Math.floor(Date.UTC(year + 1, 0, 1, 5) / 1000);
  const byMonth = months0(), customers = new Set();
  let gross = 0, refunds = 0, payments = 0, oneTime = 0, firstSale = 0, excluded = 0, i = 0;
  for await (const ch of stripe.charges.list({ limit: 100, created: { gte, lt }, expand: ["data.customer"] })) {
    if (++i > 20000) break;
    if (!ch.paid) continue;
    if (isTest(ch)) { excluded++; continue; }
    const net = (ch.amount - (ch.amount_refunded || 0)) / 100;
    refunds += (ch.amount_refunded || 0) / 100;
    if (net <= 0) continue;
    gross += net; payments++; if (!ch.invoice) oneTime++;
    const p = etParts(ch.created * 1000); byMonth[p.m - 1] += net;
    customers.add(emailOf(ch) || (typeof ch.customer === "string" ? ch.customer : ch.customer && ch.customer.id) || ch.id);
    if (!firstSale || ch.created < firstSale) firstSale = ch.created;
  }
  let newSubs = 0, canceled = 0, n = 0;
  for await (const s of stripe.subscriptions.list({ status: "all", limit: 100, created: { gte, lt }, expand: ["data.customer"] })) { if (++n > 10000) break; if (!isTest(s)) newSubs++; }
  n = 0;
  for await (const s of stripe.subscriptions.list({ status: "canceled", limit: 100, expand: ["data.customer"] })) { if (++n > 10000) break; if (!isTest(s) && s.canceled_at >= gte && s.canceled_at < lt) canceled++; }
  // Recurring revenue at the moment the snapshot is taken.
  let mrr = 0, activeSubs = 0; n = 0;
  for await (const s of stripe.subscriptions.list({ status: "active", limit: 100, expand: ["data.customer"] })) {
    if (++n > 10000) break; if (isTest(s)) continue; activeSubs++;
    const it = s.items && s.items.data && s.items.data[0];
    if (it && it.price) { const amt = (it.price.unit_amount || 0) / 100; mrr += it.price.recurring && it.price.recurring.interval === "year" ? amt / 12 : amt; }
  }
  return {
    configured: true, revenue: money(gross), refunds: money(refunds), payments, oneTimePurchases: oneTime, payingCustomers: customers.size,
    avgPayment: payments ? money(gross / payments) : 0, revenueByMonth: byMonth.map(money), bestRevenueMonth: bestMonth(byMonth.map(money)),
    newSubscriptions: newSubs, canceledSubscriptions: canceled, firstSaleOfYear: firstSale ? etParts(firstSale * 1000).day : null,
    mrrAtSnapshot: money(mrr), arrAtSnapshot: money(mrr * 12), activeSubsAtSnapshot: activeSubs, testPaymentsExcluded: excluded,
  };
}

function boardSection() {
  // Unique studio names — the same count as the board's "Companies" stat (a studio listed
  // under several states/countries counts once).
  const names = new Set();
  try {
    for (const states of Object.values(COMPANIES_DATA)) for (const cos of Object.values(states)) {
      const list = Array.isArray(cos) ? cos : Object.entries(cos).map(([name, c]) => ({ ...(c || {}), name: (c && c.name) || name }));
      for (const c of list) if (c && c.name) names.add(String(c.name).trim().toLowerCase());
    }
  } catch (e) {}
  const directory = names.size;
  const t = readTrends();
  if (!t || !t.totals) return { studiosInDirectory: directory, available: false };
  const studios = Array.isArray(t.studios) ? t.studios : [];
  return {
    available: true, studiosInDirectory: directory,
    openRolesAtSnapshot: t.totals.open || 0, studiosHiringAtSnapshot: studios.filter((s) => s.open > 0).length,
    newRolesLast30Days: t.totals.new30 || 0, closedRolesLast30Days: t.totals.closed30 || 0,
    topHiringStudios: studios.slice().sort((a, b) => b.open - a.open).slice(0, 10).map((s) => ({ label: s.name, count: s.open })),
    fastestGrowingStudios: studios.slice().sort((a, b) => b.new30 - a.new30).filter((s) => s.new30 > 0).slice(0, 10).map((s) => ({ label: s.name, count: s.new30 })),
  };
}

// ───────────────────────── public API ─────────────────────────

export async function computeSiteYear(year) {
  const started = Date.now();
  const settle = async (fn) => { try { return await fn(); } catch (e) { return { error: String((e && e.message) || e).slice(0, 200) }; } };
  const [users, traffic, activity, revenue] = await Promise.all([
    settle(() => usersSection(year)), settle(() => eventsSection(year)), settle(() => applicationsSection(year)), settle(() => revenueSection(year)),
  ]);
  const board = boardSection();
  const complete = etYearNow() > year;
  return { schema: SCHEMA, year, complete, computedAt: new Date().toISOString(), computeMs: Date.now() - started, users, traffic, activity, revenue, board };
}

export async function readSavedYear(year) {
  const { data, error } = await supabaseAdmin.from("job_cache").select("data,updated_at").eq("id", ROW_PREFIX + year).maybeSingle();
  if (error || !data || !data.data) return null;
  return data.data;
}
export async function listSavedYears() {
  const { data } = await supabaseAdmin.from("job_cache").select("id,data").like("id", ROW_PREFIX + "%");
  return (data || []).filter((r) => /^admin_wrapped_\d{4}$/.test(r.id)) // skip "_prev" backups
    .map((r) => r.data).filter((d) => d && d.year).sort((a, b) => a.year - b.year);
}
export async function saveSiteYear(year, snap) {
  const s = snap || (await computeSiteYear(year));
  const row = { ...s, savedAt: new Date().toISOString() };
  const { error } = await supabaseAdmin.from("job_cache").upsert({ id: ROW_PREFIX + year, data: row, updated_at: new Date().toISOString() }, { onConflict: "id" });
  if (error) throw new Error(error.message);
  return row;
}
// Freeze last year if it finished and hasn't been saved yet (safe to call any time).
export async function ensurePastYearSaved(year = etYearNow() - 1) {
  const have = await readSavedYear(year);
  if (have && have.complete) return { year, saved: false, already: true };
  const snap = await computeSiteYear(year);
  if (!snap.complete) return { year, saved: false, notFinished: true };
  await saveSiteYear(year, snap);
  return { year, saved: true };
}