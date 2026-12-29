import Stripe from "stripe";
import { supabaseAdmin } from "../../../lib/supabaseAdmin";

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "").toLowerCase();
const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;
const money = (n) => Math.round(n * 100) / 100;
// Test purchases are left out of every revenue number:
//   • anything paid by ADMIN_EMAIL or an address in REVENUE_EXCLUDE_EMAILS (comma-separated)
//   • anything created before REVENUE_START (YYYY-MM-DD, Eastern) — set it to the day of your first real sale
//   • anything Stripe marks as test mode
const EXCLUDE = new Set([ADMIN_EMAIL, ...String(process.env.REVENUE_EXCLUDE_EMAILS || "").split(",")].map((x) => x.trim().toLowerCase()).filter(Boolean));
const START_STR = /^\d{4}-\d{2}-\d{2}$/.test(String(process.env.REVENUE_START || "").trim()) ? String(process.env.REVENUE_START).trim() : "";
// Midnight Eastern on REVENUE_START, in unix seconds (EST offset; an hour off in summer is irrelevant here).
const START_TS = START_STR ? Math.floor(new Date(START_STR + "T05:00:00Z").getTime() / 1000) : 0;
const emailOf = (x) => {
  if (!x) return "";
  const c = x.customer && typeof x.customer === "object" ? x.customer : null;
  return String((c && c.email) || (x.billing_details && x.billing_details.email) || x.receipt_email || x.customer_email || "").toLowerCase();
};
const isTest = (x) => x.livemode === false || (START_TS && x.created < START_TS) || EXCLUDE.has(emailOf(x));
// Revenue days are bucketed in Eastern time (midnight-to-midnight ET), matching the rest of the dashboard.
const TZ = "America/New_York";
const etDay = (d) => new Date(d).toLocaleDateString("en-CA", { timeZone: TZ }); // YYYY-MM-DD in ET
const addDays = (dayStr, n) => { const d = new Date(dayStr + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// Owner-only revenue metrics pulled live from the Stripe API.
export default async function handler(req, res) {
  try {
    const auth = req.headers.authorization || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (!token) return res.status(401).json({ error: "no token" });
    if (!ADMIN_EMAIL) return res.status(500).json({ error: "ADMIN_EMAIL not configured" });
    const { data: u, error: ue } = await supabaseAdmin.auth.getUser(token);
    const em = ((u && u.user && u.user.email) || "").toLowerCase();
    if (ue || !em || em !== ADMIN_EMAIL) return res.status(403).json({ error: "forbidden" });

    if (!stripe) return res.status(200).json({ configured: false });

    const cutoff = Math.floor(Date.now() / 1000) - 30 * 86400;

    // ── Active subscriptions → MRR + plan mix ──
    let mrr = 0, activeSubs = 0, i = 0, excludedCount = 0;
    const planCounts = {};
    for await (const sub of stripe.subscriptions.list({ status: "active", limit: 100, expand: ["data.customer"] })) {
      if (isTest(sub)) { excludedCount++; if (++i >= 5000) break; continue; }
      activeSubs++;
      const item = sub.items && sub.items.data && sub.items.data[0];
      if (item && item.price) {
        const amt = (item.price.unit_amount || 0) / 100;
        const interval = item.price.recurring && item.price.recurring.interval;
        mrr += interval === "year" ? amt / 12 : amt;
        const plan = interval === "year" ? "Annual" : "Monthly";
        planCounts[plan] = (planCounts[plan] || 0) + 1;
      }
      if (++i >= 5000) break;
    }

    // ── Charges → revenue (all-time + 30d + by day + one-time lifetime) ──
    let totalRevenue = 0, revenue30 = 0, lifetimeCount = 0, c = 0, firstSale = 0;
    const revByDay = {};
    for await (const ch of stripe.charges.list({ limit: 100, expand: ["data.customer"] })) {
      if (ch.paid && !ch.refunded && isTest(ch)) excludedCount++;
      else if (ch.paid && !ch.refunded) {
        if (!firstSale || ch.created < firstSale) firstSale = ch.created;
        const amt = (ch.amount - (ch.amount_refunded || 0)) / 100;
        totalRevenue += amt;
        if (ch.created >= cutoff) {
          revenue30 += amt;
          const d = etDay(ch.created * 1000);
          revByDay[d] = (revByDay[d] || 0) + amt;
        }
        if (!ch.invoice) lifetimeCount++; // no invoice → one-time (lifetime) purchase
      }
      if (++c >= 5000) break;
    }

    // ── New + canceled subs in the last 30 days (churn) ──
    let newSubs30 = 0, canceledSubs30 = 0, n = 0, k = 0;
    for await (const sub of stripe.subscriptions.list({ limit: 100, created: { gte: cutoff }, expand: ["data.customer"] })) { if (!isTest(sub)) newSubs30++; if (++n >= 2000) break; }
    for await (const sub of stripe.subscriptions.list({ status: "canceled", limit: 100, expand: ["data.customer"] })) { if (!isTest(sub) && sub.canceled_at && sub.canceled_at >= cutoff) canceledSubs30++; if (++k >= 5000) break; }

    const days = [];
    { const today = etDay(Date.now()); for (let j = 29; j >= 0; j--) days.push(addDays(today, -j)); }

    res.status(200).json({
      configured: true,
      since: START_STR || (firstSale ? etDay(firstSale * 1000) : null),
      excludedCount,
      excludedEmails: [...EXCLUDE],
      mrr: money(mrr),
      arr: money(mrr * 12),
      activeSubs,
      totalRevenue: money(totalRevenue),
      revenue30: money(revenue30),
      lifetimeCount,
      newSubs30,
      canceledSubs30,
      churnPct: activeSubs + canceledSubs30 > 0 ? Math.round((canceledSubs30 / (activeSubs + canceledSubs30)) * 1000) / 10 : 0,
      planCounts: Object.entries(planCounts).map(([label, count]) => ({ label, count })),
      revenueSeries: days.map((d) => ({ date: d, count: money(revByDay[d] || 0) })),
    });
  } catch (e) {
    res.status(500).json({ error: "stripe error", detail: String((e && e.message) || e) });
  }
}