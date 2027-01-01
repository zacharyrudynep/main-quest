import { supabaseAdmin } from "../../../lib/supabaseAdmin";
import { isSafeMode } from "../../../lib/safeMode";
import { digestsDisabled } from "../../../lib/digests";
// Fresh jobs only (posted / first seen in the last 7 days), from the local board
// snapshot — see lib/alertJobs.js for why this stops repeat alerts.
import { freshBoardJobs } from "../../../lib/alertJobs";
import { sendJobAlertEmail } from "../../../lib/resend";
import { heartbeat } from "../../../lib/heartbeat";
import { canonTitleKey, jobHashes, isSeen, loadSeen, loadEmailed, seenFields, emailedFields, uniqueUrlKeys } from "../../../lib/inboxKeys";

// Stable notification identity: company|title, independent of the location string
// (which drifts between feeds and used to make cleared jobs reappear). _nkFrom
// normalizes any legacy company|title|location key so the seen-set still matches.
const _nk = (c, t) => `${String(c || "").trim().toLowerCase().replace(/\s+/g, " ")}|${String(t || "").trim().toLowerCase().replace(/\s+/g, " ")}`;
const _nkFrom = (k) => { const a = String(k || "").split("|"); return _nk(a[0], a[1]); };

// Daily scan: company-follow (bell) alerts for every tier.
//
// EGRESS NOTE: reads ONLY the follow/delivery/dedup keys from each profile's `data`
// (never resumeText / work history). Writes re-read the one user's full data first so
// nothing else is overwritten.
export default async function handler(req, res){
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.authorization || "";
  const authorized = secret && (auth === `Bearer ${secret}` || req.query.key === secret);
  if(secret && !authorized) return res.status(401).json({ error: "unauthorized" });
  // Egress safe mode: skip this run entirely (it reads every user's profile keys).
  if (isSafeMode()) return res.status(200).json({ ok: true, skipped: "safe-mode" });
  // Admin paused alert + digest emails from the Tools tab → skip (no match-alert sends).
  if (digestsDisabled()) return res.status(200).json({ ok: true, skipped: "emails-paused" });

  const base = process.env.NEXT_PUBLIC_SITE_URL || "https://mainquestjobs.com";
  const started = Date.now();

  try{
    // Lightweight read: just the keys needed to decide and dedup.
    const { data: profiles, error } = await supabaseAdmin
      .from("profiles")
      .select("id,name,notifyCompanies:data->notifyCompanies,emailJobAlerts:data->emailJobAlerts,notifications:data->notifications,emailedKeys:data->emailedKeys,seenInboxKeys:data->seenInboxKeys,inboxSeen:data->inboxSeen,alertEmailed:data->alertEmailed,inbox:data->inbox,followV2:data->followV2")
      // Only users who follow at least one company (filtered in the DB, so the heavy
      // dedup arrays of everyone else are never sent).
      .not("data->notifyCompanies", "is", null);
    if(error) throw error;
    const candidates = (profiles || []).filter(p => Array.isArray(p.notifyCompanies) && p.notifyCompanies.length > 0);
    if(candidates.length === 0){
      await heartbeat("scan-alerts", true, "no users with company follows");
      return res.status(200).json({ ok: true, users: 0, note: "no users with company follows" });
    }

    const fresh = freshBoardJobs();
    if(!fresh){
      await heartbeat("scan-alerts", false, "no local board snapshot yet — skipped");
      return res.status(200).json({ ok: false, skipped: "no-snapshot" });
    }
    const jobs = fresh.jobs; // only jobs new within ALERT_FRESH_DAYS — old matches can never re-alert
    const ukOf = uniqueUrlKeys(jobs); // URL identity only where a URL belongs to one job

    let emailedUsers = 0, totalNew = 0;
    for(const p of candidates){
      const emailOn = p.emailJobAlerts !== false;   // email delivery toggle (default on)
      const inAppOn = p.notifications !== false;     // inbox delivery toggle (default on)
      if(!emailOn && !inAppOn) continue;

      const followed = (p.notifyCompanies || []).map(c => String(c).toLowerCase());
      const emailedSet = loadEmailed({ emailedKeys: p.emailedKeys, alertEmailed: p.alertEmailed });
      const emailedBefore = emailedSet.size;
      const seenSet = loadSeen({ seenInboxKeys: p.seenInboxKeys, inboxSeen: p.inboxSeen, inbox: p.inbox });

      const allMatches = [];
      const seenMatch = new Set();
      for(const j of jobs){
        if(!(followed.length && followed.includes((j.company || "").toLowerCase()))) continue;
        const ck = canonTitleKey(j.company, j.title);
        if(seenMatch.has(ck)) continue; // collapse same role across locations / feed variants
        seenMatch.add(ck);
        const uk = ukOf(j);
        allMatches.push({ jobKey: _nk(j.company, j.title), uk, hashes: jobHashes(j.company, j.title, uk), title: j.title, company: j.company, location: j.location || "", url: j.url || base });
      }
      // One-time quiet baseline per user after the switch to fresh-jobs-only alerts: record
      // everything that matches right now as already seen/emailed (no inbox items, no
      // email), so the first run on the new system can't re-send jobs from this week.
      if(!p.followV2){
        const { data: fr0 } = await supabaseAdmin.from("profiles").select("data").eq("id", p.id).single();
        const fd0 = (fr0 && fr0.data && typeof fr0.data === "object") ? fr0.data : {};
        const s0 = loadSeen(fd0), e0 = loadEmailed(fd0);
        for(const m of allMatches) for(const x of m.hashes){ s0.add(x); e0.add(x); }
        await supabaseAdmin.from("profiles").update({ data: { ...fd0, followV2: true, ...seenFields(s0), ...emailedFields(e0) } }).eq("id", p.id);
        continue;
      }
      if(allMatches.length === 0) continue;

      if(emailOn){
        const toEmail = allMatches.filter(m => !isSeen(emailedSet, m.hashes)).slice(0, 25);
        if(toEmail.length){
          toEmail.forEach(m => m.hashes.forEach(x => emailedSet.add(x)));
          let email = null;
          try{ const u = await supabaseAdmin.auth.admin.getUserById(p.id); email = (u && u.data && u.data.user && u.data.user.email) || null; }
          catch(e){}
          if(email){
            try{ await sendJobAlertEmail(email, p.name || "", toEmail); emailedUsers++; }
            catch(e){}
          }
        }
      }

      const candidateInbox = inAppOn ? allMatches.filter(m => !isSeen(seenSet, m.hashes)) : [];
      totalNew += allMatches.length;

      // Only touch the DB when something new happened (an email went out, or there are
      // unseen inbox items). Re-read this ONE user's full data first so the write keeps
      // everything else AND so a clear/dismiss that happened mid-scan is respected.
      if(emailedSet.size !== emailedBefore || candidateInbox.length){
        const { data: fr } = await supabaseAdmin.from("profiles").select("data").eq("id", p.id).single();
        const fd = (fr && fr.data && typeof fr.data === "object") ? fr.data : {};
        const fdSeen = loadSeen(fd);
        const fdEmailed = loadEmailed(fd);
        for(const x of emailedSet) fdEmailed.add(x);
        const addItems = [];
        for(const m of candidateInbox){
          if(isSeen(fdSeen, m.hashes)) continue;
          m.hashes.forEach(x => fdSeen.add(x));
          addItems.push({ id: m.jobKey, jobKey: m.jobKey, uk: m.uk || undefined, url: m.url, title: m.title, company: m.company, location: m.location, ts: Date.now(), read: false });
        }
        await supabaseAdmin.from("profiles").update({ data: {
          ...fd,
          ...emailedFields(fdEmailed),
          ...seenFields(fdSeen),
          inbox: [...addItems, ...(fd.inbox || [])].slice(0, 100),
          lastEmailScan: Date.now(),
        } }).eq("id", p.id);
      }
    }

    await heartbeat("scan-alerts", true, `emailed ${emailedUsers}`);
    return res.status(200).json({ ok: true, users: candidates.length, jobs: jobs.length, emailedUsers, newMatches: totalNew, ms: Date.now() - started });
  }catch(e){
    await heartbeat("scan-alerts", false, e.message);
    return res.status(500).json({ ok: false, error: e.message });
  }
}

export const config = { maxDuration: 60 };