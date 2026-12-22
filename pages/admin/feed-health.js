// lib/feedHealth.js — feed health monitor.
//
// Every snapshot build reports, per job feed (one ATS board), how many jobs came back, how
// long it took, whether it failed, and how the jobs split between the studios sharing it.
// This keeps a short history per feed on disk (next to the snapshot) and flags feeds that
// look broken, so problems like "Spin Master: 35 → 0" or "Cyber Agent stuck at exactly 100"
// get noticed without checking studios by hand. New serious problems are emailed to the
// owner (at most one email per 6 hours); everything shows on /admin/feed-health.
//
// Issue types (severity):
//   down          (high)   the feed failed 3+ builds in a row (the board shows its old jobs)
//   zero          (high)   0 jobs for 2 builds running after usually having 3+
//   drop          (medium) fewer than 40% of its usual count (usual = 10+)
//   capped        (medium) the same round number (100/200/500/…) 6 builds running — likely
//                          cut off at a page limit, like Cyber Agent was
//   slow          (low)    took over 75% of its time limit — close to timing out
//   empty-long    (low)    0 jobs for 30+ days — the studio may have moved job sites
//   never-matched (low)    on a shared board with jobs, a studio got none for 14+ days —
//                          the board can't tell its jobs apart (see STUDIO_PLACES in board.js)
import fs from "fs";
import path from "path";

const FILE = process.env.FEED_HEALTH_FILE
  || (process.env.SNAPSHOT_FILE ? path.join(path.dirname(process.env.SNAPSHOT_FILE), "mq_feed_health.json") : path.join(process.cwd(), ".mq_feed_health.json"));
const HISTORY = 24;                      // builds of history kept per feed
const DAY = 86400000;
const EMAIL_GAP_MS = 6 * 60 * 60 * 1000; // at most one alert email per 6h
const FORGET_AFTER = 7 * DAY;            // feeds removed from studios.js drop out after a week
// Page sizes job sites cut off at. Only 100+ — 20/25/50 turned out to be real counts far
// more often than cut-offs (Pokémon, Stillfront, Framestore, CIG all genuinely had 25/50).
const ROUND = new Set([100, 200, 250, 500, 1000, 2000]);
const REALERT_MS = 24 * 60 * 60 * 1000; // don't email about the same problem twice within a day
const PAGED = /^(workday|dayforce|smartrecruiters|rippling|avature|phenom)$/;

export const ISSUE_INFO = {
  down:            { sev: "high",   label: "Failing",            what: "The feed failed 3+ builds in a row. The board is still showing its jobs from the last good build." },
  zero:            { sev: "high",   label: "Dropped to zero",    what: "Usually has jobs, now returns none. The board link may have changed or the slug broke." },
  drop:            { sev: "medium", label: "Big drop",           what: "Far fewer jobs than usual — may be partly failing, or a filter/slug change." },
  capped:          { sev: "medium", label: "Stuck at a round number", what: "Exactly 100/200/500… jobs build after build — probably cut off at a page limit." },
  slow:            { sev: "low",    label: "Slow",               what: "Close to its time limit; if it gets slower it will start timing out." },
  "empty-long":    { sev: "low",    label: "Empty 30+ days",     what: "No jobs for a month — the studio may have moved to a different job site." },
  "never-matched": { sev: "low",    label: "Studio never matched", what: "Shares a board with other studios but none of the jobs get assigned to it." },
};

export function readHealth() {
  try { const j = JSON.parse(fs.readFileSync(FILE, "utf8")); if (j && typeof j === "object") return { feeds: {}, mutes: {}, alerted: {}, ...j }; } catch (e) {}
  return { feeds: {}, mutes: {}, alerted: {}, lastBuild: null, lastEmailAt: 0 };
}
export function writeHealth(h) {
  try { const tmp = FILE + ".tmp"; fs.writeFileSync(tmp, JSON.stringify(h)); fs.renameSync(tmp, FILE); return true; } catch (e) { return false; }
}

const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

function issuesFor(key, f, now) {
  const out = [];
  const add = (type, detail) => out.push({ id: `${key}|${type}`, key, type, sev: ISSUE_INFO[type].sev, detail, studios: f.studios });
  const hist = f.history || [];
  const last = hist[hist.length - 1];
  if (!last) return out;
  if (f.errStreak >= 3) add("down", `failed ${f.errStreak} builds in a row — last error: ${f.lastError || "unknown"}`);
  if (last.n == null) return out; // errored this build; nothing else to judge
  const prior = hist.slice(0, -1).filter((h) => h.n != null).slice(-10).map((h) => h.n);
  const usual = prior.length >= 3 ? median(prior) : null;
  // Zero must hold for 2 builds running — one empty answer is usually a hiccup.
  const prevOk = hist.slice(0, -1).filter((h) => h.n != null).slice(-1)[0];
  const priorUsual = prior.slice(0, -1).length >= 3 ? median(prior.slice(0, -1)) : usual;
  if (usual != null && last.n === 0 && prevOk && prevOk.n === 0 && priorUsual >= 3) add("zero", `0 jobs for 2+ builds, usually ${Math.round(priorUsual)}`);
  else if (usual != null && last.n > 0 && usual >= 10 && last.n < usual * 0.4) add("drop", `${last.n} jobs now, usually ${Math.round(usual)}`);
  const ok6 = hist.filter((h) => h.n != null).slice(-6);
  if (ok6.length === 6 && ROUND.has(last.n) && ok6.every((h) => h.n === last.n)) add("capped", `exactly ${last.n} jobs, 6 builds running`);
  const limit = PAGED.test(f.platform) ? 90000 : 28000;
  if (last.ms > limit * 0.75) add("slow", `took ${Math.round(last.ms / 1000)}s of its ${limit / 1000}s limit`);
  if (last.n === 0 && f.zeroSince && now - f.zeroSince > 30 * DAY) add("empty-long", `no jobs since ${new Date(f.zeroSince).toISOString().slice(0, 10)}`);
  if (f.studios.length > 1 && last.n >= 10 && f.memberZeroSince) {
    for (const [nm, since] of Object.entries(f.memberZeroSince)) {
      if (since && now - since > 14 * DAY) out.push({ id: `${key}|never-matched|${nm}`, key, type: "never-matched", sev: "low", detail: `${nm} has had no jobs from this board since ${new Date(since).toISOString().slice(0, 10)}`, studios: f.studios, studio: nm });
    }
  }
  return out;
}

// Call once per snapshot build with every feed's result. `fetchMs` (optional) maps
// "platform:slug" → time spent fetching the board itself (so extra work done after the
// fetch, like Workday descriptions, doesn't count as the feed being slow).
export async function recordBuild(results, { fetchMs = {}, email = true } = {}) {
  const h = readHealth();
  const now = Date.now();
  const seen = new Set();
  for (const r of results) {
    const key = `${r.platform}:${r.slug}`;
    seen.add(key);
    const f = h.feeds[key] || { platform: r.platform, slug: r.slug, history: [], errStreak: 0, zeroSince: null, memberZeroSince: {} };
    f.platform = r.platform; f.slug = r.slug; f.studios = r.studios; f.lastSeen = now;
    const ms = fetchMs[key] != null ? fetchMs[key] : r.ms;
    if (r.error) { f.errStreak = (f.errStreak || 0) + 1; f.lastError = r.error; f.history.push({ t: now, n: null, ms }); }
    else {
      f.errStreak = 0; f.lastOk = now; f.history.push({ t: now, n: r.raw, ms });
      if (r.raw === 0) f.zeroSince = f.zeroSince || now; else { f.zeroSince = null; f.lastNonZero = now; }
      const mz = f.memberZeroSince || {};
      for (const nm of r.studios) { const c = r.perStudio ? r.perStudio[nm] || 0 : 0; if (c > 0) mz[nm] = null; else mz[nm] = mz[nm] || now; }
      for (const nm of Object.keys(mz)) if (!r.studios.includes(nm)) delete mz[nm];
      f.memberZeroSince = mz; f.perStudio = r.perStudio;
    }
    if (f.history.length > HISTORY) f.history = f.history.slice(-HISTORY);
    h.feeds[key] = f;
  }
  for (const [key, f] of Object.entries(h.feeds)) if (!seen.has(key) && now - (f.lastSeen || 0) > FORGET_AFTER) delete h.feeds[key];
  for (const [id, until] of Object.entries(h.mutes || {})) if (until < now) delete h.mutes[id];

  const issues = [];
  for (const [key, f] of Object.entries(h.feeds)) if (seen.has(key)) issues.push(...issuesFor(key, f, now));
  const live = issues.filter((i) => !(h.mutes && h.mutes[i.id]));
  const liveIds = new Set(live.map((i) => i.id));
  h.lastAlerted = h.lastAlerted || {};
  for (const [id, t] of Object.entries(h.lastAlerted)) if (now - t > 7 * DAY) delete h.lastAlerted[id];
  const fresh = live.filter((i) => i.sev !== "low" && !h.alerted[i.id] && !(h.lastAlerted[i.id] && now - h.lastAlerted[i.id] < REALERT_MS));
  const recovered = Object.keys(h.alerted).filter((id) => !liveIds.has(id));

  let emailed = false;
  if (email && fresh.length && now - (h.lastEmailAt || 0) > EMAIL_GAP_MS) {
    emailed = await sendAlert(fresh, recovered.map((id) => h.alerted[id]).filter(Boolean)).catch(() => false);
    if (emailed) {
      h.lastEmailAt = now;
      for (const i of fresh) { h.alerted[i.id] = { at: now, label: `${i.studios.join(", ")} — ${ISSUE_INFO[i.type].label}` }; h.lastAlerted[i.id] = now; }
      for (const id of recovered) delete h.alerted[id];
    }
  }
  if (!emailed) for (const id of recovered) delete h.alerted[id]; // recovered quietly
  h.lastBuild = { at: now, feeds: results.length, issues: live.length };
  h.issues = live;
  writeHealth(h);
  return { issues: live.length, high: live.filter((i) => i.sev === "high").length, emailed };
}

async function sendAlert(fresh, recoveredLabels) {
  const to = process.env.FEED_HEALTH_EMAIL || process.env.ADMIN_EMAIL || process.env.SUPPORT_EMAIL;
  if (!to || !process.env.RESEND_API_KEY) return false;
  const { Resend } = await import("resend");
  const resend = new Resend(process.env.RESEND_API_KEY);
  const FROM = process.env.RESEND_FROM || "Main Quest <onboarding@resend.dev>";
  const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://mainquestjobs.com";
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const rows = fresh.map((i) => `<tr><td style="padding:6px 10px 6px 0;vertical-align:top;color:${i.sev === "high" ? "#b3261e" : "#8a6d1f"};font-weight:bold;white-space:nowrap;">${esc(ISSUE_INFO[i.type].label)}</td><td style="padding:6px 0;"><strong>${esc(i.studios.join(", "))}</strong><br><span style="color:#555;">${esc(i.detail)}</span><br><span style="color:#999;font-size:12px;">${esc(i.key)}</span></td></tr>`).join("");
  const rec = recoveredLabels.length ? `<p style="margin-top:16px;color:#2e7d32;font-size:13px;"><strong>Recovered:</strong> ${esc(recoveredLabels.map((r) => r.label).join(" · "))}</p>` : "";
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:600px;margin:0 auto;color:#222;">
    <div style="font-family:Georgia,serif;font-size:18px;color:#8a6d1f;font-weight:bold;margin-bottom:12px;">Main Quest — ${fresh.length} job feed${fresh.length === 1 ? "" : "s"} need${fresh.length === 1 ? "s" : ""} a look</div>
    <table style="font-size:14px;line-height:1.45;border-collapse:collapse;">${rows}</table>${rec}
    <p style="margin-top:18px;font-size:13px;"><a href="${SITE}/admin/feed-health" style="color:#8a6d1f;">Open Feed Health</a> · <a href="${SITE}/verify" style="color:#8a6d1f;">Check a slug on /verify</a></p></div>`;
  await resend.emails.send({ from: FROM, to, subject: `[Main Quest] ${fresh.length} job feed${fresh.length === 1 ? "" : "s"} need${fresh.length === 1 ? "s" : ""} a look`, html });
  return true;
}