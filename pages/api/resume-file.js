// /api/resume-file — the user's tailored resume as a real file, in their own design. No AI, no charge.
//   GET  ?hash=            → { kind, blocks } the lines of the original file (for the editor)
//   POST { hash, edits }   → { b64, kind, skipped: [{ id, why }] }
import { supabaseAdmin } from "../../lib/supabaseAdmin";
import { readResume, editResume, cleanEdits } from "../../lib/resumeLayout";
import { sourceFile } from "../../lib/savedResumes";

export const config = { api: { bodyParser: { sizeLimit: "1mb" }, responseLimit: "10mb" } };

export default async function handler(req, res) {
  try {
    const authz = req.headers.authorization || "", tok = authz.startsWith("Bearer ") ? authz.slice(7) : "";
    if (!tok) return res.status(401).json({ error: "Please sign in." });
    const { data: u, error: ue } = await supabaseAdmin.auth.getUser(tok);
    if (ue || !u || !u.user) return res.status(401).json({ error: "Please sign in." });
    if (req.method !== "GET" && req.method !== "POST") { res.setHeader("Allow", "GET, POST"); return res.status(405).json({ error: "GET or POST only" }); }
    const b = req.method === "GET" ? req.query : typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const b64 = await sourceFile(u.user.id, b.hash);
    if (!b64) return res.status(404).json({ error: "The original file for this resume is no longer stored.", gone: true });
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "GET") { const r = await readResume(b64); return res.status(200).json({ kind: r.kind, blocks: r.blocks.map(({ id, text, list, editable, max }) => ({ id, text, list, editable, max })) }); }
    const r = await editResume(b64, cleanEdits(b.edits));
    return res.status(200).json({ b64: r.b64, kind: r.kind, skipped: r.skipped });
  } catch (e) {
    return res.status(500).json({ error: "Couldn't build the file. Please try again." });
  }
}
