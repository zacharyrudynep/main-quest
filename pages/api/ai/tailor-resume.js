import { supabaseAdmin } from "../../../lib/supabaseAdmin";
import { tailorInPlace } from "../../../lib/resumeTailor";
import { resumeHash } from "../../../lib/resumeLayout";
import { saveTailored } from "../../../lib/savedResumes";
import { aiAccess, consumeFreeCredit } from "../../../lib/entitlements";
import { aiCacheKey, aiCacheGet, aiCacheSet } from "../../../lib/aiCache";
import { generateText } from "../../../lib/gemini";
import { logAiTxn } from "../../../lib/aiTxn";
import { idemKey, recall, remember } from "../../../lib/aiIdem";

const GEMINI_KEY = process.env.GEMINI_API_KEY;

const SYSTEM = `You are a professional resume editor helping a candidate tailor their existing resume to a specific job posting.

STRICT RULES — follow exactly:
- Only rephrase, reorganize, and emphasize experience the candidate ALREADY demonstrates. NEVER invent skills, tools, titles, employers, dates, certifications, metrics, or accomplishments not supported by the original resume.
- For each requested keyword: incorporate it ONLY where the resume shows genuine related experience. If there's no honest basis, silently omit it.
- Preserve all real facts exactly (companies, dates, titles, education).
OUTPUT: Return ONLY the tailored resume as clean Markdown (# name, ## sections, **bold** roles, - bullets). No preamble or commentary.`;

// Shared, hardened caller (per-attempt timeouts, model fallback, waits out "busy").
// The old local copy had no timeout, so a hung request could run past the proxy's limit:
// the user saw an error while the server finished — and charged — anyway.
async function generate(systemText, userText) {
  const g = await generateText({ system: systemText, user: userText, temperature: 0.4, topP: 0.9, maxOutputTokens: 8192, timeoutMs: 45000 });
  if (g.ok && g.truncated) return { error: "the result was cut off" }; // never hand back (or charge for) half a resume
  return g;
}

export default async function handler(req, res) {
  try {
    if (!GEMINI_KEY) return res.status(500).json({ error: "AI is not configured on the server." });
    const authz = req.headers.authorization || "";
    const token = authz.startsWith("Bearer ") ? authz.slice(7) : "";
    if (!token) return res.status(401).json({ error: "Please sign in." });
    const { data: u, error: ue } = await supabaseAdmin.auth.getUser(token);
    if (ue || !u || !u.user) return res.status(401).json({ error: "Please sign in." });
    const access = await aiAccess(supabaseAdmin, u.user.id);
    const isAdmin = access.isAdmin;
    if (!access.ok) return res.status(403).json({ error: "Resume tailoring is a Premium feature." });
    const usingFree = !isAdmin && !access.isPremium && access.freeCredits > 0;

    // ── Monthly usage limit (retries included) ──
    const LIMIT = 15;
    const month = new Date().toISOString().slice(0, 7); // "YYYY-MM"
    const readUsed = async () => { const { data } = await supabaseAdmin.from("ai_tailor_usage").select("count").eq("user_id", u.user.id).eq("month", month).single(); return (data && data.count) || 0; };
    if (req.method === "GET") {
      const used = await readUsed();
      // hasFile: is the uploaded file itself on hand, so the result can keep its look?
      const { data: rf } = await supabaseAdmin.from("resume_files").select("updated_at").eq("user_id", u.user.id).maybeSingle();
      return res.status(200).json({ limit: LIMIT, used, remaining: isAdmin ? null : Math.max(0, LIMIT - used), unlimited: isAdmin, hasFile: !!rf });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "GET or POST only" });
    const used = await readUsed();
    if (!isAdmin && !usingFree && used >= LIMIT) return res.status(429).json({ error: `You've used all ${LIMIT} of your resume tailors this month — your limit resets on the 1st.`, limitReached: true, limit: LIMIT, used, remaining: 0 });
    const bumpUsage = async () => { if (isAdmin) return null; await supabaseAdmin.from("ai_tailor_usage").upsert({ user_id: u.user.id, month, count: used + 1 }, { onConflict: "user_id,month" }); return Math.max(0, LIMIT - (used + 1)); };

    const b = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const resumeText = String(b.resumeText || "").slice(0, 24000);
    // The uploaded resume itself (Word or PDF), stored server-side by /api/profile/resume-docx.
    let fileB64 = "";
    try { const { data: rf } = await supabaseAdmin.from("resume_files").select("docx_b64").eq("user_id", u.user.id).maybeSingle(); fileB64 = (rf && rf.docx_b64) || ""; } catch (e) { /* none → plain version */ }
    const keywords = Array.isArray(b.keywords) ? b.keywords.slice(0, 40).map((k) => String(k).slice(0, 60)) : [];
    const job = b.job || {};
    if (!resumeText.trim() && !fileB64) return res.status(400).json({ error: "No resume found — upload a resume in your profile first." });
    // A retry of a request that already finished → same answer, no second charge.
    const ik = idemKey(u.user.id, "tailor", b.requestId);
    const prev = recall(ik);
    if (prev && prev.resume) return res.status(200).json({ ...prev, repeated: true });

    const jobReqs = [].concat(job.requirements || [], job.responsibilities || []).filter(Boolean).map(String).slice(0, 40);
    const jobBlock = `JOB TITLE: ${job.title || ""}\nCOMPANY: ${job.company || ""}\n\nJOB REQUIREMENTS / RESPONSIBILITIES:\n${jobReqs.length ? "- " + jobReqs.join("\n- ") : "(not provided)"}\n\nKEYWORDS TO TARGET (only where truthful):\n${keywords.length ? keywords.map((k) => "- " + k).join("\n") : "(none selected)"}`;

    // ── Same resume + same job + same keywords as an earlier tailor (30 days) → return that
    // result instead of calling the AI again, and don't use up a tailor. Send fresh:true to
    // force a new version.
    const cacheKey = aiCacheKey("tailor-v2", u.user.id, fileB64 ? resumeHash(fileB64) : "", resumeText, jobBlock);
    if (!b.fresh) {
      const hit = aiCacheGet(cacheKey);
      if (hit && hit.resume) {
        const remaining = isAdmin ? null : usingFree ? access.freeCredits : Math.max(0, LIMIT - used);
        const savedId = await saveTailored(u.user.id, job, hit, fileB64);
        return res.status(200).json({ ...hit, savedId, remaining, cached: true });
      }
    }

    // ── Preferred path: reword inside the user's own file, so it comes back looking the same ──
    if (fileB64) {
      const r = await tailorInPlace({ b64: fileB64, jobBlock, keywords, generate });
      if (r && r.failed) {
        const g = r.failed;
        try { await logAiTxn(supabaseAdmin, { userId: u.user.id, kind: "tailor", g }); } catch (e) {}
        if (g.busy) return res.status(429).json({ error: "The AI is busy right now — please try again in a moment. Nothing was used up.", busy: true });
        if (g.timeout) return res.status(504).json({ error: "That took too long — please try again. Nothing was used up.", timeout: true });
        return res.status(502).json({ error: `Couldn't tailor the resume — ${g.error || "please try again"}. Nothing was used up.`, retryable: true });
      }
      if (r) {
        aiCacheSet(cacheKey, r);
        const savedId = await saveTailored(u.user.id, job, r, fileB64);
        remember(ik, { ...r, savedId });
        const remaining = usingFree ? await consumeFreeCredit(supabaseAdmin, u.user.id) : await bumpUsage();
        try { await logAiTxn(supabaseAdmin, { userId: u.user.id, kind: "tailor", g: { ok: true } }); } catch (e) {}
        return res.status(200).json({ ...r, savedId, remaining });
      }
      // null → this file can't be edited in place (a scan, for example): plain version below
    }
    if (!resumeText.trim()) return res.status(400).json({ error: "We couldn't read any text in your resume file. Try uploading a Word version." });

    // ── Fallback path: generate clean Markdown (client builds a .docx from it) ──
    const g = await generate(SYSTEM, `${jobBlock}\n\nCURRENT RESUME:\n"""\n${resumeText}\n"""\n\nReturn the tailored resume in clean Markdown only.`);
    try { await logAiTxn(supabaseAdmin, { userId: u.user.id, kind: "tailor", g }); } catch (e) {}
    if (g.busy) return res.status(429).json({ error: "The AI is busy right now — please try again in a moment. Nothing was used up.", busy: true });
    if (g.timeout) return res.status(504).json({ error: "That took too long — please try again. Nothing was used up.", timeout: true });
    if (!g.ok) return res.status(502).json({ error: `Couldn't generate the resume — ${g.error}. Nothing was used up.` });
    const clean = g.text.replace(/^```(?:markdown|md)?\s*/i, "").replace(/```\s*$/i, "").trim();
    if (clean.length < 200) return res.status(502).json({ error: "The AI returned an incomplete resume — nothing was used up. Please try again.", retryable: true });
    aiCacheSet(cacheKey, { resume: clean });
    const savedId = await saveTailored(u.user.id, job, { resume: clean }, "");
    remember(ik, { resume: clean, savedId });
    { const remaining = usingFree ? await consumeFreeCredit(supabaseAdmin, u.user.id) : await bumpUsage(); return res.status(200).json({ resume: clean, savedId, remaining }); }
  } catch (e) {
    return res.status(500).json({ error: "Something went wrong." });
  }
}