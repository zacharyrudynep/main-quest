// GET /api/cron/wrapped-email — emails every user that their Year Wrapped is ready.
//   Scheduled for 8:00 AM Eastern on January 1st (a Coolify scheduled task).
//   ?test=1  → sends only to ADMIN_EMAIL, any time (preview it first)
//   ?dry=1   → sends nothing; reports how many would get it
// Safe to run more than once: each user is emailed at most once per year
// (profiles.data.wrappedEmailed[year]), and it refuses to send before 8 AM ET on Jan 1.
import { supabaseAdmin } from "../../../lib/supabaseAdmin";
import { sendWrappedBatch } from "../../../lib/wrappedEmail";
import { ensurePastYearSaved } from "../../../lib/adminWrapped";

export const config = { maxDuration: 300 };
const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://mainquestjobs.com";
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "").toLowerCase();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chunk = (a, n) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };

// Current date/time in US Eastern.
function nowET() {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", hourCycle: "h23" }).formatToParts(new Date());
  const g = (t) => Number((p.find((x) => x.type === t) || {}).value);
  return { y: g("year"), m: g("month"), d: g("day"), h: g("hour") };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.authorization || "";
  if (!secret || !(auth === `Bearer ${secret}` || req.query.key === secret)) return res.status(401).json({ error: "unauthorized" });

  const et = nowET();
  const year = Number(req.query.year) || et.y - 1; // the year being wrapped
  const link = `${SITE}/?wrapped=${year}`;
  const test = req.query.test === "1", dry = req.query.dry === "1";

  if (test) {
    if (!ADMIN_EMAIL) return res.status(500).json({ error: "ADMIN_EMAIL not set" });
    try { await sendWrappedBatch([{ to: ADMIN_EMAIL, name: "" }], year, link); return res.status(200).json({ ok: true, test: true, to: ADMIN_EMAIL, year }); }
    catch (e) { return res.status(500).json({ error: String((e && e.message) || e) }); }
  }
  // Never before 8 AM ET on January 1st of the following year.
  const due = et.y > year + 1 || (et.y === year + 1 && (et.m > 1 || et.d > 1 || et.h >= 8));
  if (!due && !dry) return res.status(200).json({ ok: true, skipped: `not yet — sends from 8:00 AM ET on Jan 1, ${year + 1}` });

  try {
    // Every account's email (paginated).
    const emailById = {};
    for (let page = 1; page <= 100; page++) {
      const { data } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 1000 });
      const list = (data && data.users) || [];
      for (const u of list) if (u.email && !u.banned_until) emailById[u.id] = u.email;
      if (list.length < 1000) break;
    }
    const { data: profs, error } = await supabaseAdmin.from("profiles").select("id,name,created_at,data");
    if (error) throw error;
    const cutoff = Date.UTC(year + 1, 0, 1, 13); // accounts created before 8 AM ET Jan 1
    const recips = [];
    let already = 0, noEmail = 0, tooNew = 0;
    for (const p of profs || []) {
      const d = (p.data && typeof p.data === "object") ? p.data : {};
      if (d.wrappedEmailed && d.wrappedEmailed[year]) { already++; continue; }
      if (p.created_at && new Date(p.created_at).getTime() > cutoff) { tooNew++; continue; }
      const to = emailById[p.id];
      if (!to) { noEmail++; continue; }
      recips.push({ id: p.id, to, name: p.name || d.name || "" });
    }
    if (dry) return res.status(200).json({ ok: true, dry: true, year, wouldSend: recips.length, already, noEmail, tooNew, due });

    let sent = 0, failed = 0;
    for (const group of chunk(recips, 100)) {
      try {
        await sendWrappedBatch(group, year, link);
        sent += group.length;
        // Mark each as emailed (re-read so we never overwrite anything else in their data).
        for (const r of group) {
          try {
            const { data: cur } = await supabaseAdmin.from("profiles").select("data").eq("id", r.id).single();
            const d = (cur && cur.data) || {};
            await supabaseAdmin.from("profiles").update({ data: { ...d, wrappedEmailed: { ...(d.wrappedEmailed || {}), [year]: Date.now() } } }).eq("id", r.id);
          } catch (e) {}
        }
      } catch (e) { failed += group.length; console.error("wrapped-email batch failed:", e && e.message); }
      await sleep(700); // stay under Resend's rate limit
    }
    // Also freeze the site's Year in Review for that year (admin Wrapped), once.
    let adminWrapped = null;
    try { adminWrapped = await ensurePastYearSaved(year); } catch (e) { adminWrapped = { error: String((e && e.message) || e).slice(0, 200) }; }
    return res.status(200).json({ ok: true, year, sent, failed, already, noEmail, tooNew, adminWrapped });
  } catch (e) {
    return res.status(500).json({ error: String((e && e.message) || e) });
  }
}