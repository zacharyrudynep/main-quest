// GET  /api/admin/digests → { disabled }
// POST /api/admin/digests  body { disabled:true|false } → pause/resume weekly digest emails.
// Admin-only (accepts the normal Supabase admin session, or break-glass).
import { requireAdmin } from "../../../lib/adminAuth";
import { digestsDisabled, setDigestsDisabled } from "../../../lib/digests";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const admin = await requireAdmin(req);
  if (!admin.ok) return res.status(401).json({ error: "Unauthorized." });

  if (req.method === "GET") return res.status(200).json({ disabled: digestsDisabled(), via: admin.via });

  if (req.method === "POST") {
    const b = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const disabled = setDigestsDisabled(!!b.disabled);
    return res.status(200).json({ ok: true, disabled, via: admin.via });
  }
  res.setHeader("Allow", "GET, POST");
  return res.status(405).json({ error: "GET/POST only" });
}