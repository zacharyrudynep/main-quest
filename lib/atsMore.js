// lib/atsMore.js — adapters for the hiring platforms added Jan 2027:
//   manatal · dover · herp · homerun · talentlyft · zohorecruit · jobylon · eightfold
//   oraclecloud · successfactors · skillshot · erecruiter
//
// Used by pages/api/jobs/ats.js: moreVariants(platform, slug) returns the same variant
// list the route already understands ({url, html, pick, nextUrl}), plus `custom` variants
// for platforms that need several requests (a landing page then a list call, paged POSTs):
//   { url, custom: async (ctx) => jobs[] | null }   — ctx.get(url, {method, body, headers, accept})
//                                                     → { ok, status, text, json(), finalUrl }
// Every adapter returns jobs in ONE simple shape, normalized by the shared "more" branch
// in lib/normalize.js:
//   { id, title, url, location, workplace: "remote"|"hybrid"|"", postedDate, department,
//     employmentType, description }
//
// Slug formats (what goes in the Company Editor):
//   manatal        apog-labs                         (careers-page.com/apog-labs)
//   dover          615606ab-0f8b-…  or  company-slug  (app.dover.com/jobs/…)
//   herp           liona                             (herp.careers/v1/liona)
//   homerun        totalmayhemgames  or a custom domain
//   talentlyft     deltareality  or a custom domain (careers.burny.games)
//   zohorecruit    floor84studio/Careers-at-F84  (page name optional, default "Careers")
//   jobylon        1909  (company id)  or  group:301  (company group)
//   eightfold      explore.jobs.netflix.net  or  netflix   (optional "|netflix.com" domain)
//   oraclecloud    evth.fa.ocs.oraclecloud.com/steerstudio-careers  — host/SITE, optional
//                  ?locationId=… ; a CandidateExperience URL pasted as-is also works
//   successfactors corporate.gameforge.com   or   jobsearch.createyourowncareer.com/RTL
//   skillshot      10232   (skillshot.pl/users/10232)
//   erecruiter     a1b2…   (the cfg= value of skk.erecruiter.pl/Offers.aspx?cfg=…)
// Any platform also accepts a "#term|term" filter suffix (handled in ats.js).

export const MORE_PLATFORMS = ["dover", "eightfold", "erecruiter", "herp", "homerun", "jobylon", "manatal", "oraclecloud", "skillshot", "successfactors", "talentlyft", "zohorecruit"];

// ── tiny helpers ──────────────────────────────────────────────────────────────
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…" };
export function decodeEnt(s) {
  return String(s == null ? "" : s).replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") { const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : " "; }
    const v = ENT[e.toLowerCase()]; return v == null ? m : v;
  });
}
const text = (h) => decodeEnt(String(h || "").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const abs = (href, base) => { try { return new URL(decodeEnt(href), base).toString(); } catch (e) { return ""; } };
const workplaceOf = (...vals) => { const s = vals.filter(Boolean).join(" ").toLowerCase(); return /remote|distan|télétravail|fernarbeit|home ?office/.test(s) ? "remote" : /hybrid/.test(s) ? "hybrid" : ""; };
const isoOrNull = (v) => { if (v == null || v === "") return null; const d = new Date(v); return Number.isFinite(d.getTime()) ? d.toISOString() : null; };
const epochIso = (n) => { const x = Number(n); if (!Number.isFinite(x) || x <= 0) return null; return new Date(x >= 1e12 ? x : x * 1000).toISOString(); };
// "6/18/26" or "18.06.2026" → ISO
function looseDate(s) {
  const t = String(s || "").trim(); if (!t) return null;
  let m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) { const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]); return isoOrNull(`${y}-${String(m[1]).padStart(2, "0")}-${String(m[2]).padStart(2, "0")}T12:00:00Z`); }
  m = t.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (m) return isoOrNull(`${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}T12:00:00Z`);
  return isoOrNull(t);
}
const job = (o) => ({ id: String(o.id || o.url || o.title || ""), title: String(o.title || "").trim(), url: o.url || "", location: o.location || "",
  workplace: o.workplace || "", postedDate: o.postedDate || null, department: o.department || "", employmentType: o.employmentType || "", description: o.description || "", salary: o.salary || "" });
const hostish = (s) => String(s || "").trim().replace(/^https?:\/\//i, "").replace(/[#?].*$/, "").replace(/\/+$/, "");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── Manatal (careers-page.com) ────────────────────────────────────────────────
export function manatalJobs(d, slug) {
  if (!d || !Array.isArray(d.results)) return null;
  return d.results.map((r) => job({
    id: r.hash || r.id, title: r.position_name || r.title,
    url: r.hash ? `https://www.careers-page.com/${slug}/job/${r.hash}` : `https://www.careers-page.com/${slug}`,
    location: r.location_display || [r.city, r.state, r.country].filter(Boolean).join(", "),
    workplace: workplaceOf(r.is_remote ? "remote" : "", r.location_display, r.workplace_type),
    postedDate: isoOrNull(r.last_published_at || r.published_at || r.created_at),
    department: r.department || "", employmentType: r.contract_details || r.employment_type || "", description: r.description || "",
  })).filter((j) => j.title);
}

// ── Dover ─────────────────────────────────────────────────────────────────────
export function doverJobs(payload, linkSlug) {
  const groups = Array.isArray(payload) ? payload : payload && Array.isArray(payload.results) ? [{ name: "", jobs: payload.results }] : null;
  if (!groups) return null;
  const out = [], seen = new Set();
  for (const g of groups) for (const j of (g && Array.isArray(g.jobs) ? g.jobs : [])) {
    if (!j || !j.id || seen.has(j.id)) continue; seen.add(j.id);
    const locs = (Array.isArray(j.locations) ? j.locations : []).map((l) => {
      const opt = l && l.location_option && typeof l.location_option === "object" ? l.location_option : {};
      return text(opt.display_name || l.name || "");
    }).filter(Boolean);
    const types = (Array.isArray(j.locations) ? j.locations : []).map((l) => String((l && l.location_type) || "")).join(" ");
    out.push(job({ id: j.id, title: text(j.title), url: `https://app.dover.com/apply/${encodeURIComponent(linkSlug)}/${encodeURIComponent(j.id)}`,
      location: [...new Set(locs)].join(" · "), workplace: workplaceOf(types, locs.join(" ")), department: g.name || "" }));
  }
  return out.filter((j) => j.title);
}

// ── HERP (herp.careers/v1/{slug}) ─────────────────────────────────────────────
export function extractHerp(html, slug) {
  if (!html) return null;
  const esc = slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`<a[^>]+href=["'](?:https?://herp\\.careers)?/v1/${esc}/([A-Za-z0-9_-]{8,})["'][^>]*>([\\s\\S]*?)</a>`, "gi");
  const out = [], seen = new Set(); let m;
  while ((m = re.exec(html))) {
    const id = m[1]; if (seen.has(id) || /^requisition-groups$/i.test(id)) continue;
    let title = text(m[2]).replace(/^\d{2}(?:-\d{2})+\.\s*/, "").trim();
    if (!title || title.length > 160) continue;
    seen.add(id);
    const near = html.slice(m.index, m.index + 2500);
    out.push(job({ id, title, url: `https://herp.careers/v1/${slug}/${id}`, workplace: workplaceOf(title, /フルリモート|リモート可/.test(near) ? "remote" : "", /ハイブリッド|一部リモート/.test(title) ? "hybrid" : "") }));
  }
  return out;
}

// ── Homerun ({company}.homerun.co) ────────────────────────────────────────────
export function extractHomerun(html, host) {
  if (!html) return null;
  const m = /<job-list[^>]*\bv-bind=(["'])([\s\S]*?)\1/i.exec(html);
  if (!m) return /homerun/i.test(html) ? [] : null;
  let payload; try { payload = JSON.parse(decodeEnt(m[2]).replace(/\\\//g, "/")); } catch (e) { return null; }
  const content = (payload && payload.content) || {};
  const locs = new Map((Array.isArray(content.locations) ? content.locations : []).map((l) => [String(l.id), String(l.name || "").trim()]));
  const out = [];
  for (const v of Array.isArray(content.vacancies) ? content.vacancies : []) {
    if (!v || !v.title) continue;
    const loc = locs.get(String(v.location_id)) || v.location || "";
    out.push(job({ id: v.id || v.url, title: decodeEnt(v.title), url: abs(String(v.url || "").replace(/\\\//g, "/"), `https://${host}/`),
      location: loc, workplace: workplaceOf(loc, v.workplace, v.remote ? "remote" : ""), department: v.department || "", employmentType: v.employment_type || v.type || "",
      postedDate: isoOrNull(v.published_at || v.created_at) }));
  }
  return out;
}

// Homerun's public Atom feed (feed.homerun.co/{slug}): one request, the whole board.
export function extractHomerunFeed(xml) {
  const s = String(xml || ""); if (!/<feed[\s>]/i.test(s)) return null;
  const tag = (b, t) => { const m = b.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, "i")); return m ? m[1].replace(/^<!\[CDATA\[|\]\]>$/g, "").trim() : ""; };
  const out = [];
  for (const m of s.matchAll(/<entry[\s>][\s\S]*?<\/entry>/gi)) {
    const b = m[0]; const title = text(tag(b, "title")); const href = (b.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i) || b.match(/<link[^>]*href=["']([^"']+)["']/i) || [])[1] || "";
    if (!title || !href) continue;
    const loc = text(tag(tag(b, "location") ? b.match(/<location[\s\S]*?<\/location>/i)[0] : "", "name"));
    out.push(job({ id: text(tag(b, "id")) || href, title, url: decodeEnt(href), location: loc, workplace: workplaceOf(loc), postedDate: isoOrNull(tag(b, "updated").replace(" ", "T")),
      description: decodeEnt(tag(b, "description")), salary: text(tag(b, "salary_indication")) }));
  }
  return out;
}

// ── TalentLyft ({sub}.talentlyft.com or custom domain) ────────────────────────
export function talentlyftConfig(html, host) {
  const pick = (re) => { const x = String(html || "").match(re); return x ? x[1].trim() : ""; };
  const websiteUrl = pick(/websiteUrl\s*[:=]\s*['"]([^'"]+)['"]/i) || `https://${host}`;
  return {
    layoutId: pick(/layoutId\s*[:=]\s*['"]([^'"]+)['"]/i) || "Jobs-1", themeId: pick(/themeId\s*[:=]\s*['"]([^'"]+)['"]/i) || "2",
    language: pick(/language\s*[:=]\s*['"]([^'"]+)['"]/i) || "en", subdomain: pick(/subdomain\s*[:=]\s*['"]([^'"]+)['"]/i) || host.split(".")[0],
    websiteUrl: websiteUrl.replace(/\/+$/, ""),
  };
}
export function extractTalentlyftList(html, base) {
  const out = [], seen = new Set(), re = /<a[^>]*class=["'][^"']*\bjobs__box\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi; let m;
  while ((m = re.exec(String(html || "")))) {
    const tag = m[0], body = m[1];
    const href = (tag.match(/\bhref=["']([^"']+)["']/i) || [])[1]; const url = href ? abs(href, base + "/") : "";
    if (!url || seen.has(url)) continue; seen.add(url);
    const id = (tag.match(/\bdata-job-id=["'](\d+)["']/i) || tag.match(/\bid=["'](\d+)["']/i) || [])[1] || url;
    const title = text((body.match(/<h3[^>]*jobs__box__heading[^>]*>([\s\S]*?)<\/h3>/i) || [])[1] || (body.match(/<h\d[^>]*>([\s\S]*?)<\/h\d>/i) || [])[1] || "");
    const loc = text((body.match(/<p[^>]*jobs__box__text[^>]*>([\s\S]*?)<\/p>/i) || [])[1] || "");
    if (title) out.push(job({ id, title, url, location: loc, workplace: workplaceOf(loc) }));
  }
  const pages = [...String(html || "").matchAll(/data-page=["'](\d+)["']/gi)].map((x) => Number(x[1])).filter((n) => n > 0);
  return { jobs: out, pages: pages.length ? Math.max(...pages) : 1 };
}

// ── Zoho Recruit ({sub}.zohorecruit.com/jobs/{Page}) ──────────────────────────
function hiddenInput(html, id) {
  const tag = String(html || "").match(new RegExp(`<input[^>]*\\bid=["']${id}["'][^>]*>`, "i")); if (!tag) return null;
  const v = tag[0].match(/\bvalue=(["'])([\s\S]*?)\1/i); return v ? v[2] : null;
}
export function extractZoho(html, host, page) {
  const raw = hiddenInput(html, "jobs"); if (raw == null) return null;
  let arr; try { arr = JSON.parse(decodeEnt(raw)); } catch (e) { return null; }
  if (!Array.isArray(arr)) return null;
  return arr.filter((j) => j && (j.Posting_Title || j.Job_Opening_Name)).map((j) => job({
    id: j.id, title: text(j.Posting_Title || j.Job_Opening_Name), url: `https://${host}/jobs/${page}/${encodeURIComponent(j.id)}`,
    location: [j.City, j.State, j.Country].filter(Boolean).join(", "), workplace: workplaceOf(j.Remote_Job === true || j.Remote_Job === "true" ? "remote" : "", j.Work_Mode),
    postedDate: isoOrNull(j.Date_Opened || j.Created_Time), department: j.Industry || j.Department || "", employmentType: j.Job_Type || "", description: j.Job_Description || "",
  }));
}

// ── Jobylon (cdn.jobylon.com embed widget) ────────────────────────────────────
const unJs = (s) => String(s).replace(/\\u([0-9a-f]{4})/gi, (m, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\(['"\\/])/g, "$1").replace(/\\n/g, " ");
export function extractJobylon(js) {
  const MARK = "JBL.embed_v2['jobs']"; const s = String(js || ""); const at = s.indexOf(MARK);
  if (at < 0) return null;
  if (/^\s*=\s*\[\s*\]/.test(s.slice(at + MARK.length, at + MARK.length + 40))) return [];
  const endRel = s.slice(at).search(/\n\s*\];/); const block = endRel < 0 ? s.slice(at) : s.slice(at, at + endRel);
  const starts = [...block.matchAll(/\bid:\s*'([^'\\\n]*)',\s*\n\s*url:/g)];
  const out = [], seen = new Set();
  starts.forEach((m, i) => {
    const part = block.slice(m.index, i + 1 < starts.length ? starts[i + 1].index : undefined);
    const str = (k) => { const v = part.match(new RegExp(`(?:^|\\n)\\s*${k}:\\s*'((?:[^'\\\\\\n]|\\\\.)*)'`)); return v ? decodeEnt(unJs(v[1])).trim() : ""; };
    const title = str("title"), path = str("url");
    if (!title || !/^\/jobs\/[\w.~%-]+\/?$/.test(path) || /\bis_internal:\s*true\b/.test(part)) return;
    const url = `https://emp.jobylon.com${path}`; if (seen.has(url)) return; seen.add(url);
    const deps = [...(((part.match(/departments:\s*\[([^\]]*)\]/) || [])[1]) || "").matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((d) => decodeEnt(unJs(d[1])).trim()).filter(Boolean);
    const loc = str("locations_text");
    out.push(job({ id: m[1], title, url, location: loc, workplace: workplaceOf(loc, str("remote_type"), str("workplace")), postedDate: looseDate(str("published_date") || str("from_date")),
      department: deps.join(" · "), employmentType: str("employment_type") }));
  });
  return out;
}

// Fallback: the company page's own /jobs/<id>-<slug>/ links.
export function extractJobylonLinks(html) {
  if (!html) return null;
  const out = [], seen = new Set(); let m; const re = /<a[^>]*href=["'](?:https?:\/\/emp\.jobylon\.com)?(\/jobs\/(\d+)-[a-z0-9-]+\/?)["'][^>]*>([\s\S]*?)<\/a>/gi;
  while ((m = re.exec(html))) { const title = text(m[3]); if (!title || seen.has(m[2]) || title.length > 160) continue; seen.add(m[2]); out.push(job({ id: m[2], title, url: `https://emp.jobylon.com${m[1]}` })); }
  return out;
}

// ── Eightfold ({name}.eightfold.ai or a branded host) ────────────────────────
export function eightfoldPositions(d, host) {
  const list = d && d.data && Array.isArray(d.data.positions) ? d.data.positions : d && Array.isArray(d.positions) ? d.positions : null;
  if (!list) return null;
  return list.filter((p) => p && (p.name || p.title)).map((p) => {
    const locs = Array.isArray(p.locations) ? p.locations : p.location ? [p.location] : [];
    const u = p.canonicalPositionUrl || p.positionUrl || (p.id ? `/careers/job/${p.id}` : "");
    return job({ id: p.id || p.display_job_id, title: text(p.name || p.title), url: abs(u, `https://${host}/`), location: locs.map((x) => text(x)).filter(Boolean).slice(0, 3).join(" · ") + (locs.length > 3 ? ` (+${locs.length - 3} more)` : ""),
      workplace: workplaceOf(p.work_location_option, p.workLocationOption, locs.join(" ")), postedDate: epochIso(p.postedTs || p.t_create || p.t_update) || isoOrNull(p.postedDate),
      department: p.department || p.business_unit || "", description: p.job_description || "" });
  });
}

// ── Oracle Cloud HCM (CandidateExperience) ────────────────────────────────────
export function parseOracleSlug(s) {
  const raw = String(s || "").trim();
  let host = "", site = "", locationId = "", lang = "en";
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    host = u.host.toLowerCase();
    const parts = u.pathname.split("/").filter(Boolean);
    const si = parts.findIndex((p) => p.toLowerCase() === "sites");
    if (si >= 0 && parts[si + 1]) site = parts[si + 1];
    else if (parts.length === 1) site = parts[0];
    const ci = parts.findIndex((p) => p === "CandidateExperience"); if (ci >= 0 && parts[ci + 1]) lang = parts[ci + 1];
    locationId = u.searchParams.get("locationId") || "";
  } catch (e) { return null; }
  if (!/\.oraclecloud\.com$/.test(host)) { if (/\.fa\.[a-z0-9-]+$/.test(host) || /\.fa\.ocs$/.test(host)) host += ".oraclecloud.com"; else return null; }
  return { host, site: (site || "CX_1").replace(/[^A-Za-z0-9_-]/g, ""), locationId: locationId.replace(/[^0-9]/g, ""), lang };
}
export function oracleRows(d, cfg) {
  const items = d && Array.isArray(d.items) ? d.items : null; if (!items) return null;
  const out = [];
  for (const it of items) for (const r of (Array.isArray(it.requisitionList) ? it.requisitionList : [])) {
    if (!r || !r.Id || !r.Title) continue;
    out.push(job({ id: r.Id, title: r.Title, url: `https://${cfg.host}/hcmUI/CandidateExperience/${cfg.lang}/sites/${cfg.site}/job/${encodeURIComponent(r.Id)}`,
      location: r.PrimaryLocation || "", workplace: workplaceOf(r.WorkplaceType, r.WorkplaceTypeCode), postedDate: isoOrNull(r.PostedDate),
      department: r.Department || r.JobFamily || r.Organization || r.BusinessUnit || "", employmentType: r.JobSchedule || r.WorkerType || "", description: r.ShortDescriptionStr || r.ExternalDescriptionStr || "" }));
  }
  return out;
}
export const oracleTotal = (d) => { const it = d && Array.isArray(d.items) ? d.items[0] : null; return it && Number.isFinite(Number(it.TotalJobsCount)) ? Number(it.TotalJobsCount) : null; };

// ── SAP SuccessFactors (RMK tiles / CSB JSON / classic search page) ───────────
export function extractSfTiles(html, base) {
  const out = [], seen = new Set(), s = String(html || "");
  const re = /<li[^>]*class=["'][^"']*\bjob-tile\b[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi; let m;
  while ((m = re.exec(s))) {
    const tag = m[0];
    const id = (tag.match(/job-id-(\d+)/i) || [])[1];
    const link = tag.match(/<a[^>]*class=["'][^"']*jobTitle-link[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i) || tag.match(/<a[^>]*href=["']([^"']*\/job\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    const dataUrl = (tag.match(/\bdata-url=["']([^"']+)["']/i) || [])[1];
    const url = abs((link && link[1]) || dataUrl || "", base + "/"); const title = text(link ? link[2] : "");
    if (!url || !title || seen.has(url)) continue; seen.add(url);
    const loc = text((tag.match(/id=["']job-\d+-desktop-section-city-value["'][^>]*>([\s\S]*?)<\/div>/i) || tag.match(/class=["'][^"']*jobLocation[^"']*["'][^>]*>([\s\S]*?)<\/(?:span|div)>/i) || [])[1] || "");
    const date = text((tag.match(/id=["']job-\d+-desktop-section-date-value["'][^>]*>([\s\S]*?)<\/div>/i) || [])[1] || "");
    out.push(job({ id: id || url, title, url, location: loc, workplace: workplaceOf(loc), postedDate: looseDate(date) }));
  }
  return out;
}
export function extractSfSearch(html, base) {
  const out = [], seen = new Set(), s = String(html || "");
  const re = /<a[^>]*class=["'][^"']*\bjobTitle-link\b[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi; let m;
  while ((m = re.exec(s))) {
    const url = abs(m[1], base + "/"), title = text(m[2]); if (!url || !title || seen.has(url)) continue; seen.add(url);
    const ctx = s.slice(m.index, Math.min(s.length, m.index + 2000));
    const loc = text((ctx.match(/class=["'][^"']*\bjobLocation\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:span|div)>/i) || [])[1] || "");
    const date = text((ctx.match(/class=["'][^"']*\bjobDate\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i) || [])[1] || "");
    out.push(job({ id: (url.match(/\/(\d+)\/?(?:[?#].*)?$/) || [])[1] || url, title, url, location: loc, workplace: workplaceOf(loc), postedDate: looseDate(date) }));
  }
  return out;
}
export function sfCsbJobs(d, base, locale) {
  if (!d || !Array.isArray(d.jobSearchResult)) return null;
  return d.jobSearchResult.map((x) => (x && x.response) || x || {}).filter((r) => r.id && (r.unifiedStandardTitle || r.title)).map((r) => {
    const title = text(r.unifiedStandardTitle || r.title);
    const urlTitle = String(r.unifiedUrlTitle || r.urlTitle || title).replace(/[\\/]+/g, "-").replace(/\s+/g, "-");
    const locs = (Array.isArray(r.jobLocationShort) ? r.jobLocationShort : [r.jobLocationShort]).filter(Boolean).map(text);
    return job({ id: r.id, title, url: `${base}/job/${encodeURIComponent(urlTitle)}/${encodeURIComponent(r.id)}-${locale}`, location: locs.join(" · "),
      workplace: workplaceOf(locs.join(" "), r.remote), postedDate: looseDate(r.unifiedStandardStart || r.postedDate), department: text(r.businessUnit_obj || r.filter2 || "") });
  });
}
export const sfLocales = (html) => [...new Set([...String(html || "").matchAll(/[?&;]locale=([a-z]{2}_[A-Z]{2})/g)].map((m) => m[1]))];

// ── Skillshot (skillshot.pl/users/{id}) ──────────────────────────────────────
export function extractSkillshot(html) {
  if (!html) return null;
  const out = [], seen = new Set(), re = /<a[^>]*href=["'](?:https?:\/\/(?:www\.)?skillshot\.pl)?\/jobs\/(\d+)-([a-z0-9-]+)["'][^>]*>([\s\S]*?)<\/a>/gi; let m;
  while ((m = re.exec(html))) {
    const id = m[1]; const title = text(m[3]); if (!title || seen.has(id) || title.length > 160) continue; seen.add(id);
    const ctx = html.slice(m.index, m.index + 1500);
    const loc = text((ctx.match(/class=["'][^"']*(?:location|city|place)[^"']*["'][^>]*>([\s\S]*?)<\/[a-z]+>/i) || [])[1] || "");
    out.push(job({ id, title, url: `https://www.skillshot.pl/jobs/${id}-${m[2]}`, location: loc, workplace: workplaceOf(loc, title) }));
  }
  return out;
}

// ── eRecruiter (skk.erecruiter.pl/Offers.aspx?cfg=…) ─────────────────────────
export function extractErecruiter(html, cfg) {
  if (!html) return null;
  const out = [], seen = new Set(), re = /<a[^>]*href=["']([^"']*Offer\.aspx\?[^"']*\boid=(\d+)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi; let m;
  while ((m = re.exec(html))) {
    const id = m[2]; const title = text(m[3]); if (!title || seen.has(id)) continue; seen.add(id);
    const row = html.slice(m.index, m.index + 1200).split(/<\/tr>/i)[0];
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => text(c[1])).filter(Boolean);
    out.push(job({ id, title, url: abs(m[1], "https://skk.erecruiter.pl/"), location: cells.find((c) => c !== title && c.length < 60 && !/^\d/.test(c)) || "" }));
  }
  return out;
}

// ── the variants ──────────────────────────────────────────────────────────────
export function moreVariants(platform, slug) {
  const s = String(slug || "").trim();
  switch (platform) {
    case "manatal": {
      const slugN = hostish(s).replace(/^(www\.)?careers-page\.com\//i, "").replace(/\.careers-page\.com.*$/i, "").split("/")[0];
      if (!/^[a-z0-9_-]+$/i.test(slugN)) return [];
      return [{ url: `https://www.careers-page.com/api/v1.0/c/${slugN}/jobs/?page=1&page_size=100&ordering=-is_pinned_in_career_page,-last_published_at`,
        pick: (d) => manatalJobs(d, slugN), nextUrl: (d) => (d && d.next) || null }];
    }
    case "dover": {
      const key = hostish(s).replace(/^app\.dover\.com\/(?:jobs|apply)\//i, "").split("/")[0];
      if (!key) return [];
      return [{ url: `https://app.dover.com/api/v1/careers-page-slug/${encodeURIComponent(key)}`, custom: async (ctx) => {
        let clientId = UUID.test(key) ? key : "", link = key;
        if (!clientId) {
          const c = await ctx.get(`https://app.dover.com/api/v1/careers-page-slug/${encodeURIComponent(key)}`);
          if (!c.ok) return null; const cj = c.json(); clientId = cj && cj.id ? String(cj.id) : ""; if (!clientId) return null;
        }
        const g = await ctx.get(`https://app.dover.com/api/v1/job-groups/${clientId}/job-groups`);
        if (g.ok) { const jobs = doverJobs(g.json(), link); if (jobs) return jobs; }
        const p = await ctx.get(`https://app.dover.com/api/v1/careers-page/${clientId}/jobs`);
        return p.ok ? doverJobs(p.json(), link) : null;
      } }];
    }
    case "herp": {
      const slugN = hostish(s).replace(/^herp\.careers\/v1\//i, "").split("/")[0];
      if (!/^[a-z0-9_-]+$/i.test(slugN)) return [];
      return [{ url: `https://herp.careers/v1/${slugN}`, html: true, pick: (d) => extractHerp(d && d.__html, slugN) }];
    }
    case "homerun": {
      const host = s.includes(".") ? hostish(s).split("/")[0] : `${s}.homerun.co`;
      const feedSlug = /\.homerun\.co$/i.test(host) ? host.split(".")[0] : (!s.includes(".") ? s : "");
      return [...(feedSlug ? [{ url: `https://feed.homerun.co/${feedSlug}`, html: true, pick: (d) => extractHomerunFeed(d && d.__html) }] : []),
        { url: `https://${host}/`, html: true, optional: !!feedSlug, pick: (d) => extractHomerun(d && d.__html, host) },
        { url: `https://${host}/?lang=en`, html: true, optional: true, pick: (d) => extractHomerun(d && d.__html, host) }];
    }
    case "talentlyft": {
      const host = s.includes(".") ? hostish(s).split("/")[0] : `${s}.talentlyft.com`;
      return [{ url: `https://${host}/`, custom: async (ctx) => {
        const land = await ctx.get(`https://${host}/`, { accept: "text/html" });
        if (!land.ok) return null;
        const cfg = talentlyftConfig(land.text, host);
        const out = [], seen = new Set(); let pages = 1;
        for (let page = 1; page <= Math.min(pages, 20); page++) {
          const q = new URLSearchParams({ layoutId: cfg.layoutId, websiteUrl: cfg.websiteUrl, themeId: cfg.themeId, language: cfg.language, subdomain: cfg.subdomain, page: String(page), pageSize: "50", contains: "" });
          const r = await ctx.get(`${cfg.websiteUrl}/JobList/?${q}`, { accept: "text/html, */*; q=0.01", headers: { "x-requested-with": "XMLHttpRequest", Referer: `${cfg.websiteUrl}/` } });
          if (!r.ok) return page === 1 ? (/talentlyft/i.test(land.text) ? [] : null) : out;
          const { jobs, pages: p } = extractTalentlyftList(r.text, cfg.websiteUrl); pages = p;
          let added = 0; for (const j of jobs) if (!seen.has(j.url)) { seen.add(j.url); out.push(j); added++; }
          if (!added) break;
        }
        return out;
      } }];
    }
    case "zohorecruit": {
      const t = hostish(s); const [first, pageRaw] = t.split("/jobs/").length > 1 ? [t.split("/jobs/")[0], t.split("/jobs/")[1]] : t.split("/");
      const host = /\.zohorecruit\.(com|eu|in|com\.au|jp)$/i.test(first) ? first : `${first}.zohorecruit.com`;
      const page = String(pageRaw || "Careers").split("/")[0] || "Careers";
      return [{ url: `https://${host}/jobs/${page}`, html: true, pick: (d) => extractZoho(d && d.__html, host, page) },
        ...(page !== "Careers" ? [{ url: `https://${host}/jobs/Careers`, html: true, optional: true, pick: (d) => extractZoho(d && d.__html, host, "Careers") }] : [])];
    }
    case "jobylon": {
      const t = hostish(s);
      const g = t.match(/(?:group:|company-groups\/)(\d+)/i); const c = t.match(/(?:companies\/)?(\d+)(?:[-/]|$)/);
      const kind = g ? "company-groups" : "companies", id = g ? g[1] : c ? c[1] : "";
      if (!id) return [];
      return [{ url: `https://cdn.jobylon.com/jobs/${kind}/${id}/embed/v2/?target=jobylon-jobs-widget&page_size=1000`, html: true, pick: (d) => extractJobylon(d && d.__html) },
        ...(kind === "companies" ? [{ url: `https://emp.jobylon.com/companies/${id}/`, html: true, optional: true, pick: (d) => extractJobylonLinks(d && d.__html) }] : [])];
    }
    case "eightfold": {
      const [hRaw, domRaw] = s.split("|");
      const host = hRaw.includes(".") ? hostish(hRaw).split("/")[0] : `${hRaw}.eightfold.ai`;
      return [{ url: `https://${host}/careers`, custom: async (ctx) => {
        let domain = (domRaw || "").trim();
        if (!domain) {
          const p = await ctx.get(`https://${host}/careers`, { accept: "text/html" });
          if (p.ok) domain = ((p.text.match(/_EF_GROUP_ID\s*=\s*["']([^"']+)["']/) || p.text.match(/"domain"\s*:\s*"([a-z0-9.-]+\.[a-z]{2,})"/i) || [])[1] || "");
        }
        if (!domain) domain = `${host.split(".")[0].replace(/^(explore|jobs|careers|apply)$/, host.split(".")[2] || "")}.com`;
        // Older apply/v2 API pages 100 at a time; fall back to the newer pcsx search (10/page).
        const out = [], seen = new Set();
        const add = (list) => { let n = 0; for (const j of list || []) if (j.id && !seen.has(j.id)) { seen.add(j.id); out.push(j); n++; } return n; };
        let total = Infinity;
        for (let start = 0; start < Math.min(total, 1500); start += 100) {
          const r = await ctx.get(`https://${host}/api/apply/v2/jobs?domain=${encodeURIComponent(domain)}&start=${start}&num=100&sort_by=timestamp`);
          if (!r.ok) break; const d = r.json(); const list = eightfoldPositions(d, host); if (!list) break;
          if (Number.isFinite(Number(d && d.count))) total = Number(d.count);
          if (!add(list)) break;
        }
        if (out.length) return out;
        total = Infinity; let ok = false;
        for (let start = 0; start < Math.min(total, 600); start += 10) {
          const r = await ctx.get(`https://${host}/api/pcsx/search?domain=${encodeURIComponent(domain)}&query=&location=&start=${start}`);
          if (!r.ok) break; const d = r.json(); const list = eightfoldPositions(d, host); if (!list) break; ok = true;
          const c = d && d.data && Number(d.data.count); if (Number.isFinite(c)) total = c;
          if (!add(list)) break;
        }
        return out.length || ok ? out : null;
      } }];
    }
    case "oraclecloud": {
      const cfg = parseOracleSlug(s); if (!cfg) return [];
      const base = `https://${cfg.host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions`;
      const q = (off) => `${base}?onlyData=true&expand=requisitionList.secondaryLocations&finder=${encodeURIComponent(`findReqs;siteNumber=${cfg.site},limit=25,offset=${off}${cfg.locationId ? `,locationId=${cfg.locationId}` : ""},sortBy=POSTING_DATES_DESC`)}`;
      return [{ url: q(0), custom: async (ctx) => {
        const out = [], seen = new Set(); let total = Infinity, first = true;
        for (let off = 0; off < Math.min(total, 1000); off += 25) {
          const r = await ctx.get(q(off));
          if (!r.ok) return first ? null : out;
          const d = r.json(); const rows = oracleRows(d, cfg); if (!rows) return first ? null : out;
          first = false; const t = oracleTotal(d); if (t != null) total = t;
          let added = 0; for (const j of rows) if (!seen.has(j.id)) { seen.add(j.id); out.push(j); added++; }
          if (!added || rows.length < 25) break;
        }
        return out;
      } }];
    }
    case "successfactors": {
      const t = hostish(s); const [host, ...rest] = t.split("/"); const prefix = rest.length ? "/" + rest.join("/") : "";
      const base = `https://${host}${prefix}`;
      return [{ url: `${base}/search/`, custom: async (ctx) => {
        const seen = new Set(), out = []; const add = (list) => { let n = 0; for (const j of list || []) if (!seen.has(j.url)) { seen.add(j.url); out.push(j); n++; } return n; };
        // 1) RMK tile fragment
        let anyOk = false;
        for (let row = 0; row < 2000;) {
          const r = await ctx.get(`${base}/tile-search-results/?q=&sortColumn=referencedate&sortDirection=desc&startrow=${row}`, { accept: "text/html" });
          if (!r.ok) break; anyOk = true; const list = extractSfTiles(r.text, `https://${host}`); const n = add(list);
          if (!n) break; row += list.length;
        }
        if (out.length) return out;
        // 2) CSB JSON API, per advertised locale
        const page = await ctx.get(`${base}/search/?q=`, { accept: "text/html" });
        const locales = (page.ok ? sfLocales(page.text) : []).concat(["en_US", "en_GB", "de_DE"]).filter((v, i, a) => a.indexOf(v) === i).slice(0, 5);
        for (const loc of locales) {
          for (let pn = 0; pn < 60; pn++) {
            const r = await ctx.get(`${base}/services/recruiting/v1/jobs`, { method: "POST", accept: "application/json", headers: { Origin: `https://${host}`, Referer: `${base}/search/` },
              body: { locale: loc, pageNumber: pn, sortBy: "recent", keywords: "", location: "", facetFilters: {}, brand: "", skills: [], categoryId: 0, alertId: "", rcmCandidateId: "" } });
            if (!r.ok) break; const d = r.json(); const list = sfCsbJobs(d, base, loc); if (!list) break; anyOk = true;
            if (!add(list) || list.length < 10) break;
          }
        }
        if (out.length) return out;
        // 3) classic search results page
        if (page.ok) {
          add(extractSfSearch(page.text, `https://${host}`));
          for (let row = 25; out.length && row < 1000; row += 25) {
            const r = await ctx.get(`${base}/search/?q=&startrow=${row}`, { accept: "text/html" }); if (!r.ok) break;
            if (!add(extractSfSearch(r.text, `https://${host}`))) break;
          }
        }
        return out.length || anyOk || page.ok ? out : null;
      } }];
    }
    case "skillshot": {
      const id = (hostish(s).match(/(\d+)/) || [])[1]; if (!id) return [];
      return [{ url: `https://www.skillshot.pl/users/${id}`, html: true, pick: (d) => extractSkillshot(d && d.__html) }];
    }
    case "erecruiter": {
      const cfg = (s.match(/cfg=([a-z0-9]+)/i) || [])[1] || (/^[a-z0-9]{16,}$/i.test(s) ? s : "");
      if (!cfg) return [];
      return [{ url: `https://skk.erecruiter.pl/Offers.aspx?cfg=${cfg}`, html: true, pick: (d) => extractErecruiter(d && d.__html, cfg) }];
    }
    default: return null;
  }
}