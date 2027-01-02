// lib/atsDetect.js — find which job platform (ATS) a studio's careers page uses.
//
// For each studio with no feed yet: download its careers page (plain HTML, no JS),
// look for the tell-tale links/scripts each ATS leaves behind (they name the platform
// AND the studio's account slug), follow one "Jobs / Careers" link if nothing is found,
// then confirm every supported hit against our own ATS proxy (/api/jobs/ats) so only
// boards that really resolve are offered for adding. Unsupported platforms are tallied
// so we know which new adapters are worth building.
//
// Pure helpers (fingerprints, detectInHtml, findJobsLink) have no I/O so they can be
// tested on saved HTML; runDetection() does the network work.

// Slugs that are path words, not accounts.
const JUNK = new Set(["embed", "js", "api", "v1", "v0", "jobs", "job", "careers", "www", "app", "apply", "widget", "en", "en-us", "assets", "static", "cdn", "help", "support", "login", "signup", "about", "blog", "career", "portal", "boards", "board", "candidate", "candidates", "search", "public", "images", "img", "css", "fonts", "undefined", "null", "home", "index", "postings", "posting", "accounts", "account", "companies", "company", "careers-analytics", "analytics", "cdn-assets", "assets-cdn"]);
const ok = (s) => !!s && s.length >= 2 && s.length <= 80 && !JUNK.has(s.toLowerCase());
const lc = (s) => String(s || "").toLowerCase();

// supported:true → our /api/jobs/ats proxy can read it (slug format must match what the
// proxy expects). supported:false → reported only, to size future adapters.
export const FINGERPRINTS = [
  // ── supported ──
  { platform: "greenhouse", supported: true, re: /(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io\/(?:embed\/job_board(?:\/js)?\?(?:[^"'\s>]*&)?for=)?([a-z0-9_-]+)/gi, slug: (m) => lc(m[1]) },
  { platform: "greenhouse", supported: true, re: /boards-api\.greenhouse\.io\/v1\/boards\/([a-z0-9_-]+)/gi, slug: (m) => lc(m[1]) },
  { platform: "lever", supported: true, re: /(?:jobs|api)\.lever\.co\/(?:v0\/postings\/)?([a-z0-9_.-]+)/gi, slug: (m) => lc(m[1]) },
  { platform: "ashby", supported: true, re: /(?:jobs\.ashbyhq\.com|api\.ashbyhq\.com\/posting-api\/job-board)\/([a-z0-9_.%-]+)/gi, slug: (m) => decodeURIComponent(m[1]) },
  { platform: "workable", supported: true, re: /apply\.workable\.com\/(?:api\/v\d\/widget\/accounts\/)?([a-z0-9_-]+)/gi, slug: (m) => lc(m[1]) },
  { platform: "workable", supported: true, re: /\/\/([a-z0-9-]+)\.workable\.com/gi, slug: (m) => lc(m[1]) },
  { platform: "smartrecruiters", supported: true, re: /(?:jobs|careers)\.smartrecruiters\.com\/([A-Za-z0-9_-]+)/gi, slug: (m) => m[1] },
  { platform: "smartrecruiters", supported: true, re: /api\.smartrecruiters\.com\/v1\/companies\/([A-Za-z0-9_-]+)/gi, slug: (m) => m[1] },
  { platform: "recruitee", supported: true, re: /\/\/([a-z0-9-]+)\.recruitee\.com/gi, slug: (m) => lc(m[1]) },
  { platform: "applytojob", supported: true, re: /\/\/([a-z0-9-]+)\.applytojob\.com/gi, slug: (m) => lc(m[1]) },
  { platform: "bamboohr", supported: true, re: /\/\/([a-z0-9-]+)\.bamboohr\.com/gi, slug: (m) => lc(m[1]) },
  { platform: "jobvite", supported: true, re: /jobs\.jobvite\.com\/([a-z0-9_-]+)/gi, slug: (m) => lc(m[1]) },
  { platform: "personio", supported: true, re: /\/\/([a-z0-9-]+)\.jobs\.personio\.(?:de|com)/gi, slug: (m) => lc(m[1]) },
  { platform: "rippling", supported: true, re: /ats\.rippling\.com\/(?:api\/v2\/board\/|[a-z]{2}-[a-z]{2}\/)?([a-z0-9_-]+)/gi, slug: (m) => lc(m[1]) },
  { platform: "breezy", supported: true, re: /\/\/([a-z0-9-]+)\.breezy\.hr/gi, slug: (m) => lc(m[1]) },
  { platform: "teamtailor", supported: true, re: /\/\/([a-z0-9-]+)\.teamtailor\.com/gi, slug: (m) => lc(m[1]) },
  { platform: "workday", supported: true, re: /\/\/([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([A-Za-z0-9_-]+)/g, slug: (m) => (m[3] && lc(m[3]) !== "wday") ? `${lc(m[1])}:${lc(m[2])}:${m[3]}` : "" },
  { platform: "paylocity", supported: true, re: /recruiting\.paylocity\.com\/recruiting\/jobs\/(?:All|Details)\/([0-9a-f-]{36})/gi, slug: (m) => lc(m[1]) },
  { platform: "dayforce", supported: true, re: /jobs\.dayforcehcm\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([a-z0-9]+)\/([A-Za-z0-9]+)/g, slug: (m) => `${lc(m[1])}:${m[2]}` },
  // ── not supported yet (tallied for future adapters) ──
  { platform: "leapsome", supported: true, re: /jobs\.leapsome\.com\/([a-z0-9][a-z0-9_-]*)/gi, slug: (m) => lc(m[1]) },
  { platform: "hibob", supported: true, re: /\/\/([a-z0-9-]+)\.careers\.hibob\.com/gi, slug: (m) => lc(m[1]) },
  { platform: "gusto", supported: true, re: /jobs\.gusto\.com\/boards\/([a-z0-9-]+)/gi, slug: (m) => lc(m[1]) },
  { platform: "humi", supported: true, re: /\/\/([a-z0-9-]+)\.applytojobs\.ca/gi, slug: (m) => lc(m[1]) },
  { platform: "pinpoint", supported: true, re: /\/\/([a-z0-9-]+)\.pinpointhq\.com/gi, slug: (m) => lc(m[1]) },
  { platform: "icims", supported: false, re: /\/\/(?:careers-)?([a-z0-9-]+)\.icims\.com/gi, slug: (m) => lc(m[1]) },
  // Classic SuccessFactors (career<N>.successfactors/sapsf ?company=…) needs a session-based RPC protocol — not read.
  // Branded SuccessFactors career sites (RMK / Career Site Builder) ARE read: see detectSuccessFactorsSite().
  { platform: "successfactors-classic", supported: false, re: /(?:career\d*\.)?(?:successfactors\.(?:com|eu)|sapsf\.(?:com|eu))[^"'\s>]*?(?:company=([a-z0-9_-]+))?/gi, slug: (m) => lc(m[1] || "") || "?" },
  { platform: "taleo", supported: false, re: /\/\/([a-z0-9-]+)\.taleo\.net/gi, slug: (m) => lc(m[1]) },
  { platform: "oraclecloud", supported: true, re: /\/\/([a-z0-9-]+\.fa\.(?:[a-z0-9-]+\.)+oraclecloud\.com)(?:\/hcmUI\/CandidateExperience\/[a-z-]+\/sites\/([A-Za-z0-9_-]+))?([^"'\s>]*)/gi,
    slug: (m) => { const loc = (String(m[3] || "").match(/locationId=(\d+)/) || [])[1]; return `${lc(m[1])}/${m[2] || "CX_1"}${loc ? `?locationId=${loc}` : ""}`; } },
  { platform: "eightfold", supported: true, re: /\/\/([a-z0-9-]+)\.eightfold\.ai/gi, slug: (m) => lc(m[1]) },
  { platform: "avature", supported: false, re: /\/\/([a-z0-9-]+)\.avature\.net/gi, slug: (m) => lc(m[1]) },
  { platform: "zohorecruit", supported: true, re: /\/\/([a-z0-9-]+)\.zohorecruit\.(com|eu|in)(?:\/jobs\/([A-Za-z0-9_-]+))?/gi, slug: (m) => `${m[2] === "com" ? lc(m[1]) : `${lc(m[1])}.zohorecruit.${m[2]}`}${m[3] && m[3] !== "Careers" ? "/" + m[3] : ""}` },
  { platform: "homerun", supported: true, re: /\/\/([a-z0-9-]+)\.homerun\.co/gi, slug: (m) => lc(m[1]) },
  { platform: "join", supported: false, re: /join\.com\/companies\/([a-z0-9_-]+)/gi, slug: (m) => lc(m[1]) },
  { platform: "manatal", supported: true, re: /careers-page\.com\/([a-z0-9_-]+)/gi, slug: (m) => lc(m[1]) },
  { platform: "dover", supported: true, re: /(?:app\.dover\.com\/(?:jobs|apply)\/|jobs\.dover\.io\/)([a-z0-9_-]+)/gi, slug: (m) => lc(m[1]) },
  { platform: "gem", supported: false, re: /jobs\.gem\.com\/([a-z0-9_-]+)/gi, slug: (m) => lc(m[1]) },
  { platform: "polymer", supported: false, re: /jobs\.polymer\.co\/([a-z0-9_-]+)/gi, slug: (m) => lc(m[1]) },
  { platform: "comeet", supported: false, re: /comeet\.(?:com|co)\/jobs\/([a-z0-9_-]+)/gi, slug: (m) => lc(m[1]) },
  { platform: "softgarden", supported: false, re: /\/\/([a-z0-9-]+)\.softgarden\.io/gi, slug: (m) => lc(m[1]) },
  { platform: "jobylon", supported: true, re: /(?:jobylon\.com\/(?:jobs\/)?companies\/|jbl_company_id\s*=\s*)(\d+)/gi, slug: (m) => m[1] },
  { platform: "jobylon", supported: true, re: /jobylon\.com\/jobs\/company-groups\/(\d+)/gi, slug: (m) => `group:${m[1]}` },
  { platform: "jobylon", supported: false, re: /emp\.jobylon\.com\/jobs\/\d+-([a-z0-9-]+)/gi, slug: () => "?" }, // a single job link — company number still needed
  { platform: "hibob", supported: false, re: /\/\/([a-z0-9-]+)\.careers\.hibob\.com/gi, slug: (m) => lc(m[1]) },
  { platform: "freshteam", supported: false, re: /\/\/([a-z0-9-]+)\.freshteam\.com/gi, slug: (m) => lc(m[1]) },
  { platform: "factorial", supported: false, re: /\/\/([a-z0-9-]+)\.factorialhr\.[a-z]+/gi, slug: (m) => lc(m[1]) },
  { platform: "talentlyft", supported: true, re: /\/\/([a-z0-9-]+)\.talentlyft\.com/gi, slug: (m) => lc(m[1]) },
  { platform: "welcometothejungle", supported: false, re: /welcometothejungle\.com\/[a-z]{2}\/companies\/([a-z0-9_-]+)/gi, slug: (m) => lc(m[1]) },
  { platform: "hrmos", supported: true, re: /hrmos\.co\/pages\/([a-z0-9_-]+)/gi, slug: (m) => lc(m[1]) },
  { platform: "herp", supported: true, re: /herp\.careers\/v1\/([a-z0-9_-]+)/gi, slug: (m) => lc(m[1]) },
  { platform: "erecruiter", supported: true, re: /erecruiter\.pl\/Offers\.aspx\?[^"'\s>]*?cfg=([a-z0-9]+)/gi, slug: (m) => lc(m[1]) },
  { platform: "erecruiter", supported: false, re: /(?:form|system)\.erecruiter\.pl/gi, slug: () => "?" }, // application form only, no job list
  { platform: "skillshot", supported: true, re: /skillshot\.pl\/users\/(\d+)/gi, slug: (m) => m[1] },
];

// All platform/slug hits in a chunk of HTML (or a bare URL). Deduped.
export function detectInHtml(html) {
  const text = String(html || "").replace(/\\\//g, "/").replace(/&amp;/g, "&"); // JSON-escaped + entity-encoded URLs
  const out = new Map();
  for (const fp of FINGERPRINTS) {
    fp.re.lastIndex = 0;
    let m;
    while ((m = fp.re.exec(text))) {
      let slug = "";
      try { slug = fp.slug(m); } catch (e) { slug = ""; }
      if (!slug || (!slug.includes(":") && slug !== "?" && !ok(slug))) continue;
      const key = fp.platform + "|" + slug.toLowerCase();
      if (!out.has(key)) out.set(key, { platform: fp.platform, slug, supported: fp.supported, evidence: m[0].slice(0, 140) });
      if (out.size > 40) break;
    }
  }
  return [...out.values()];
}

// A studio's own careers domain served by Recruitee (no *.recruitee.com link in the page,
// just Recruitee's analytics/asset hosts). The slug is then the page's own hostname,
// which /api/jobs/ats understands (see the recruitee case there).
export function detectRecruiteeCustom(html, pageUrl) {
  if (!/careers-analytics\.recruitee\.com|recruitee-careers|recruiteecdn\.com|d10zminp1cyta8\.cloudfront\.net/i.test(String(html || ""))) return null;
  let host = "";
  try { host = new URL(pageUrl).hostname.toLowerCase(); } catch (e) { return null; }
  if (!host || /(^|\.)recruitee\.com$/.test(host)) return null;
  return { platform: "recruitee", slug: host, supported: true, evidence: "Recruitee-hosted careers domain" };
}

// A studio's careers site on Teamtailor under its own domain (jobs.lingokids.com,
// joinus.fundaygames.dk): the page's host is the Teamtailor slug our adapter takes.
const TEAMTAILOR_MARK = /teamtailor-cdn\.com|(?:Career site|Applicant tracking system|Powered) by Teamtailor|data-teamtailor|teamtailor\.com\/(?:assets|careersite)/i;
export function detectTeamtailorCustom(html, pageUrl) {
  if (!TEAMTAILOR_MARK.test(String(html || ""))) return null;
  let host = ""; try { host = new URL(pageUrl).hostname.toLowerCase(); } catch (e) { return null; }
  if (!host || /(^|\.)teamtailor\.com$/.test(host)) return null;
  return { platform: "teamtailor", slug: host, supported: true, evidence: "Teamtailor-hosted careers domain" };
}

// A studio's own careers site served by SAP SuccessFactors Recruiting Marketing / Career Site
// Builder (jobs.igt.com, corporate.gameforge.com …). The URL never says "successfactors", so look
// for the platform's assets, and use the page's host (plus a brand folder like /RTL) as the slug.
export function detectSuccessFactorsSite(html, pageUrl) {
  const h = String(html || "");
  // Only markers SuccessFactors' own career sites use. (Looser ones matched Teamtailor pages.)
  if (!/rmkcdn\.successfactors\.com|jobs2web\.com|\/services\/recruiting\/v1\/jobs|tile-search-results|class=["'][^"']*\bjobTitle-link\b/i.test(h)) return null;
  if (TEAMTAILOR_MARK.test(h)) return null;
  let u; try { u = new URL(pageUrl); } catch (e) { return null; }
  const host = u.hostname.toLowerCase();
  if (/(successfactors|sapsf)\.(com|eu)$/.test(host)) return null;
  const first = u.pathname.split("/").filter(Boolean)[0] || "";
  const brand = /^[A-Z][A-Za-z0-9]{1,15}$/.test(first) && first !== "search" ? `/${first}` : "";
  return { platform: "successfactors", slug: host + brand, supported: true, evidence: "SuccessFactors career site" };
}

// The most likely "jobs / careers" link on a page, as an absolute URL (or null).
const JOBS_WORDS = /(career|jobs?\b|join[- ]?(us|the[- ]?team|our[- ]?team)|work[- ]?(with|for)[- ]?us|open(ings|[- ]positions|[- ]roles)|vacanc|hiring|recruit|karriere|stellen|emploi|carri[eè]re|empleo|trabaja|lavora|praca|kariera|vagas|werken|jobb|ura|採用|求人)/i;
export function findJobsLink(html, pageUrl) {
  let base; try { base = new URL(pageUrl); } catch (e) { return null; }
  const re = /<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]{0,200}?)<\/a>/gi;
  let best = null, bestScore = 0, m;
  while ((m = re.exec(String(html || "")))) {
    const href = m[1].trim(), label = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (/^(mailto:|tel:|javascript:)/i.test(href)) continue;
    let abs; try { abs = new URL(href, base); } catch (e) { continue; }
    if (!/^https?:$/.test(abs.protocol) || abs.href === base.href) continue;
    let score = 0;
    if (JOBS_WORDS.test(label)) score += 3;
    if (JOBS_WORDS.test(abs.pathname)) score += 2;
    if (abs.hostname === base.hostname) score += 1;
    if (/\.(pdf|jpg|png|zip)$/i.test(abs.pathname)) score = 0;
    if (score > bestScore) { bestScore = score; best = abs.href; }
  }
  return bestScore >= 3 ? best : null;
}

// Download a page as text, capped in size and time. Never throws.
export async function fetchPage(url, { timeoutMs = 12000, maxBytes = 1500000 } = {}) {
  try {
    const r = await fetch(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 MainQuestBot/1.0 (+https://mainquestjobs.com)",
        "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.8",
      },
    });
    const finalUrl = r.url || url;
    if (!r.ok) return { ok: false, status: r.status, finalUrl, html: "" };
    const reader = r.body && r.body.getReader ? r.body.getReader() : null;
    if (!reader) return { ok: true, status: r.status, finalUrl, html: (await r.text()).slice(0, maxBytes) };
    const chunks = []; let size = 0;
    while (size < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); size += value.length;
    }
    try { reader.cancel(); } catch (e) {}
    return { ok: true, status: r.status, finalUrl, html: Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8") };
  } catch (e) {
    return { ok: false, status: 0, finalUrl: url, html: "", error: String((e && (e.name === "TimeoutError" ? "timeout" : e.message)) || e).slice(0, 80) };
  }
}

// Inspect one studio. verify(platform, slug) → { valid, count }.
// Returns a result row for the admin table.
export async function inspectCompany(co, verify) {
  const row = { name: co.name, url: co.url || "", status: "none", platform: "", slug: "", jobs: 0, foundOn: "", others: [], note: "" };
  if (!co.url || !/^https?:\/\//i.test(co.url)) { row.status = "error"; row.note = "no careers URL"; return row; }

  let hits = detectInHtml(co.url);       // the stored URL itself may already be an ATS link
  let page = await fetchPage(co.url);
  let foundOn = co.url;
  if (page.ok) {
    hits = hits.concat(detectInHtml(page.html));
    if (!hits.some((h) => h.supported)) {
      const next = findJobsLink(page.html, page.finalUrl);
      if (next) {
        const p2 = await fetchPage(next);
        if (p2.ok) {
          const h2 = detectInHtml(p2.html).concat(detectInHtml(p2.finalUrl));
          if (h2.length) { hits = hits.concat(h2); foundOn = p2.finalUrl; }
        }
      }
    }
    hits = hits.concat(detectInHtml(page.finalUrl)); // redirected straight to an ATS
    const rc = detectRecruiteeCustom(page.html, page.finalUrl);
    if (rc && !hits.some((h) => h.platform === "recruitee" && h.supported)) hits.push(rc);
    const tt = detectTeamtailorCustom(page.html, page.finalUrl);
    if (tt && !hits.some((h) => h.platform === "teamtailor" && h.supported)) hits.push(tt);
    const sf = detectSuccessFactorsSite(page.html, page.finalUrl);
    if (sf && !hits.some((h) => h.platform === "successfactors")) hits.push(sf);
  }
  // dedupe
  const seen = new Set();
  hits = hits.filter((h) => { const k = h.platform + "|" + h.slug.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });

  row.others = [...new Set(hits.filter((h) => !h.supported).map((h) => h.platform))];
  const sup = hits.filter((h) => h.supported).slice(0, 6);
  if (!page.ok && !sup.length) {
    row.status = "error";
    row.note = page.error || (page.status ? `HTTP ${page.status}` : "couldn't load");
    if (row.others.length) { row.status = "unsupported"; row.note = ""; }
    return row;
  }
  if (!sup.length) {
    row.status = row.others.length ? "unsupported" : "none";
    if (row.others.length) { const u = hits.find((h) => !h.supported); row.platform = u.platform; row.slug = u.slug; }
    row.foundOn = row.others.length ? foundOn : "";
    return row;
  }
  // Confirm each supported candidate; keep the best (valid with most jobs).
  let best = null;
  for (const h of sup) {
    let v = { valid: false, count: 0 };
    try { v = await verify(h.platform, h.slug); } catch (e) {}
    const cand = { ...h, valid: !!v.valid, count: v.count || 0, slow: !!v.timeout };
    if (!best || (cand.valid && !best.valid) || (cand.valid === best.valid && cand.count > best.count)) best = cand;
  }
  row.platform = best.platform; row.slug = best.slug; row.jobs = best.count; row.foundOn = foundOn;
  row.status = best.valid ? (best.count > 0 ? "confirmed" : "empty") : "unconfirmed";
  if (!best.valid) row.note = best.slow ? "board is slow to load (big board) — check it on /verify" : "board didn't resolve via our proxy";
  return row;
}

// Run over many studios with bounded concurrency. Calls onRow after each studio and
// stops early when shouldStop() returns true.
export async function runDetection(companies, { verify, onRow, shouldStop, concurrency = 8 } = {}) {
  let i = 0;
  const worker = async () => {
    while (i < companies.length) {
      if (shouldStop && shouldStop()) return;
      const co = companies[i++];
      let row;
      try { row = await inspectCompany(co, verify); }
      catch (e) { row = { name: co.name, url: co.url || "", status: "error", platform: "", slug: "", jobs: 0, foundOn: "", others: [], note: String((e && e.message) || e).slice(0, 80) }; }
      if (onRow) await onRow(row);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
}