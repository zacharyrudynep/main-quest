// lib/aiIdem.js — "pay only for results you actually got".
//
// The browser sends a requestId with each AI request and re-sends the SAME id when it
// retries after a timeout or dropped connection. The finished result is remembered here
// under that id for a day, so a retry gets the answer that was already generated (and
// already paid for) instead of a second generation and a second charge.
import { aiCacheKey, aiCacheGet, aiCacheSet } from "./aiCache";

export function idemKey(uid, kind, requestId) {
  const id = String(requestId || "").trim();
  if (!uid || !id || id.length > 100) return null;
  return aiCacheKey("ai-req-v1", uid, kind, id);
}
export const recall = (key) => (key ? aiCacheGet(key) : null);
export const remember = (key, body) => { if (key) aiCacheSet(key, body, 1); };