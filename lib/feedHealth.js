// lib/feedHealth.js — feed health monitor.
//
// Every snapshot build reports, per job feed (one ATS board), how many jobs came back, how
// long it took, whether it failed, and how the jobs split between the studios sharing it.
// This keeps a short history per feed on disk (next to the snapshot) and flags feeds that
// look broken, so problems like "Spin Master: 35 → 0" or "Cyber Agent stuck at exactly 100"
// get noticed without checking studios by hand. Everything shows live on /admin/feed-health;
// the owner gets ONE weekly summary email (what's open + what changed that week).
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
const FORGET_AFTER = 7 * DAY;            // feeds removed from studios.js drop out after a week
// Page sizes job sites cut off at. Only 100+ — 20/25/50 turned out to be real counts far
// more often than cut-offs (Pokémon, Stillfront, Framestore, CIG all genuinely had 25/50).
const ROUND = new Set([100, 200, 250, 500, 1000, 2000]);
const WEEK_MS = 7 * 24 * 60 * 60 * 1000; // one summary email a week
const PAGED = /^(workday|dayforce|smartrecruiters|rippling|avature|phenom)$/;

export const ISSUE_INFO = {
  down:            { sev: "high",   label: "Failing",            what: "The feed failed 3+ builds in a row. The board is still showing its jobs from the last good build." },
  zero:            { sev: "high",   label: "Dropped to zero",    what: "Usually has jobs, now returns none. The board link may have changed or the slug broke." },
  drop:            { sev: "medium", label: "Big drop",           what: "Far fewer jobs than usual — may be partly failing, or a filter/slug change." },
  capped:          { sev: "medium", label: "Stuck at a round number", what: "Exactly 100/200/500… jobs build after build — probably cut off at a page limit." },
  slow:            { sev: "low",    label: "Slow",               what: "Close to its time limit; if it gets slower it will start timing out." },
  "empty-long":    { sev: "low",    label: "Empty 30+ days",     what: "No jobs for a month — the studio may have moved to a different job site." },
  "never-matched": { sev: "low",    label: "Studio never matched", what: "Shares a board with other studios but none of the jobs get assigned to it." },
  // From the "Check every feed" run (live check, newer than the builds' history).
  "check-dead":    { sev: "high",   label: "Broken (full check)",        what: "The live check found no board at this platform + slug." },
  "check-moved":   { sev: "high",   label: "Moved / closed (full check)", what: "The board now redirects somewhere else — the studio closed or moved this account." },
  "check-blocked": { sev: "medium", label: "Rate-limited (full check)",   what: "The job site refused the live check, even after a retry. Usually temporary." },
  "check-timeout": { sev: "low",    label: "Too slow (full check)",       what: "The live check timed out." },
};

// Issue types that "Confirm correct" hides: all about a feed being empty or not answering.
export const EMPTY_TYPES = new Set(["down", "zero", "drop", "empty-long", "check-dead", "check-moved", "check-blocked", "check-timeout"]);
const AUDIT_FILE = path.join(path.dirname(FILE), "mq_feed_audit.json");
export function readAudit() { try { return JSON.parse(fs.readFileSync(AUDIT_FILE, "utf8")); } catch (e) { return null; } }

// Everything the Feed Health page shows: the builds' issues, plus the latest full check's
// findings, minus what's hidden (muted), confirmed correct, or marked resolved.
//   • A full-check problem stays listed until the feed returns jobs again or a newer check clears it.
//   • A full check that found jobs (or a valid empty board) for a feed clears that feed's
//     empty/failing issues from builds that ran before it.
//   • "Resolved" hides an issue until a build or check AFTER that click still finds it.
export function finalIssues(h, audit) {
  const now = Date.now();
  const lb = (h.lastBuild && h.lastBuild.at) || 0;
  const mutes = h.mutes || {}, confirmed = h.confirmed || {}, resolved = h.resolved || {};
  const out = [];
  const auditOk = new Map();
  for (const r of (audit && audit.results) || []) {
    const f = (h.feeds || {})[r.key] || {};
    const hist = f.history || []; const last = hist[hist.length - 1] || {};
    if (r.status === "ok" || r.status === "empty") { if (r.at > lb) auditOk.set(r.key, r.at); continue; }
    if (last.n > 0 && (f.lastOk || 0) > r.at) continue; // recovered since the check
    const type = `check-${r.status}`;
    if (!ISSUE_INFO[type]) continue;
    out.push({ id: `${r.key}|${type}`, key: r.key, type, sev: ISSUE_INFO[type].sev, detail: r.detail || "", studios: r.studios || [], seenAt: r.at });
  }
  const checkBad = new Set(out.map((i) => i.key));
  for (const i of h.issues || []) {
    if (auditOk.has(i.key) && EMPTY_TYPES.has(i.type)) continue;
    if (checkBad.has(i.key) && EMPTY_TYPES.has(i.type)) continue; // the full check's finding says the same thing, more precisely
    out.push({ ...i, seenAt: lb });
  }
  return out.filter((i) => {
    if (mutes[i.id] && mutes[i.id] > now) return false;
    if (confirmed[i.key] && EMPTY_TYPES.has(i.type)) return false;
    if (resolved[i.id] && (i.seenAt || 0) <= resolved[i.id]) return false;
    return true;
  });
}

export function readHealth() {
  try { const j = JSON.parse(fs.readFileSync(FILE, "utf8")); if (j && typeof j === "object") return { feeds: {}, mutes: {}, ...j }; } catch (e) {}
  return { feeds: {}, mutes: {}, lastBuild: null, lastEmailAt: 0 };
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
  // A feed confirmed "correct, just empty" stops being confirmed once it has jobs again,
  // so a later drop to zero is reported normally.
  h.confirmed = h.confirmed || {};
  for (const key of Object.keys(h.confirmed)) {
    const f = h.feeds[key]; const last = f && f.history && f.history[f.history.length - 1];
    if (!f || (last && last.n > 0)) delete h.confirmed[key];
  }
  for (const [id, at] of Object.entries(h.resolved || {})) if (now - at > 60 * DAY) delete h.resolved[id];
  const live = issues.filter((i) => !(h.mutes && h.mutes[i.id]) && !(h.confirmed[i.key] && EMPTY_TYPES.has(i.type)));
  const liveIds = new Set(live.map((i) => i.id));
  // ── Weekly summary email (no more per-problem emails) ──
  // Every problem appearing or clearing is logged; once a week one email lists what's open
  // now and what changed that week. Everything stays live on /admin/feed-health.
  // FEED_HEALTH_EMAILS=off stops the weekly email too.
  h.open = h.open || {};
  h.week = h.week || { since: now, events: [] };
  for (const i of live) if (!h.open[i.id]) {
    h.open[i.id] = { since: now, label: ISSUE_INFO[i.type].label, studios: i.studios, sev: i.sev };
    h.week.events.push({ at: now, kind: "new", id: i.id, type: i.type, sev: i.sev, studios: i.studios, detail: i.detail, key: i.key });
  }
  for (const [id, o] of Object.entries(h.open)) if (!liveIds.has(id)) {
    h.week.events.push({ at: now, kind: "cleared", id, sev: o.sev, studios: o.studios, label: o.label, openFor: now - o.since });
    delete h.open[id];
  }
  if (h.week.events.length > 400) h.week.events = h.week.events.slice(-400);
  delete h.alerted; delete h.lastAlerted; // old per-problem email state

  let emailed = false;
  const emailsOn = email && String(process.env.FEED_HEALTH_EMAILS || "on").toLowerCase() !== "off";
  if (!h.lastEmailAt) h.lastEmailAt = now; // first run after the switch: start the weekly clock
  if (emailsOn && now - h.lastEmailAt >= WEEK_MS) {
    emailed = await sendWeekly(live, h.week).catch(() => false);
    if (emailed) { h.lastEmailAt = now; h.week = { since: now, events: [] }; }
  }
  h.lastBuild = { at: now, feeds: results.length, issues: live.length };
  h.issues = live;
  writeHealth(h);
  return { issues: live.length, high: live.filter((i) => i.sev === "high").length, emailed };
}

async function sendWeekly(live, week) {
  const to = process.env.FEED_HEALTH_EMAIL || process.env.ADMIN_EMAIL || process.env.SUPPORT_EMAIL;
  if (!to || !process.env.RESEND_API_KEY) return false;
  const { Resend } = await import("resend");
  const resend = new Resend(process.env.RESEND_API_KEY);
  const FROM = process.env.RESEND_FROM || "Main Quest <onboarding@resend.dev>";
  const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://mainquestjobs.com";
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const day = (t) => new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const sevColor = (s) => (s === "high" ? "#b3261e" : s === "medium" ? "#8a6d1f" : "#5b7a99");
  const order = { high: 0, medium: 1, low: 2 };
  const openRows = [...live].sort((a, b) => order[a.sev] - order[b.sev]).map((i) => `<tr><td style="padding:5px 10px 5px 0;vertical-align:top;color:${sevColor(i.sev)};font-weight:bold;white-space:nowrap;">${esc(ISSUE_INFO[i.type].label)}</td><td style="padding:5px 0;"><strong>${esc(i.studio || i.studios.join(", "))}</strong> <span style="color:#555;">— ${esc(i.detail)}</span></td></tr>`).join("");
  const newEv = week.events.filter((e) => e.kind === "new"), clearEv = week.events.filter((e) => e.kind === "cleared");
  const flappy = {}; for (const e of week.events) flappy[e.id] = (flappy[e.id] || 0) + 1;
  const evLine = (e) => `<li style="margin:2px 0;">${day(e.at)} — <strong>${esc(e.studios.join(", "))}</strong>: ${esc(e.kind === "new" ? ISSUE_INFO[e.type].label + " (" + e.detail + ")" : e.label + " cleared")}</li>`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;margin:0 auto;color:#222;font-size:14px;line-height:1.45;">
    <div style="font-family:Georgia,serif;font-size:19px;color:#8a6d1f;font-weight:bold;margin-bottom:4px;">Main Quest — weekly job feed report</div>
    <div style="color:#777;font-size:12.5px;margin-bottom:14px;">${day(week.since)} – ${day(Date.now())}</div>
    <p style="margin:0 0 6px;"><strong>${live.length}</strong> open problem${live.length === 1 ? "" : "s"} right now · <strong>${newEv.length}</strong> appeared and <strong>${clearEv.length}</strong> cleared this week.</p>
    ${live.length ? `<div style="font-weight:bold;margin:14px 0 4px;">Open now</div><table style="border-collapse:collapse;font-size:13.5px;">${openRows}</table>` : `<p style="color:#2e7d32;">All feeds look healthy right now.</p>`}
    ${week.events.length ? `<div style="font-weight:bold;margin:16px 0 4px;">This week's changes</div><ul style="padding-left:18px;margin:0;font-size:13px;color:#333;">${week.events.slice(-60).map(evLine).join("")}</ul>${week.events.length > 60 ? `<p style="color:#777;font-size:12px;">…and ${week.events.length - 60} more on the Feed Health page.</p>` : ""}` : ""}
    <p style="margin-top:18px;font-size:13px;"><a href="${SITE}/admin/feed-health" style="color:#8a6d1f;">Open Feed Health</a> (live, updated every refresh)</p></div>`;
  await resend.emails.send({ from: FROM, to, subject: `[Main Quest] Weekly feed report — ${live.length} open, ${newEv.length} new, ${clearEv.length} cleared`, html });
  return true;
}