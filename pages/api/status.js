// GET /api/status — tiny public health flag. Supabase-independent (no DB read), so it works
// even when the project is throttled for egress. The board reads this on load to decide
// whether to surface the "continue as guest / reduced mode" prompt.
import { isSafeMode } from "../../lib/safeMode";

export default function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  return res.status(200).json({ ok: true, safeMode: isSafeMode() });
}