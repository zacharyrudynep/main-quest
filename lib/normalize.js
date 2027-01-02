// lib/normalize.js — server+client ATS job normalizer, extracted verbatim from
// pages/index.js so the client, the /api/jobs/ats route, and the snapshot cron all
// produce IDENTICAL job objects. No browser APIs are used (verified).

const US_STATE_ABBR={alabama:"AL",alaska:"AK",arizona:"AZ",arkansas:"AR",california:"CA",colorado:"CO",connecticut:"CT",delaware:"DE",florida:"FL",georgia:"GA",hawaii:"HI",idaho:"ID",illinois:"IL",indiana:"IN",iowa:"IA",kansas:"KS",kentucky:"KY",louisiana:"LA",maine:"ME",maryland:"MD",massachusetts:"MA",michigan:"MI",minnesota:"MN",mississippi:"MS",missouri:"MO",montana:"MT",nebraska:"NE",nevada:"NV","new hampshire":"NH","new jersey":"NJ","new mexico":"NM","new york":"NY","north carolina":"NC","north dakota":"ND",ohio:"OH",oklahoma:"OK",oregon:"OR",pennsylvania:"PA","rhode island":"RI","south carolina":"SC","south dakota":"SD",tennessee:"TN",texas:"TX",utah:"UT",vermont:"VT",virginia:"VA",washington:"WA","west virginia":"WV",wisconsin:"WI",wyoming:"WY","district of columbia":"DC",ontario:"ON",quebec:"QC","british columbia":"BC",alberta:"AB",manitoba:"MB",saskatchewan:"SK","nova scotia":"NS","new brunswick":"NB","newfoundland and labrador":"NL","prince edward island":"PE"};

const fmt=v=>{ if(v==null) return ""; const n=Number(v); if(!isFinite(n)) return ""; return n>=1000?`$${Math.round(n/1000)}K`:`$${n}`; };

function ashbySalary(comp){
  if(!comp) return "";
  // 1. Cleanest: the scrapeable salary summary, e.g. "$81K - $87K"
  if(comp.scrapeableCompensationSalarySummary) return comp.scrapeableCompensationSalarySummary;
  // 2. Look for a Salary component inside the tiers or summary components.
  const pools=[];
  if(Array.isArray(comp.summaryComponents)) pools.push(comp.summaryComponents);
  if(Array.isArray(comp.compensationTiers)) for(const t of comp.compensationTiers){ if(Array.isArray(t.components)) pools.push(t.components); }
  for(const pool of pools){
    const sal=pool.find(c=>c && c.compensationType==="Salary" && (c.minValue||c.maxValue));
    if(sal){
      const fmt=v=>{ if(v==null) return ""; const n=Number(v); if(!isFinite(n)) return ""; return n>=1000?`$${Math.round(n/1000)}K`:`$${n}`; };
      const lo=fmt(sal.minValue), hi=fmt(sal.maxValue);
      if(lo&&hi&&lo!==hi) return `${lo} \u2013 ${hi}`;
      if(lo||hi) return lo||hi;
    }
  }
  // 3. Fall back to the tier summary if it mentions a dollar figure.
  if(comp.compensationTierSummary && /\$/.test(comp.compensationTierSummary)) return comp.compensationTierSummary;
  return "";
}

function parseWorkdayPosted(txt){
  const s=(txt||"").toLowerCase();
  if(!s) return null;                                   // no text → undated, don't invent "today"
  if(/today|just posted/.test(s)) return Date.now();
  if(/yesterday/.test(s)) return Date.now()-86400000;
  const m=s.match(/(\d+)\+?\s*day/);
  if(m) return Date.now()-parseInt(m[1],10)*86400000;
  const mo=s.match(/(\d+)\+?\s*month/);
  if(mo) return Date.now()-parseInt(mo[1],10)*30*86400000;
  return null;                                          // unrecognized text → undated
}

// Return the first VALID timestamp (ms) from the candidates, or null if none.
// Deliberately has NO Date.now() fallback: when an ATS gives us no real posting
// date we leave the job undated (posted:null) instead of stamping it with the
// time our crawler pulled it — which is what made jobs show a "posted" date that
// doesn't appear on the actual listing, and flood the Newest sort.
function pickDate(...vals){
  const now=Date.now();
  for(const v of vals){
    if(v==null||v==="") continue;
    const t=(typeof v==="number")?v:new Date(v).getTime();
    if(Number.isFinite(t) && t>0 && t<=now+86400000) return t;  // allow ≤1d clock skew, reject junk/future
  }
  return null;
}

function locationLabel(loc){
  const raw=(loc||"").trim();
  if(!raw) return "Other";
  if(/remote|distributed|anywhere|work from home|wfh/i.test(raw)) return "Remote";
  // Split on commas; keep city + state-ish, drop country.
  const parts=raw.split(/[,\u2022\/|]+/).map(s=>s.trim()).filter(Boolean);
  if(!parts.length) return "Other";
  const dropCountry=/^(usa|u\.s\.a?\.?|united states|canada|remote)$/i;
  const kept=parts.filter(p=>!dropCountry.test(p));
  const use=kept.length?kept:parts;
  let city=use[0]||"";
  let region=use[1]||"";
  // Normalize a full state name to its abbreviation.
  const regAbbr=US_STATE_ABBR[region.toLowerCase()];
  if(regAbbr) region=regAbbr;
  else if(region.length>2){ const c=US_STATE_ABBR[region.toLowerCase()]; if(c) region=c; }
  // If city itself is a full state name with no region, just show the state.
  if(!region && US_STATE_ABBR[city.toLowerCase()]) return city;
  const out=[city,region].filter(Boolean).join(", ");
  return out||"Other";
}

function parseJobSections(html,plainText){
  const out={summary:"",responsibilities:[],requirements:[]};
  if(!html&&!plainText)return out;
  // Decode HTML entities first (some ATS double-encode their HTML)
  if(html)html=html.replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&#x27;/g,"'").replace(/&apos;/g,"'").replace(/&amp;/g,"&").replace(/&nbsp;/g," ").replace(/&mdash;/g,"\u2014").replace(/&ndash;/g,"\u2013").replace(/&rsquo;/g,"’").replace(/&hellip;/g,"\u2026").replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(+n));
  // Pull <li> items grouped by the nearest preceding heading
  const liItems=[];
  if(html){
    // Split on headings to find section context
    const sections=html.split(/<(?:h[1-6]|strong|b)[^>]*>/i);
    for(const sec of sections){
      const headMatch=sec.slice(0,80).replace(/<[^>]+>/g," ").toLowerCase();
      const lis=[...sec.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map(m=>m[1].replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim()).filter(t=>t.length>3&&t.length<300);
      if(lis.length){
        const isReq=/require|qualif|you have|you'll need|skills|experience|must have|looking for/i.test(headMatch);
        const isResp=/responsib|what you|you will|role|duties|day.to.day|about the/i.test(headMatch);
        for(const li of lis){
          if(isReq)out.requirements.push(li);
          else if(isResp)out.responsibilities.push(li);
          else liItems.push(li);
        }
      }
    }
  }
  // If nothing was categorized but we have loose <li>, use keyword heuristics
  if(out.responsibilities.length===0&&out.requirements.length===0&&liItems.length===0&&html){
    const allLis=[...html.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)].map(m=>m[1].replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim()).filter(t=>t.length>3&&t.length<300);
    allLis.forEach(li=>{
      if(/\b(year|experience|degree|proficien|knowledge of|familiar|expert|strong|ability to|bachelor|skill)\b/i.test(li))out.requirements.push(li);
      else out.responsibilities.push(li);
    });
  } else {
    // distribute uncategorized list items into responsibilities by default
    liItems.forEach(li=>out.responsibilities.push(li));
  }
  // Cap list lengths
  out.responsibilities=out.responsibilities.slice(0,8);
  out.requirements=out.requirements.slice(0,8);
  // Summary = first meaningful paragraph of plain text
  if(plainText){
    const firstPara=plainText.split(/(?<=[.!?])\s+/).slice(0,3).join(" ");
    out.summary=firstPara.slice(0,240);
  }
  return out;
}

// ── Early-career signals ───────────────────────────────────────────────────────────────
// Read from the title and the (English) description:
//   yearsMin      the most years of experience the posting REQUIRES ("3+ years of
//                 experience", "2-4 years in games"); "preferred"/"bonus" mentions are ignored.
//   needsShipped  asks for a shipped title ("shipped at least one AAA title"), unless that
//                 sentence says it's a plus / preferred.
//   juniorFriendly not a senior/lead title, and: an entry-level title (junior, associate,
//                 graduate, intern, "Engineer I"…), an internship, entry-level wording
//                 ("new grads welcome", "no experience required"), or asks for ≤ 2 years.
const _JR_OPTIONAL=/\b(plus|bonus|prefer|preferred|preferably|ideally|nice to have|nice-to-have|desirable|advantage|asset)\b/i;
const _JR_SENIOR=/\b(senior|sr\.?|lead|principal|staff|director|head of|manager|vp|chief|architect|expert)\b/i;
const _JR_ENTRY_TITLE=/\b(junior|jr\.?|entry[- ]level|graduate|grad|trainee|apprentice(ship)?|intern(ship)?|co-?op|associate|assistant)\b|\b(i|1)\s*$|\blevel\s*(i|1)\b/i;
const _JR_ENTRY_TEXT=/\b(entry[- ]level (role|position|opportunity)|new grad(uate)?s?\b|recent (college |university )?grad(uate)?s?|graduate (program|programme|scheme|role)|early[- ]career|no (prior |previous |professional |industry )?experience (is )?(required|necessary|needed)|0\s*(-|–|to)\s*[12]\s*years?|first (role|job) in (the )?(games?|industry))/i;
const _JR_SHIPPED=/\bshipped\b[^.;\n]{0,40}\b(titles?|games?|products?)\b|\b(titles?|games?)\b[^.;\n]{0,20}\bshipped\b|\bfull (game |product |development )?(dev(elopment)? )?cycle\b/i;
function juniorSignals(title,body,jobType,rawHtml){
  const t=String(title||""); const b=String(body||"").slice(0,8000);
  // Judge requirement lines one at a time (a bullet saying "...is a plus" must not hide the
  // bullet next to it), so split the HTML on list items / paragraphs / line breaks first.
  const html=String(rawHtml||"").slice(0,30000);
  const lines=(html?html.replace(/&lt;/g,"<").replace(/&gt;/g,">").split(/<\/(?:li|p|h\d|div|tr)>|<br\s*\/?>/i).map(x=>x.replace(/<[^>]+>/g," ").replace(/&[a-z#0-9]+;/gi," ").replace(/\s+/g," ").trim()):[b])
    .flatMap(x=>x.split(/(?<=[.;!?])\s+|\n+/)).filter(Boolean);
  let yearsMin=null;
  const re=/(?:at least|minimum(?: of)?|min\.?)?\s*\b(\d{1,2})\s*\+?\s*(?:(?:-|–|to)\s*(\d{1,2})\s*\+?\s*)?(?:years?|yrs?)\b([^.;\n]{0,70})/gi;
  for(const sent of lines){
    if(_JR_OPTIONAL.test(sent)) continue;
    let m; re.lastIndex=0;
    while((m=re.exec(sent))){
      const n=parseInt(m[1],10); if(!(n>=0&&n<=15)) continue;
      if(/^\s*(ago|old)\b/i.test(m[3])) continue; // "founded 10 years ago" 
      if(!/experien|industry|professional|shipping|games?|develop|working|role|position|field/i.test(m[3]+" "+sent.slice(0,m.index))) continue;
      yearsMin=yearsMin==null?n:Math.max(yearsMin,n);
    }
  }
  let needsShipped=false;
  for(const sent of lines) if(_JR_SHIPPED.test(sent)&&!_JR_OPTIONAL.test(sent)){ needsShipped=true; break; }
  const senior=_JR_SENIOR.test(t)&&!/\bassociate\b/i.test(t.replace(/associate (director|manager)/i,""));
  const entryTitle=!senior&&_JR_ENTRY_TITLE.test(t)&&!/associate (director|manager|principal)/i.test(t);
  const entryText=_JR_ENTRY_TEXT.test(b);
  const juniorFriendly=!senior&&(entryTitle||jobType==="Internship"||entryText||(yearsMin!=null&&yearsMin<=2));
  return { yearsMin, needsShipped, juniorFriendly, entryTitle, entryText };
}

export function normalizeATSJob(raw, platform, company, stateKey, slug) {
  const decodeEntities = h => (h||"")
    .replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&#x27;/g,"'").replace(/&apos;/g,"'")
    .replace(/&amp;/g,"&").replace(/&nbsp;/g," ").replace(/&mdash;/g,"\u2014").replace(/&ndash;/g,"\u2013").replace(/&rsquo;/g,"’").replace(/&lsquo;/g,"\u2018").replace(/&ldquo;/g,"\u201c").replace(/&rdquo;/g,"\u201d").replace(/&hellip;/g,"\u2026").replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(+n));
  const stripHtml = h => decodeEntities(h||"").replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim();
  const guessExp = t => { const tl=(t||"").toLowerCase(); if(/director|head of|vp/.test(tl))return"Director"; if(/principal/.test(tl))return"Principal"; if(/\blead\b/.test(tl))return"Lead"; if(/senior|sr\./.test(tl))return"Senior"; if(/junior|jr\.|entry|\bintern\b|internship|\bco-?op\b|\bgraduate\b|\btrainee\b|\bapprentice/.test(tl))return"Entry Level"; return"Mid Level"; };
  let title="", url="", body="", loc="", updated=null, salary="Salary not listed", rawHtml="";

  if(platform==="greenhouse"){
    title=raw.title||""; url=raw.absolute_url||company.url; rawHtml=raw.content||""; body=stripHtml(rawHtml);
    // Greenhouse's PUBLIC board API only returns `updated_at` (last-edited), never a true
    // original post date (first_published_at lives in the authenticated Harvest API). Since
    // actively-managed boards edit postings constantly, updated_at is ~today for most jobs —
    // which is NOT when they were posted. So we use ONLY a genuine original-post field if one
    // is ever present, and otherwise leave the job undated; the first-seen tracker then dates
    // newly-appearing Greenhouse jobs by when we pull them, instead of showing an edit date.
    loc=raw.location?.name||""; updated=pickDate(raw.first_published,raw.first_published_at); // public API field is `first_published` (verified live); `_at` kept as a harmless fallback
    // Greenhouse pay-transparency ranges, when present.
    if(Array.isArray(raw.pay_input_ranges)&&raw.pay_input_ranges.length){
      const pr=raw.pay_input_ranges[0];
      const fmt=v=>{const n=Number(v);return isFinite(n)?(n>=1000?`$${Math.round(n/1000)}K`:`$${n}`):"";};
      const lo=fmt(pr.min_cents/100),hi=fmt(pr.max_cents/100);
      if(lo&&hi&&lo!==hi) salary=`${lo} \u2013 ${hi}`; else if(lo||hi) salary=lo||hi;
    }
  } else if(platform==="lever"){
    title=raw.text||""; url=raw.hostedUrl||raw.applyUrl||company.url; rawHtml=raw.description||raw.descriptionPlain||""; body=stripHtml(raw.descriptionPlain||raw.description||"");
    loc=raw.categories?.location||""; updated=pickDate(raw.createdAt);
  } else if(platform==="ashby"){
    title=raw.title||""; url=raw.jobUrl||raw.applyUrl||company.url; rawHtml=raw.descriptionHtml||raw.descriptionPlain||""; body=stripHtml(rawHtml)||raw.descriptionPlain||"";
    loc=raw.location||[raw.address?.postalAddress?.addressLocality,raw.address?.postalAddress?.addressRegion].filter(Boolean).join(", ")||"";
    updated=pickDate(raw.publishedAt);
    salary=ashbySalary(raw.compensation)||ashbySalary(raw._boardCompensation)||salary;
  } else if(platform==="workable"){
    title=raw.title||""; url=raw.url||raw.application_url||company.url; rawHtml=raw.description||""; body=stripHtml(rawHtml);
    loc=raw.location?.location_str||raw.city||""; updated=pickDate(raw.published_on);
  } else if(platform==="smartrecruiters"){
    title=raw.name||"";
    // Correct public posting URL: jobs.smartrecruiters.com/{companyIdentifier}/{postingId}
    const srCompany=raw.company?.identifier||"";
    url=(raw.id&&srCompany&&`https://jobs.smartrecruiters.com/${srCompany}/${raw.id}`)||raw.applyUrl||raw.jobAdUrl||company.url;
    rawHtml=raw.jobAd?.sections?.jobDescription?.text||""; body=stripHtml(rawHtml);
    // SmartRecruiters region can be a 2-letter code (CA) or full name (California).
    loc=[raw.location?.city,raw.location?.region].filter(Boolean).join(", "); updated=pickDate(raw.releasedDate);
  } else if(platform==="recruitee"){
    title=raw.title||""; url=raw.careers_url||raw.url||company.url; rawHtml=raw.description||""; body=stripHtml(rawHtml);
    loc=raw.location||raw.city||""; updated=pickDate(raw.published_at);
  } else if(platform==="applytojob"){
    title=raw.title||raw.name||""; url=raw.board_url||raw.apply_url||company.url; rawHtml=raw.description||""; body=stripHtml(rawHtml);
    loc=[raw.city,raw.state].filter(Boolean).join(", ")||raw.location||""; updated=pickDate(raw.original_open_date,raw.created_at);
    if(raw.minimum_salary&&raw.maximum_salary) salary=`$${raw.minimum_salary} \u2013 $${raw.maximum_salary}`;
  } else if(platform==="bamboohr"){
    title=raw.jobOpeningName||raw.title||""; url=(raw.id&&slug)?`https://${slug}.bamboohr.com/careers/${raw.id}`:company.url; rawHtml=raw.description||""; body=stripHtml(rawHtml);
    loc=raw.location?(typeof raw.location==="string"?raw.location:[raw.location.city,raw.location.state].filter(Boolean).join(", ")):""; updated=pickDate(raw.datePosted);
  } else if(platform==="paylocity"){
    title=raw.title||raw.jobTitle||raw.name||""; url=raw.url||raw.applyUrl||company.url; rawHtml=raw.description||raw.jobDescription||""; body=stripHtml(rawHtml);
    loc=[raw.city,raw.state].filter(Boolean).join(", ")||raw.location||""; updated=pickDate(raw.postedDate,raw.datePosted);
  } else if(platform==="jobvite"){
    title=raw.title||raw.jobTitle||""; url=raw.detailUrl||raw.applyUrl||raw.url||company.url; rawHtml=raw.description||raw.jobDescription||""; body=stripHtml(rawHtml);
    loc=raw.location||[raw.city,raw.state].filter(Boolean).join(", ")||""; updated=pickDate(raw.date,raw.postedDate);
  } else if(platform==="personio"){
    title=raw.name||""; url=raw.jobUrl||((slug&&raw.id)?`https://${slug}.jobs.personio.com/job/${raw.id}`:company.url); rawHtml=raw.description||""; body=stripHtml(rawHtml);
    loc=raw.office||""; updated=pickDate(raw.createdAt);
  } else if(platform==="rippling"){
    title=raw.name||raw.title||"";
    // Public apply URL from the listing; fall back to the company page.
    url=raw.url||raw.jobUrl||raw.applyUrl||company.url;
    // Rippling listings don't include descriptions; body stays empty (details
    // require a per-job call we skip). workLocation is a rich object.
    rawHtml=raw.description||"";
    body=stripHtml(rawHtml);
    const wl=raw.workLocation||raw.location||(Array.isArray(raw.locations)&&raw.locations[0])||{};
    loc=(typeof wl==="string"?wl:(wl.label||wl.name||[wl.city,wl.state,wl.country].filter(Boolean).join(", ")))||"";
    updated=pickDate(raw.createdAt,raw.postedAt); // NOT updatedAt — an edit date, which made old jobs look posted today
  } else if(platform==="breezy"){
    title=raw.name||raw.title||"";
    // Public posting URL — Breezy provides `url` on each posting.
    url=raw.url||raw.careersUrl||((slug&&(raw.friendly_id||raw._id))?`https://${slug}.breezy.hr/p/${raw.friendly_id||raw._id}`:company.url);
    rawHtml=raw.description||""; body=stripHtml(rawHtml);
    // Location can be a string or an object {name,city,state,country}.
    const bl=raw.location||{};
    loc=(typeof bl==="string"?bl:(bl.name||[bl.city,bl.state,bl.country_name||bl.country].filter(Boolean).join(", ")))||"";
    updated=pickDate(raw.published_date,raw.creation_date); // NOT updated_date — an edit date, which made old jobs look posted today
  } else if(platform==="avature"){
    // Avature search-result cards (EA): title, link, location, department. No posting
    // date in the listing, so these are dated by the first-seen tracker.
    title=raw.title||""; url=raw.url||company.url; rawHtml=""; body="";
    loc=raw.location||"";
    updated=null;
  } else if(platform==="phenom"){
    // Phenom (Blizzard): embedded search JSON. Titles often repeat the game and office
    // ("Producer | Overwatch | Irvine, CA") — drop the trailing office segment.
    const parts=String(raw.title||"").split("|").map(s=>s.trim()).filter(Boolean);
    const city=String(raw.city||"").toLowerCase();
    while(parts.length>1 && city && parts[parts.length-1].toLowerCase().includes(city)) parts.pop();
    title=parts.join(" · ");
    const base=raw.__phenomBase||"";
    const slugPart=String(raw.title||"").replace(/[^A-Za-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,90);
    url=(base&&raw.jobId)?`https://${base}/job/${encodeURIComponent(raw.jobId)}/${slugPart}`:(company.url||"");
    rawHtml=""; body=raw.descriptionTeaser||"";
    loc=raw.cityStateCountry||raw.location||[raw.city,raw.state,raw.country].filter(Boolean).join(", ");
    if(raw.isMultiLocation && Array.isArray(raw.multi_location) && raw.multi_location.length>1) loc=`${loc} (+${raw.multi_location.length-1} more)`;
    updated=pickDate(raw.postedDate,raw.dateCreated);
  } else if(["dover","eightfold","erecruiter","herp","homerun","jobylon","manatal","oraclecloud","skillshot","successfactors","talentlyft","zohorecruit"].includes(platform)){
    // MORE_PLATFORMS_NORMALIZED: lib/atsMore.js already returns one simple shape for these platforms —
    // {id,title,url,location,workplace,postedDate,department,employmentType,description,salary}.
    title=raw.title||""; url=raw.url||company.url; rawHtml=raw.description||""; body=stripHtml(rawHtml);
    loc=raw.location||"";
    if(raw.workplace==="remote") loc=loc?`${loc} (Remote)`:"Remote"; else if(raw.workplace==="hybrid") loc=loc?`${loc} (Hybrid)`:"Hybrid";
    if(raw.salary) salary=raw.salary;
    updated=pickDate(raw.postedDate);
  } else if(platform==="humi"){
    // Humi board ({slug}.applytojobs.ca), parsed from the page: title, link, location,
    // remote/hybrid, department and the posted date shown on the board. No description.
    title=raw.title||""; url=raw.url||company.url; rawHtml=""; body="";
    loc=raw.location||"";
    if(raw.workplace==="remote") loc=loc?`${loc} (Remote)`:"Remote"; else if(raw.workplace==="hybrid") loc=loc?`${loc} (Hybrid)`:"Hybrid";
    updated=pickDate(raw.postedDate);
  } else if(platform==="leapsome"){
    // Leapsome board (jobs.leapsome.com/{slug}), parsed from the page: title, link, department,
    // location, On-site/Hybrid/Remote and the published salary band. No posting date.
    title=raw.title||""; url=raw.url||company.url; rawHtml=""; body="";
    loc=raw.location||"";
    if(raw.workplace==="remote") loc=loc?`${loc} (Remote)`:"Remote"; else if(raw.workplace==="hybrid") loc=loc?`${loc} (Hybrid)`:"Hybrid";
    if(raw.salary) salary=raw.salary;
    updated=null;
  } else if(platform==="hibob"){
    // HiBob careers site ({tenant}.careers.hibob.com/api/job-ad): title, link, full description
    // (assembled from the ad's sections), location, workplace type, publish date.
    title=raw.title||""; url=raw.url||company.url; rawHtml=raw.description||""; body=stripHtml(rawHtml);
    loc=raw.location||"";
    if(/remote/.test(raw.workplace||"")) loc=loc?`${loc} (Remote)`:"Remote"; else if(/hybrid/.test(raw.workplace||"")) loc=loc?`${loc} (Hybrid)`:"Hybrid";
    updated=pickDate(raw.postedDate);
  } else if(platform==="gusto"){
    // Gusto board (jobs.gusto.com/boards/…), parsed from the page: title, link, location,
    // Remote, pay band. No description or posting date on the board.
    title=raw.title||""; url=raw.url||company.url; rawHtml=""; body="";
    loc=raw.location||""; if(raw.workplace==="remote") loc=loc?`${loc} (Remote)`:"Remote";
    if(raw.salary) salary=raw.salary;
    updated=null;
  } else if(platform==="pinpoint"){
    // Pinpoint postings.json: title, url, location{name,city,province}, workplace_type,
    // full description. No posting date → first-seen tracker.
    title=raw.title||""; url=raw.url||company.url; rawHtml=raw.description||""; body=stripHtml(rawHtml);
    const L=raw.location||{};
    const place=[L.city,L.province].filter(Boolean).join(", ")||(L.name&&!/^remote$/i.test(L.name)?L.name:"");
    const wt=String(raw.workplace_type||"").toLowerCase();
    loc = wt==="remote" ? (place?`${place} (Remote)`:"Remote") : wt==="hybrid" ? (place?`${place} (Hybrid)`:"Hybrid") : place;
    updated=null;
  } else if(platform==="hrmos"){
    // HRMOS board pages give title, link and (sometimes) the office — no posting date,
    // so these are dated by the first-seen tracker like other undated feeds.
    title=raw.title||""; url=raw.url||company.url; rawHtml=""; body="";
    loc=raw.location||"Japan";
    updated=null;
  } else if(platform==="teamtailor"){
    // TeamTailor via the career site's public RSS feed (the JSON API needs a key), parsed
    // in /api/jobs/ats into {title, link, pubDate, description, locations[], department,
    // remoteStatus}. pubDate is the real publish date.
    title=raw.title||"";
    url=raw.link||company.url;
    rawHtml=raw.description||""; body=stripHtml(rawHtml);
    const tl=Array.isArray(raw.locations)?raw.locations:[];
    loc=tl.map(l=>l&&(l.city?[l.city,l.country].filter(Boolean).join(", "):(l.name||""))).filter(Boolean).join(" / ");
    if(/fully|remote/i.test(raw.remoteStatus||"") && !/hybrid|none|onsite|on-site/i.test(raw.remoteStatus||"")) loc=loc?`${loc} (Remote)`:"Remote";
    else if(/hybrid/i.test(raw.remoteStatus||"")) loc=loc?`${loc} (Hybrid)`:"Hybrid";
    updated=pickDate(raw.pubDate);
  } else if(platform==="workday"){
    title=raw.title||"";
    // Full apply URL: the CXS host + the posting's externalPath (which already
    // includes the site segment). __wdHost is attached by the proxy.
    const host=raw.__wdHost||"";
    const path=raw.externalPath||"";
    // Some Workday tenants serve their PUBLIC careers on a vanity domain (e.g. Disney
    // → disneycareers.com), so the myworkdayjobs.com deep-link 404s ("invalid link").
    // For those, link to the studio's own careers page instead of a dead posting URL.
    const wdTenant=(host.match(/^https?:\/\/([^.]+)\./)||[])[1]||"";
    const WD_VANITY=new Set(["disney"]);
    url=raw.externalUrl||(WD_VANITY.has(wdTenant)?(company.url||""):((host&&path)?`${host}${path}`:(company.url||"")));
    // Listings don't include descriptions. The snapshot build fetches each posting's detail
    // once (lib/workdayDetails.js) and attaches it as __wdDetail: { d: description HTML,
    // s: posting start date, l: primary location, al: other locations }.
    const det=raw.__wdDetail||null;
    rawHtml=(det&&det.d)||""; body=rawHtml?stripHtml(rawHtml):"";
    // Location comes as locationsText, e.g. "Cedar Falls, IA" or "2 Locations" for
    // multi-site postings — the detail names them.
    loc=raw.locationsText||"";
    if(det&&det.l&&/^\d+\s+locations?$/i.test(loc)) loc=[det.l,...(Array.isArray(det.al)?det.al:[])].join(" / ");
    // The detail's startDate is the real posting date; the listing only has relative text
    // ("Posted 5 Days Ago" / "Posted 30+ Days Ago").
    const wdStart=det&&det.s?Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(det.s)?det.s+"T12:00:00Z":det.s):NaN;
    updated=Number.isFinite(wdStart)&&wdStart<=Date.now()+86400000?wdStart:parseWorkdayPosted(raw.postedOn);
  }

  // updated is null when the ATS gave us no genuine posting date — keep it null
  // (undated) rather than treating "unknown" as "posted today".
  const daysAgo = updated==null ? null : Math.floor((Date.now()-updated)/86400000);
  let isRemote=/remote|distributed|anywhere/i.test(title+" "+loc+" "+body.slice(0,200)); let isHybrid=false;
  // Structured employment type / remote flag when the ATS provides them (Ashby does).
  let jobType="Full-time";
  if(platform==="ashby"){
    if(raw.isRemote===true||raw.workplaceType==="Remote") isRemote=true;
    const et={FullTime:"Full-time",PartTime:"Part-time",Intern:"Internship",Contract:"Contract",Temporary:"Temporary"}[raw.employmentType];
    if(et) jobType=et;
  }
  if(platform==="personio"){
    const et={full_time:"Full-time","full-time":"Full-time",part_time:"Part-time","part-time":"Part-time",intern:"Internship",trainee:"Internship",temporary:"Temporary",contract:"Contract"}[(raw.employmentType||"").toLowerCase()];
    if(et) jobType=et;
  }
  if(platform==="rippling"){
    const wl=raw.workLocation||(Array.isArray(raw.locations)&&raw.locations[0])||{};
    const wt=(wl.workplaceType||raw.workplaceType||"").toLowerCase();
    if(wt==="remote") isRemote=true;
    else if(wt==="hybrid") isHybrid=true;
    const et={FULL_TIME:"Full-time",PART_TIME:"Part-time",INTERN:"Internship",CONTRACT:"Contract",TEMPORARY:"Temporary"}[(raw.employmentType||"").toUpperCase()];
    if(et) jobType=et;
  }
  if(platform==="breezy"){
    // Breezy `type` is an object like {id:"full_time",name:"Full-Time"}.
    const tn=((raw.type&&(raw.type.name||raw.type.id))||"").toLowerCase();
    const et={"full-time":"Full-time","full_time":"Full-time","part-time":"Part-time","part_time":"Part-time","contract":"Contract","contractor":"Contract","internship":"Internship","intern":"Internship","temporary":"Temporary","seasonal":"Temporary","volunteer":"Volunteer"}[tn];
    if(et) jobType=et;
    // Workplace/remote flags: `remote` boolean or location.is_remote, or category.
    const bl=raw.location||{};
    if(raw.remote===true||bl.is_remote===true||/remote/i.test(bl.name||"")) isRemote=true;
    if(/hybrid/i.test(bl.name||"")) isHybrid=true;
  }
  // Greenhouse/Lever/Workable/SmartRecruiters/Recruitee/etc. expose employment
  // type in assorted fields; check the common ones generically so Contract,
  // Part-time, Temporary and Internship get tagged (not just defaulted to Full-time).
  const typeMap={
    "full-time":"Full-time","full time":"Full-time","fulltime":"Full-time","full_time":"Full-time","permanent":"Full-time","regular":"Full-time",
    "part-time":"Part-time","part time":"Part-time","parttime":"Part-time","part_time":"Part-time",
    "contract":"Contract","contractor":"Contract","contract-to-hire":"Contract","fixed-term":"Contract","fixed term":"Contract","fixed_term":"Contract","freelance":"Contract","consultant":"Contract","b2b":"Contract",
    "temporary":"Temporary","temp":"Temporary","seasonal":"Temporary",
    "internship":"Internship","intern":"Internship","co-op":"Internship","coop":"Internship","apprentice":"Internship","apprenticeship":"Internship","working student":"Internship","trainee":"Internship",
    "volunteer":"Volunteer",
  };
  const mapType=(v)=>{ if(!v) return null; const k=String(v).toLowerCase().trim(); if(typeMap[k]) return typeMap[k]; for(const key in typeMap){ if(k.includes(key)) return typeMap[key]; } return null; };
  // Look through the fields different ATSes commonly use for employment type.
  const typeCandidates=[
    raw.employmentType, raw.employment_type, raw.type, raw.jobType, raw.job_type,
    raw.commitment, raw.contractType, raw.contract_type, raw.workType, raw.work_type,
    raw.category, raw.EmploymentType, raw.employmentIndicator,
    raw.type&&raw.type.name, raw.type&&raw.type.id,
    raw.categories&&raw.categories.commitment,
    raw.metadata&&Array.isArray(raw.metadata)&&(raw.metadata.find(m=>/employ|type|commit|contract/i.test(m.name||""))||{}).value,
    ...(Array.isArray(raw.custom_fields)?raw.custom_fields.filter(f=>/employ|type|commit|contract/i.test(f.name||f.title||"")).map(f=>f.value):[]),
    raw.custom_fields&&raw.custom_fields.employment_type,
  ];
  for(const cand of typeCandidates){ const t=mapType(cand); if(t){ jobType=t; break; } }

  // Title/location keyword fallback — catches types the ATS didn't put in a
  // field. We check title + location (reliable), and only scan the body for the
  // less ambiguous terms to avoid false hits like "employment contract" in a
  // full-time posting.
  const titleLoc=(title+" "+loc);
  if(/\bintern(ship)?\b|\bco-?op\b|\bapprentice/i.test(title)) jobType="Internship";
  else if(/\bpart[- ]?time\b/i.test(titleLoc)) jobType="Part-time";
  else if(/\b(contract|contractor|freelance|fixed[- ]term|contract[- ]to[- ]hire)\b/i.test(titleLoc)) jobType="Contract";
  else if(/\b(temporary|seasonal)\b/i.test(titleLoc)) jobType="Temporary";
  // Hybrid detection from location/workplace info.
  if(/\bhybrid\b/i.test(loc)||/\bhybrid\b/i.test(body.slice(0,300))) isHybrid=true;
  // try to find a salary range in the body if not provided
  if(salary==="Salary not listed"){
    const sm=body.match(/\$(\d[\d,]+)\s*[-\u2013]+\s*\$(\d[\d,]+)/);
    if(sm) salary=`$${parseInt(sm[1].replace(/,/g,"")).toLocaleString()} \u2013 $${parseInt(sm[2].replace(/,/g,"")).toLocaleString()}`;
  }
  const parsed=parseJobSections(rawHtml,body);
  const jr=juniorSignals(title,body,jobType,rawHtml);
  let experience=guessExp(title);
  if(experience==="Mid Level"&&(jr.entryText||jr.entryTitle||(jr.yearsMin!=null&&jr.yearsMin<=1))) experience="Entry Level";
  return {
    id:`ats-${platform}-${company.name}-${raw.id||raw.shortcode||raw.uuid||title.replace(/\s+/g,"")}`,
    title, company:company.name, url, applyUrl:url, state:stateKey,
    posted: updated==null ? null : new Date(updated),
    postedStr: updated==null ? "" : new Date(updated).toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"}),
    daysAgo, isNew: daysAgo!=null && daysAgo<3, isRemote, isHybrid, type:jobType, salary, email:company.email,
    experience, isVolunteer:false, isLive:true,
    // Early-career signals (see juniorSignals): minimum years of experience the posting asks
    // for (null = doesn't say), whether it requires a shipped title, and an overall
    // "junior-friendly" flag used by the Early Career filters.
    yearsMin:jr.yearsMin, needsShipped:jr.needsShipped, juniorFriendly:jr.juniorFriendly,
    summary:(parsed.summary||body.slice(0,240)).trim()+((parsed.summary||body).length>240?"\u2026":""),
    fullDescription:body.slice(0,2000),
    responsibilities:parsed.responsibilities, requirements:parsed.requirements, location:loc, locationLabel:locationLabel(loc),
  };
}