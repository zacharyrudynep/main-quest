// /api/admin/feed-health — owner-only feed health monitor data (see lib/feedHealth.js).
//   GET                                   → { lastBuild, issues, feeds }
//   POST { action:"mute", id, days }      → hide an issue (and stop emails about it) for N days
//   POST { action:"unmute", id }
// Reads/writes a small JSON file on the persistent volume. No Supabase reads.
import { requireAdmin } from "../../../lib/adminAuth";
import { readHealth, writeHealth, ISSUE_INFO } from "../../../lib/feedHealth";

const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const admin = await requireAdmin(req);
  if (!admin.ok) return res.status(401).json({ error: "Unauthorized." });
  const h = readHealth();

  if (req.method === "POST") {
    const { action, id, days } = req.body || {};
    if (!id || typeof id !== "string") return res.status(400).json({ error: "id required" });
    h.mutes = h.mutes || {};
    if (action === "mute") h.mutes[id] = Date.now() + Math.min(365, Math.max(1, Number(days) || 30)) * 86400000;
    else if (action === "unmute") delete h.mutes[id];
    else return res.status(400).json({ error: "unknown action" });
    if (h.alerted) delete h.alerted[id];
    writeHealth(h);
    return res.status(200).json({ ok: true });
  }

  const feeds = Object.entries(h.feeds || {}).map(([key, f]) => {
    const hist = f.history || [];
    const last = hist[hist.length - 1] || {};
    const ok = hist.filter((x) => x.n != null);
    return {
      key, platform: f.platform, slug: f.slug, studios: f.studios || [],
      jobs: last.n == null ? null : last.n,
      usual: median(ok.slice(-10).map((x) => x.n)),
      ms: last.ms || 0,
      errStreak: f.errStreak || 0, lastError: f.lastError || null,
      lastOk: f.lastOk || null, perStudio: f.perStudio || null,
      trend: hist.slice(-12).map((x) => x.n),
    };
  });
  const mutes = h.mutes || {};
  const all = (h.issues || []).map((i) => ({ ...i, label: ISSUE_INFO[i.type]?.label, what: ISSUE_INFO[i.type]?.what }));
  // h.issues already excludes muted ones; list muted separately so they can be unmuted.
  const muted = Object.entries(mutes).map(([id, until]) => ({ id, until }));
  return res.status(200).json({ lastBuild: h.lastBuild || null, lastEmailAt: h.lastEmailAt || 0, issues: all, muted, feeds });
}