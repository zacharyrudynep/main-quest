import { supabaseAdmin } from "../../../lib/supabaseAdmin";
import { isSafeMode } from "../../../lib/safeMode";
import { digestsDisabled } from "../../../lib/digests";
import { effectiveTier } from "../../../lib/entitlements";
// Fresh jobs only (posted / first seen in the last 7 days), from the local board
// snapshot — see lib/alertJobs.js for why this stops repeat alerts.
import { freshBoardJobs } from "../../../lib/alertJobs";
import { asAlertArray, alertHasCriteria, jobMatchesAnyAlert } from "../../../lib/matchAlert";
import { sendJobAlertEmail } from "../../../lib/resend";
import { heartbeat } from "../../../lib/heartbeat";

// Stable notification identity: company|title, independent of the location string
// (which drifts between feeds and used to make cleared jobs reappear). _nkFrom
// normalizes any legacy company|title|location key so the seen-set still matches.
const _nk = (c, t) => `${String(c || "").trim().toLowerCase().replace(/\s+/g, " ")}|${String(t || "").trim().toLowerCase().replace(/\s+/g, " ")}`;
const _nkFrom = (k) => { const a = String(k || "").split("|"); return _nk(a[0], a[1]); };

// Frequent scan (every ~15 min via crontab) for personalized (Plus+) job alerts.
//
// EGRESS NOTE: this runs very often, so it reads ONLY the few JSON keys it needs from
// each profile's `data` blob (not resumeText, work history, etc.). When a user actually
// needs a write, we re-read that one user's full `data` first so nothing else is lost.
export default async function handler(req, res){
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.authorization || "";
  const authorized = secret && (auth === `Bearer ${secret}` || req.query.key === secret);
  if(secret && !authorized) return res.status(401).json({ error: "unauthorized" });
  // Egress safe mode: skip this run entirely (it reads every eligible user's profile keys).
  if (isSafeMode()) return res.status(200).json({ ok: true, skipped: "safe-mode" });
  // Admin paused alert + digest emails from the Tools tab → skip (no instant-alert sends).
  if (digestsDisabled()) return res.status(200).json({ ok: true, skipped: "emails-paused" });

  const base = process.env.NEXT_PUBLIC_SITE_URL || "https://mainquestjobs.com";
  const started = Date.now();

  try{
    // Phase 1 — tiny read for EVERY user: only tier inputs + alert criteria. The heavy
    // dedup arrays (inbox, seenInboxKeys up to 1500, emailedKeys up to 800) used to be
    // pulled for every profile every 15 min, which was a large share of egress.
    const { data: lite, error } = await supabaseAdmin
      .from("profiles")
      .select("id,is_premium,plan,jobAlerts:data->jobAlerts,premiumUntil:data->premiumUntil,studentTrialRedeemed:data->studentTrialRedeemed");
    if(error) throw error;
    const eligibleIds = (lite || []).filter(p =>
      effectiveTier({ is_premium: p.is_premium, plan: p.plan, data: { premiumUntil: p.premiumUntil, studentTrialRedeemed: p.studentTrialRedeemed } }).isPlus
      && alertHasCriteria(p.jobAlerts)
    ).map(p => p.id);
    if(eligibleIds.length === 0){
      await heartbeat("scan-instant-alerts", true, "no premium users with alerts");
      return res.status(200).json({ ok: true, users: 0, note: "no premium users with alerts" });
    }
    // Phase 2 — the dedup keys, ONLY for eligible Plus+ users (chunked to keep URLs short).
    const candidates = [];
    for(let i = 0; i < eligibleIds.length; i += 100){
      const { data: chunk, error: e2 } = await supabaseAdmin
        .from("profiles")
        .select("id,name,jobAlerts:data->jobAlerts,emailJobAlerts:data->emailJobAlerts,notifications:data->notifications,emailedKeys:data->emailedKeys,seenInboxKeys:data->seenInboxKeys,inbox:data->inbox,alertsV2:data->alertsV2")
        .in("id", eligibleIds.slice(i, i + 100));
      if(e2) throw e2;
      candidates.push(...(chunk || []));
    }

    const fresh = freshBoardJobs();
    if(!fresh){
      await heartbeat("scan-instant-alerts", false, "no local board snapshot yet — skipped");
      return res.status(200).json({ ok: false, skipped: "no-snapshot" });
    }
    const jobs = fresh.jobs; // only jobs new within ALERT_FRESH_DAYS — old matches can never re-alert

    let emailedUsers = 0, totalNew = 0;
    for(const p of candidates){
      const emailOn = p.emailJobAlerts !== false;
      const inAppOn = p.notifications !== false;
      if(!emailOn && !inAppOn) continue;

      const alerts = asAlertArray(p.jobAlerts);
      const emailedKeys = new Set((p.emailedKeys || []).map(_nkFrom));
      const emailedBefore = emailedKeys.size;
      const inbox = p.inbox || [];
      const seenKeys = new Set((p.seenInboxKeys || []).map(_nkFrom));
      inbox.forEach(n => n.jobKey && seenKeys.add(_nkFrom(n.jobKey)));

      const allMatches = [];
      const seenMatch = new Set();
      for(const j of jobs){
        if(!jobMatchesAnyAlert(j, alerts)) continue;
        const jobKey = _nk(j.company, j.title);
        if(seenMatch.has(jobKey)) continue; // collapse same role across locations
        seenMatch.add(jobKey);
        allMatches.push({ jobKey, title: j.title, company: j.company, location: j.location || "", url: j.url || base });
      }
      // One-time quiet baseline per user after the switch to fresh-jobs-only alerts: record
      // everything that matches right now as already seen/emailed (no inbox items, no
      // email), so the first run on the new system can't re-send jobs from this week.
      if(!p.alertsV2){
        const { data: fr0 } = await supabaseAdmin.from("profiles").select("data").eq("id", p.id).single();
        const fd0 = (fr0 && fr0.data && typeof fr0.data === "object") ? fr0.data : {};
        const keys0 = allMatches.map(m => m.jobKey);
        const inboxKeys0 = (fd0.inbox || []).map(n => n && n.jobKey).filter(Boolean);
        await supabaseAdmin.from("profiles").update({ data: {
          ...fd0,
          alertsV2: true,
          emailedKeys: [...new Set([...(fd0.emailedKeys || []), ...keys0].map(_nkFrom))].slice(-800),
          seenInboxKeys: [...new Set([...(fd0.seenInboxKeys || []), ...inboxKeys0, ...keys0].map(_nkFrom))].slice(-1500),
        } }).eq("id", p.id);
        continue;
      }
      if(allMatches.length === 0) continue;

      if(emailOn){
        const toEmail = allMatches.filter(m => !emailedKeys.has(m.jobKey)).slice(0, 25);
        if(toEmail.length){
          toEmail.forEach(m => emailedKeys.add(m.jobKey));
          let email = null;
          try{ const u = await supabaseAdmin.auth.admin.getUserById(p.id); email = (u && u.data && u.data.user && u.data.user.email) || null; }
          catch(e){}
          if(email){
            try{ await sendJobAlertEmail(email, p.name || "", toEmail); emailedUsers++; }
            catch(e){}
          }
        }
      }

      let candidateInbox = inAppOn
        ? allMatches.filter(m => !seenKeys.has(m.jobKey))
            .map(m => ({ id: m.jobKey, jobKey: m.jobKey, title: m.title, company: m.company, location: m.location, ts: Date.now(), read: false }))
        : [];
      totalNew += allMatches.length;

      // Only touch the DB when there's genuinely something new to record (an email just
      // went out, or there are unseen inbox items). Previously this re-read the user's
      // FULL profile every run whenever email alerts were on, even with nothing new.
      const emailedNow = emailedKeys.size !== emailedBefore;
      if(emailedNow || candidateInbox.length){
        // Re-read this ONE user's full data so the write preserves everything else AND
        // so a clear/dismiss that happened mid-scan isn't clobbered: rebuild the seen-set
        // from the FRESH data and drop anything already seen/cleared before writing.
        const { data: fr } = await supabaseAdmin.from("profiles").select("data").eq("id", p.id).single();
        const fd = (fr && fr.data && typeof fr.data === "object") ? fr.data : {};
        const fdSeen = new Set([...(fd.seenInboxKeys || []), ...((fd.inbox || []).map(n => n && n.jobKey))].filter(Boolean).map(_nkFrom));
        const addItems = candidateInbox.filter(m => !fdSeen.has(m.jobKey));
        const nextEmailed = [...new Set([...(fd.emailedKeys || []).map(_nkFrom), ...emailedKeys])].slice(-800);
        const nextSeen = [...new Set([...fdSeen, ...addItems.map(m => m.jobKey)])].slice(-1500);
        const changedEmail = emailOn && nextEmailed.length !== (fd.emailedKeys || []).length;
        const changedSeen = nextSeen.length !== (fd.seenInboxKeys || []).length;
        if(changedEmail || addItems.length || changedSeen){
          const nextData = {
            ...fd,
            emailedKeys: nextEmailed,
            seenInboxKeys: nextSeen,
            inbox: [...addItems, ...(fd.inbox || [])].slice(0, 100),
            lastInstantScan: Date.now(),
          };
          await supabaseAdmin.from("profiles").update({ data: nextData }).eq("id", p.id);
        }
      }
    }

    await heartbeat("scan-instant-alerts", true, `emailed ${emailedUsers}`);
    return res.status(200).json({ ok: true, users: candidates.length, jobs: jobs.length, emailedUsers, newMatches: totalNew, ms: Date.now() - started });
  }catch(e){
    await heartbeat("scan-instant-alerts", false, e.message);
    return res.status(500).json({ ok: false, error: e.message });
  }
}

export const config = { maxDuration: 60 };