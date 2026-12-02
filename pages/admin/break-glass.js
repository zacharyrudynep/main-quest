// POST /api/admin/break-glass  — body { secret } (or x-admin-secret header) → sets a 12h
//   HttpOnly break-glass session cookie, independent of Supabase auth.
// DELETE /api/admin/break-glass — clears it.
import { makeBreakGlassCookie, clearBreakGlassCookie, checkSecret, configured } from "../../../lib/adminAuth";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "DELETE") { res.setHeader("Set-Cookie", clearBreakGlassCookie()); return res.status(200).json({ ok: true, cleared: true }); }
  if (req.method !== "POST") { res.setHeader("Allow", "POST, DELETE"); return res.status(405).json({ error: "POST only" }); }
  if (!configured()) return res.status(500).json({ error: "Break-glass not configured. Set ADMIN_BREAK_GLASS_SECRET (and CRON_SECRET or BREAK_GLASS_SIGNING_KEY)." });
  const b = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  const secret = b.secret || req.headers["x-admin-secret"];
  if (!checkSecret(secret)) return res.status(401).json({ error: "Invalid secret." });
  res.setHeader("Set-Cookie", makeBreakGlassCookie());
  return res.status(200).json({ ok: true });
}