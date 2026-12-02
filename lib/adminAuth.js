// lib/adminAuth.js — admin authorization with a Supabase-independent "break-glass" path.
//
// Normal admin auth is a Supabase session (Bearer token → getUser → ADMIN_EMAIL). But if
// Supabase is ever throttled for egress, that login stops working. Break-glass lets the
// owner still authenticate against a secret held only in env vars, with no Supabase call:
//   - ADMIN_BREAK_GLASS_SECRET : the password you type at /break-glass.
//   - BREAK_GLASS_SIGNING_KEY   : HMAC key for the session cookie (falls back to CRON_SECRET).
//
// requireAdmin(req) accepts ANY of: a valid break-glass cookie, an x-admin-secret header
// equal to the secret (handy for curl), or a normal Supabase admin Bearer token.
import crypto from "crypto";
import { supabaseAdmin } from "./supabaseAdmin";

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "").toLowerCase();
const SECRET = process.env.ADMIN_BREAK_GLASS_SECRET || "";
const SIGN_KEY = process.env.BREAK_GLASS_SIGNING_KEY || process.env.CRON_SECRET || "";
const COOKIE = "mq_bg";
const TTL_MS = 12 * 60 * 60 * 1000; // 12h session

const sign = (exp) => crypto.createHmac("sha256", SIGN_KEY).update(String(exp)).digest("hex");
const safeEq = (a, b) => {
  try { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); }
  catch (e) { return false; }
};

export function configured() { return !!(SECRET && SIGN_KEY); }

export function makeBreakGlassCookie() {
  const exp = Date.now() + TTL_MS;
  return `${COOKIE}=${exp}.${sign(exp)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.floor(TTL_MS / 1000)}`;
}
export function clearBreakGlassCookie() {
  return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}
function readCookie(req, name) {
  const raw = req.headers.cookie || "";
  for (const part of raw.split(/;\s*/)) { const i = part.indexOf("="); if (i > 0 && part.slice(0, i) === name) return part.slice(i + 1); }
  return "";
}
export function hasBreakGlass(req) {
  if (!SIGN_KEY) return false;
  const v = readCookie(req, COOKIE); if (!v) return false;
  const dot = v.lastIndexOf("."); if (dot < 0) return false;
  const exp = Number(v.slice(0, dot)), sig = v.slice(dot + 1);
  if (!exp || exp < Date.now()) return false;
  return safeEq(sig, sign(exp));
}
export function checkSecret(provided) { return SECRET ? safeEq(provided, SECRET) : false; }

export async function requireAdmin(req) {
  if (hasBreakGlass(req)) return { ok: true, via: "breakglass" };
  const hdr = req.headers["x-admin-secret"];
  if (hdr && checkSecret(hdr)) return { ok: true, via: "secret" };
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (token) {
    try {
      const { data: u, error } = await supabaseAdmin.auth.getUser(token);
      const email = ((u && u.user && u.user.email) || "").toLowerCase();
      if (!error && email && ADMIN_EMAIL && email === ADMIN_EMAIL) return { ok: true, via: "supabase", email };
    } catch (e) {}
  }
  return { ok: false };
}