// GET  /api/admin/safe-mode  → { on, source, via }
// POST /api/admin/safe-mode  body { on:true|false } → toggles the egress kill switch.
// Admin-only, but accepts break-glass (cookie or x-admin-secret) so it still works when
// Supabase auth is down — which is exactly when you'd need to flip it.
import { requireAdmin } from "../../../lib/adminAuth";
import { isSafeMode, setSafeMode, safeModeSource } from "../../../lib/safeMode";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const admin = await requireAdmin(req);
  if (!admin.ok) return res.status(401).json({ error: "Unauthorized." });

  if (req.method === "GET") return res.status(200).json({ on: isSafeMode(), source: safeModeSource(), via: admin.via });

  if (req.method === "POST") {
    if (safeModeSource() === "env") return res.status(409).json({ on: true, error: "Safe mode is forced on by the EGRESS_SAFE_MODE env var — remove that var to control it from here." });
    const b = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const on = setSafeMode(!!b.on);
    return res.status(200).json({ ok: true, on, via: admin.via });
  }
  res.setHeader("Allow", "GET, POST");
  return res.status(405).json({ error: "GET/POST only" });
}