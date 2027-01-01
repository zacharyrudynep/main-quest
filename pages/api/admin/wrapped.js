// /api/admin/wrapped — Admin Wrapped (the site's Year in Review). Owner only.
//   GET  ?year=2026   → { year, snapshot, saved, live, years:[saved years] }
//        A finished year is saved the first time it's viewed (frozen for comparisons);
//        the year in progress is computed live (cached 10 min) and not saved.
//   GET  ?list=1      → { years } every saved year (for year-over-year comparison)
//   POST { year, action: "save" }     → save a finished year that isn't saved yet
//   POST { year, action: "replace" }  → recompute and overwrite a saved year
import { requireAdmin } from "../../../lib/adminAuth";
import { computeSiteYear, readSavedYear, listSavedYears, saveSiteYear, etYearNow } from "../../../lib/adminWrapped";

export const config = { maxDuration: 300 };
const LIVE_MS = 10 * 60 * 1000;
const _live = {}; // year -> { at, snap }

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const a = await requireAdmin(req);
  if (!a.ok) return res.status(403).json({ error: "forbidden" });
  const nowYear = etYearNow();
  try {
    if (req.method === "GET") {
      if (req.query.list) return res.status(200).json({ years: await listSavedYears(), currentYear: nowYear });
      // Only finished years — the year in progress stays hidden until it ends.
      const year = Number(req.query.year) || nowYear - 1;
      if (year < 2020 || year >= nowYear) return res.status(400).json({ error: `${nowYear}'s Year in Review unlocks on January 1, ${nowYear + 1}.` });
      let snap = await readSavedYear(year), saved = !!snap, autoSaved = false;
      if (!snap || (!snap.complete && year < nowYear)) {
        const c = _live[year];
        if (year === nowYear && c && Date.now() - c.at < LIVE_MS && !req.query.fresh) snap = c.snap;
        else {
          snap = await computeSiteYear(year);
          if (snap.complete) { snap = await saveSiteYear(year, snap); saved = true; autoSaved = true; }
          else _live[year] = { at: Date.now(), snap };
        }
      }
      const years = await listSavedYears();
      return res.status(200).json({ year, snapshot: snap, saved, autoSaved, live: !snap.complete, currentYear: nowYear, years });
    }
    if (req.method === "POST") {
      const b = typeof req.body === "object" && req.body ? req.body : {};
      const year = Number(b.year);
      if (!year || year >= nowYear) return res.status(400).json({ error: "Only finished years can be saved. The current year is saved automatically once it ends." });
      const have = await readSavedYear(year);
      if (b.action === "save" && have && have.complete) return res.status(409).json({ error: "already saved", snapshot: have });
      if (b.action !== "save" && b.action !== "replace") return res.status(400).json({ error: "unknown action" });
      const snap = await saveSiteYear(year, await computeSiteYear(year));
      if (have && b.action === "replace") {
        // Keep the one before as a backup, in case later data clean-ups made the recount lower.
        try { await saveSiteYear(`${year}_prev`, { ...have, year: have.year, backupOf: year }); } catch (e) {}
      }
      return res.status(200).json({ ok: true, snapshot: snap, years: await listSavedYears() });
    }
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "GET or POST" });
  } catch (e) {
    return res.status(500).json({ error: String((e && e.message) || e).slice(0, 300) });
  }
}