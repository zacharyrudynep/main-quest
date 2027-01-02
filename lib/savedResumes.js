// lib/savedResumes.js — keeps tailored resumes in the user's account (Saved → Generated Resumes).
// The uploaded file is stored once per version (resume_sources); each tailored resume only
// stores its changed lines, and the finished file is rebuilt when it's downloaded.
import { supabaseAdmin } from "./supabaseAdmin";

// b64 of the file a tailored resume was made from, or "" if it's gone.
export async function sourceFile(uid, hash) {
  if (!/^[a-f0-9]{64}$/.test(String(hash || ""))) return "";
  const { data } = await supabaseAdmin.from("resume_sources").select("file_b64").eq("user_id", uid).eq("hash", hash).maybeSingle();
  if (data && data.file_b64) return data.file_b64;
  const { resumeHash } = await import("./resumeLayout"), { data: cur } = await supabaseAdmin.from("resume_files").select("docx_b64").eq("user_id", uid).maybeSingle();
  return cur && cur.docx_b64 && resumeHash(cur.docx_b64) === hash ? cur.docx_b64 : "";
}

// → id of the saved resume, or null if saving didn't work (the user still gets their result).
export async function saveTailored(uid, job, out, b64) {
  try {
    const cut = (v, n) => String(v || "").slice(0, n), row = { user_id: uid, job_key: cut(`${job.company || ""}|${job.title || ""}|${job.location || ""}`, 400), company: cut(job.company, 200), title: cut(job.title, 300), location: cut(job.location, 200), url: cut(job.url, 800), resume_text: cut(out.resume, 60000) };
    const { data: same } = await supabaseAdmin.from("generated_resumes").select("id").eq("user_id", uid).eq("job_key", row.job_key).eq("resume_text", row.resume_text).limit(1);
    if (same && same.length) return same[0].id;
    let full = row;
    if (out.edits && b64) { const { error } = await supabaseAdmin.from("resume_sources").upsert({ user_id: uid, hash: out.hash, file_b64: b64 }, { onConflict: "user_id,hash" }); if (!error) full = { ...row, source_hash: out.hash, edits: out.edits }; }
    let r = await supabaseAdmin.from("generated_resumes").insert(full).select("id").single();
    if (r.error && full !== row) r = await supabaseAdmin.from("generated_resumes").insert(row).select("id").single(); // database not updated yet
    return r.error ? null : r.data && r.data.id;
  } catch (e) { return null; }
}

// Drop stored files no saved resume uses any more.
export async function tidySources(uid) {
  try {
    const { data: used, error } = await supabaseAdmin.from("generated_resumes").select("source_hash").eq("user_id", uid).not("source_hash", "is", null); if (error) return;
    const keep = new Set((used || []).map((r) => r.source_hash)), { data: have } = await supabaseAdmin.from("resume_sources").select("hash").eq("user_id", uid);
    for (const s of have || []) if (!keep.has(s.hash)) await supabaseAdmin.from("resume_sources").delete().eq("user_id", uid).eq("hash", s.hash);
  } catch (e) {}
}
