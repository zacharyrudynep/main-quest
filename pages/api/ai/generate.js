import { supabaseAdmin } from "../../../lib/supabaseAdmin";
import { checkBanned, logUserIp } from "../../../lib/bans";
import { containsCrisisSignal, CRISIS_MESSAGE } from "../../../lib/crisisCheck";
import { generateText } from "../../../lib/gemini";
import { logAiTxn } from "../../../lib/aiTxn";

// ── Server-side Gemini proxy for AI Apply / AI Email ──────────────────────────
// Keeps the Gemini key server-only. Requires a signed-in user (blocks anonymous
// quota abuse), rejects banned users/IPs, and refuses to draft over content that
// signals a personal crisis. Mirrors the multi-model fallback used by tailor-resume.
const GEMINI_KEY = process.env.GEMINI_API_KEY;

// The app asks this route for JSON (AI Apply's match report, the AI email). A reply that
// isn't valid JSON, or is cut off, used to reach the browser and fail there. Now it's
// checked here: JSON mode when the prompt asks for JSON, and one more try if the answer
// still doesn't parse.
function jsonOk(t) {
  const c = String(t || "").replace(/```json|```/g, "").trim();
  const s = c.indexOf("{"), e = c.lastIndexOf("}");
  if (s < 0 || e <= s) return false;
  try { JSON.parse(c.slice(s, e + 1)); return true; } catch (er) { return false; }
}
async function generate(prompt, maxTokens) {
  const wantsJson = /valid JSON/i.test(prompt);
  const once = (tokens) => generateText({ system: "Follow the user's instructions exactly.", user: prompt, temperature: 0.7, maxOutputTokens: tokens, timeoutMs: 40000,
    ...(wantsJson ? { generationExtras: { responseMimeType: "application/json" } } : {}) });
  let g = await once(maxTokens);
  if (g.ok && (g.truncated || (wantsJson && !jsonOk(g.text)))) {
    const g2 = await once(Math.min(8192, maxTokens * 2));
    if (g2.ok && !g2.truncated && (!wantsJson || jsonOk(g2.text))) g = g2;
    else if (wantsJson && !jsonOk(g.text)) return { error: "the AI's answer wasn't in the expected format" };
  }
  return g;
}

export default async function handler(req, res) {
  try {
    if (!GEMINI_KEY) return res.status(500).json({ error: "AI is not configured on the server." });
    if (req.method !== "POST") return res.status(405).json({ error: "POST only" });

    const authz = req.headers.authorization || "";
    const token = authz.startsWith("Bearer ") ? authz.slice(7) : "";
    if (!token) return res.status(401).json({ error: "Please sign in to use AI features." });
    const { data: u, error: ue } = await supabaseAdmin.auth.getUser(token);
    if (ue || !u || !u.user) return res.status(401).json({ error: "Please sign in to use AI features." });
    if (!(u.user.app_metadata && u.user.app_metadata.email_verified)) return res.status(403).json({ error: "Please verify your email from the Account tab to use AI features.", needVerify: true });

    // ── Ban check (IP or account) ──
    const { banned, ip } = await checkBanned(req, u.user.id);
    if (banned) return res.status(403).json({ error: "Your access to this feature has been suspended." });

    const b = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const prompt = String(b.prompt || "").slice(0, 24000);
    let maxTokens = parseInt(b.maxTokens, 10);
    if (!Number.isFinite(maxTokens) || maxTokens <= 0) maxTokens = 2000;
    maxTokens = Math.min(maxTokens, 4000);
    if (!prompt.trim()) return res.status(400).json({ error: "No prompt provided." });

    // ── Crisis tripwire: don't draft over self-harm content; point to help ──
    if (containsCrisisSignal(prompt)) {
      return res.status(422).json({ error: CRISIS_MESSAGE });
    }

    // Best-effort IP log (so abusive accounts' IPs can be identified for banning)
    logUserIp(u.user.id, ip);

    const g = await generate(prompt, maxTokens);
    try { await logAiTxn(supabaseAdmin, { userId: u.user.id, kind: "generate", g }); } catch (e) {}
    if (g.busy) return res.status(503).json({ error: "The AI is busy right now. Please try again in a moment.", busy: true });
    if (g.timeout) return res.status(504).json({ error: "That took too long — please try again.", timeout: true });
    if (!g.ok) return res.status(502).json({ error: "Could not generate a response. Please try again." });
    return res.status(200).json({ text: g.text });
  } catch (e) {
    return res.status(500).json({ error: "Something went wrong. Please try again." });
  }
}