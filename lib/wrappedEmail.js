// lib/wrappedEmail.js — the "Your Main Quest Wrapped is here" announcement email.
import { Resend } from "resend";

const resend = new Resend(process.env.RESEND_API_KEY);
const FROM = process.env.RESEND_FROM || "Main Quest <onboarding@resend.dev>";
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function wrappedEmailHtml(name, year, link) {
  const first = String(name || "").trim().split(/\s+/)[0];
  return `<!doctype html><html><body style="margin:0;padding:0;background:#080608;">
  <div style="max-width:560px;margin:0 auto;padding:28px 20px;font-family:Arial,Helvetica,sans-serif;">
    <div style="text-align:center;margin-bottom:22px;">
      <div style="font-family:Georgia,'Times New Roman',serif;font-size:24px;font-weight:bold;letter-spacing:2px;color:#f0d080;">MAIN QUEST</div>
      <div style="font-size:11px;color:#8a7f68;letter-spacing:3px;text-transform:uppercase;margin-top:5px;">Game Industry Jobs</div>
    </div>
    <div style="border:1px solid #5a4a26;border-radius:18px;overflow:hidden;background:#140a0c;background-image:linear-gradient(160deg,#3a1414 0%,#140a0c 55%,#2a2010 100%);">
      <div style="padding:34px 28px 30px;text-align:center;">
        <div style="font-size:11px;letter-spacing:4px;text-transform:uppercase;color:#c9a84c;margin-bottom:14px;">✦ ${year} Wrapped ✦</div>
        <div style="font-family:Georgia,'Times New Roman',serif;font-size:30px;line-height:1.2;font-weight:bold;color:#f4edd8;margin-bottom:14px;">${first ? `${esc(first)}, your` : "Your"} ${year} quest is ready</div>
        <p style="font-size:15px;color:#d8ceb4;line-height:1.65;margin:0 0 24px;">Every application, interview and offer — plus the studios you chased, the jobs you explored and your <b style="color:#f0d080;">${year} title</b> — rolled into one recap made just for you.</p>
        <a href="${esc(link)}" style="display:inline-block;font-size:15px;font-weight:bold;color:#0a0608;background:#c9a84c;background-image:linear-gradient(135deg,#c9a84c,#e8613a);text-decoration:none;padding:14px 34px;border-radius:12px;font-family:Georgia,'Times New Roman',serif;letter-spacing:1px;">See my ${year} Wrapped →</a>
        <p style="font-size:12.5px;color:#a89a7c;line-height:1.6;margin:22px 0 0;">Then share it — there's a ready-made graphic of your year, one tap away.</p>
      </div>
    </div>
    <p style="font-size:13px;color:#8a7f68;line-height:1.6;text-align:center;margin:22px 0 0;">Here's to ${year + 1}. May your next quest end in an offer.</p>
    <p style="font-size:11px;color:#5f5749;line-height:1.55;text-align:center;margin:18px 0 0;">You're getting this because you have a Main Quest account. If the button doesn't work, open <span style="color:#8a7f68;">${esc(link)}</span></p>
  </div></body></html>`;
}

const emailObj = (to, name, year, link) => ({
  from: FROM, to, subject: `✦ Your ${year} Main Quest Wrapped is here`,
  html: wrappedEmailHtml(name, year, link),
  text: `Your ${year} Main Quest Wrapped is ready — your applications, interviews, offers, top studios and your ${year} title. See it: ${link}`,
});

// Up to 100 recipients per call (Resend batch). Throws if the batch is refused.
export async function sendWrappedBatch(recipients, year, link) {
  if (!process.env.RESEND_API_KEY) throw new Error("RESEND_API_KEY is not set");
  const objs = recipients.map((r) => emailObj(r.to, r.name, year, link));
  if (resend.batch && typeof resend.batch.send === "function") {
    const res = await resend.batch.send(objs);
    if (res && res.error) throw new Error(typeof res.error === "string" ? res.error : (res.error.message || JSON.stringify(res.error)));
    return res;
  }
  for (const o of objs) { const r = await resend.emails.send(o); if (r && r.error) throw new Error(r.error.message || String(r.error)); }
}