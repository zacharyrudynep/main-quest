// lib/emailVerification.js — save an email-verification code/link token reliably.
//
// The signup, resend and admin-resend routes used to insert the row and send the email
// without checking whether the insert worked. If it failed (a unique constraint on user_id,
// a column the table doesn't have, a hiccup), the email still went out — with a code and
// link that were never saved, so typing the code exactly as emailed said "incorrect".
// Now: try the insert; if it fails, try again without the optional `email` column; if that
// fails, update the user's existing row in place. Returns true only once the row is saved —
// callers don't send the email otherwise.
export async function storeVerification(supabaseAdmin, { token, code, userId, email, hours = 24 }) {
  const expires_at = new Date(Date.now() + hours * 3600 * 1000).toISOString();
  const tries = [
    () => supabaseAdmin.from("email_verifications").insert({ token, code, user_id: userId, email, expires_at }),
    () => supabaseAdmin.from("email_verifications").insert({ token, code, user_id: userId, expires_at }),
    () => supabaseAdmin.from("email_verifications").update({ token, code, expires_at, used_at: null }).eq("user_id", userId).select("id"),
  ];
  let lastErr = null;
  for (const t of tries) {
    try {
      const r = await t();
      if (!r.error && (!Array.isArray(r.data) || r.data.length > 0)) return { ok: true };
      lastErr = r.error ? (r.error.message || String(r.error)) : "no row updated";
    } catch (e) { lastErr = String((e && e.message) || e); }
  }
  console.error("storeVerification failed:", lastErr);
  return { ok: false, error: lastErr };
}