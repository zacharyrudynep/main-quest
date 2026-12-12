// GET /api/cron/weekly-digest — once a week, emails each user who turned on the
// "Weekly email digest" toggle a summary of new roles matching their alerts or
// followed studios. De-dups via a per-user `digestedKeys` list so the same posting
// isn't sent in two consecutive digests; skips users with nothing new.
import { supabaseAdmin } from "../../../lib/supabaseAdmin";
import { isSafeMode } from "../../../lib/safeMode";
import { digestsDisabled } from "../../../lib/digests";
// Fresh jobs only (posted / first seen in the last 7 days), from the local board
// snapshot — see lib/alertJobs.js for why this stops repeat alerts.
import { freshBoardJobs } from "../../../lib/alertJobs";
import { asAlertArray, alertHasCriteria, jobMatchesAnyAlert } from "../../../lib/matchAlert";
import { sendWeeklyDigest } from "../../../lib/resend";
import { heartbeat } from "../../../lib/heartbeat";

// Stable notification identity: company|title, independent of the location string
// (which drifts between feeds and made the same role re-send week after week). This
// matches the key the scan crons use. _nkFrom normalizes any legacy
// company|title|location key already stored so dedup still matches.
const _nk = (c, t) => `${String(c || "").trim().toLowerCase().replace(/\s+/g, " ")}|${String(t || "").trim().toLowerCase().replace(/\s+/g, " ")}`;
const _nkFrom = (k) => { const a = String(k || "").split("|"); return _nk(a[0], a[1]); };

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.authorization || "";
  const authorized = secret && (auth === `Bearer ${secret}` || req.query.key === secret);
  if (secret && !authorized) return res.status(401).json({ error: "unauthorized" });
  // Egress safe mode: skip this run entirely (it reads every digest subscriber's profile keys).
  if (isSafeMode()) return res.status(200).json({ ok: true, skipped: "safe-mode" });
  // Admin paused digest emails from the Tools tab → skip (no sends, no DB reads).
  if (digestsDisabled()) return res.status(200).json({ ok: true, skipped: "digests-disabled" });

  const base = process.env.NEXT_PUBLIC_SITE_URL || "https://mainquestjobs.com";
  const started = Date.now();
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString();
  const month = new Date().toISOString().slice(0, 7);
  try {
    // Lightweight read — only the keys the digest needs (not resumeText etc.).
    const { data: profiles, error } = await supabaseAdmin.from("profiles")
      .select("id,name,weeklyDigest:data->weeklyDigest,jobAlerts:data->jobAlerts,notifyCompanies:data->notifyCompanies,digestedKeys:data->digestedKeys");
    if (error) throw error;
    const candidates = (profiles || []).filter(p => p.weeklyDigest === true);
    if (candidates.length === 0) {
      await heartbeat("weekly-digest", true, "no opt-ins");
    return res.status(200).json({ ok: true, users: 0, note: "no users opted into the weekly digest" });
    }

    const fresh = freshBoardJobs();
    if(!fresh){
      await heartbeat("weekly-digest", false, "no local board snapshot yet — skipped");
      return res.status(200).json({ ok: false, skipped: "no-snapshot" });
    }
    const jobs = fresh.jobs; // only jobs new within ALERT_FRESH_DAYS — old matches can never re-alert

    let sent = 0;
    for (const p of candidates) {
      const d = { jobAlerts: p.jobAlerts, notifyCompanies: p.notifyCompanies, digestedKeys: p.digestedKeys };
      const alerts = asAlertArray(d.jobAlerts);
      const hasAlerts = alertHasCriteria(alerts);
      const followed = (d.notifyCompanies || []).map(c => String(c).toLowerCase());
      if (!hasAlerts && followed.length === 0) continue; // nothing to match against

      const digestedKeys = new Set((d.digestedKeys || []).map(_nkFrom));
      const seenThis = new Set();
      const matches = [];
      for (const j of jobs) {
        const key = _nk(j.company, j.title);
        if (seenThis.has(key) || digestedKeys.has(key)) continue;
        const hit = (hasAlerts && jobMatchesAnyAlert(j, alerts)) ||
                    (followed.length && followed.includes((j.company || "").toLowerCase()));
        if (!hit) continue;
        seenThis.add(key);
        matches.push({ jobKey: key, title: j.title, company: j.company, location: j.location || "", url: j.url || base });
      }
      if (matches.length === 0) continue; // nothing new this week — don't send an empty digest
      const top = matches.slice(0, 12);

      let email = null;
      try { const u = await supabaseAdmin.auth.admin.getUserById(p.id); email = (u && u.data && u.data.user && u.data.user.email) || null; }
      catch (e) { /* no email → skip */ }
      if (!email) continue;

      let acctStats = { applied: 0, saved: 0, aiUses: 0 };
      try {
        const { count: ac } = await supabaseAdmin.from("applications").select("id", { count: "exact", head: true }).eq("user_id", p.id).gte("applied_at", weekAgo);
        const { count: sc } = await supabaseAdmin.from("saved_jobs").select("id", { count: "exact", head: true }).eq("user_id", p.id).gte("saved_at", weekAgo);
        const { data: aiu } = await supabaseAdmin.from("ai_usage").select("count").eq("user_id", p.id).eq("month", month).maybeSingle();
        acctStats = { applied: ac || 0, saved: sc || 0, aiUses: (aiu && aiu.count) || 0 };
      } catch (e) {}
      try { await sendWeeklyDigest(email, p.name || "", top, acctStats); sent++; }
      catch (e) { continue; } // send failed → don't record keys, try again next week

      top.forEach(m => digestedKeys.add(m.jobKey));
      // Re-read this one user's full data so the write preserves everything else.
      const { data: fr } = await supabaseAdmin.from("profiles").select("data").eq("id", p.id).single();
      const fd = (fr && fr.data && typeof fr.data === "object") ? fr.data : {};
      const nextData = { ...fd, digestedKeys: [...new Set([...(fd.digestedKeys || []).map(_nkFrom), ...digestedKeys])].slice(-5000), lastDigestAt: Date.now() };
      await supabaseAdmin.from("profiles").update({ data: nextData }).eq("id", p.id);
    }

    await heartbeat("weekly-digest", true, `sent ${sent}`);
    return res.status(200).json({ ok: true, users: candidates.length, jobs: jobs.length, sent, ms: Date.now() - started });
  } catch (e) {
    await heartbeat("weekly-digest", false, e.message);
    return res.status(500).json({ ok: false, error: e.message });
  }
}