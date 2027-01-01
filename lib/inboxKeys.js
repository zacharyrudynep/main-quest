// lib/inboxKeys.js — one stable identity for "this job has already been in your inbox".
//
// WHY (the "cleared jobs keep coming back" bug): notifications were identified by a
// lightly-normalized `company|title` string. Feeds don't send the same posting the same
// way every time — `&amp;` vs `&`, "–" vs "-", a "(Remote)" suffix, "Inc." on the
// company, a Personio title arriving in another language — and every variant was a
// brand-new key. A new key also gets a fresh first-seen date, so the job looked new,
// matched the alert again and walked straight past the cleared list. On top of that the
// cleared list kept only 1,500 long strings, so broad alerts pushed old entries out.
//
// THE FIX:
//  • canonTitleKey(): aggressive canonical form (entities decoded, accents/dashes/quotes
//    unified, work-arrangement/employment-type suffixes and company legal suffixes
//    stripped, punctuation dropped).
//  • urlKey(): a second identity from the job's own posting URL (tracking params
//    removed), used only when that URL is unique to one job, so a job whose title drifts
//    is still recognized.
//  • Both are stored as short hashes in data.inboxSeen (cap 6000 — far smaller per entry
//    than the old strings, so this also cuts the crons' read size).
//  • Legacy data.seenInboxKeys is folded in on read and emptied on the next write.

export const SEEN_CAP = 6000;
export const EMAILED_CAP = 3000;

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "-", mdash: "-", rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', hellip: "...", reg: "", trade: "", copy: "" };
function decodeEntities(s) {
  let out = String(s || "");
  for (let i = 0; i < 2; i++) { // twice: handles double-encoded "&amp;amp;"
    out = out.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
      if (e[0] === "#") {
        const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : " ";
      }
      const v = ENT[e.toLowerCase()];
      return v == null ? m : v;
    });
  }
  return out;
}
function base(s) {
  return decodeEntities(s)
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")    // é → e
    .toLowerCase()
    .replace(/[\u2010-\u2015\u2212]/g, "-")                 // every dash → -
    .replace(/[\u2018\u2019\u201a\u201b\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201e\u2033]/g, '"')
    .replace(/[\u00a0\u2000-\u200b\u202f\u205f\u3000]/g, " ");
}
// Words that describe how/where a job is worked, not what it is. A parenthetical or
// trailing " - …" segment made only of these is dropped ("Game Designer (Remote, US)").
const ARRANGE = "remote|hybrid|on[ -]?site|in[ -]?office|office|wfh|work from home|anywhere|full[ -]?time|part[ -]?time|contract|contractor|freelance|temporary|temp|fixed[ -]?term|permanent|internship|intern|m\\/w\\/d|m\\/f\\/d|f\\/m\\/d|w\\/m\\/d|m\\/f\\/x|all genders|gn|us|usa|uk|eu|emea|na|apac|canada|europe|united states|united kingdom|north america|latam|global|worldwide";
const ARR_ONLY = new RegExp(`^(?:\\s|[,/&|+-]|\\band\\b|\\bor\\b|\\b(?:${ARRANGE})\\b)+$`, "i");
function stripArrangement(t) {
  let s = t;
  // bracketed segments: "(Remote)", "[Contract]", "(m/w/d)"
  s = s.replace(/[([{]([^)\]}]*)[)\]}]/g, (m, inner) => (ARR_ONLY.test(inner.trim()) ? " " : m));
  // trailing " - Remote", " | Hybrid", ", Full-time" (repeat for stacked suffixes)
  for (let i = 0; i < 3; i++) {
    let cut = -1, re = /\s[-|:]\s|,\s*/g, mm;
    while ((mm = re.exec(s))) cut = mm.index;          // last " - ", " | ", " : " or ","
    if (cut > 0 && ARR_ONLY.test(s.slice(cut).replace(/^[\s,|:-]+/, "").trim())) s = s.slice(0, cut); else break;
  }
  return s;
}
const LEGAL = /\b(incorporated|inc|llc|l\.l\.c|ltd|limited|gmbh|ag|co|corp|corporation|company|plc|pty|s\.?a|s\.?a\.?s|s\.?r\.?l|b\.?v|ab|oy|as|kk|k\.k|sarl|ug)\b\.?/g;
const squash = (s) => s.replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();

export function canonCompany(c) {
  let s = base(c).replace(/[,.]/g, " ");
  s = s.replace(LEGAL, " ");
  return squash(s);
}
export function canonTitle(t) {
  return squash(stripArrangement(base(t)));
}
export function canonTitleKey(company, title) {
  return `${canonCompany(company)}|${canonTitle(title)}`;
}
// Any stored key ("company|title" or legacy "company|title|location") → canonical key.
export function canonFromKey(k) {
  const a = String(k || "").split("|");
  return canonTitleKey(a[0], a[1]);
}

const TRACKING = /^(utm_|gh_src$|source$|src$|ref$|referrer$|lever-source|lever-origin$|trk$|mode$|iis$|iisn$|_ga$|fbclid$|gclid$)/i;
export function urlKey(u) {
  if (!u) return "";
  try {
    const x = new URL(String(u).trim());
    const host = x.hostname.toLowerCase().replace(/^www\./, "");
    const path = x.pathname.replace(/\/+$/, "").replace(/\/(apply|application)$/i, "").toLowerCase();
    const q = [...x.searchParams.entries()].filter(([k]) => !TRACKING.test(k)).map(([k, v]) => `${k.toLowerCase()}=${v}`).sort().join("&");
    if (!path && !q) return ""; // a bare domain identifies a careers site, not a job
    return `${host}${path}${q ? "?" + q : ""}`;
  } catch (e) { return ""; }
}

// 53-bit hash (two 32-bit FNV-1a variants) → ~10 base36 chars. Collision odds against a
// 6000-entry set are ~1 in a trillion per job — never a missed notification in practice.
export function h(s) {
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x5bd1e995;
  const str = String(s);
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ c, 0x5bd1e995) >>> 0;
    b ^= b >>> 15;
  }
  return ((a >>> 0) * 0x200000 + ((b >>> 0) & 0x1fffff)).toString(36);
}

// The hashes that identify one job: its canonical title key, plus its URL when unique.
export function jobHashes(company, title, uk) {
  const out = [h("t:" + canonTitleKey(company, title))];
  if (uk) out.push(h("u:" + uk));
  return out;
}
export function itemHashes(n) {
  if (!n) return [];
  if (n.company != null || n.title != null) return jobHashes(n.company, n.title, n.uk);
  return n.jobKey ? [h("t:" + canonFromKey(n.jobKey))] : [];
}
export const isSeen = (set, hashes) => hashes.some((x) => set.has(x));

// Everything this user has ever had in their inbox: new hashes + legacy string keys +
// whatever is in the inbox right now. Legacy first so the newest stay when capped.
export function loadSeen(data) {
  const d = data || {};
  const set = new Set();
  for (const k of d.seenInboxKeys || []) if (k) set.add(h("t:" + canonFromKey(k)));
  for (const x of d.inboxSeen || []) if (x) set.add(String(x));
  for (const n of d.inbox || []) for (const x of itemHashes(n)) set.add(x);
  return set;
}
export function loadEmailed(data) {
  const d = data || {};
  const set = new Set();
  for (const k of d.emailedKeys || []) if (k) set.add(h("t:" + canonFromKey(k)));
  for (const x of d.alertEmailed || []) if (x) set.add(String(x));
  return set;
}
// Fields to merge into data on write. Legacy arrays are emptied (they live on as hashes).
export function seenFields(seenSet) {
  return { inboxSeen: [...seenSet].slice(-SEEN_CAP), seenInboxKeys: [] };
}
export function emailedFields(emailedSet) {
  return { alertEmailed: [...emailedSet].slice(-EMAILED_CAP), emailedKeys: [] };
}

// URL keys that belong to exactly one job in this list (feeds that point every job at
// the same careers page must not let one dismissal hide all of them).
export function uniqueUrlKeys(jobs) {
  const count = new Map();
  for (const j of jobs) { const k = urlKey(j.url); if (k) count.set(k, (count.get(k) || 0) + 1); }
  return (j) => { const k = urlKey(j.url); return k && count.get(k) === 1 ? k : ""; };
}