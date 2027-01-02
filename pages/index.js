import Head from "next/head";
import Link from "next/link";
import { useState, useEffect, useLayoutEffect, useRef, useMemo, memo, useCallback, startTransition } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../lib/supabase";
import { ATS_STUDIOS } from "../lib/studios";
import { encodeJob } from "../lib/shareJob.js";
import { track, setAuthed, setUid } from "../lib/track";
import { downloadResumeDocx } from "../lib/resumeDocx";
import TailoredFile from "../components/TailoredFile";
import dynamic from "next/dynamic";
import { normalizeATSJob } from "../lib/normalize";
import { COMPANIES_DATA } from "../lib/companiesData";
import { onboardingComplete } from "../lib/entitlements";
import { getConsent, setConsent as setMqConsent } from "../lib/consent";
import YearWrapped, { fetchWrapped, markWrappedSeen, wrappedYear } from "../components/YearWrapped";

// Fire an account/security email (welcome, password-changed, device-check) for the current user.
// Slug for /companies/[slug] links — must match slugify() in lib/snapshot.js.
function _companySlug(name){ return String(name||"").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[^\w\s-]/g,"").trim().replace(/[\s_]+/g,"-").replace(/-+/g,"-").replace(/^-|-$/g,"").slice(0,120); }
async function notifyEmail(type){ try{ const { data }=await supabase.auth.getSession(); const tk=data&&data.session&&data.session.access_token; if(!tk) return; await fetch("/api/email/notify",{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${tk}`},body:JSON.stringify({type})}); }catch(e){} }
// Journey Mode globe is client-only (Three.js needs window), so load it without SSR.
const JourneyGlobe = dynamic(() => import("../components/JourneyGlobe"), { ssr: false });
const GlobeHeatmap = dynamic(() => import("../components/GlobeHeatmap"), { ssr: false });
// Journey Mode is hidden for now (code kept intact). Flip to true to bring it back.
const SHOW_JOURNEY_MODE = false;

// ── RESPONSIVE HOOK ────────────────────────────────────────────────────────────
function useIsMobile(bp=640) {
  const [mobile, setMobile] = useState(() => typeof window !== "undefined" ? window.innerWidth <= bp : false);
  useEffect(() => {
    const fn = () => setMobile(window.innerWidth <= bp);
    window.addEventListener("resize", fn);
    return () => window.removeEventListener("resize", fn);
  }, [bp]);
  return mobile;
}

// COMPANIES_DATA is imported from ../lib/companiesData

// Company → its full entry from COMPANIES_DATA (url, email, contact, registerInterest…),
// for the site / contact / email / register-interest buttons on each posting.
const COMPANY_META = (() => {
  const m = {};
  for (const states of Object.values(COMPANIES_DATA))
    for (const arr of Object.values(states))
      if (Array.isArray(arr)) for (const co of arr)
        if (co && co.name && !m[co.name]) m[co.name] = co;
  return m;
})();
// Titles that are evergreen talent-pool signups, not real roles — hidden from the board.
const _EVERGREEN_RE = /talent community|talent network|talent pool|talent connect|general application|spontaneous application|open application|general interest|future opportunit|join our talent/i;
// Roles outside this board's game-industry focus that were cluttering the listings.
const _OFFTOPIC_RE = /\b(sales (executive|rep|representative|manager|associate|director|lead|specialist)|strategic sales|account executive|business development|screenwriter|scriptwriter|copywriter|content writer|novel writer)\b/i;
const _isEvergreen = (job) => { const t=(job&&job.title)||""; return _EVERGREEN_RE.test(t)||_OFFTOPIC_RE.test(t); };
// Manually suppressed individual postings, keyed by exact "Company||Title".
// Add a line here to hide a specific job without excluding its whole category.
const _BLOCKED_JOBS = new Set([
  "Crazy Maple Studio||Director, Brand Partnerships & Branded Content",
]);
const _isBlockedJob = (job) => !!job && _BLOCKED_JOBS.has(`${job.company}||${job.title}`);
// "Open application" postings (real ATS ones + synthetic register-interest cards).
const _OPENAPP_RE = /general application|spontaneous application|open application/i;
const _isOpenAppJob = (job) => !!(job && (job.isOpenApp || _OPENAPP_RE.test((job.title)||"")));
function _makeOpenAppJob(name, meta){
  let href=riLinkToHref(meta.registerInterestLink,name);
  if(!href && meta.emailApply && meta.email) href="mailto:"+meta.email;
  if(!href && meta.contact) href=meta.contact;
  const isMail=!!href&&href.startsWith("mailto:");
  const mailAddr=isMail?href.replace(/^mailto:/,"").split("?")[0]:"";
  return {id:`${name}-openapp`,title:"Open Application",company:name,url:href||meta.url||"",applyUrl:href||meta.url||"",email:mailAddr||meta.email||"",applyEmail:mailAddr,isEmailApply:isMail,isOpenApp:true,experience:"",type:"Full-time",salary:"",isRemote:false,isHybrid:false,posted:null,postedStr:"",daysAgo:0,isNew:false,isVolunteer:!!meta.volunteer,summary:isMail?`Submit an open application to ${name} — they invite you to email your resume to be considered for future roles.`:`Submit an open application to ${name}. They accept open applications and invite you to register interest for future openings.`,responsibilities:[],requirements:[]};
}

// ── EMAIL-APPLY JOBS ──────────────────────────────────────────────────────────
// Companies where the ONLY way to apply is by email. Each posting routes to a
// specific email address. These render as real cards with an "Apply by Email" button.
// What each company asks you to include in your application email (verbatim
// instructions from their careers page). Shown on the email-apply card so you
// send exactly what they want.
const EMAIL_SPECIFICS = {
  "81 Monkeys": "resume and/or portfolio",
  "Aether Studios": "resume, portfolio, cover letter",
  "Annapurna Interactive": "resume",
  "Autonomicity Games": "resume & portfolio",
  "Battle Creek Games": "resume and a cover letter explaining why you'd be a great fit for our team",
  "Blue Isle Studios": "samples of your work, cover letter and resume.",
  "Bluembo": "resume",
  "Break Away Games": "please email us your resume & include 'BreakAway Online Job Posting' in the subject line of your email",
  "Cards and Tankards": "a brief introduction and any relevant experience or portfolio materials",
  "Cloud Imperium Games": "resume & cover letter, a subject line detailing the location and position title you are applying for, what your ideal role is, what location interests you most, and why you would be a great fit for the team",
  "Core Loop": "Please only apply, if you are located in the UTC -3 - +3 time zones",
  "Crate Entertainment": "cover letter and resume",
  "Curious Media": "Send us your resume and portfolio",
  "Dapper Labs": "Cover these in any order. Use AI to draft. Resume optional. Link to anything you've shipped that you're proud of: code, writing, a working loop, a Notion page, a Figma file, a video. Show, don't tell.",
  "Deck Nine Games": "resume",
  "Dire Wolf Digital": "resume and cover letter",
  "Dragon Snacks Games": "resume & snack suggestions",
  "Enduring Games": "Resume / CV, Link(s) to portfolio and game credits, Tell us why you want to work with us.",
  "Forward XP": "Send us your resume",
  "Frame Interactive": "resume/CV and links to work samples/portfolio/website",
  "GAMERella": "resume and brief cover letter",
  "Game Artists": "send your resume",
  "Game Circus": "submit a resume",
  "Hidden Variable Studios": "resume, cover letter, portfolio, position name in subject line",
  "Infernozilla": "send us your resume and portfolio",
  "Innovated Studios": "Resume and brief introduction",
  "Koolhaus Games": "resume",
  "Look North World": "resume and portfolio pieces",
  "Loric Games": "Submit your resume and portfolio",
  "Made on Earth Games": "Send a short intro + 2-3 projects you're proud of",
  "Mega Cat Studios": "resume",
  "Meta 3D Studios": "Please send your resume and refer to the job title in the subject line.",
  "Metanaut Labs": "Your resume or LinkedIn profile, links to any relevant public work (GitHub, portfolio, live products), let us know where you found us and an interesting fact about you.",
  "Mighty Coconut": "send your resume/portfolio",
  "Mobius Digital": "resume, cover letter under one page, 3 references of people you've worked on designs with",
  "Monsarrat": "tell me how you have changed the world",
  "Muse Games": "send your portfolio, website, and resume",
  "Outact": "Tell us why you are awesome, and send us your bio and portfolio",
  "Owlchemy Labs": "What \"superpower\" can you bring to Owlchemy? What is something important to you when choosing a job?",
  "Paralune": "send your resume (and website/portfolio if applicable)",
  "Pixel Dash Studios": "send resume, cover letter, and any relevant portfolio materials",
  "Polymorph Games": "resume and cover letter",
  "Serenity Forge": "Your resume, cover letter (optional), any supplementary material/links that you think are relevant",
  "Shiver Entertainment": "Send Resumes",
  "Siege Camp": "resume and cover letter",
  "Skyborne Games": "Please include your cover letter, resume and portfolio or demo reel.",
  "Sound Games": "resume",
  "Squanch Games": "resume & portfolio",
  "Storm Flag Games": "resume",
  "SuperDuperSecret": "send us a message about what excites you about us, along with your resume and/or portfolio link",
  "Superbrothers": "resume, portfolio, references, a brief intro note and any relevant info",
  "Tactics Interactive": "resume and cover letter. Subject line = position title",
  "The Game Band": "resume and feel free to include any details about yourself that you'd like to share",
  "This Game Studio": "resume",
  "Tic Toc Games": "cover letter and resume",
  "Top Hat Studios": "We're particularly looking to hear from people with experience in the following fields: Business Development, QA (both technical and format certification focused), Production and Project Management, Marketing, PR, Media, and Influencer Relations, Creative Media Production (graphics and video), Engineering",
  "Traega Entertainment": "Let us know what you would like to bring to the team!",
  "Turning Wheel Games": "please email your resume, portfolio, and any additional materials. Put your desired role, followed by your name, in the subject line.",
  "Underwater Fire Games": "name, email, location, resume, portfolio",
  "VC Mobile Entertainment": "resume",
  "Vivix": "resume",
  "WDR Studios": "include the position title, your resume, cover letter, portfolio and any other valuable info you'd like us to look at!",
  "Yellow Brick Games": "Tell us why you'd be the ideal candidate by sending us a brief word of introduction, along with your resume and please indicate the position you are applying for in the subject line.",
  "Yotta Studios": "the subject as \"Your Legal Name + Position\" you wish to apply to. Please attach your updated portfolio or links to portfolio if you apply for an art position.",
  "Zephyr Workshop": "Work examples, an emphatic story about what you could offer us, or a letter on why you love us",
};

const EMAIL_APPLY_JOBS = {
  "Break Away Games": { jobs:[
    { title:"Programmer", applyEmail:"resumes0919a@breakawayltd.com", experience:"Mid Level", type:"Full-time", isRemote:false, summary:"Send your programmer resume to apply. Please include \u2018BreakAway Online Job Posting’ in the subject line of your email.", responsibilities:[], requirements:[] },
    { title:"Artist", applyEmail:"resumes0919b@breakawayltd.com", experience:"Mid Level", type:"Full-time", isRemote:false, summary:"Send your artist resume to apply. Please include \u2018BreakAway Online Job Posting’ in the subject line of your email.", responsibilities:[], requirements:[] },
    { title:"Audio/Video", applyEmail:"resumes0919e@breakawayltd.com", experience:"Mid Level", type:"Full-time", isRemote:false, summary:"Send your audio/video resume to apply. Please include \u2018BreakAway Online Job Posting’ in the subject line of your email.", responsibilities:[], requirements:[] },
    { title:"Marketing / Business Development", applyEmail:"resumes0919f@breakawayltd.com", experience:"Mid Level", type:"Full-time", isRemote:false, summary:"Send your marketing/biz-dev resume to apply. Please include \u2018BreakAway Online Job Posting’ in the subject line of your email.", responsibilities:[], requirements:[] },
    { title:"Game Tester", applyEmail:"resumes0919g@breakawayltd.com", experience:"Entry Level", type:"Full-time", isRemote:false, summary:"Send your game tester resume to apply. Please include \u2018BreakAway Online Job Posting’ in the subject line of your email.", responsibilities:[], requirements:[] },
  ]},
  "FarSight Studio": { jobs:[
    { title:"Programmer", applyEmail:"programmerjobs@farsightstudios.com", experience:"Mid Level", type:"Full-time", isRemote:false, summary:"We are always looking for talented well-rounded programmers at both junior and senior levels. You must possess strong programming skills and be capable of self-motivation with a superior work ethic to succeed at FarSight. All of our job openings require skill in C/C++. Email your resume to programmerjobs@farsightstudios.com.", responsibilities:[], requirements:["Bachelor's degree or equivalent","Self motivated, solid communicator","High quality deadline driven work","Able to give and receive constructive criticism","Proficiency in C++","Unreal Engine 4 experience including blueprints and C++ implementation"] },
    { title:"3D Artist", applyEmail:"artistjobs@farsightstudios.com", experience:"Mid Level", type:"Full-time", isRemote:false, summary:"We are also always on the lookout for well-rounded 3d artists at both junior and senior levels. You must be able to model and texture using 3DS Max and Maya. Traditional drawing skills are also highly valued. Skill at creating low to medium polygon models with efficient texture maps is vital. Applications must include a resume and portfolio (links and attachments are fine) to be considered. Email your resume to artistjobs@farsightstudios.com.", responsibilities:[], requirements:["Bachelor's degree or equivalent","Self motivated, solid communicator","High quality deadline driven work","Able to give and receive constructive criticism","3DS Max, Maya"] },
  ]},
};

// Promote the "Remote" bucket to its own TOP-LEVEL region (it used to live as a
// state under the US/Canada). All remote jobs are collected here, and remote-first
// companies show up under this single Remote tab.
COMPANIES_DATA["Remote"] = COMPANIES_DATA["Remote"] || { "Remote": [] };
for (const c of ["United States","Canada"]) {
  if (COMPANIES_DATA[c] && COMPANIES_DATA[c]["Remote"]) {
    COMPANIES_DATA["Remote"]["Remote"] = COMPANIES_DATA["Remote"]["Remote"].concat(COMPANIES_DATA[c]["Remote"]);
    delete COMPANIES_DATA[c]["Remote"];
  }
}
if (COMPANIES_DATA["Remote"] && COMPANIES_DATA["Remote"]["Remote"].length === 0) delete COMPANIES_DATA["Remote"];


// Position titles grouped into categories for the filter UI.
const TITLE_CATEGORIES = {
  "Design": ["Game Designer","Systems Designer","Level Designer","UI/UX Designer","Narrative Designer","Combat Designer","Quest Designer","Economy Designer","Technical Designer"],
  "Engineering": ["Software Engineer","Gameplay Programmer","Engine Programmer","Graphics Engineer","AI Programmer","Network Programmer","Backend Engineer","DevOps Engineer","Mobile Developer","Tools Programmer","Build Engineer"],
  "Art & Animation": ["Concept Artist","3D Artist","2D Artist","Character Artist","Environment Artist","Technical Artist","VFX Artist","Animator","Rigging Artist"],
  "Audio": ["Audio Designer","Sound Designer","SFX Artist","Composer","Audio Engineer","Music Composer"],
  "Production": ["Producer","Project Manager","Scrum Master","Product Manager"],
  "Quality Assurance": ["QA Tester","QA Analyst","QA Lead"],
  "Marketing/Business": ["Community Manager","Marketing Specialist","PR Manager","HR Manager","Recruiter","Finance Analyst","Business Analyst"],
  "Data": ["Data Analyst","Data Scientist","IT Support","System Administrator"],
};
// Alert-wizard role list — derived from TITLE_CATEGORIES so it always matches the profile & onboarding.
const JOB_CATS = Object.values(TITLE_CATEGORIES).flat();

const JOB_SUMMARIES = {"Game Designer":"Design engaging gameplay systems and player experiences.","Gameplay Programmer":"Build character controllers, physics, and combat mechanics in C++ or C#.","Software Engineer":"Build robust engine systems, tools, and runtime features.","Graphics Engineer":"Develop real-time rendering systems, shaders, and visual effects.","Level Designer":"Craft memorable spaces that guide players through gameplay.","Narrative Designer":"Shape stories through dialogue, quests, and worldbuilding.","3D Artist":"Create high-quality game-ready 3D assets.","2D Artist":"Create 2D art assets including UI, icons, and textures.","Concept Artist":"Define visual language through characters, environments, and props.","Technical Artist":"Bridge art and engineering via pipelines, shaders, and tools.","Character Artist":"Create detailed, game-ready character models and textures.","Environment Artist":"Build immersive, performance-optimized game environments.","Animator":"Bring characters to life through expressive game-ready animation.","VFX Artist":"Create stunning real-time visual effects for gameplay and cinematics.","UI/UX Designer":"Design intuitive interfaces that give players seamless access to systems.","Sound Designer":"Design and implement sounds that make the game world feel alive.","Composer":"Create adaptive musical scores that enhance gameplay and emotion.","Audio Engineer":"Implement and optimize audio systems using Wwise or FMOD.","Producer":"Keep teams aligned and production running smoothly from concept to launch.","Project Manager":"Own schedules, milestones, and cross-team communication.","Scrum Master":"Facilitate agile ceremonies and remove blockers across teams.","QA Tester":"Champion quality by finding and documenting bugs before players do.","QA Lead":"Lead QA strategy, test plans, and quality standards.","Build Engineer":"Design and maintain CI/CD pipelines and build systems.","Community Manager":"Bridge the studio and player community across all platforms.","Marketing Specialist":"Drive awareness and player acquisition through targeted campaigns.","PR Manager":"Manage press relationships and shape the studio's public narrative.","Data Analyst":"Turn player data into actionable insights.","Data Scientist":"Apply ML to telemetry, matchmaking, and monetization.","Product Manager":"Own the product roadmap and drive features from concept to launch.","AI Programmer":"Build sophisticated AI systems for NPCs, enemies, and simulation.","Backend Engineer":"Design and scale server infrastructure for online games.","DevOps Engineer":"Build and maintain reliable cloud infrastructure and deployments.","Mobile Developer":"Build performant game clients for iOS and Android.","IT Support":"Keep studio technology running and support team productivity.","System Administrator":"Manage studio networks, servers, and security.","HR Manager":"Lead people operations, culture, and talent programs.","Recruiter":"Find and bring exceptional talent into the studio.","Finance Analyst":"Support financial planning, forecasting, and reporting."};

const SENIOR_CATS = new Set(["Graphics Engineer","Technical Artist","AI Programmer","Gameplay Programmer","Build Engineer","System Administrator","Data Scientist","Product Manager","Finance Analyst","QA Lead","Producer","Project Manager","Scrum Master","Backend Engineer","DevOps Engineer"]);
const ENTRY_CATS = new Set(["QA Tester","Community Manager","2D Artist","Animator","Recruiter","IT Support"]);

function getExp(title, r) {
  if (SENIOR_CATS.has(title)) { const p=["Mid Level","Mid Level","Senior","Senior","Lead","Principal","Director"]; return p[Math.floor(r()*p.length)]; }
  if (ENTRY_CATS.has(title)) { const p=["Entry Level","Entry Level","Mid Level","Mid Level","Senior","Lead"]; return p[Math.floor(r()*p.length)]; }
  const p=["Entry Level","Mid Level","Mid Level","Senior","Senior","Lead"]; return p[Math.floor(r()*p.length)];
}

function seededRand(seed) { let s=seed; return ()=>{ s=(s*1664525+1013904223)&0xffffffff; return (s>>>0)/0xffffffff; }; }

function genJobs(company, stateKey) {
  // Email-apply seed jobs have no real company post date, so we DON'T fabricate one
  // (this used to stamp staggered "posted N days ago" dates). Undated = no "Posted" chip.
  const mkDate=()=>({posted:null,postedStr:"",daysAgo:null});
  // Email-apply jobs (e.g. BreakAway) — each posting routes to a specific email
  const ea = EMAIL_APPLY_JOBS[company.name];
  if (ea) return ea.jobs.map((j,i)=>{const dt=mkDate(i);return{ id:`${company.name}-ea-${i}`, title:j.title, company:company.name, url:company.url, applyUrl:company.url, state:stateKey, ...dt, isNew:false, isRemote:j.isRemote, type:j.type, salary:j.salary||"", email:j.applyEmail, applyEmail:j.applyEmail, experience:j.experience, isVolunteer:!!company.volunteer, isEmailApply:true, summary:j.summary, responsibilities:j.responsibilities||[], requirements:j.requirements||[] };});
  return []; // no fake jobs — companies show via ATS live data or contact buttons only
}


// Industry tier classifications (Indie / AA / AAA). Seeded from the company
// document plus confidently-known major studios. Companies not listed here
// show as "Unmarked" — extend this map to classify more over time.
// Industry tier / classification map, from the tier list document. A company
// can appear in more than one list (e.g. a big studio that also publishes);
// companyTier() resolves to a single primary tag by the priority order below.
// Industry tier now lives per-company in lib/companiesData.js (co.tier), editable
// in the admin company editor at /admin/companies. Build a name→tier lookup once,
// canonicalizing casing so "indie"/"Indie" etc. all resolve to the board's labels.
const _TIER_CANON = { aaa:"AAA", aa:"AA", indie:"Indie", publisher:"Publishers", publishers:"Publishers", outsourcing:"Outsourcing" };
const companyTierData = {};
for (const _states of Object.values(COMPANIES_DATA))
  for (const _cos of Object.values(_states))
    for (const _co of _cos)
      if (_co && _co.tier && !companyTierData[_co.name])
        companyTierData[_co.name] = _TIER_CANON[String(_co.tier).toLowerCase()] || _co.tier;
function companyTier(name){ return companyTierData[name] || null; }

// Build all job data once at module level
// Map of company name -> its registered "home" state (where it lives in
// COMPANIES_DATA). Used so remote/foreign/unknown jobs fall back to one place.
const companyHomeState = {};
for (const [country,states] of Object.entries(COMPANIES_DATA)) {
  for (const [state,companies] of Object.entries(states)) {
    for (const co of companies) { if(!companyHomeState[co.name]) companyHomeState[co.name]=state; }
  }
}

const ALL_JOBS_DATA = {};
for (const [country,states] of Object.entries(COMPANIES_DATA)) {
  ALL_JOBS_DATA[country] = {};
  for (const [state,companies] of Object.entries(states)) {
    ALL_JOBS_DATA[country][state] = {};
    for (const company of companies) {
      ALL_JOBS_DATA[country][state][company.name] = { ...company, jobs: genJobs(company, state) };
    }
  }
}

// ── UNIVERSAL ATS SYSTEM ──────────────────────────────────────────────────────
// Studios linked to their hiring platform (ATS). Each entry tells the app which
// public API to call. All 6 platforms below have free public JSON endpoints —
// no API key, no auth. Add studios here as you verify them (see the verify tool).
//
// Format:  "Studio Name": { platform: "greenhouse", slug: "theirslug" }
// Platforms: greenhouse | lever | ashby | workable | smartrecruiters | recruitee
//
// HOW TO FIND A SLUG: open the studio's careers page, look at the URL. Examples:
//   boards.greenhouse.io/SLUG       → greenhouse, slug is the last path part
//   jobs.lever.co/SLUG              → lever
//   jobs.ashbyhq.com/SLUG           → ashby
//   apply.workable.com/SLUG         → workable
//   careers.smartrecruiters.com/SLUG→ smartrecruiters
//   SLUG.recruitee.com              → recruitee
// Then verify it at /verify in your app before adding it here.
// ATS_STUDIOS now lives in lib/studios.js (imported at top).

// Normalize a job from ANY ATS platform into our internal shape
// Pull a clean salary string out of Ashby's compensation object.
// Prefers the ready-made "scrapeable" summary, then a Salary-type component's min/max,
// then the tier summary. Returns "" if no usable salary is present.
// Normalize a raw job location string into a clean grouping label, e.g.
// "Los Angeles, CA, USA" -> "Los Angeles, CA"; remote-ish -> "Remote";
// empty -> "Other". Used to group a studio's jobs by their real location.
const US_STATE_ABBR={alabama:"AL",alaska:"AK",arizona:"AZ",arkansas:"AR",california:"CA",colorado:"CO",connecticut:"CT",delaware:"DE",florida:"FL",georgia:"GA",hawaii:"HI",idaho:"ID",illinois:"IL",indiana:"IN",iowa:"IA",kansas:"KS",kentucky:"KY",louisiana:"LA",maine:"ME",maryland:"MD",massachusetts:"MA",michigan:"MI",minnesota:"MN",mississippi:"MS",missouri:"MO",montana:"MT",nebraska:"NE",nevada:"NV","new hampshire":"NH","new jersey":"NJ","new mexico":"NM","new york":"NY","north carolina":"NC","north dakota":"ND",ohio:"OH",oklahoma:"OK",oregon:"OR",pennsylvania:"PA","rhode island":"RI","south carolina":"SC","south dakota":"SD",tennessee:"TN",texas:"TX",utah:"UT",vermont:"VT",virginia:"VA",washington:"WA","west virginia":"WV",wisconsin:"WI",wyoming:"WY","district of columbia":"DC",ontario:"ON",quebec:"QC","british columbia":"BC",alberta:"AB",manitoba:"MB",saskatchewan:"SK","nova scotia":"NS","new brunswick":"NB","newfoundland and labrador":"NL","prince edward island":"PE"};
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

// Determine which US state or Canada province a job is actually located in,
// based on its parsed location. Returns the canonical full name used as the
// tree key (e.g. "California", "Ontario") or null if the job is outside the
// US/Canada regions we track (so foreign roles like Thailand/Ireland are hidden
// until those regions exist). Also returns null for Remote/unknown.
const ABBR_TO_STATENAME=(()=>{const m={};for(const[name,ab] of Object.entries(US_STATE_ABBR)){if(!m[ab])m[ab]=name.replace(/\b\w/g,c=>c.toUpperCase());}
  // Canonical display names matching the company tree keys.
  m.NL="Newfoundland"; m.QC="Quebec"; return m;})();
// Canonical tree-key names (some differ from titlecased map values).
const STATENAME_CANON={ "District Of Columbia":"District of Columbia", "Newfoundland And Labrador":"Newfoundland", "New Hampshire":"New Hampshire", "New Jersey":"New Jersey", "New Mexico":"New Mexico", "New York":"New York", "North Carolina":"North Carolina", "North Dakota":"North Dakota", "Rhode Island":"Rhode Island", "South Carolina":"South Carolina", "South Dakota":"South Dakota", "West Virginia":"West Virginia", "British Columbia":"British Columbia" };
// Recognized non-US/CA countries — jobs clearly located here are hidden until we
// add those regions. (Lowercased, matched as a comma-separated token.)
const FOREIGN_COUNTRIES = new Set(["thailand","ireland","united kingdom","uk","u.k.","great britain","england","scotland","wales","northern ireland","germany","deutschland","france","spain","españa","italy","italia","netherlands","the netherlands","holland","sweden","norway","finland","denmark","iceland","poland","polska","romania","bulgaria","serbia","croatia","slovenia","slovakia","lithuania","latvia","estonia","czech republic","czechia","austria","switzerland","belgium","portugal","greece","hungary","ukraine","russia","belarus","moldova","cyprus","malta","luxembourg","china","japan","south korea","korea","north korea","singapore","india","pakistan","bangladesh","sri lanka","nepal","australia","new zealand","brazil","brasil","argentina","mexico","méxico","colombia","chile","peru","uruguay","paraguay","bolivia","ecuador","venezuela","costa rica","panama","guatemala","philippines","vietnam","viet nam","indonesia","malaysia","thailand","cambodia","laos","myanmar","taiwan","hong kong","macau","israel","turkey","türkiye","united arab emirates","uae","saudi arabia","qatar","kuwait","bahrain","oman","jordan","lebanon","egypt","morocco","tunisia","algeria","south africa","nigeria","kenya","ghana","ethiopia","tanzania","uganda","armenia","georgia country","azerbaijan","kazakhstan","uzbekistan","mongolia","emea","apac","latam"]);
// Major non-US/Canada cities that commonly appear on game-studio job boards with
// NO country attached (e.g. "Lviv", "Bucharest", "Ho Chi Minh City"). Without this
// a bare foreign city name falls through and gets shown under the studio's US
// home state. Matched on the whole location or any comma-separated part.
// ── WORLD GEOGRAPHY ──────────────────────────────────────────────────────────
// Continent bucket for each country we can recognise. The board's top level is
// "United States" / "Canada" (kept as countries, they're the core market) and
// then continents; each continent expands into its countries.
const COUNTRY_CONTINENT = {
  "Cameroon":"Africa","Mauritius":"Africa","Rwanda":"Africa",
  "Albania":"Europe","Algeria":"Africa","Argentina":"Latin/South America","Armenia":"Asia","Australia":"Oceania",
  "Austria":"Europe","Azerbaijan":"Asia","Bahrain":"Asia","Bangladesh":"Asia","Belarus":"Europe","Belgium":"Europe",
  "Bolivia":"Latin/South America","Bosnia and Herzegovina":"Europe","Brazil":"Latin/South America","Bulgaria":"Europe",
  "Cambodia":"Asia","Chile":"Latin/South America","China":"Asia","Colombia":"Latin/South America","Costa Rica":"Latin/South America","El Salvador":"Latin/South America",
  "Croatia":"Europe","Cyprus":"Europe","Czechia":"Europe","Denmark":"Europe","Ecuador":"Latin/South America",
  "Egypt":"Africa","Estonia":"Europe","Ethiopia":"Africa","Finland":"Europe","France":"Europe",
  "Georgia (country)":"Asia","Germany":"Europe","Ghana":"Africa","Greece":"Europe","Guatemala":"Latin/South America",
  "Hong Kong":"Asia","Hungary":"Europe","Iceland":"Europe","India":"Asia","Indonesia":"Asia","Iran":"Asia","Ireland":"Europe",
  "Israel":"Asia","Italy":"Europe","Japan":"Asia","Jordan":"Asia","Kazakhstan":"Asia","Kenya":"Africa",
  "Kuwait":"Asia","Laos":"Asia","Latvia":"Europe","Lebanon":"Asia","Lithuania":"Europe","Luxembourg":"Europe",
  "Macau":"Asia","Malaysia":"Asia","Malta":"Europe","Mexico":"Latin/South America","Moldova":"Europe","Mongolia":"Asia",
  "Montenegro":"Europe","Morocco":"Africa","Myanmar":"Asia","Nepal":"Asia","Netherlands":"Europe",
  "New Zealand":"Oceania","Nigeria":"Africa","North Korea":"Asia","North Macedonia":"Europe","Norway":"Europe",
  "Oman":"Asia","Pakistan":"Asia","Panama":"Latin/South America","Paraguay":"Latin/South America","Peru":"Latin/South America",
  "Philippines":"Asia","Poland":"Europe","Portugal":"Europe","Qatar":"Asia","Romania":"Europe","Russia":"Europe",
  "Saudi Arabia":"Asia","Serbia":"Europe","Singapore":"Asia","Slovakia":"Europe","Slovenia":"Europe",
  "South Africa":"Africa","South Korea":"Asia","Spain":"Europe","Sri Lanka":"Asia","Sweden":"Europe",
  "Switzerland":"Europe","Taiwan":"Asia","Tanzania":"Africa","Thailand":"Asia","Tunisia":"Africa","Turkey":"Asia",
  "Uganda":"Africa","Ukraine":"Europe","United Arab Emirates":"Asia","United Kingdom":"Europe",
  // UK constituents + name variants used as companiesData country keys, so they roll into Europe
  "England":"Europe","Scotland":"Europe","Wales":"Europe","Northern Ireland":"Europe",
  "Czech Republic":"Europe","Türkiye":"Europe","Georgia":"Europe",
  "Uruguay":"Latin/South America","Uzbekistan":"Asia","Venezuela":"Latin/South America","Vietnam":"Asia",
};
// Raw country tokens (and spellings/abbreviations) seen in job locations,
// normalised to the canonical country name used above.
const COUNTRY_ALIAS = {
  "p.r. china":"China","pr china":"China","p.r china":"China",
  "algeria":"Algeria","argentina":"Argentina","armenia":"Armenia","australia":"Australia","austria":"Austria",
  "azerbaijan":"Azerbaijan","bahrain":"Bahrain","bangladesh":"Bangladesh","belarus":"Belarus","belgium":"Belgium",
  "bolivia":"Bolivia","brasil":"Brazil","brazil":"Brazil","bulgaria":"Bulgaria","cambodia":"Cambodia","chile":"Chile",
  "china":"China","colombia":"Colombia","costa rica":"Costa Rica","croatia":"Croatia","cyprus":"Cyprus",
  "czech republic":"Czechia","czechia":"Czechia","denmark":"Denmark","deutschland":"Germany","ecuador":"Ecuador",
  "egypt":"Egypt","england":"United Kingdom","españa":"Spain","estonia":"Estonia","ethiopia":"Ethiopia",
  "finland":"Finland","france":"France","georgia country":"Georgia (country)","germany":"Germany","ghana":"Ghana",
  "great britain":"United Kingdom","greece":"Greece","guatemala":"Guatemala","holland":"Netherlands",
  "hong kong":"Hong Kong","hungary":"Hungary","iceland":"Iceland","india":"India","indonesia":"Indonesia",
  "ireland":"Ireland","israel":"Israel","italia":"Italy","italy":"Italy","japan":"Japan","jordan":"Jordan",
  "kazakhstan":"Kazakhstan","kenya":"Kenya","korea":"South Korea","kuwait":"Kuwait","laos":"Laos","latvia":"Latvia",
  "lebanon":"Lebanon","lithuania":"Lithuania","luxembourg":"Luxembourg","macau":"Macau","malaysia":"Malaysia",
  "malta":"Malta","mexico":"Mexico","moldova":"Moldova","mongolia":"Mongolia","morocco":"Morocco","myanmar":"Myanmar",
  "méxico":"Mexico","nepal":"Nepal","netherlands":"Netherlands","new zealand":"New Zealand","nigeria":"Nigeria",
  "north korea":"North Korea","northern ireland":"United Kingdom","norway":"Norway","oman":"Oman",
  "pakistan":"Pakistan","panama":"Panama","paraguay":"Paraguay","peru":"Peru","philippines":"Philippines",
  "poland":"Poland","polska":"Poland","portugal":"Portugal","qatar":"Qatar","romania":"Romania","russia":"Russia",
  "saudi arabia":"Saudi Arabia","scotland":"United Kingdom","serbia":"Serbia","singapore":"Singapore",
  "slovakia":"Slovakia","slovenia":"Slovenia","south africa":"South Africa","south korea":"South Korea",
  "spain":"Spain","sri lanka":"Sri Lanka","sweden":"Sweden","switzerland":"Switzerland","taiwan":"Taiwan",
  "tanzania":"Tanzania","thailand":"Thailand","the netherlands":"Netherlands","tunisia":"Tunisia","turkey":"Turkey",
  "türkiye":"Turkey","u.k.":"United Kingdom","uae":"United Arab Emirates","uganda":"Uganda","uk":"United Kingdom",
  "ukraine":"Ukraine","united arab emirates":"United Arab Emirates","united kingdom":"United Kingdom",
  "uruguay":"Uruguay","uzbekistan":"Uzbekistan","venezuela":"Venezuela","viet nam":"Vietnam","vietnam":"Vietnam",
  "wales":"United Kingdom",
};
// Foreign city -> country. Job boards frequently list a bare city with no
// country attached ("Lviv", "Ho Chi Minh City"), so we resolve those here.
const CITY_COUNTRY = {
  "helsinki metropolitan area":"Finland","raanana":"Israel","ra'anana":"Israel","tblisi":"Georgia (country)","guoco midtown":"Singapore","gent":"Belgium","jogja":"Indonesia","yogyakarta":"Indonesia","idf":"France","brittany":"France","bretagne":"France","uxbridge":"United Kingdom","greater london":"United Kingdom","city of london":"United Kingdom","horsham":"United Kingdom","farnham":"United Kingdom",
  "aarhus":"Denmark","abu dhabi":"United Arab Emirates","abuja":"Nigeria","accra":"Ghana","adelaide":"Australia",
  "ahmedabad":"India","alexandria":"Egypt","amman":"Jordan","amsterdam":"Netherlands","ankara":"Turkey",
  "annecy":"France","antwerp":"Belgium","athens":"Greece","auckland":"New Zealand","baku":"Azerbaijan",
  "bandung":"Indonesia","bangalore":"India","bangkok":"Thailand","barcelona":"Spain","basel":"Switzerland",
  "beijing":"China","beirut":"Lebanon","belfast":"United Kingdom","belgrade":"Serbia","belo horizonte":"Brazil",
  "bengaluru":"India","beograd":"Serbia","bergen":"Norway","berlin":"Germany","bern":"Switzerland","bilbao":"Spain",
  "birmingham":"United Kingdom","bogota":"Colombia","bogotá":"Colombia","bologna":"Italy","bombay":"India",
  "bordeaux":"France","braga":"Portugal","brasilia":"Brazil","brasov":"Romania","brasília":"Brazil",
  "bratislava":"Slovakia","breda":"Netherlands","brighton":"United Kingdom","brisbane":"Australia",
  "bristol":"United Kingdom","brno":"Czechia","brussels":"Belgium","bucharest":"Romania","bucuresti":"Romania",
  "budapest":"Hungary","buenos aires":"Argentina","burgas":"Bulgaria","busan":"South Korea","cairo":"Egypt",
  "cali":"Colombia","cambridge":"United Kingdom","canberra":"Australia","cape town":"South Africa",
  "caracas":"Venezuela","cardiff":"United Kingdom","casablanca":"Morocco","cebu":"Philippines","chengdu":"China",
  "chennai":"India","chiang mai":"Thailand","chisinau":"Moldova","chongqing":"China","christchurch":"New Zealand",
  "ciudad de mexico":"Mexico","cluj":"Romania","cluj-napoca":"Romania","cologne":"Germany","colombo":"Sri Lanka",
  "copenhagen":"Denmark","cordoba":"Argentina","cork":"Ireland","cracow":"Poland","craiova":"Romania",
  "curitiba":"Brazil","córdoba":"Argentina","da nang":"Vietnam","daegu":"South Korea","dalian":"China",
  "danang":"Vietnam","debrecen":"Hungary","delhi":"India","dhaka":"Bangladesh","dnipro":"Ukraine","doha":"Qatar",
  "dresden":"Germany","dubai":"United Arab Emirates","dublin":"Ireland","dundee":"United Kingdom",
  "dunedin":"New Zealand","durban":"South Africa","dusseldorf":"Germany","düsseldorf":"Germany",
  "edinburgh":"United Kingdom","eindhoven":"Netherlands","espoo":"Finland","firenze":"Italy","florence":"Italy",
  "florianopolis":"Brazil","florianópolis":"Brazil","frankfurt":"Germany","fukuoka":"Japan","galway":"Ireland",
  "gdansk":"Poland","gdańsk":"Poland","geneva":"Switzerland","genève":"Switzerland","ghent":"Belgium",
  "glasgow":"United Kingdom","gold coast":"Australia","gothenburg":"Sweden","graz":"Austria","guadalajara":"Mexico",
  "guangzhou":"China","guatemala city":"Guatemala","guayaquil":"Ecuador","guildford":"United Kingdom",
  "gurgaon":"India","gurugram":"India","göteborg":"Sweden","haifa":"Israel","hamburg":"Germany","hangzhou":"China",
  "hannover":"Germany","hanoi":"Vietnam","helsinki":"Finland","herzliya":"Israel","hilversum":"Netherlands",
  "ho chi minh":"Vietnam","ho chi minh city":"Vietnam","hobart":"Australia","hochiminh":"Vietnam",
  "hong kong":"Hong Kong","hyderabad":"India","iasi":"Romania","incheon":"South Korea","islamabad":"Pakistan",
  "istanbul":"Turkey","izmir":"Turkey","jakarta":"Indonesia","jeddah":"Saudi Arabia","jerusalem":"Israel",
  "johannesburg":"South Africa","johor bahru":"Malaysia","kampala":"Uganda","kaohsiung":"Taiwan","karachi":"Pakistan",
  "karlsruhe":"Germany","kathmandu":"Nepal","katowice":"Poland","kaunas":"Lithuania","kazan":"Russia",
  "kharkiv":"Ukraine","kiev":"Ukraine","kobe":"Japan","kolkata":"India","kotka":"Finland","kowloon":"Hong Kong",
  "krakow":"Poland","kraków":"Poland","kuala lumpur":"Malaysia","kuwait city":"Kuwait","kyiv":"Ukraine",
  "kyoto":"Japan","köln":"Germany","københavn":"Denmark","lagos":"Nigeria","lahore":"Pakistan",
  "lausanne":"Switzerland","leamington spa":"United Kingdom","leeds":"United Kingdom","leipzig":"Germany",
  "liege":"Belgium","lille":"France","lima":"Peru","limassol":"Cyprus","limerick":"Ireland","linz":"Austria",
  "lisboa":"Portugal","lisbon":"Portugal","liverpool":"United Kingdom","ljubljana":"Slovenia","lodz":"Poland",
  "london":"United Kingdom","lugano":"Switzerland","luxembourg city":"Luxembourg","lviv":"Ukraine","lyon":"France",
  "macau":"Macau","madrid":"Spain","mainz":"Germany","makati":"Philippines","malaga":"Spain","malmo":"Sweden",
  "malmö":"Sweden","manama":"Bahrain","manchester":"United Kingdom","manila":"Philippines","marseille":"France",
  "medellin":"Colombia","medellín":"Colombia","melbourne":"Australia","mexico city":"Mexico","milan":"Italy",
  "milano":"Italy","minsk":"Belarus","monterrey":"Mexico","montevideo":"Uruguay","montpellier":"France",
  "moscow":"Russia","mumbai":"India","munich":"Germany","münchen":"Germany","nagoya":"Japan","nairobi":"Kenya",
  "nanjing":"China","nantes":"France","naples":"Italy","napoli":"Italy","new delhi":"India",
  "newcastle":"United Kingdom","nicosia":"Cyprus","nis":"Serbia","nizhny novgorod":"Russia","noida":"India",
  "nottingham":"United Kingdom","novi sad":"Serbia","novosibirsk":"Russia","nuremberg":"Germany","nürnberg":"Germany",
  "odense":"Denmark","odesa":"Ukraine","odessa":"Ukraine","osaka":"Japan","oslo":"Norway","ostrava":"Czechia",
  "oulu":"Finland","oxford":"United Kingdom","panama city":"Panama","pangyo":"South Korea","paris":"France",
  "pasig":"Philippines","penang":"Malaysia","perth":"Australia","phnom penh":"Cambodia","plovdiv":"Bulgaria",
  "podgorica":"Montenegro","porto":"Portugal","porto alegre":"Brazil","poznan":"Poland","poznań":"Poland",
  "prague":"Czechia","praha":"Czechia","pretoria":"South Africa","pune":"India","queretaro":"Mexico",
  "querétaro":"Mexico","quezon city":"Philippines","quito":"Ecuador","rabat":"Morocco","ramat gan":"Israel",
  "recife":"Brazil","reykjavik":"Iceland","reykjavík":"Iceland","riga":"Latvia","rijeka":"Croatia",
  "rio de janeiro":"Brazil","riyadh":"Saudi Arabia","roma":"Italy","rome":"Italy","rosario":"Argentina",
  "rotterdam":"Netherlands","saigon":"Vietnam","saint petersburg":"Russia","salzburg":"Austria",
  "san jose costa rica":"Costa Rica","santiago":"Chile","sao paulo":"Brazil","sapporo":"Japan",
  "sarajevo":"Bosnia and Herzegovina","seongnam":"South Korea","seoul":"South Korea","sevilla":"Spain",
  "seville":"Spain","shanghai":"China","sheffield":"United Kingdom","shenzhen":"China","singapore":"Singapore",
  "skopje":"North Macedonia","skovde":"Sweden","skövde":"Sweden","sliema":"Malta","sofia":"Bulgaria",
  "southampton":"United Kingdom","split":"Croatia","st julian's":"Malta","st julians":"Malta",
  "st petersburg":"Russia","stockholm":"Sweden","strasbourg":"France","stuttgart":"Germany","surabaya":"Indonesia",
  "suzhou":"China","sydney":"Australia","szeged":"Hungary","são paulo":"Brazil","taguig":"Philippines",
  "taichung":"Taiwan","taipei":"Taiwan","tallinn":"Estonia","tampere":"Finland","tbilisi":"Georgia (country)",
  "tel aviv":"Israel","tel-aviv":"Israel","ternopil":"Ukraine","the hague":"Netherlands","thessaloniki":"Greece",
  "tianjin":"China","tijuana":"Mexico","timisoara":"Romania","tirana":"Albania","tokyo":"Japan","torino":"Italy",
  "toulouse":"France","trondheim":"Norway","tunis":"Tunisia","turin":"Italy","turku":"Finland","umea":"Sweden",
  "umeå":"Sweden","uppsala":"Sweden","utrecht":"Netherlands","valencia":"Spain","valletta":"Malta","varna":"Bulgaria",
  "vienna":"Austria","vientiane":"Laos","vilnius":"Lithuania","vinnytsia":"Ukraine","warsaw":"Poland",
  "warszawa":"Poland","wellington":"New Zealand","wien":"Austria","wroclaw":"Poland","wrocław":"Poland",
  "wuhan":"China","xi'an":"China","xian":"China","yangon":"Myanmar","yerevan":"Armenia","yokohama":"Japan",
  "york":"United Kingdom","zagreb":"Croatia","zaragoza":"Spain","zurich":"Switzerland","zürich":"Switzerland",
  "łódź":"Poland",
};
// Order the top-level tabs are rendered in, and their short badge label.
const REGION_ORDER = ["United States","Canada","Remote","Europe","Asia","Latin/South America","Oceania","Africa"];
const REGION_BADGE = {"United States":"US","Canada":"CA","Remote":"RM","Europe":"EU","Asia":"AS","Africa":"AF","Oceania":"OC","Latin/South America":"LAT"};
// Is this top-level key a continent (vs. United States / Canada)?
const isContinent = (k)=>k!=="United States"&&k!=="Canada";
// Country options for the profile — US/Canada first, then every country the app knows.
const COUNTRY_OPTIONS = ["United States","Canada",...Object.keys(COUNTRY_CONTINENT).filter(c=>c!=="United States"&&c!=="Canada").sort()];
// Application pipeline statuses the user can set on each tracked application.
const APP_STATUSES=[["applied","Applied","#c9a84c"],["interview","Interview","#7ecfb3"],["offer","Offer","#f0d080"],["denied","Denied","#e0705a"]];
const APP_STATUS_MAP=Object.fromEntries(APP_STATUSES.map(([v,l,c])=>[v,{label:l,color:c}]));
const APP_STAGES=[["applied","Applied"],["interview","Interview"],["offer","Offers"],["denied","Denied"]];
// Normalize any stored status (incl. legacy values) to one of the four pipeline stages.
const STAGE_OF=(s)=>{s=s||"applied";if(s==="rejected"||s==="denied")return"denied";if(s==="interview")return"interview";if(s==="offer")return"offer";return"applied";};
// Allowed forward moves from each stage (offer/denied are terminal).
const STAGE_ACTIONS={applied:[["interview","Move to Interview","#7ecfb3"],["denied","Mark Denied","#e0705a"]],interview:[["offer","Mark Offer","#f0d080"],["denied","Mark Denied","#e0705a"]],offer:[],denied:[]};
// Backwards-compatible foreign-token test, now derived from the geography maps.
const FOREIGN_CITIES = new Set(Object.keys(CITY_COUNTRY));
const isForeignToken=(p)=>{ const s=p.toLowerCase().trim(); return FOREIGN_COUNTRIES.has(s)||FOREIGN_CITIES.has(s)||!!COUNTRY_ALIAS[s]; };
// Resolve a raw token to a canonical country name (via alias or city lookup).
const countryOfToken=(p)=>{ const s=p.toLowerCase().trim(); return COUNTRY_ALIAS[s]||CITY_COUNTRY[s]||null; };
// Bare US/Canada city names (no state/province attached) that appear on job
// boards. Lets us resolve "Los Angeles" or "Montreal" to the right region instead
// of treating an unrecognized place name as foreign.
const DOMESTIC_CITY_STATE = {
  "san rafael":"CA","sanfransico":"CA","sanfransico bay area":"CA","san francisco bay area":"CA","los angeles office":"CA","troy":"NY",
  "los angeles":"CA","san francisco":"CA","san diego":"CA","irvine":"CA","san jose":"CA","sacramento":"CA","oakland":"CA","santa monica":"CA","culver city":"CA","burbank":"CA","glendale":"CA","pasadena":"CA","carlsbad":"CA","emeryville":"CA","redwood city":"CA","sunnyvale":"CA","mountain view":"CA","palo alto":"CA","novato":"CA","petaluma":"CA","foster city":"CA","agoura hills":"CA","el segundo":"CA","playa vista":"CA","sherman oaks":"CA","woodland hills":"CA","calabasas":"CA","marina del rey":"CA","long beach":"CA","aliso viejo":"CA","costa mesa":"CA","cupertino":"CA",
  "seattle":"WA","bellevue":"WA","redmond":"WA","kirkland":"WA","bothell":"WA","spokane":"WA","tacoma":"WA","mercer island":"WA","everett":"WA",
  "austin":"TX","dallas":"TX","houston":"TX","san antonio":"TX","plano":"TX","frisco":"TX","richardson":"TX","irving":"TX",
  "new york":"NY","new york city":"NY","nyc":"NY","brooklyn":"NY","manhattan":"NY","albany":"NY","buffalo":"NY","rochester":"NY",
  "boston":"MA","cambridge ma":"MA","somerville":"MA","quincy":"MA","framingham":"MA","needham":"MA",
  "chicago":"IL","evanston":"IL","deerfield":"IL",
  "atlanta":"GA","savannah":"GA","alpharetta":"GA",
  "orlando":"FL","miami":"FL","tampa":"FL","gainesville":"FL","jacksonville":"FL",
  "denver":"CO","boulder":"CO","colorado springs":"CO","fort collins":"CO",
  "portland":"OR","eugene":"OR","hillsboro":"OR","beaverton":"OR",
  "salt lake city":"UT","provo":"UT","lehi":"UT","draper":"UT",
  "phoenix":"AZ","tempe":"AZ","scottsdale":"AZ","tucson":"AZ","mesa":"AZ",
  "las vegas":"NV","reno":"NV","henderson":"NV",
  "raleigh":"NC","durham":"NC","cary":"NC","charlotte":"NC","morrisville":"NC",
  "nashville":"TN","knoxville":"TN","memphis":"TN",
  "baltimore":"MD","hunt valley":"MD","rockville":"MD","bethesda":"MD","columbia md":"MD",
  "philadelphia":"PA","pittsburgh":"PA","malvern":"PA",
  "detroit":"MI","ann arbor":"MI","royal oak":"MI","novi":"MI",
  "minneapolis":"MN","saint paul":"MN","st paul":"MN",
  "madison":"WI","milwaukee":"WI","middleton":"WI",
  "salt lake":"UT","boise":"ID","kansas city":"MO","st louis":"MO","saint louis":"MO",
  "new orleans":"LA","baton rouge":"LA","columbus":"OH","cleveland":"OH","cincinnati":"OH",
  "indianapolis":"IN","louisville":"KY","richmond":"VA","arlington va":"VA","reston":"VA","mclean":"VA","charlottesville":"VA",
  "washington dc":"DC","washington, d.c.":"DC",
  "hartford":"CT","stamford":"CT","new haven":"CT","providence":"RI","portsmouth":"NH","burlington vt":"VT",
  "omaha":"NE","des moines":"IA","oklahoma city":"OK","tulsa":"OK","little rock":"AR","birmingham al":"AL","jackson ms":"MS","charleston":"SC","columbia sc":"SC","albuquerque":"NM","honolulu":"HI","anchorage":"AK","cheyenne":"WY","billings":"MT","fargo":"ND","sioux falls":"SD",
  // Canada
  "toronto":"ON","ottawa":"ON","mississauga":"ON","waterloo":"ON","kitchener":"ON","london ontario":"ON","hamilton":"ON","oakville":"ON",
  "montreal":"QC","montréal":"QC","quebec city":"QC","québec":"QC","laval":"QC","gatineau":"QC","sherbrooke":"QC",
  "vancouver":"BC","burnaby":"BC","victoria":"BC","kelowna":"BC","surrey":"BC","new westminster":"BC",
  "calgary":"AB","edmonton":"AB","winnipeg":"MB","saskatoon":"SK","regina":"SK",
  "halifax":"NS","st john's":"NL","fredericton":"NB","moncton":"NB","charlottetown":"PE",
};
// Given a job's raw location string and the state it's being shown under, return
// the clean "City, ST" label(s) that belong to THAT state. Handles multi-location
// postings (e.g. "Los Angeles, CA / Mercer Island, WA") by keeping only the parts
// in the current state, and drops foreign/other-state parts. Used to condense the
// location sub-tabs so each city groups cleanly instead of producing garbled or
// duplicated headers. Works for every company, not just one.
function cityLabelsForState(raw, stateName){
  if(!raw) return [];
  // Exact-override location with a named city (e.g. postcode "RH12" → Horsham).
  const ex=EXACT_PLACE[normLoc(raw)];
  if(ex&&typeof ex==="object"&&ex.city&&ex.sub===stateName) return [`${ex.city}, ${stateName}`];
  // Foreign country sub-region: keep the city parts that belong to this country.
  if(COUNTRY_CONTINENT[stateName]){
    const chunks=raw.split(/;|\/|\||\u2022/).map(s=>s.trim()).filter(Boolean);
    const out=new Set();
    for(const chunk of chunks){
      const parts=chunk.split(/,/).map(s=>s.trim()).filter(Boolean);
      let city="";
      for(const p of parts){
        const c=countryOfToken(p);
        if(c===stateName){ if(CITY_COUNTRY[p.toLowerCase()]) city=p; }
      }
      // "Bucharest, Romania" → city=Bucharest; "Romania" alone → no city.
      if(!city){ for(const p of parts){ if(CITY_COUNTRY[p.toLowerCase()]===stateName){ city=p; break; } } }
      if(city) out.add(`${city}, ${stateName}`);
    }
    if(out.size===0) out.add(stateName);
    return [...out];
  }
  // Full state name -> abbreviation for the state we're rendering under.
  let abbr=null;
  for(const [nm,ab] of Object.entries(US_STATE_ABBR)){
    const canon=STATENAME_CANON[nm.replace(/\b\w/g,c=>c.toUpperCase())]||ABBR_TO_STATENAME[ab];
    if(canon===stateName || nm.replace(/\b\w/g,c=>c.toUpperCase())===stateName){ abbr=ab; break; }
  }
  if(!abbr){
    // Not a state/province and not a mapped country → an "Other Locations" bucket.
    // Show the raw location text, tidied, so the listing still reads sensibly.
    const chunks=raw.split(/;|\/|\||\u2022/).map(s=>s.trim()).filter(Boolean);
    const out=[...new Set(chunks.map(c=>titleCasePlace(c)).filter(Boolean))];
    return out.length?out:[stateName];
  }
  const fullLower=(ABBR_TO_STATENAME[abbr]||"").toLowerCase();
  // Postings often join multiple offices with ; / | • or the words "or"/"and".
  const chunks=raw.split(/;|\/|\||\u2022|\bor\b|\band\b/i).map(s=>s.trim()).filter(Boolean);
  const out=new Set();
  for(const chunk of chunks){
    const parts=chunk.split(/,/).map(s=>s.trim()).filter(Boolean);
    let city="", inState=false;
    for(let i=0;i<parts.length;i++){
      const p=parts[i], pl=p.toLowerCase();
      const isThisState = (US_STATE_ABBR[pl]===abbr) || (p.toUpperCase()===abbr) || (fullLower && pl===fullLower);
      if(isThisState){ inState=true; if(i>0 && !US_STATE_ABBR[parts[i-1].toLowerCase()] && parts[i-1].toUpperCase()!==abbr) city=parts[i-1]; }
    }
    if(inState){
      if(city) out.add(`${city}, ${abbr}`);
      else out.add(ABBR_TO_STATENAME[abbr]||abbr); // state-only (no city given)
    }
  }
  return [...out];
}

// Resolve a job's raw location to where it belongs in the board tree.
// Returns { top, sub } — e.g. {top:"United States", sub:"California"} or
// {top:"Europe", sub:"Romania"} — or one of the sentinels:
//   "REMOTE"  → shown under the company's home region
//   "UNKNOWN" → domestic but unpinnable; home-region fallback
//   "FOREIGN" → unrecognized place; hidden rather than mis-filed
// Exact whole-string location overrides. Checked FIRST in jobPlace, so these win
// over the general matching. Value is either a sentinel ("REMOTE") or {top,sub}
// (with an optional `city` used only for the sub-tab label). Keys are the location
// text, lowercased with collapsed whitespace.
const EXACT_PLACE = {
  "any":"REMOTE","global":"REMOTE","other":"REMOTE","multiple locations":"REMOTE",
  "wa or ca":"REMOTE","bad robot games":"REMOTE",
  "us":{top:"Europe",sub:"Poland"},                       // per location doc — a job labelled just "US" that is actually in Poland
  "santa monica or san rafael":{top:"United States",sub:"California",city:"Santa Monica"},
  "montreal or toronto":{top:"Canada",sub:"Quebec",city:"Montreal"},
  "hong kong; shenzhen":{top:"Asia",sub:"Hong Kong",city:"Hong Kong"},
  "hangzhou office; shanghai office":{top:"Asia",sub:"China",city:"Shanghai"},
  "e15 2gw":{top:"Europe",sub:"United Kingdom",city:"London"},
  "rh12":{top:"Europe",sub:"United Kingdom",city:"Horsham"},
  "gu9 7pt":{top:"Europe",sub:"United Kingdom",city:"Farnham"},
};
const normLoc=(s)=>String(s==null?"":s).toLowerCase().replace(/\s+/g," ").trim();

// Region lookups are pure (location + company → place) but regex-heavy, and the board asks
// for every job on every filter/search update — so each job's answer is remembered.
const _mqPlaceCache = typeof WeakMap !== "undefined" ? new WeakMap() : null;
function jobPlace(job){
  if(!_mqPlaceCache||!job||typeof job!=="object") return _jobPlaceUncached(job||{});
  const c=_mqPlaceCache.get(job);
  if(c&&c.l===job.location&&c.c===job.company) return c.v;
  const v=_jobPlaceUncached(job);
  _mqPlaceCache.set(job,{l:job.location,c:job.company,v});
  return v;
}
function _jobPlaceUncached(job){
  const raw=(job.location||"").trim();
  if(!raw) return "UNKNOWN";
  const nloc=normLoc(raw);
  // Company-specific overrides (from the location docs).
  const co=(job.company||"").toLowerCase();
  if(co.includes("epic games") && (/^\s*(multiple|several|\d+)\s+locations?\s*$/.test(nloc) || nloc==="multiple locations")){
    return {top:"United States",sub:"California"};       // Epic's "multiple locations" postings → California
  }
  // 0. Exact whole-string overrides (from the location doc) win over everything.
  const exact=EXACT_PLACE[nloc];
  if(exact) return (typeof exact==="string")?exact:{top:exact.top,sub:exact.sub};
  // "2 locations", "5 locations", "multiple locations" → an open/remote posting.
  if(/^\s*(multiple|several|\d+)\s+locations?\s*$/i.test(raw)) return "REMOTE";
  if(/^\s*remote/i.test(raw)||(/\b(remote|anywhere|distributed)\b/i.test(raw)&&!/,/.test(raw))) return "REMOTE";
  const lower=raw.toLowerCase();
  const parts=raw.split(/[,;\u2022\/|\u2013\u2014-]+/).map(s=>s.trim()).filter(Boolean);
  const domestic=(ab,nm)=>{
    const sub=canonStateName(ab,nm);
    const top=CA_POSTAL.has(ab)?"Canada":"United States";
    return {top,sub};
  };
  // 1. Full US state / CA province name appears ("Irvine, California").
  for(const name of Object.keys(US_STATE_ABBR)){
    const re=new RegExp("(^|[ ,])"+name.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+"([ ,]|$)","i");
    if(re.test(lower)) return domestic(US_STATE_ABBR[name],name);
  }
  // 2. State / province abbreviation (", CA", ", ON"). This runs BEFORE the foreign
  //    checks so "Paris, TX" and "London, ON" stay domestic rather than matching
  //    the foreign cities named Paris and London.
  for(const p of parts){
    const up=p.toUpperCase();
    if(ABBR_TO_STATENAME[up]) return domestic(up, ABBR_TO_STATENAME[up].toLowerCase());
  }
  // 3. Foreign country or a known foreign city → continent + country.
  for(const p of parts){
    const country=countryOfToken(p);
    if(country){ const cont=COUNTRY_CONTINENT[country]; if(cont) return {top:cont,sub:country}; }
  }
  {
    const country=countryOfToken(raw);
    if(country){ const cont=COUNTRY_CONTINENT[country]; if(cont) return {top:cont,sub:country}; }
  }
  // 4. Bare domestic city with no state ("Los Angeles", "Montreal").
  for(const p of parts){
    const ab=DOMESTIC_CITY_STATE[p.toLowerCase()];
    if(ab&&ABBR_TO_STATENAME[ab]) return domestic(ab, ABBR_TO_STATENAME[ab].toLowerCase());
  }
  {
    const ab=DOMESTIC_CITY_STATE[lower];
    if(ab&&ABBR_TO_STATENAME[ab]) return domestic(ab, ABBR_TO_STATENAME[ab].toLowerCase());
  }
  // 5. Says US/Canada but no state pinned → home-region fallback.
  if(/\b(usa|u\.s\.a|u\.s|united states|america|canada|north america)\b/i.test(lower)) return "UNKNOWN";
  // 6. A place we don't have mapped. Rather than create a separate "Other Locations"
  //    tab, treat it as Remote so it still surfaces and the open-count stays honest.
  //    (If a real city keeps landing here, add it to the maps above.)
  return "REMOTE";
}
// Name of the catch-all top-level region for places we haven't mapped.
const OTHER_REGION="Other Locations";
const titleCasePlace=(s)=>s.replace(/\s+/g," ").trim().replace(/\b[\p{L}][\p{L}'’-]*/gu,w=>w[0].toUpperCase()+w.slice(1).toLowerCase());
// Derive a stable sub-region label for an unmapped location string.
function otherRegionName(raw,parts){
  const pick=(parts&&parts.length>1)?parts[parts.length-1]:raw;
  const name=titleCasePlace(String(pick||"").replace(/[()]/g,""));
  if(!name||!/\p{L}/u.test(name)||name.length>40) return null;
  return name;
}
// Postal codes that belong to Canada (used to split domestic into US vs Canada).
const CA_POSTAL = new Set(["ON","QC","BC","AB","MB","SK","NS","NB","NL","PE"]);
// Back-compat: the sub-region name only (state/province for domestic, country for
// foreign), or the sentinel. Existing call sites that only care about the leaf.
function jobStateName(job){
  const p=jobPlace(job);
  return typeof p==="string"?p:p.sub;
}
// The top-level tab a job belongs under, or null for sentinels.
function jobTopRegion(job){
  const p=jobPlace(job);
  return typeof p==="string"?null:p.top;
}
function canonStateName(ab, lowerName){
  const titled=(lowerName||"").replace(/\b\w/g,c=>c.toUpperCase());
  return STATENAME_CANON[titled] || ABBR_TO_STATENAME[ab] || titled;
}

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

// Workday exposes posting dates as relative text ("Posted 5 Days Ago", "Posted
// Today", "Posted 30+ Days Ago"). Convert to an approximate timestamp.
function parseWorkdayPosted(txt){
  const s=(txt||"").toLowerCase();
  if(!s) return Date.now();
  if(/today|just posted/.test(s)) return Date.now();
  if(/yesterday/.test(s)) return Date.now()-86400000;
  const m=s.match(/(\d+)\+?\s*day/);
  if(m) return Date.now()-parseInt(m[1],10)*86400000;
  const mo=s.match(/(\d+)\+?\s*month/);
  if(mo) return Date.now()-parseInt(mo[1],10)*30*86400000;
  return Date.now();
}

// normalizeATSJob is imported from ../lib/normalize (single source of truth)

// Parse a job's HTML/text into a summary + responsibilities + requirements lists.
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

const EMAIL_PROVIDERS = {
  gmail:(to,s,b)=>`https://mail.google.com/mail/?view=cm&to=${encodeURIComponent(to)}&su=${encodeURIComponent(s)}&body=${encodeURIComponent(b)}`,
  outlook:(to,s,b)=>`https://outlook.live.com/mail/0/deeplink/compose?to=${encodeURIComponent(to)}&subject=${encodeURIComponent(s)}&body=${encodeURIComponent(b)}`,
  yahoo:(to,s,b)=>`https://compose.mail.yahoo.com/?to=${encodeURIComponent(to)}&subject=${encodeURIComponent(s)}&body=${encodeURIComponent(b)}`,
  proton:()=>`https://mail.proton.me/u/0/inbox#compose`,
  icloud:(to,s,b)=>`mailto:${to}?subject=${encodeURIComponent(s)}&body=${encodeURIComponent(b)}`,
};
// ── LEGAL VERSION ─────────────────────────────────────────────────────────────
// Bump this date whenever Terms or Privacy Policy change. Users who agreed to an
// older version will be prompted to re-accept via a popup near the footer.
const TOS_VERSION = "2026-08-27";

const PROVIDER_LABELS={gmail:"Gmail",outlook:"Outlook",yahoo:"Yahoo Mail",proton:"ProtonMail",icloud:"iCloud Mail"};

// ── AI requests that survive hiccups ──
// Adds a requestId to the JSON body and retries (same id, up to 3 tries) after a timeout,
// a dropped connection, or a "busy"/"try again" answer. The server remembers a finished
// result under that id, so a retry never generates — or charges — twice.
async function aiFetch(url,init={}){
  let body=init.body;
  const rid=(typeof crypto!=="undefined"&&crypto.randomUUID)?crypto.randomUUID():(Date.now().toString(36)+Math.random().toString(36).slice(2));
  try{ const o=JSON.parse(body||"{}"); if(o&&typeof o==="object"&&!Array.isArray(o)){ if(!o.requestId)o.requestId=rid; body=JSON.stringify(o); } }catch(e){}
  let last=null;
  for(let i=0;i<3;i++){
    const ctl=new AbortController(); const t=setTimeout(()=>ctl.abort(),110000);
    try{
      const r=await fetch(url,{...init,body,signal:init.signal||ctl.signal});
      clearTimeout(t);
      if(r.status===429||r.status>=502){
        const j=await r.clone().json().catch(()=>({}));
        const again=r.status===429?!!j.busy:(r.status!==502||!!j.retryable||!j.error||/busy|took too long|try again/i.test(j.error));
        if(again&&i<2){ last=r; await new Promise(z=>setTimeout(z,1500*(i+1))); continue; }
      }
      return r;
    }catch(e){
      clearTimeout(t);
      if(init.signal&&init.signal.aborted)throw e;
      last=e; if(i<2){ await new Promise(z=>setTimeout(z,1500*(i+1))); continue; }
      throw e;
    }
  }
  if(last&&typeof last.status==="number")return last;
  throw last||new Error("AI request failed");
}

// ── GEMINI AI HELPER — free, no credit card. Get key at aistudio.google.com ──
async function callAI(prompt,maxTokens=2000){
  let token="";
  try{ const { data:sess }=await supabase.auth.getSession(); token=sess&&sess.session&&sess.session.access_token||""; }catch(e){}
  if(!token)throw new Error("Please sign in to use AI features.");
  const res=await aiFetch("/api/ai/generate",{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${token}`},body:JSON.stringify({prompt,maxTokens})});
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw new Error(data?.error||`AI error ${res.status}. Please try again.`);
  return data.text||"";
}

// ── ICONS ────────────────────────────────────────────────────────────────────
const I={
  Sword:({s=16,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2.5 L13.7 6.4 V12.8 H10.3 V6.4 Z"/><path d="M12 6.8 V12" stroke={c} strokeWidth="0.8" opacity="0.7"/><path d="M7.8 14 H16.2"/><path d="M12 14 V18.4"/><circle cx="12" cy="20.1" r="1.35"/></svg>,
  SwordShield:({s=16,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round"><g transform="rotate(34 12 11)"><path d="M12 2.2 L13.25 5.2 V12 H10.75 V5.2 Z"/><path d="M12 5.7 V11.4" stroke={c} strokeWidth="0.7" opacity="0.65"/><path d="M9.4 13.2 H14.6"/><path d="M12 13.2 V18"/><circle cx="12" cy="19.3" r="1.1"/></g><g transform="rotate(-34 12 11)"><path d="M12 2.2 L13.25 5.2 V12 H10.75 V5.2 Z"/><path d="M12 5.7 V11.4" stroke={c} strokeWidth="0.7" opacity="0.65"/><path d="M9.4 13.2 H14.6"/><path d="M12 13.2 V18"/><circle cx="12" cy="19.3" r="1.1"/></g></svg>,
  Scroll:({s=16,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><path d="M4 2h9a1 1 0 0 1 1 1v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/><line x1="5" y1="6" x2="11" y2="6"/><line x1="5" y1="9" x2="9" y2="9"/></svg>,
  Map:({s=16,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><polygon points="1,3 6,1 10,3 15,1 15,13 10,15 6,13 1,15"/><line x1="6" y1="1" x2="6" y2="13"/><line x1="10" y1="3" x2="10" y2="15"/></svg>,
  Star:({s=16,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><polygon points="8,1.5 10,6 15,6.5 11.5,10 12.5,15 8,12.5 3.5,15 4.5,10 1,6.5 6,6"/></svg>,
  Compass:({s=16,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><circle cx="8" cy="8" r="6.5"/><polygon points="8,3 9.5,8 8,7 6.5,8" fill={c} stroke="none"/></svg>,
  Chevron:({s=12,c="currentColor",dir="down"})=><svg width={s} height={s} viewBox="0 0 12 12" fill="none" stroke={c} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" style={{transition:"transform .2s",transform:dir==="down"?"rotate(0deg)":dir==="up"?"rotate(180deg)":"rotate(-90deg)"}}><path d="M2.5 4.5 6 8 9.5 4.5"/></svg>,
  Flame:({s=16,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><path d="M8 14.5c-3 0-5-2-5-5 0-2 1-3.5 2.5-4.5 0 1.5 1 2.5 1 2.5 0-2 1-4.5 3-6 0 2 1.5 3 2 5 .5-1 .5-2 0-3 2 1.5 2.5 3.5 2.5 5 0 3-2 6-6 6z"/></svg>,
  Lightning:({s=16,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="10,1.5 4,9 8,9 6,14.5 12,7 8,7"/></svg>,
  Globe:({s=16,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><circle cx="8" cy="8" r="6.5"/><path d="M8 1.5C6 4 5 6 5 8s1 4 3 6.5"/><path d="M8 1.5c2 2.5 3 4.5 3 6.5s-1 4-3 6.5"/><line x1="1.5" y1="8" x2="14.5" y2="8"/></svg>,
  Person:({s=16,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><circle cx="8" cy="5" r="3"/><path d="M2 14c0-3.3 2.7-6 6-6s6 2.7 6 6"/></svg>,
  Link:({s=16,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><path d="M6.5 9.5a4 4 0 0 0 5.7 0l2-2a4 4 0 0 0-5.7-5.7L7 3.3"/><path d="M9.5 6.5a4 4 0 0 0-5.7 0l-2 2a4 4 0 0 0 5.7 5.7L9 12.7"/></svg>,
  Cog:({s=16,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><circle cx="8" cy="8" r="2.5"/><path d="M8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3 3l1 1M12 12l1 1M13 3l-1 1M4 12l-1 1"/></svg>,
  Lock:({s=16,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="7" width="10" height="8" rx="1.5"/><path d="M5 7V5a3 3 0 0 1 6 0v2"/><circle cx="8" cy="11" r="1" fill={c} stroke="none"/></svg>,
  Check:({s=16,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="2,8 6.5,12.5 14,4"/></svg>,
  X:({s=16,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.8" strokeLinecap="round"><line x1="3" y1="3" x2="13" y2="13"/><line x1="13" y1="3" x2="3" y2="13"/></svg>,
  Refresh:({s=16,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><path d="M13.5 8A5.5 5.5 0 1 1 10 3l3.5-.5V6"/></svg>,
  Sparkle:({s=16,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"><path d="M8 1l1.2 4.8L14 8l-4.8 1.2L8 15l-1.2-4.8L2 8l4.8-1.2z"/></svg>,
  Send:({s=16,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><line x1="14" y1="2" x2="1" y2="8"/><line x1="14" y1="2" x2="8" y2="14"/><line x1="1" y1="8" x2="8" y2="14"/></svg>,
  Copy:({s=16,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><rect x="5" y="5" width="9" height="10" rx="1.5"/><path d="M11 5V3a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h2"/></svg>,
  Robot:({s=18,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 18 18" fill="none" stroke={c} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="6" width="12" height="9" rx="2"/><rect x="6" y="9" width="2" height="2" rx="0.5"/><rect x="10" y="9" width="2" height="2" rx="0.5"/><line x1="7" y1="13" x2="11" y2="13"/><line x1="9" y1="6" x2="9" y2="3"/><circle cx="9" cy="2.5" r="1.5"/><line x1="1.5" y1="9" x2="3" y2="9"/><line x1="15" y1="9" x2="16.5" y2="9"/></svg>,
  Arrow:({s=14,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 14 14" fill="none" stroke={c} strokeWidth="1.6" strokeLinecap="round"><line x1="2" y1="7" x2="12" y2="7"/><polyline points="8,3 12,7 8,11"/></svg>,
  Bell:({s=16,c="currentColor",fill="none"})=><svg width={s} height={s} viewBox="0 0 16 16" fill={fill} stroke={c} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><path d="M8 1.5A4.5 4.5 0 0 0 3.5 6v3L2 11h12l-1.5-2V6A4.5 4.5 0 0 0 8 1.5z"/><path d="M6.5 11v.5a1.5 1.5 0 0 0 3 0V11"/></svg>,
  Target:({s=16,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"><circle cx="8" cy="8" r="6.2"/><circle cx="8" cy="8" r="3.4"/><circle cx="8" cy="8" r="0.9" fill={c}/></svg>,
  Clipboard:({s=16,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="10" height="11.5" rx="1.5"/><path d="M5.6 3V2.2a.8.8 0 0 1 .8-.8h3.2a.8.8 0 0 1 .8.8V3"/><line x1="5.6" y1="6.6" x2="10.4" y2="6.6"/><line x1="5.6" y1="9" x2="10.4" y2="9"/><line x1="5.6" y1="11.4" x2="8.6" y2="11.4"/></svg>,
  Eye:({s=16,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"><path d="M1.5 8S3.8 3.8 8 3.8 14.5 8 14.5 8 12.2 12.2 8 12.2 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/></svg>,
  EyeOff:({s=16,c="currentColor"})=><svg width={s} height={s} viewBox="0 0 16 16" fill="none" stroke={c} strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"><path d="M6.3 3.9A6.3 6.3 0 0 1 8 3.8C12.2 3.8 14.5 8 14.5 8a11 11 0 0 1-2 2.4M4 4.7A11 11 0 0 0 1.5 8S3.8 12.2 8 12.2a6 6 0 0 0 2.4-.5"/><line x1="2" y1="2" x2="14" y2="14"/></svg>,
  Alert:({s=18,c="#c0321a"})=><svg width={s} height={s} viewBox="0 0 18 18"><circle cx="9" cy="9" r="9" fill={c}/><line x1="9" y1="5" x2="9" y2="10" stroke="white" strokeWidth="1.8" strokeLinecap="round"/><circle cx="9" cy="13" r="1" fill="white"/></svg>,
};

function NewBadge({float}={}){
  const base={display:"inline-flex",alignItems:"center",gap:3,background:"linear-gradient(135deg,#4ade80,#16a34a)",border:"1px solid rgba(74,222,128,.55)",color:"#052e16",boxShadow:"0 0 10px rgba(74,222,128,.45)",borderRadius:20,fontSize:9,fontWeight:800,padding:"2px 7px",letterSpacing:.6,fontFamily:"'Cinzel',serif",whiteSpace:"nowrap"};
  const st=float?{...base,position:"absolute",top:-9,right:-8}:base;
  return <span style={st}><I.Alert s={10} c="#065f46"/>NEW</span>;
}

// ── AUTH ─────────────────────────────────────────────────────────────────────
// Centered login/signup modal for guests to upgrade to a full account.
// Cloudflare Turnstile bot-check widget. Renders only when a site key is set
// (NEXT_PUBLIC_TURNSTILE_SITE_KEY); otherwise it is a no-op so signup still works.
function TurnstileWidget({ onToken }){
  const boxRef=useRef(null);
  const idRef=useRef(null);
  const siteKey=process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  useEffect(()=>{
    if(!siteKey) return;
    let dead=false;
    const mount=()=>{
      if(dead||!boxRef.current||!window.turnstile||idRef.current!==null) return;
      try{ idRef.current=window.turnstile.render(boxRef.current,{sitekey:siteKey,theme:"dark",callback:tk=>onToken(tk||""),"expired-callback":()=>onToken(""),"error-callback":()=>onToken("")}); }catch(e){}
    };
    if(window.turnstile){ mount(); }
    else{
      let s=document.getElementById("cf-turnstile-js");
      if(!s){ s=document.createElement("script"); s.id="cf-turnstile-js"; s.src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"; s.async=true; s.defer=true; document.head.appendChild(s); }
      s.addEventListener("load",mount);
    }
    return ()=>{ dead=true; try{ if(idRef.current!==null&&window.turnstile) window.turnstile.remove(idRef.current); }catch(e){} idRef.current=null; };
  },[siteKey]);
  if(!siteKey) return null;
  return <div ref={boxRef} style={{display:"flex",justifyContent:"center",margin:"2px 0 10px"}}/>;
}

function LoginPopup({onClose,onLogin}) {
  const [mode,setMode]=useState("login");const [tsToken,setTsToken]=useState("");
  const [mfaStep,setMfaStep]=useState(false),[mfaFactor,setMfaFactor]=useState(""),[mfaUid,setMfaUid]=useState(""),[mfaCode,setMfaCode]=useState("");
  const completeLogin=async(uid)=>{
    const {data:profile}=await supabase.from("profiles").select("*").eq("id",uid).single();
    const {data:apps}=await supabase.from("applications").select("*").eq("user_id",uid);
    const applied={};(apps||[]).forEach(a=>{applied[a.job_id]={date:a.applied_at,status:a.status||"applied",title:a.job_title,company:a.company,url:a.job_url,salary:a.salary};});
    const profData={...((profile&&profile.data)?profile.data:(profile||{})),email_verified:!!(profile&&profile.email_verified),plan:(profile&&profile.plan)||"basic"};
    onLogin({id:uid,email,name:profile?.name||profData.name||email,applied,profile:profData});
  };
  const verifyMfa=async()=>{
    setErr(""); setLoading(true);
    try{
      const { data:ch, error:ce }=await supabase.auth.mfa.challenge({ factorId:mfaFactor });
      if(ce){ setErr(ce.message||"Please try again."); setLoading(false); return; }
      const { error:ve }=await supabase.auth.mfa.verify({ factorId:mfaFactor, challengeId:ch.id, code:mfaCode.replace(/\s/g,"") });
      if(ve){ setErr("Incorrect code — try again."); setLoading(false); return; }
      await completeLogin(mfaUid);
    }catch(e){ setErr("Verification failed."); setLoading(false); }
  };
  const [agreed,setAgreed]=useState(false);
  const [name,setName]=useState(""),[email,setEmail]=useState(""),[pass,setPass]=useState(""),[pass2,setPass2]=useState("");
  const [err,setErr]=useState(""),[loading,setLoading]=useState(false),[resetMsg,setResetMsg]=useState("");
  const G="linear-gradient(135deg,#c9a84c,#e8613a)";
  const sendReset=async()=>{ setErr(""); setResetMsg(""); if(!email){setErr("Enter your email above first.");return;} setLoading(true); try{ await supabase.auth.resetPasswordForEmail(email,{redirectTo:window.location.origin+"/reset-password"}); }catch(e){} setLoading(false); setResetMsg("If an account exists for "+email+", a password reset link is on its way — check your inbox (and spam)."); };
  const submit=async()=>{
    setErr("");
    if(mode==="reset") return sendReset();
    if(!email||!pass){setErr("Fill in all fields.");return;}
    if(mode==="signup"&&!name){setErr("Enter your name.");return;}
    if(mode==="signup"&&!agreed){setErr("Please agree to the Terms and Privacy Policy.");return;}
    if(mode==="signup"&&pass.length<6){setErr("Password must be at least 6 characters.");return;}
    if(mode==="signup"&&pass!==pass2){setErr("Passwords do not match.");return;}
    setLoading(true);
    try{
      if(mode==="signup"){
        const _r=await fetch("/api/auth/signup",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email,password:pass,name,tosVersion:TOS_VERSION,turnstileToken:tsToken})});
        const _j=await _r.json().catch(()=>({}));
        if(!_r.ok){setErr(_j.error||"Could not create account.");setLoading(false);return;}
        const {data,error}=await supabase.auth.signInWithPassword({email,password:pass});
        if(error){setErr("Account created - please sign in.");setLoading(false);return;}
        window.location.href="/verify-email";return;
      }else{
        const _v=await fetch("/api/auth/verify-turnstile",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token:tsToken})}).then(r=>r.json()).catch(()=>({ok:true}));
        if(!_v.ok){setErr("Verification failed — please try again.");setLoading(false);return;}
        const {data,error}=await supabase.auth.signInWithPassword({email,password:pass});
        if(error){setErr("Invalid email or password.");setLoading(false);return;}
        try{ const { data:aal }=await supabase.auth.mfa.getAuthenticatorAssuranceLevel(); if(aal&&aal.nextLevel==="aal2"&&aal.currentLevel!=="aal2"){ const { data:facs }=await supabase.auth.mfa.listFactors(); const totp=((facs&&facs.totp)||[]).find(f=>f.status==="verified"); if(totp){ setMfaFactor(totp.id); setMfaUid(data.user.id); setMfaStep(true); setLoading(false); return; } } }catch(e){}
        await completeLogin(data.user.id);
      }
    }catch(e){setErr("Something went wrong. Please try again.");setLoading(false);}
  };
  const inp={width:"100%",background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.2)",color:"#f4edd8",borderRadius:9,padding:"11px 13px",fontSize:13,fontFamily:"inherit",boxSizing:"border-box",marginBottom:10,outline:"none"};
  return <div onClick={onClose} style={{position:"fixed",inset:0,background:"rgba(4,3,2,.8)",backdropFilter:"blur(4px)",zIndex:1000,display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
    <div onClick={e=>e.stopPropagation()} style={{width:"100%",maxWidth:380,background:"linear-gradient(160deg,#140e0a,#0a0608)",border:"1px solid rgba(201,168,76,.25)",borderRadius:16,padding:"26px 24px",position:"relative",boxShadow:"0 24px 70px rgba(0,0,0,.6)"}}>
      <button onClick={onClose} style={{position:"absolute",top:14,right:14,background:"none",border:"none",color:"rgba(244,237,216,.4)",cursor:"pointer",fontSize:18,lineHeight:1}}>✕</button>
      <div style={{textAlign:"center",marginBottom:18}}>
        <div style={{fontFamily:"'Cinzel Decorative',serif",fontSize:24,fontWeight:700,background:G,WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent",marginBottom:4}}>Main Quest</div>
        <div style={{fontSize:12,color:"rgba(244,237,216,.5)"}}>{mode==="reset"?"Enter your email to reset your password":mode==="login"?"Sign in to unlock all features":"Create a free account"}</div>
      </div>
      {mfaStep?<div style={{display:"flex",flexDirection:"column",gap:10}}><div style={{fontSize:12.5,color:"rgba(244,237,216,.6)",lineHeight:1.5,textAlign:"center"}}>Enter the 6-digit code from your authenticator app.</div><input style={{...inp,letterSpacing:4,textAlign:"center",fontSize:16}} value={mfaCode} onChange={e=>setMfaCode(e.target.value)} onKeyDown={e=>e.key==="Enter"&&verifyMfa()} placeholder="000000" inputMode="numeric" maxLength={6} autoFocus/>{err&&<div style={{fontSize:11.5,color:"#e07060",textAlign:"center"}}>{err}</div>}<button onClick={verifyMfa} disabled={loading} style={{width:"100%",background:G,border:"none",color:"#0a0608",cursor:"pointer",borderRadius:9,padding:"12px",fontSize:13,fontWeight:800,fontFamily:"'Cinzel',serif",opacity:loading?.7:1}}>{loading?"⟳":"Verify →"}</button><button onClick={()=>{setMfaStep(false);setMfaCode("");setErr("");}} style={{background:"none",border:"none",cursor:"pointer",color:"rgba(201,168,76,.7)",fontFamily:"'Cinzel',serif",fontSize:11.5}}>← Back</button></div>:<>{mode==="signup"&&<input style={inp} value={name} onChange={e=>setName(e.target.value)} placeholder="Your name"/>}
      <input style={inp} type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@email.com"/>
      {mode!=="reset"&&<input style={inp} type="password" value={pass} onChange={e=>setPass(e.target.value)} onKeyDown={e=>e.key==="Enter"&&submit()} placeholder="Password"/>}
      {mode==="signup"&&<input style={inp} type="password" value={pass2} onChange={e=>setPass2(e.target.value)} onKeyDown={e=>e.key==="Enter"&&submit()} placeholder="Confirm password"/>}
      {mode==="signup"&&<label onClick={()=>setAgreed(a=>!a)} style={{display:"flex",alignItems:"flex-start",gap:8,cursor:"pointer",margin:"2px 0 12px",fontSize:11,color:"rgba(244,237,216,.55)",lineHeight:1.4}}><div style={{width:15,height:15,borderRadius:4,border:`1.5px solid ${agreed?"#c9a84c":"rgba(201,168,76,.3)"}`,background:agreed?"#c9a84c":"transparent",flexShrink:0,marginTop:1,display:"flex",alignItems:"center",justifyContent:"center"}}>{agreed&&<I.Check s={9} c="#0a0608"/>}</div><span>I agree to the <a href="/terms" target="_blank" style={{color:"#c9a84c"}}>Terms</a> and <a href="/privacy" target="_blank" style={{color:"#c9a84c"}}>Privacy Policy</a>.</span></label>}
      {err&&<div style={{fontSize:11.5,color:"#e07060",marginBottom:10,textAlign:"center"}}>{err}</div>}
      {resetMsg&&<div style={{fontSize:12,color:"#7ecfb3",marginBottom:10,textAlign:"center",lineHeight:1.45}}>{resetMsg}</div>}
      {mode!=="reset"&&<TurnstileWidget onToken={setTsToken}/>}<button onClick={submit} disabled={loading} style={{width:"100%",background:G,border:"none",color:"#0a0608",cursor:loading?"default":"pointer",borderRadius:9,padding:"12px",fontSize:13,fontWeight:800,fontFamily:"'Cinzel',serif",letterSpacing:.5,opacity:loading?.7:1,marginBottom:12}}>{loading?"⟳":mode==="reset"?"Send Reset Link →":mode==="login"?"Sign In →":"Create Account →"}</button>
      {mode==="reset"?<p style={{textAlign:"center",fontSize:12,color:"rgba(244,237,216,.4)",margin:0}}><button onClick={()=>{setMode("login");setErr("");setResetMsg("");}} style={{background:"none",border:"none",cursor:"pointer",color:"#c9a84c",fontFamily:"'Cinzel',serif",fontSize:12,fontWeight:700}}>← Back to sign in</button></p>:<><p style={{textAlign:"center",fontSize:12,color:"rgba(244,237,216,.4)",margin:0}}>{mode==="login"?"Don't have an account? ":"Already have an account? "}<button onClick={()=>{setMode(m=>m==="login"?"signup":"login");setErr("");setResetMsg("");}} style={{background:"none",border:"none",cursor:"pointer",color:"#c9a84c",fontFamily:"'Cinzel',serif",fontSize:12,fontWeight:700}}>{mode==="login"?"Sign up free":"Sign in instead"}</button></p>{mode==="login"&&<p style={{textAlign:"center",margin:"8px 0 0"}}><button onClick={()=>{setMode("reset");setErr("");setResetMsg("");}} style={{background:"none",border:"none",cursor:"pointer",color:"rgba(201,168,76,.7)",fontFamily:"'Cinzel',serif",fontSize:11.5}}>Forgot password?</button></p>}</>}</>}
    </div>
  </div>;
}

// ── JOB ALERTS: model + matching ──────────────────────────────────────────────
// jobAlerts is an array of blocks: {id, roles[], seniority[], locations[], companies[], matchAll}.
// Older single-object configs are migrated on read so nothing breaks.
function asAlertArray(ja){
  if(Array.isArray(ja)) return ja;
  if(ja&&typeof ja==="object"){
    const roles=ja.roles||[], seniority=ja.seniority||[];
    const locations=typeof ja.locations==="string"?ja.locations.split(",").map(s=>s.trim()).filter(Boolean):(ja.locations||[]);
    const companies=typeof ja.companies==="string"?ja.companies.split(",").map(s=>s.trim()).filter(Boolean):(ja.companies||[]);
    if(roles.length||seniority.length||locations.length||companies.length)
      return [{id:"legacy",roles,seniority,locations,companies,matchAll:!!ja.matchAll}];
  }
  return [];
}
function alertHasCriteria(alerts){ return asAlertArray(alerts).length>0; }
// --- Precise role/title matching -------------------------------------------
// A job matches a selected title only if the WHOLE role is present as whole
// words (seniority prefixes ignored), not just a shared domain word. This stops
// "Game Producer" matching "Game Designer" or "Systems Support" matching
// "Systems Designer". Slash titles (UI/UX Designer) expand to alternatives.
const _MQ_LEVELS=/\b(senior|sr|junior|jr|principal|staff|associate|assoc|mid|entry|intermediate|ii|iii|iv)\b/g;
function _mqNorm(s){ return " "+String(s||"").toLowerCase().replace(/[\/_,.()\-]/g," ").replace(/[^a-z0-9 ]/g," ").replace(/\s+/g," ").trim()+" "; }
function _mqStrip(norm){ return " "+norm.replace(_MQ_LEVELS," ").replace(/\s+/g," ").trim()+" "; }
function _mqTokens(s){ return _mqStrip(_mqNorm(s)).trim().split(" ").filter(w=>w.length>1); }
function _mqExpandSlash(title){ const m=String(title||"").match(/([A-Za-z]+(?:\/[A-Za-z]+)+)/); if(!m) return [title]; const slashed=m[1]; return slashed.split("/").map(part=>String(title).replace(slashed,part)); }
function titleMatchesFilter(jobTitle, filterTitle){
  const jt=_mqStrip(_mqNorm(jobTitle));
  return _mqExpandSlash(filterTitle).some(alt=>{
    const ft=_mqStrip(_mqNorm(alt)).trim();
    if(!ft) return false;
    if(jt.includes(" "+ft+" ")) return true;               // full role phrase present
    const toks=_mqTokens(alt);
    return toks.length>0 && toks.every(tk=>jt.includes(" "+tk+" ")); // every role word present
  });
}

// Precompiled form of a title filter (expanded once, not per job) + a fast per-job test.
function _compileTitleFilter(filterTitle){
  return _mqExpandSlash(filterTitle).map(alt=>({ phrase:_mqStrip(_mqNorm(alt)).trim(), tokens:_mqTokens(alt) })).filter(a=>a.phrase);
}
function _titleMatchesCompiled(jtNorm, alts){
  return alts.some(a=>{ if(jtNorm.includes(" "+a.phrase+" ")) return true; return a.tokens.length>0 && a.tokens.every(tk=>jtNorm.includes(" "+tk+" ")); });
}
function jobMatchesOneAlert(job,a){
  const title=(job.title||"").toLowerCase();
  const comp=(job.company||"").toLowerCase();
  const loc=(job.location||"").toLowerCase();
  const results=[];
  if(a.roles&&a.roles.length) results.push(a.roles.some(r=>titleMatchesFilter(job.title,r)));
  if(a.seniority&&a.seniority.length) results.push(a.seniority.some(s=>{const t=String(s).toLowerCase();return title.includes(t)||title.includes(t.split("-")[0]);}));
  if(a.companies&&a.companies.length) results.push(a.companies.some(c=>comp.includes(String(c).toLowerCase())));
  if(a.locations&&a.locations.length) results.push(a.locations.some(l=>{const ll=String(l).toLowerCase();return loc.includes(ll)||(ll==="remote"&&(job.isRemote||/remote/i.test(loc)));}));
  if(results.length===0) return false;
  return a.matchAll ? results.every(Boolean) : results.some(Boolean);
}
function jobMatchesAnyAlert(job,alerts){ return asAlertArray(alerts).some(a=>jobMatchesOneAlert(job,a)); }

// Autocomplete input that turns picks into removable chips (for location & company).
function AutoInput({options,selected,onAdd,onRemove,placeholder}){
  const [q,setQ]=useState("");
  const ql=q.trim().toLowerCase();
  const matches=ql?options.filter(o=>o.toLowerCase().includes(ql)&&!selected.includes(o)).slice(0,8):[];
  const inp={background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.2)",color:"#f4edd8",colorScheme:"dark",borderRadius:8,padding:"10px 12px",fontSize:12,fontFamily:"inherit",width:"100%",boxSizing:"border-box",outline:"none"};
  const add=(v)=>{const t=String(v).trim();if(t&&!selected.includes(t))onAdd(t);setQ("");};
  return <div style={{position:"relative"}}>
    <input value={q} onChange={e=>setQ(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();add(q);}}} placeholder={placeholder} style={inp}/>
    {matches.length>0&&<div style={{position:"absolute",left:0,right:0,top:"100%",marginTop:4,background:"#140d14",border:"1px solid rgba(201,168,76,.3)",borderRadius:8,zIndex:5,maxHeight:180,overflowY:"auto",boxShadow:"0 12px 34px rgba(0,0,0,.5)"}}>
      {matches.map(m=><div key={m} onClick={()=>add(m)} style={{padding:"8px 11px",fontSize:12,color:"rgba(244,237,216,.8)",cursor:"pointer"}} onMouseEnter={e=>e.currentTarget.style.background="rgba(201,168,76,.1)"} onMouseLeave={e=>e.currentTarget.style.background=""}>{m}</div>)}
    </div>}
    {selected.length>0&&<div style={{display:"flex",flexWrap:"wrap",gap:6,marginTop:8}}>
      {selected.map(s=><span key={s} style={{display:"inline-flex",alignItems:"center",gap:5,background:"rgba(201,168,76,.12)",border:"1px solid rgba(201,168,76,.3)",color:"#f0d080",borderRadius:20,fontSize:11,padding:"3px 6px 3px 10px"}}>{s}<span onClick={()=>onRemove(s)} style={{cursor:"pointer",fontSize:14,lineHeight:1,color:"rgba(244,237,216,.6)"}}>×</span></span>)}
    </div>}
  </div>;
}

// Multi-alert manager: a step-by-step wizard + saved alert blocks. Premium-gated.
function JobAlertManager({alerts,onSave,isPremium,isAdmin,companyOptions,locationOptions}){
  const atAlertLimit = !isAdmin && (alerts||[]).length>=10;
  const [wiz,setWiz]=useState(null);
  const senOpts=["Intern","Junior","Mid-level","Senior","Lead","Principal","Director","Manager"];
  const STEPS=["Role","Seniority","Location","Company","Review"];
  const start=()=>{ if(atAlertLimit)return; setWiz({step:0,editId:null,draft:{roles:[],seniority:[],locations:[],companies:[],matchAll:false}}); };
  const edit=(a)=>setWiz({step:0,editId:a.id,draft:{roles:[...(a.roles||[])],seniority:[...(a.seniority||[])],locations:[...(a.locations||[])],companies:[...(a.companies||[])],matchAll:!!a.matchAll}});
  const setD=(patch)=>setWiz(w=>({...w,draft:{...w.draft,...patch}}));
  const commit=()=>{const d=wiz.draft;const clean={roles:d.roles,seniority:d.seniority,locations:d.locations,companies:d.companies,matchAll:d.matchAll};onSave(wiz.editId?alerts.map(a=>a.id===wiz.editId?{...clean,id:wiz.editId}:a):[...alerts,{...clean,id:Date.now().toString(36)+Math.random().toString(36).slice(2,6)}]);setWiz(null);};
  const summarize=(a)=>{const parts=[];if(a.roles&&a.roles.length)parts.push("Roles: "+a.roles.join(", "));if(a.seniority&&a.seniority.length)parts.push("Seniority: "+a.seniority.join(", "));if(a.locations&&a.locations.length)parts.push("Locations: "+a.locations.join(", "));if(a.companies&&a.companies.length)parts.push("Companies: "+a.companies.join(", "));return parts;};
  const lbl={fontSize:10,color:"rgba(201,168,76,.6)",textTransform:"uppercase",letterSpacing:.6,marginBottom:8,fontFamily:"'Cinzel',serif"};
  const content = wiz ? (()=>{ const d=wiz.draft; const empty=summarize(d).length===0;
    return <div style={{background:"rgba(201,168,76,.04)",border:"1px solid rgba(201,168,76,.2)",borderRadius:12,padding:14}}>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:12}}>
        <div style={{fontFamily:"'Cinzel',serif",fontSize:13,fontWeight:700,color:"#f0d080"}}>{wiz.editId?"Edit alert":"New alert"} — {STEPS[wiz.step]}</div>
        <div style={{fontSize:10,color:"rgba(244,237,216,.4)"}}>Step {wiz.step+1} of {STEPS.length}</div>
      </div>
      {wiz.step===0&&<div><div style={lbl}>Which roles?</div><div style={{maxHeight:220,overflowY:"auto",border:"1px solid rgba(201,168,76,.1)",borderRadius:8,padding:"6px 8px"}}><CheckGroup opts={JOB_CATS} sel={d.roles} onChange={v=>setD({roles:v})}/></div></div>}
      {wiz.step===1&&<div><div style={lbl}>Which seniority levels?</div><CheckGroup opts={senOpts} sel={d.seniority} onChange={v=>setD({seniority:v})}/></div>}
      {wiz.step===2&&<div><div style={lbl}>Which locations?</div><AutoInput options={locationOptions} selected={d.locations} onAdd={v=>setD({locations:[...d.locations,v]})} onRemove={v=>setD({locations:d.locations.filter(x=>x!==v)})} placeholder="Type a city, state, country or 'Remote'…"/></div>}
      {wiz.step===3&&<div><div style={lbl}>Which companies?</div><AutoInput options={companyOptions} selected={d.companies} onAdd={v=>setD({companies:[...d.companies,v]})} onRemove={v=>setD({companies:d.companies.filter(x=>x!==v)})} placeholder="Type a studio name…"/></div>}
      {wiz.step===4&&<div>
        <div style={lbl}>Review</div>
        <div style={{fontSize:12,color:"rgba(244,237,216,.7)",lineHeight:1.6,marginBottom:12}}>{empty?<span style={{color:"rgba(244,237,216,.4)",fontStyle:"italic"}}>No criteria picked — go back and choose at least one.</span>:summarize(d).map((s,i)=><div key={i}>• {s}</div>)}</div>
        <div onClick={()=>setD({matchAll:!d.matchAll})} style={{display:"flex",alignItems:"flex-start",gap:9,cursor:"pointer",padding:"10px 12px",background:"rgba(201,168,76,.04)",border:"1px solid rgba(201,168,76,.12)",borderRadius:9}}>
          <div style={{width:16,height:16,borderRadius:4,border:`1.5px solid ${d.matchAll?"#c9a84c":"rgba(201,168,76,.25)"}`,background:d.matchAll?"#c9a84c":"transparent",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,marginTop:1}}>{d.matchAll&&<I.Check s={10} c="#0a0608"/>}</div>
          <div><div style={{fontSize:12,fontWeight:600,color:"#f4edd8"}}>Match all criteria</div><div style={{fontSize:10.5,color:"rgba(244,237,216,.4)",marginTop:2,lineHeight:1.4}}>On = only alert when every criterion is true. Off = alert if any match.</div></div>
        </div>
      </div>}
      <div style={{display:"flex",justifyContent:"space-between",gap:8,marginTop:14}}>
        <button onClick={wiz.step===0?()=>setWiz(null):()=>setWiz(w=>({...w,step:w.step-1}))} style={{background:"rgba(244,237,216,.05)",border:"1px solid rgba(201,168,76,.15)",color:"rgba(244,237,216,.6)",cursor:"pointer",borderRadius:8,padding:"9px 16px",fontSize:11,fontFamily:"'Cinzel',serif",fontWeight:600}}>{wiz.step===0?"Cancel":"‹ Previous"}</button>
        {wiz.step<4?
          <button onClick={()=>setWiz(w=>({...w,step:w.step+1}))} style={{background:"rgba(201,168,76,.14)",border:"1px solid rgba(201,168,76,.4)",color:"#f0d080",cursor:"pointer",borderRadius:8,padding:"9px 16px",fontSize:11,fontFamily:"'Cinzel',serif",fontWeight:700}}>Next ›</button>
          :<button onClick={commit} disabled={empty} style={{background:empty?"rgba(201,168,76,.2)":"linear-gradient(135deg,#c9a84c,#f0d080)",border:"none",color:"#0a0608",cursor:empty?"default":"pointer",borderRadius:8,padding:"9px 20px",fontSize:11,fontFamily:"'Cinzel',serif",fontWeight:800,letterSpacing:.5,opacity:empty?.5:1}}>Save alert</button>}
      </div>
    </div>;
  })() : (
    <div>
      {alerts.length>0&&<div style={{display:"flex",flexDirection:"column",gap:8,marginBottom:10}}>
        {alerts.map(a=><div key={a.id} style={{background:"rgba(201,168,76,.04)",border:"1px solid rgba(201,168,76,.15)",borderRadius:10,padding:"11px 12px"}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:8}}>
            <div style={{flex:1,minWidth:0}}>{summarize(a).map((s,i)=><div key={i} style={{fontSize:11.5,color:"rgba(244,237,216,.7)",lineHeight:1.5}}>{s}</div>)}</div>
            <div style={{display:"flex",gap:6,flexShrink:0}}>
              <button onClick={()=>edit(a)} style={{background:"rgba(201,168,76,.1)",border:"1px solid rgba(201,168,76,.25)",color:"#f0d080",cursor:"pointer",borderRadius:7,padding:"4px 9px",fontSize:10,fontFamily:"'Cinzel',serif",fontWeight:600}}>Edit</button>
              <button onClick={()=>onSave(alerts.filter(x=>x.id!==a.id))} title="Delete" style={{background:"rgba(232,97,58,.1)",border:"1px solid rgba(232,97,58,.3)",color:"#e8a070",cursor:"pointer",borderRadius:7,width:26,fontSize:13,lineHeight:1}}>×</button>
            </div>
          </div>
          <div onClick={()=>onSave(alerts.map(x=>x.id===a.id?{...x,matchAll:!x.matchAll}:x))} style={{display:"flex",alignItems:"center",gap:7,marginTop:9,cursor:"pointer"}}>
            <div style={{width:15,height:15,borderRadius:4,border:`1.5px solid ${a.matchAll?"#c9a84c":"rgba(201,168,76,.25)"}`,background:a.matchAll?"#c9a84c":"transparent",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>{a.matchAll&&<I.Check s={9} c="#0a0608"/>}</div>
            <span style={{fontSize:10.5,color:"rgba(244,237,216,.5)"}}>Must match all criteria</span>
          </div>
        </div>)}
      </div>}
      {atAlertLimit
        ?<div style={{textAlign:"center",padding:"11px",background:"rgba(201,168,76,.05)",border:"1px dashed rgba(201,168,76,.25)",borderRadius:10,fontSize:11,color:"rgba(244,237,216,.5)",fontFamily:"'Cinzel',serif"}}>You've reached the maximum of 10 job alerts. Delete one to add another.</div>
        :<button data-tour="ja-add" onClick={start} style={{display:"flex",alignItems:"center",justifyContent:"center",gap:7,width:"100%",background:"rgba(201,168,76,.06)",border:"1px dashed rgba(201,168,76,.35)",color:"#f0d080",cursor:"pointer",borderRadius:10,padding:"11px",fontSize:12,fontWeight:700,fontFamily:"'Cinzel',serif",letterSpacing:.5}}><span style={{fontSize:16,lineHeight:1}}>+</span> Create job alert</button>}
    </div>
  );
  return <div style={{marginBottom:16}}>
    <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:10}}>
      <span style={{fontSize:11,color:"rgba(201,168,76,.7)",textTransform:"uppercase",letterSpacing:.8,fontFamily:"'Cinzel',serif"}}>Specific Job Alerts</span><TourAnchor id="job-alerts"/>
      <span style={{display:"flex",alignItems:"center",gap:3,background:"linear-gradient(135deg,rgba(201,168,76,.18),rgba(232,97,58,.1))",border:"1px solid rgba(201,168,76,.4)",color:"#f0d080",borderRadius:20,fontSize:8,padding:"2px 8px",fontFamily:"'Cinzel',serif",fontWeight:800,letterSpacing:.5}}>✦ PREMIUM</span>
    </div>
    <div style={{position:"relative",minHeight:isPremium?undefined:150}}>
      <div data-tour="ja-content" className={isPremium?undefined:"mq-locked-preview"} style={{opacity:isPremium?1:.3,pointerEvents:isPremium?"auto":"none",filter:isPremium?"none":"grayscale(.3)"}}>{content}</div>
      {!isPremium&&<div className="mq-lock-card" style={{position:"absolute",inset:0,display:"flex",alignItems:"center",justifyContent:"center",padding:6}}>
        <div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:5,background:"rgba(16,10,22,.94)",border:"1px solid rgba(201,168,76,.35)",borderRadius:10,padding:"12px 15px",maxWidth:230,textAlign:"center",boxShadow:"0 16px 50px rgba(0,0,0,.6)"}}>
          <I.Lock s={18} c="#c9a84c"/>
          <div style={{fontFamily:"'Cinzel',serif",fontSize:11.5,fontWeight:700,color:"#f0d080"}}>Premium Feature</div>
          <div style={{fontSize:10,color:"rgba(244,237,216,.55)",lineHeight:1.4}}>Upgrade for targeted job alerts by role, company &amp; location.</div><UpgradeLink label="Upgrade now" size={10.5} mt={2}/><TourButton id="job-alerts"/>
        </div>
      </div>}
    </div>
  </div>;
}

// ── INBOX PANEL (slide-over) ──────────────────────────────────────────────────
// Stable notification identity: company|title (lowercased, whitespace-collapsed),
// deliberately INDEPENDENT of the job's location string. Location text drifts between
// ATS feeds and scans (empty vs "Remote" vs "Remote, US"), which changed the old
// company|title|location key and made cleared jobs reappear as "new". _inboxKeyFrom
// normalizes any legacy key (old 3-part form included) so the seen-set still matches.
const _inboxKey = (c, t) => `${String(c || "").trim().toLowerCase().replace(/\s+/g, " ")}|${String(t || "").trim().toLowerCase().replace(/\s+/g, " ")}`;
const _inboxKeyFrom = (k) => { const a = String(k || "").split("|"); return _inboxKey(a[0], a[1]); };

// Inbox row with ✕ to clear and mobile swipe-left-to-delete.
function InboxItem({ n, onOpen, onDismiss, timeAgo }){
  const [dx,setDx]=useState(0);
  const [sw,setSw]=useState(false);
  const startX=useRef(0);
  const onTS=(e)=>{ startX.current=e.touches[0].clientX; setSw(true); };
  const onTM=(e)=>{ if(!sw)return; const d=e.touches[0].clientX-startX.current; setDx(d<0?Math.max(d,-140):Math.min(d,16)); };
  const onTE=()=>{ setSw(false); if(dx<-80){ setDx(-500); setTimeout(()=>onDismiss&&onDismiss(n.id),160); } else setDx(0); };
  return <div style={{position:"relative",marginBottom:6,borderRadius:10,overflow:"hidden"}}>
    <div style={{position:"absolute",inset:0,background:"rgba(192,50,26,.22)",display:"flex",alignItems:"center",justifyContent:"flex-end",paddingRight:18,color:"#e87060",fontSize:11,fontFamily:"'Cinzel',serif",fontWeight:700,letterSpacing:.5}}>DELETE</div>
    <div onClick={()=>{ if(dx===0&&onOpen) onOpen(n); }} onTouchStart={onTS} onTouchMove={onTM} onTouchEnd={onTE} title="Open this job on the board" style={{position:"relative",display:"flex",gap:10,padding:"11px 12px",borderRadius:10,cursor:"pointer",background:n.read?"#110b16":"#1c1410",border:`1px solid ${n.read?"rgba(201,168,76,.08)":"rgba(201,168,76,.2)"}`,transform:`translateX(${dx}px)`,transition:sw?"none":"transform .16s ease"}}>
      <div style={{width:8,height:8,borderRadius:"50%",background:n.read?"transparent":"#e8613a",flexShrink:0,marginTop:5}}/>
      <div style={{flex:1,minWidth:0}}>
        <div style={{fontSize:12.5,fontWeight:600,color:"#f4edd8",marginBottom:2}}>{n.title}</div>
        <div style={{fontSize:11,color:"rgba(244,237,216,.5)"}}>{n.company}{n.location?` · ${n.location}`:""}</div>
        <div style={{fontSize:10,color:"rgba(244,237,216,.3)",marginTop:3}}>{timeAgo(n.ts)}</div>
      </div>
      <button onClick={e=>{ e.stopPropagation(); onDismiss&&onDismiss(n.id); }} title="Clear this" style={{flexShrink:0,alignSelf:"flex-start",background:"transparent",border:"none",color:"rgba(201,168,76,.45)",cursor:"pointer",fontSize:14,lineHeight:1,padding:2}}>✕</button>
    </div>
  </div>;
}

function InboxPanel({items,onClose,onMarkRead,onMarkAllRead,onClear,onDismiss,onOpenJob,profile,onPatch,isPremium,isAdmin,companyOptions,locationOptions}){
  const [view,setView]=useState("inbox"); // "inbox" = matched-job feed; "notifications" = alert settings
  useEffect(()=>{ if(typeof document==="undefined")return; const b=document.body.style.overflow,h=document.documentElement.style.overflow; document.body.style.overflow="hidden"; document.documentElement.style.overflow="hidden"; return ()=>{ document.body.style.overflow=b; document.documentElement.style.overflow=h; }; },[]);
  const timeAgo=(ts)=>{const d=Date.now()-ts;const h=Math.floor(d/3600000);if(h<1)return"just now";if(h<24)return h+"h ago";return Math.floor(h/24)+"d ago";};
  const unread=items.filter(n=>!n.read).length;
  const P=profile||{};
  const notifyCompanies=P.notifyCompanies||[];
  const Tab=({id,label,badge})=><button onClick={()=>setView(id)} style={{flex:1,display:"flex",alignItems:"center",justifyContent:"center",gap:6,background:view===id?"rgba(201,168,76,.1)":"transparent",border:"none",borderBottom:`2px solid ${view===id?"#c9a84c":"transparent"}`,color:view===id?"#f0d080":"rgba(244,237,216,.45)",cursor:"pointer",fontSize:12,fontWeight:700,padding:"11px 8px",fontFamily:"'Cinzel',serif",letterSpacing:.5,transition:"all .15s"}}>{label}{badge>0&&<span style={{background:"#e8613a",color:"#fff",borderRadius:20,fontSize:9,padding:"1px 6px",fontWeight:800}}>{badge>9?"9+":badge}</span>}</button>;
  return <div onClick={onClose} style={{position:"fixed",inset:0,zIndex:200,background:"rgba(0,0,0,.55)",backdropFilter:"blur(2px)",display:"flex",justifyContent:"flex-end"}}>
    <div onClick={e=>e.stopPropagation()} style={{width:"min(400px,100%)",height:"100%",background:"#0c0810",borderLeft:"1px solid rgba(201,168,76,.2)",display:"flex",flexDirection:"column",boxShadow:"-20px 0 60px rgba(0,0,0,.5)"}}>
      {/* Header */}
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"16px 18px 12px",flexShrink:0}}>
        <div style={{display:"flex",alignItems:"center",gap:9}}>
          <I.Bell s={18} c="#c9a84c"/>
          <span style={{fontFamily:"'Cinzel',serif",fontSize:16,fontWeight:700,color:"#f0d080",letterSpacing:.5}}>Inbox</span>
        </div>
        <button onClick={onClose} style={{background:"none",border:"none",color:"rgba(244,237,216,.4)",cursor:"pointer",fontSize:22,lineHeight:1}}>×</button>
      </div>
      {/* Tab toggle: Inbox (matched jobs) | Notifications (manage alerts) */}
      <div style={{display:"flex",borderBottom:"1px solid rgba(201,168,76,.12)",flexShrink:0}}>
        <Tab id="inbox" label="Inbox" badge={unread}/>
        <Tab id="notifications" label="Notifications" badge={0}/>
      </div>
      {/* Body */}
      <div style={{flex:1,overflowY:"auto",padding:"14px 16px"}}>
        {view==="inbox"?
          <>
            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:10}}>
              <div style={{fontSize:11,color:"rgba(201,168,76,.7)",textTransform:"uppercase",letterSpacing:.8,fontFamily:"'Cinzel',serif"}}>Job Matches</div>
              {items.length>0&&<div style={{display:"flex",gap:12}}>
                {unread>0&&<button onClick={onMarkAllRead} style={{background:"none",border:"none",color:"#c9a84c",cursor:"pointer",fontSize:10.5,fontFamily:"'Cinzel',serif",fontWeight:600}}>Mark all read</button>}
                <button onClick={onClear} style={{background:"none",border:"none",color:"rgba(232,97,58,.7)",cursor:"pointer",fontSize:10.5,fontFamily:"'Cinzel',serif",fontWeight:600}}>Clear all</button>
              </div>}
            </div>
            {items.length===0?
              <div style={{textAlign:"center",color:"rgba(244,237,216,.35)",fontSize:11.5,padding:"46px 20px",lineHeight:1.6}}><div style={{marginBottom:12,opacity:.5,display:"flex",justifyContent:"center"}}><I.Bell s={30} c="rgba(244,237,216,.3)"/></div>No job matches yet. Set up alerts under <strong style={{color:"rgba(244,237,216,.55)"}}>Notifications</strong> and we'll drop matching roles here — tap one to jump to it on the board.</div>
            :
              items.map(n=>
                <InboxItem key={n.id} n={n} onOpen={onOpenJob} onDismiss={onDismiss} timeAgo={timeAgo}/>)}
          </>
        :
          <>
            {/* Specific job alerts (premium) */}
            <JobAlertManager alerts={asAlertArray(P.jobAlerts)} onSave={next=>onPatch&&onPatch({jobAlerts:next})} isPremium={isPremium} isAdmin={isAdmin} companyOptions={companyOptions||[]} locationOptions={locationOptions||[]}/>
            {/* Bell / company notification settings */}
            <div style={{marginBottom:8}}>
              <div style={{fontSize:11,color:"rgba(201,168,76,.7)",textTransform:"uppercase",letterSpacing:.8,fontFamily:"'Cinzel',serif",marginBottom:10}}>Notification Settings</div>
              <div style={{fontSize:11,color:"rgba(244,237,216,.45)",marginBottom:8,lineHeight:1.5}}>Followed companies — you'll be alerted when they post new roles. Tap the bell on any studio on the board to follow it.</div>
              <div style={{marginBottom:8}}>
                {notifyCompanies.length===0?
                  <div style={{fontSize:10.5,color:"rgba(244,237,216,.35)",fontStyle:"italic",padding:"9px 11px",background:"rgba(201,168,76,.02)",border:"1px dashed rgba(201,168,76,.15)",borderRadius:8,textAlign:"center"}}>No companies followed yet. Tap the bell on any studio on the board to follow it.</div>
                  :<div style={{display:"flex",flexDirection:"column",gap:6}}>
                    {notifyCompanies.map(cn=>
                      <div key={cn} style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:10,padding:"8px 11px",background:"rgba(201,168,76,.04)",border:"1px solid rgba(201,168,76,.1)",borderRadius:8}}>
                        <span style={{fontSize:12,color:"#f4edd8"}}>{cn}</span>
                        <span onClick={()=>onPatch&&onPatch({notifyCompanies:notifyCompanies.filter(x=>x!==cn)})} title="Unfollow" style={{cursor:"pointer",display:"flex",flexShrink:0}}><I.Bell s={14} c="#c9a84c" fill="#c9a84c"/></span>
                      </div>)}
                  </div>}
              </div>
              
            </div>
          </>
        }
      </div>
    </div>
  </div>;
}

// ── PRICING / PLAN COMPARISON CARD ────────────────────────────────────────────
// Free vs Premium at a glance. Used on the sign-in screen and as a dismissible
// banner on the board so guests can see what a subscription unlocks.
function PricingInfo({compact,onDismiss}){
  const GG="linear-gradient(135deg,#c9a84c,#f0d080)";
  // Compact = a short price strip for the landing/sign-in screen (the feature list
  // already lives elsewhere there), kept small so the page fits without scrolling.
  if(compact){
    return <div style={{background:"rgba(16,10,22,.5)",border:"1px solid rgba(201,168,76,.15)",borderRadius:12,padding:"10px 12px"}}>
      <div style={{fontFamily:"'Cinzel',serif",fontSize:9.5,color:"rgba(201,168,76,.7)",textTransform:"uppercase",letterSpacing:1,textAlign:"center",marginBottom:8}}>Free vs Premium</div>
      <div style={{display:"flex",gap:8}}>
        <div style={{flex:1,textAlign:"center",background:"rgba(201,168,76,.03)",border:"1px solid rgba(201,168,76,.14)",borderRadius:9,padding:"8px 6px"}}>
          <div style={{fontFamily:"'Cinzel',serif",fontWeight:700,fontSize:12,color:"#f4edd8"}}>Free</div>
          <div style={{fontSize:14,fontWeight:800,color:"#f0d080",margin:"2px 0"}}>$0</div>
          <div style={{fontSize:9.5,color:"rgba(244,237,216,.4)",lineHeight:1.3}}>Browse, apply &amp; track</div>
        </div>
        <div style={{flex:1,textAlign:"center",background:"linear-gradient(135deg,rgba(201,168,76,.12),rgba(232,97,58,.06))",border:"1px solid rgba(201,168,76,.4)",borderRadius:9,padding:"8px 6px"}}>
          <div style={{fontFamily:"'Cinzel',serif",fontWeight:700,fontSize:12,background:GG,WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent"}}>Premium</div>
          <div style={{fontSize:14,fontWeight:800,color:"#f0d080",margin:"2px 0"}}>$4.99<span style={{fontSize:9,fontWeight:600,color:"rgba(244,237,216,.4)"}}>/mo</span></div>
          <div style={{fontSize:9.5,color:"rgba(244,237,216,.4)",lineHeight:1.3}}>+ match score, alerts &amp; autofill</div>
        </div>
      </div>
      <div style={{fontSize:9,color:"rgba(244,237,216,.32)",textAlign:"center",marginTop:7}}>Plus $3.99/mo · Premium $7.99/mo · Lifetime $189.99</div>
    </div>;
  }
  const free=["Browse every listing","Apply to jobs","Track your applications","Job match score","Alerts for up to 5 companies"];
  const prem=["Match score breakdown","Email templates & autofill","Targeted job alerts","AI resume tailoring — Premium","AI interview prep — Premium"];
  const Card=({title,price,items,gold})=><div style={{flex:1,minWidth:0,background:gold?"linear-gradient(135deg,rgba(201,168,76,.1),rgba(232,97,58,.05))":"rgba(201,168,76,.03)",border:`1px solid ${gold?"rgba(201,168,76,.4)":"rgba(201,168,76,.14)"}`,borderRadius:12,padding:14}}>
    <div style={{display:"flex",alignItems:"center",gap:7,marginBottom:3}}>
      <span style={{fontFamily:"'Cinzel',serif",fontWeight:800,fontSize:14,...(gold?{background:GG,WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent"}:{color:"#f4edd8"}),letterSpacing:.5}}>{title}</span>
      {gold&&<span style={{background:"rgba(201,168,76,.16)",border:"1px solid rgba(201,168,76,.4)",color:"#f0d080",borderRadius:20,fontSize:8,padding:"1px 7px",fontFamily:"'Cinzel',serif",fontWeight:800,letterSpacing:.5}}>PRO</span>}
    </div>
    <div style={{fontSize:11,color:gold?"#f0d080":"rgba(244,237,216,.5)",marginBottom:10,minHeight:15,fontWeight:gold?700:400}}>{price}</div>
    <div style={{display:"flex",flexDirection:"column",gap:6}}>{items.map((it,i)=>
      <div key={i} style={{display:"flex",alignItems:"flex-start",gap:7,fontSize:11.5,color:"rgba(244,237,216,.72)",lineHeight:1.35}}>
        <span style={{color:gold?"#f0d080":"#7ecfb3",flexShrink:0,marginTop:1}}>✦</span>{it}
      </div>)}</div>
  </div>;
  return <div style={{position:"relative",background:"rgba(16,10,22,.5)",border:"1px solid rgba(201,168,76,.15)",borderRadius:14,padding:14}}>
    {onDismiss&&<button onClick={onDismiss} title="Dismiss" style={{position:"absolute",top:6,right:9,background:"none",border:"none",color:"rgba(244,237,216,.35)",cursor:"pointer",fontSize:16,lineHeight:1}}>×</button>}
    <div style={{fontFamily:"'Cinzel',serif",fontSize:11,color:"rgba(201,168,76,.75)",textTransform:"uppercase",letterSpacing:1.2,textAlign:"center",marginBottom:12}}>Choose Your Path</div>
    <div style={{display:"flex",flexDirection:"row",gap:10}}>
      <Card title="Basic" price="$0 — forever" items={free}/>
      <Card title="Plus & Premium" gold price="From $3.99/mo" items={prem}/>
    </div>
  </div>;
}

// ── AUTH ──────────────────────────────────────────────────────────────────────
// ── LANDING FEATURE SHOWCASE ─────
function ShotCarousel({ shots, forcedIdx, sectionTitle }){
  const [idx,setIdx]=useState(0);
  const [paused,setPaused]=useState(false);
  const [zoom,setZoom]=useState(false);
  const has=shots&&shots.length>0;
  useEffect(()=>{
    if(!has||paused||zoom||(forcedIdx!=null&&forcedIdx>=0)||shots.length<2) return;
    const tmr=setInterval(()=>setIdx(i=>(i+1)%shots.length),4500);
    return ()=>clearInterval(tmr);
  },[has,paused,zoom,forcedIdx,shots]);
  useEffect(()=>{ if(forcedIdx!=null&&forcedIdx>=0) setIdx(forcedIdx); },[forcedIdx]);
  useEffect(()=>{ if(typeof document==="undefined"||!zoom)return; const b=document.body.style.overflow,h=document.documentElement.style.overflow; document.body.style.overflow="hidden"; document.documentElement.style.overflow="hidden"; return ()=>{document.body.style.overflow=b;document.documentElement.style.overflow=h;}; },[zoom]);
  const go=(d)=>setIdx(i=>(i+d+shots.length)%shots.length);
  const swipeRef=useRef({x:0,y:0,moved:false});
  const onCarTouchStart=e=>{ const p=e.touches[0]; swipeRef.current={x:p.clientX,y:p.clientY,moved:false}; };
  const onCarTouchMove=e=>{ const p=e.touches[0]; if(Math.abs(p.clientX-swipeRef.current.x)>10) swipeRef.current.moved=true; };
  const onCarTouchEnd=e=>{ const p=e.changedTouches[0]; const dx=p.clientX-swipeRef.current.x, dy=p.clientY-swipeRef.current.y; if(shots.length>1 && Math.abs(dx)>40 && Math.abs(dx)>Math.abs(dy)){ setPaused(true); go(dx<0?1:-1); } };
  if(!has){
    return <div style={{width:"100%",height:"100%",minHeight:320,borderRadius:14,border:"1px dashed rgba(201,168,76,.35)",background:"rgba(201,168,76,.03)",display:"flex",alignItems:"center",justifyContent:"center",flexDirection:"column",gap:8}}>
      <span style={{fontFamily:"'Cinzel',serif",fontSize:13,color:"rgba(201,168,76,.6)"}}>Screenshot</span>
      <span style={{fontSize:11,color:"rgba(244,237,216,.3)"}}>{sectionTitle}</span>
    </div>;
  }
  const dot=(k,fixed)=>(<span key={k} onClick={e=>{e.stopPropagation();setIdx(k);}} style={{width:8,height:8,borderRadius:"50%",background:k===idx?"#f0d080":"rgba(244,237,216,.35)",cursor:"pointer",transition:"background .3s"}}/>);
  const arrowStyle=(side)=>({position:"absolute",[side]:8,top:"50%",transform:"translateY(-50%)",zIndex:3,width:34,height:34,borderRadius:"50%",background:"rgba(10,7,8,.4)",border:"1px solid rgba(201,168,76,.3)",color:"#f0d080",fontSize:20,lineHeight:1,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",backdropFilter:"blur(3px)"});
  return <><div onMouseEnter={()=>setPaused(true)} onMouseLeave={()=>setPaused(false)} onTouchStart={onCarTouchStart} onTouchMove={onCarTouchMove} onTouchEnd={onCarTouchEnd} onClick={()=>{ if(!swipeRef.current.moved) setZoom(true); }} style={{position:"relative",width:"100%",minHeight:200,cursor:"zoom-in",touchAction:"pan-y"}}>
    {/* invisible sizer: makes the frame take the ACTIVE image's natural height so images show full-size, uncropped, with no box */}
    <img src={shots[idx]} alt="" aria-hidden="true" style={{display:"block",width:"100%",height:"auto",visibility:"hidden",pointerEvents:"none"}}/>
    {shots.map((src,k)=>(<img key={k} src={src} alt="" onError={e=>{e.currentTarget.style.opacity=0;}} style={{position:"absolute",inset:0,width:"100%",height:"100%",objectFit:"contain",borderRadius:10,opacity:k===idx?1:0,transition:"opacity .7s ease",zIndex:1}}/>))}
    {shots.length>1&&<>
      <button onClick={e=>{e.stopPropagation();go(-1);}} aria-label="Previous" style={arrowStyle("left")}>‹</button>
      <button onClick={e=>{e.stopPropagation();go(1);}} aria-label="Next" style={arrowStyle("right")}>›</button>
      <div style={{position:"absolute",bottom:10,left:0,right:0,display:"flex",justifyContent:"center",gap:7,zIndex:3}}>{shots.map((_,k)=>dot(k))}</div>
    </>}
  </div>
  {zoom&&<div onClick={()=>setZoom(false)} style={{position:"fixed",inset:0,zIndex:500,background:"rgba(0,0,0,.92)",backdropFilter:"blur(4px)",display:"flex",alignItems:"center",justifyContent:"center"}}>
    <img src={shots[idx]} alt="" onClick={e=>e.stopPropagation()} style={{maxWidth:"92vw",maxHeight:"86vh",objectFit:"contain",borderRadius:8,boxShadow:"0 20px 80px rgba(0,0,0,.7)"}}/>
    <button onClick={()=>setZoom(false)} title="Close" style={{position:"fixed",top:18,right:22,zIndex:3,width:40,height:40,borderRadius:"50%",background:"rgba(20,14,10,.7)",border:"1px solid rgba(201,168,76,.4)",color:"#f0d080",fontSize:18,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center"}}>✕</button>
    {shots.length>1&&<>
      <button onClick={e=>{e.stopPropagation();go(-1);}} style={{position:"fixed",left:18,top:"50%",transform:"translateY(-50%)",zIndex:3,width:46,height:46,borderRadius:"50%",background:"rgba(20,14,10,.7)",border:"1px solid rgba(201,168,76,.4)",color:"#f0d080",fontSize:26,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center"}}>‹</button>
      <button onClick={e=>{e.stopPropagation();go(1);}} style={{position:"fixed",right:18,top:"50%",transform:"translateY(-50%)",zIndex:3,width:46,height:46,borderRadius:"50%",background:"rgba(20,14,10,.7)",border:"1px solid rgba(201,168,76,.4)",color:"#f0d080",fontSize:26,cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center"}}>›</button>
      <div style={{position:"fixed",bottom:22,left:0,right:0,display:"flex",justifyContent:"center",gap:8,zIndex:3}} onClick={e=>e.stopPropagation()}>{shots.map((_,k)=>dot(k,true))}</div>
    </>}
  </div>}
  </>;
}

function ShowcaseSection({ s, i, c0, c1 }){
  const [forced,setForced]=useState(null);
  return <section id={`feat-${s.slug}`} className="mq-feat-sec" style={{position:"relative",minHeight:"100vh",display:"flex",alignItems:"center",justifyContent:"center",padding:"64px 24px",background:`linear-gradient(180deg, ${c0}, ${c1})`,boxSizing:"border-box",fontFamily:"'Space Grotesk',sans-serif"}}>
    <div style={{position:"absolute",inset:0,backgroundImage:"linear-gradient(rgba(201,168,76,.03) 1px,transparent 1px),linear-gradient(90deg,rgba(201,168,76,.03) 1px,transparent 1px)",backgroundSize:"56px 56px",pointerEvents:"none",zIndex:0}}/>
    {i>0 && <div style={{position:"absolute",top:0,left:"50%",transform:"translate(-50%,-50%)",width:"min(78%,1000px)",height:1,background:"linear-gradient(to right, transparent, rgba(201,168,76,.5) 22%, rgba(201,168,76,.5) 78%, transparent)",pointerEvents:"none",zIndex:2}}/>}
    <div className="mq-show" style={{maxWidth:1440,width:"100%",display:"flex",gap:0,alignItems:"stretch",justifyContent:"center",position:"relative",zIndex:1}}>
      <div style={{flex:"1 1 33%",minWidth:280,display:"flex",flexDirection:"column",justifyContent:"center",padding:"0 22px 0 6px"}}>
        <div style={{fontFamily:"'Cinzel',serif",fontSize:11,letterSpacing:3,color:"rgba(201,168,76,.7)",textTransform:"uppercase",marginBottom:12}}>{`0${i+1}`} — Feature</div>
        <h2 style={{fontFamily:"'Cinzel Decorative',serif",fontSize:38,fontWeight:700,color:"#f0d080",lineHeight:1.15,marginBottom:16}}>{s.title}</h2>
        <p style={{fontSize:16,color:"rgba(244,237,216,.6)",lineHeight:1.7,marginBottom:28}}>{s.tagline}</p>
        <div style={{display:"flex",flexDirection:"column",gap:12}}>
          {s.subs.map((sub,k)=>(
            <div key={k} onMouseEnter={()=>{ if(sub.shot!=null) setForced(sub.shot); }} onMouseLeave={()=>setForced(null)} style={{display:"flex",gap:12,alignItems:"flex-start",padding:"12px 14px",background:"rgba(201,168,76,.04)",border:"1px solid rgba(201,168,76,.12)",borderRadius:10,cursor:sub.shot!=null?"pointer":"default",transition:"background .2s,border-color .2s"}} onMouseOver={e=>{e.currentTarget.style.background="rgba(201,168,76,.08)";e.currentTarget.style.borderColor="rgba(201,168,76,.3)";}} onMouseOut={e=>{e.currentTarget.style.background="rgba(201,168,76,.04)";e.currentTarget.style.borderColor="rgba(201,168,76,.12)";}}>
              <span style={{fontFamily:"'Cinzel',serif",color:"#c9a84c",fontWeight:800,fontSize:13,flexShrink:0,marginTop:1}}>◆</span>
              <div>
                <div style={{fontFamily:"'Cinzel',serif",fontSize:13,fontWeight:700,color:"#f4edd8",marginBottom:3,display:"flex",alignItems:"center",gap:7,flexWrap:"wrap"}}>{sub.label}{sub.tier&&<span style={{background:sub.tier.indexOf("premium")===0?"linear-gradient(135deg,#f7d98a,#e8613a)":"linear-gradient(135deg,#c9a84c,#f0d080)",color:sub.tier.indexOf("premium")===0?"#1a0e06":"#0a0608",borderRadius:20,fontSize:7.5,fontWeight:800,letterSpacing:.5,padding:"2px 7px",fontFamily:"'Cinzel',serif",textTransform:"uppercase",boxShadow:sub.tier.indexOf("premium")===0?"0 0 12px rgba(232,120,58,.6)":"0 0 10px rgba(201,168,76,.55)",flexShrink:0}}>{sub.tier}</span>}</div>
                <div style={{fontSize:12.5,color:"rgba(244,237,216,.5)",lineHeight:1.55}}>{sub.desc}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="mq-vdiv" style={{alignSelf:"stretch",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",flex:"0 0 auto",padding:"18px 0"}}>
        <div style={{flex:1,width:1,background:"linear-gradient(to bottom, transparent, rgba(201,168,76,.4))"}}/>
        <span style={{color:"#c9a84c",fontSize:16,margin:"9px 0",textShadow:"0 0 9px rgba(201,168,76,.6)"}}>✦</span>
        <div style={{flex:1,width:1,background:"linear-gradient(to bottom, rgba(201,168,76,.4), transparent)"}}/>
      </div>
      <div className="mq-shot" style={{flex:"1 1 55%",minWidth:300,display:"flex",padding:"0 18px"}}>
        <ShotCarousel shots={s.shots} forcedIdx={forced} sectionTitle={s.title}/>
      </div>
    </div>
  </section>;
}

function FeatureShowcase(){
  const [showTop,setShowTop]=useState(false);
  useEffect(()=>{
    const onScroll=()=>setShowTop(window.scrollY>window.innerHeight*0.6);
    window.addEventListener("scroll",onScroll,{passive:true}); onScroll();
    return ()=>window.removeEventListener("scroll",onScroll);
  },[]);
  const SECTIONS=[
    {slug:"job-board",title:"Job Hub",
     tagline:"Every game-industry opening, gathered into one living board that never goes stale.",
     shots:["/shots/JobBoard_IMG01.webp","/shots/Filter_IMG.webp","/shots/LiveFeed_IMG.webp","/shots/SavedJobs_IMG.webp"],
     subs:[
       {label:"Filters & Sorting",shot:1,desc:"Dial in exactly what you’re after — filter by region, state or country, role category, seniority, studio tier, and work type, then sort by best match, newest, or experience level. Go as broad as “all remote gameplay roles” or as precise as “senior AAA technical artists in California.”"},
       {label:"Live Feeds",shot:2,desc:"The jobs are as new as you are active. Every time you open the board, Main Quest re-scans the source feeds for brand-new postings — so what you see is always live, never a stale, days-old cache."},
       {label:"Save & Share Jobs",shot:3,desc:"Bookmark any posting to your saved list to revisit later, and share a role with a single link — perfect for sending an opening to a friend or building out your own shortlist."},
     ]},
    {slug:"company-alerts",title:"Live Company Alerts",tagline:"Never miss the moment your dream studio starts hiring.",
     shots:["/shots/Notifications_IMG.webp","/shots/CompanyBell_IMG.webp","/shots/EmailDigest_IMG.webp"],
     subs:[
      {label:"Job-Specific Notifications",tier:"plus",shot:0,desc:"Set your criteria once and get pinged the moment a brand-new posting matches — by role, location, seniority, and more — so you’re among the first to apply."},
      {label:"Company Bell",shot:1,desc:"Follow any studio with a tap of the bell and get notified whenever it posts new openings, no matter what they are."},
      {label:"Email Digest",shot:2,desc:"Prefer it in your inbox? Get a periodic email rounding up the newest matching roles so you never have to check manually."},
    ]},
    {slug:"email-templates",title:"Email-Apply Templates",tagline:"Write one great application email, then send it everywhere in a click.",
     shots:["/shots/EmailTemplate_IMG.webp"],
     subs:[
      {label:"Customizable One-Click Generation",tier:"plus",desc:"Let AI draft a polished, professional application email from scratch that you can reuse across every email-apply role.\n\nCompany name, position, and your links drop into the draft automatically for each job — no copy-pasting, no typos.\n\nEdit, tweak, and save your own template exactly how you want it, with placeholders you control."},
    ]},
    {slug:"job-match-score-breakdown",title:"Match Score Breakdown",tagline:"Know exactly how well you fit a role — and precisely why, factor by factor.",
     shots:["/shots/Breakdown_IMG.webp"],
     subs:[
      {label:"Factor Breakdown & Potential Improvements",tier:"plus",desc:"See your 0–10 match split by factor — skills, experience level, seniority, location, and keyword overlap — so the score is never a black box.\n\nGet concrete, specific suggestions on what to add or adjust in your profile to raise your match on a given role."},
    ]},
    {slug:"ai-resume-tailor",title:"Resume Tailoring",tagline:"Reshape your resume for any role in seconds — without losing what makes it yours.",
     shots:["/shots/KeywordMatch_IMG.webp","/shots/TailorResume_IMG.webp"],
     subs:[
      {label:"Keyword Matching",tier:"premium",shot:0,desc:"Surfaces the exact skills and terms a posting is looking for, so you can speak the role’s language."},
      {label:"Surgical Editing & Updated Match Score",tier:"premium",shot:1,desc:"Rewrites and sharpens your bullet points to fit the role while preserving your real experience, voice, and original formatting.\n\nShows your match score before and after tailoring, so you can see exactly how much stronger a fit you’ve become."},
    ]},
    {slug:"application-tracking",title:"Job-Specific Interview Prep",tagline:"Every application, organized from first click to final answer — and prepped to win.",
     shots:["/shots/InterviewPrep_IMG.webp","/shots/Applications_IMG.webp"],
     subs:[
      {label:"Interview Prep",tier:"premium",shot:0,desc:"Generate interview prep tuned to the exact studio and role you’re applying to — likely questions, what the company values, and talking points pulled from the posting and the studio itself."},
      {label:"Application Tracking",shot:1,desc:"Track every application through its stages — Applied, Interview, Offer, and Denied — so you always know where each one stands at a glance."},
    ]},
  ];
  const SHADE=["#080608","#0b0812","#080a0e","#0c0711","#090610","#0a0812","#080608"];
  return <>
    <style>{`@media(min-width:768px){html{scroll-snap-type:y proximity;scroll-behavior:smooth}.mq-feat-sec{scroll-snap-align:start}.mq-footer{scroll-snap-align:end}}@media(max-width:1000px){.mq-show{display:block!important}.mq-vdiv{display:none!important}.mq-shot{margin-top:30px}}`}</style>
    {SECTIONS.map((s,i)=>(<ShowcaseSection key={s.slug} s={s} i={i} c0={SHADE[i]} c1={SHADE[i+1]}/>))}
    <footer className="mq-footer" style={{borderTop:"1px solid rgba(201,168,76,.12)",padding:"20px 24px",display:"flex",flexWrap:"wrap",alignItems:"center",justifyContent:"space-between",gap:12,background:"rgba(8,6,8,.85)",position:"relative",zIndex:1}}>
      <div style={{fontSize:11,color:"rgba(244,237,216,.35)",lineHeight:1.5,maxWidth:560}}>
        Main Quest aggregates publicly available job listings and is not affiliated with any studio listed. Job data may be inaccurate — always verify on the employer’s official site. Trademarks belong to their respective owners.
      </div>
      <div style={{display:"flex",gap:"8px 16px",alignItems:"center",flexWrap:"wrap"}}>
        <Link href="/support" style={{fontSize:11,color:"#c9a84c",textDecoration:"none",fontFamily:"'Cinzel',serif"}}>Support</Link>
        <Link href="/privacy" style={{fontSize:11,color:"#c9a84c",textDecoration:"none",fontFamily:"'Cinzel',serif"}}>Privacy Policy</Link>
        <Link href="/terms" style={{fontSize:11,color:"#c9a84c",textDecoration:"none",fontFamily:"'Cinzel',serif"}}>Terms of Service</Link>
        <span style={{fontSize:11,color:"rgba(244,237,216,.25)"}}>© 2026 Main Quest. All rights reserved.</span>
      </div>
    </footer>
    {showTop&&<button onClick={()=>window.scrollTo({top:0,behavior:"smooth"})} title="Back to top" style={{position:"fixed",bottom:24,right:24,zIndex:200,width:46,height:46,borderRadius:"50%",background:"rgba(201,168,76,.5)",border:"1px solid rgba(201,168,76,.6)",color:"#0a0608",cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",boxShadow:"0 4px 16px rgba(0,0,0,.4)",backdropFilter:"blur(4px)"}}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0a0608" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M18 15l-6-6-6 6"/></svg></button>}
  </>;
}

function Auth({onLogin,onGuest,outage}) {
  const mobile = useIsMobile();
  const [mode,setMode]=useState("login");const [tsToken,setTsToken]=useState("");
  const [mfaStep,setMfaStep]=useState(false),[mfaFactor,setMfaFactor]=useState(""),[mfaUid,setMfaUid]=useState(""),[mfaCode,setMfaCode]=useState("");
  const completeLogin=async(uid)=>{
    const { data: profile } = await supabase.from("profiles").select("*").eq("id", uid).single();
    const { data: apps } = await supabase.from("applications").select("*").eq("user_id", uid);
    const applied = {};
    (apps || []).forEach(a => { applied[a.job_id] = { date: a.applied_at, status: a.status || "applied", title: a.job_title, company: a.company, url: a.job_url, salary: a.salary }; });
    const saved = {};
    try { const { data: sv } = await supabase.from("saved_jobs").select("job_id,saved_at").eq("user_id", uid); (sv || []).forEach(s => { saved[s.job_id] = { date: s.saved_at }; }); } catch (e) {}
    const profData = { ...((profile && profile.data) ? profile.data : (profile || {})), email_verified: !!(profile && profile.email_verified), plan: (profile && profile.plan) || "basic" };
    onLogin({ id: uid, email, name: profile?.name || profData.name || email, applied, saved, profile: profData });
  };
  const verifyMfa=async()=>{ setErr(""); setLoading(true); try{ const { data:ch, error:ce }=await supabase.auth.mfa.challenge({ factorId:mfaFactor }); if(ce){ setErr(ce.message||"Please try again."); setLoading(false); return; } const { error:ve }=await supabase.auth.mfa.verify({ factorId:mfaFactor, challengeId:ch.id, code:mfaCode.replace(/\s/g,"") }); if(ve){ setErr("Incorrect code — try again."); setLoading(false); return; } await completeLogin(mfaUid); }catch(e){ setErr("Verification failed."); setLoading(false); } };
  const [agreed,setAgreed]=useState(false);
  const [staySignedIn,setStaySignedIn]=useState(true);
  const [name,setName]=useState(""),  [email,setEmail]=useState(""), [pass,setPass]=useState(""), [pass2,setPass2]=useState("");
  const [err,setErr]=useState(""), [loading,setLoading]=useState(false), [show,setShow]=useState(false), [resetMsg,setResetMsg]=useState("");
  const [mobileFormOpen,setMobileFormOpen]=useState(false);
  const sendReset = async () => { setErr(""); setResetMsg(""); if(!email){ setErr("Enter your email above, then tap Forgot password."); return; } setLoading(true); try{ await supabase.auth.resetPasswordForEmail(email,{ redirectTo: window.location.origin+"/reset-password" }); }catch(e){} setLoading(false); setResetMsg("If an account exists for "+email+", a password reset link is on its way — check your inbox (and spam)."); };
  const submit = async () => {
    setErr("");
    if (!email || !pass) { setErr("Fill in all fields."); return; }
    if (mode === "signup" && !name) { setErr("Enter your name."); return; }
    if (mode === "signup" && !agreed) { setErr("Please agree to the Terms of Service and Privacy Policy."); return; }
    if (mode === "signup" && pass.length < 6) { setErr("Password must be at least 6 characters."); return; }
    if (mode === "signup" && pass !== pass2) { setErr("Passwords do not match."); return; }
    setLoading(true);
    try {
      if (mode === "signup") {
        const _r = await fetch("/api/auth/signup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: pass, name, tosVersion: TOS_VERSION, turnstileToken: tsToken }) });
        const _j = await _r.json().catch(() => ({}));
        if (!_r.ok) { setErr(_j.error || "Could not create account."); setLoading(false); return; }
        const { data, error } = await supabase.auth.signInWithPassword({ email, password: pass });
        if (error) { setErr("Account created - please sign in."); setLoading(false); return; }
        window.location.href = "/verify-email"; return;
      } else {
        const _v=await fetch("/api/auth/verify-turnstile",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token:tsToken})}).then(r=>r.json()).catch(()=>({ok:true}));
        if(!_v.ok){setErr("Verification failed — please try again.");setLoading(false);return;}
        const { data, error } = await supabase.auth.signInWithPassword({ email, password: pass });
        if (error) { setErr("Invalid email or password."); setLoading(false); return; }
        try{ if(staySignedIn){localStorage.setItem("mq_stay","1");}else{localStorage.removeItem("mq_stay");sessionStorage.setItem("mq_session","1");} }catch{}
        try{ const { data:aal }=await supabase.auth.mfa.getAuthenticatorAssuranceLevel(); if(aal&&aal.nextLevel==="aal2"&&aal.currentLevel!=="aal2"){ const { data:facs }=await supabase.auth.mfa.listFactors(); const totp=((facs&&facs.totp)||[]).find(f=>f.status==="verified"); if(totp){ setMfaFactor(totp.id); setMfaUid(data.user.id); setMfaStep(true); setLoading(false); return; } } }catch(e){}
        await completeLogin(data.user.id);
      }
    } catch (e) {
      setErr("Something went wrong. Please try again.");
      setLoading(false);
    }
  };
  const G="linear-gradient(135deg,#c9a84c,#e8613a)";
  return <>
    <Head>
      <title>Main Quest Jobs - Game Industry Job Hub</title>
      <meta name="description" content="Main Quest is a job board for the game industry — hundreds of studios in one place, with match scores, application tracking, AI resume tools, and job alerts."/>
      <meta property="og:type" content="website"/>
      <meta property="og:site_name" content="Main Quest"/>
      <meta property="og:title" content="Main Quest Jobs - Game Industry Job Hub"/>
      <meta property="og:description" content="Hundreds of game studios in one job board — with match scores, application tracking, AI resume tools, and job alerts."/>
      <meta property="og:url" content="https://mainquestjobs.com"/>
      <meta property="og:image" content="https://mainquestjobs.com/ogdefault.png"/>
      <meta name="twitter:card" content="summary_large_image"/>
      <meta name="twitter:title" content="Main Quest Jobs - Game Industry Job Hub"/>
      <meta name="twitter:description" content="Hundreds of game studios in one job board — with match scores, application tracking, AI resume tools, and job alerts."/>
      <meta name="twitter:image" content="https://mainquestjobs.com/ogdefault.png"/>
      <link rel="icon" href="/favicon.ico" sizes="any"/>
      <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png"/>
      <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png"/>
      <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png"/>
      <meta name="viewport" content="width=device-width, initial-scale=1"/>
      <link rel="preconnect" href="https://fonts.googleapis.com"/>
      <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous"/>
      <link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=Cinzel:wght@400;700;900&family=Cinzel+Decorative:wght@700&display=swap" rel="stylesheet"/>
    </Head>
    <div style={{minHeight:"100vh",background:"#080608",display:"flex",fontFamily:"'Space Grotesk',sans-serif",position:"relative",overflow:"hidden",alignItems:"stretch"}}>
    <style>{`html,body{overflow-x:hidden;max-width:100vw}.ai{color:#f4edd8}select{color-scheme:dark!important;background-color:#140e0a!important;background:#140e0a!important;color:#f4edd8!important;-webkit-appearance:none;-moz-appearance:none;appearance:none;background-image:url("data:image/svg+xml;charset=US-ASCII,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2212%22%20height%3D%2212%22%20viewBox%3D%220%200%2012%2012%22%3E%3Cpath%20fill%3D%22%23c9a84c%22%20d%3D%22M2%204l4%204%204-4z%22%2F%3E%3C%2Fsvg%3E")!important;background-repeat:no-repeat!important;background-position:right 10px center!important;padding-right:28px!important;cursor:pointer}select option{background-color:#140e0a!important;background:#140e0a!important;color:#f4edd8!important}select optgroup{background-color:#140e0a!important;color:#f4edd8!important}select option:hover,select option:checked,select option:focus,select option:active{background-color:#2a1d12!important;background:#2a1d12!important;color:#f0d080!important;box-shadow:0 0 10px 100px #2a1d12 inset!important}select:focus{outline:none;border-color:rgba(201,168,76,.5)!important}.ai-in{animation:ain .6s both}@keyframes ain{from{opacity:0;transform:translateY(20px)}to{opacity:1;transform:translateY(0)}}@keyframes ob1{0%,100%{transform:translate(0,0)}50%{transform:translate(50px,-30px)}}@keyframes ob2{0%,100%{transform:translate(0,0)}50%{transform:translate(-60px,30px)}}input.mq-in{width:100%;background:rgba(201,168,76,.07);border:1px solid rgba(201,168,76,.22);color:#f4edd8;border-radius:10px;padding:10px 12px 10px 38px;font-size:14px;font-family:'Space Grotesk',sans-serif;box-sizing:border-box;transition:all .2s}input.mq-in:focus{outline:none;border-color:#c9a84c;background:rgba(201,168,76,.1);box-shadow:0 0 0 3px rgba(201,168,76,.15)}input.mq-in::placeholder{color:rgba(244,237,216,.3)}`}</style>
    {/* Reduced-mode marquee — full-width, non-dismissible, only on this landing screen
        (it lives inside Auth, so it never renders once you're on the board as a guest). */}
    {outage&&<div style={{position:"fixed",top:0,left:0,right:0,zIndex:1800,height:32,background:"linear-gradient(90deg,#b02a16,#e8613a)",borderBottom:"1px solid rgba(0,0,0,.35)",overflow:"hidden",display:"flex",alignItems:"center",boxShadow:"0 2px 12px rgba(0,0,0,.4)"}}>
      <style>{`@keyframes mqerrpan{0%{transform:translateX(0)}100%{transform:translateX(-50%)}}`}</style>
      <div style={{display:"inline-flex",flexShrink:0,whiteSpace:"nowrap",animation:"mqerrpan 28s linear infinite",willChange:"transform"}}>
        {[0,1].map(i=><span key={i} style={{paddingRight:80,fontSize:12,fontWeight:700,color:"#fff",fontFamily:"'Cinzel',serif",letterSpacing:.4}}>⚠ Main Quest is in reduced mode — sign-in and account features are temporarily unavailable while we work on it. You can still browse every job posting by continuing as a guest below.</span>)}
      </div>
    </div>}
    <div style={{position:"fixed",inset:0,pointerEvents:"none"}}>
      <div style={{position:"absolute",width:600,height:600,borderRadius:"50%",filter:"blur(120px)",opacity:.18,background:"radial-gradient(circle,#c9a84c,transparent)",top:-180,left:-120,animation:"ob1 18s ease-in-out infinite"}}/>
      <div style={{position:"absolute",width:500,height:500,borderRadius:"50%",filter:"blur(120px)",opacity:.14,background:"radial-gradient(circle,#8b2020,transparent)",bottom:-180,right:-120,animation:"ob2 22s ease-in-out infinite"}}/>
      <div style={{position:"absolute",inset:0,backgroundImage:"linear-gradient(rgba(201,168,76,.025) 1px,transparent 1px),linear-gradient(90deg,rgba(201,168,76,.025) 1px,transparent 1px)",backgroundSize:"56px 56px"}}/>
    </div>
    {/* Left branding (info panel) — shown on both desktop and mobile */}
    <div className="ai-in" style={{flex:1,display:"flex",flexDirection:"column",justifyContent:"center",padding:mobile?"24px 20px 40px":"48px 6vw",position:mobile?"relative":"sticky",top:0,minHeight:mobile?"auto":"100vh",zIndex:1,overflowY:mobile?"visible":"auto",borderRight:mobile?"none":"none",maxWidth:mobile?"100%":"none"}}>
      {/* Mobile-only Sign In button at the top */}
            <div style={{width:"100%",maxWidth:mobile?"100%":560,margin:"0 auto"}}>
      {/* Logo */}
      <div style={{display:"flex",alignItems:"center",gap:14,marginBottom:28}}>
        <div style={{fontSize:44,filter:"drop-shadow(0 0 20px rgba(201,168,76,.6))",display:"flex",alignItems:"center",justifyContent:"center"}}><I.SwordShield s={34} c="#c9a84c"/></div>
        <div>
          <div style={{fontFamily:"'Cinzel',serif",fontSize:9,color:"rgba(201,168,76,.55)",letterSpacing:5,lineHeight:1,marginBottom:4}}>— YOUR CAREER —</div>
          <div style={{fontFamily:"'Cinzel Decorative',serif",fontSize:32,fontWeight:700,background:G,WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent",lineHeight:1.1}}>Main Quest</div>
        </div>
        {/* Mobile-only inline Sign In button, to the right of the title */}
        {mobile&&<><div style={{flex:1}}/><button onClick={()=>setMobileFormOpen(true)} style={{background:"linear-gradient(135deg,#c9a84c,#e8613a)",border:"none",color:"#0a0608",cursor:"pointer",borderRadius:8,padding:"8px 16px",fontSize:12,fontWeight:800,fontFamily:"'Cinzel',serif",letterSpacing:.5,flexShrink:0,whiteSpace:"nowrap"}}>Sign In</button></>}
      </div>
      {/* Hero tagline */}
      <h1 style={{fontFamily:"'Cinzel',serif",fontSize:28,fontWeight:700,color:"#f4edd8",lineHeight:1.3,marginBottom:10,letterSpacing:.5}}>Your launchpad into the game industry.</h1>
      <p style={{color:"rgba(244,237,216,.55)",fontSize:14,lineHeight:1.7,marginBottom:28}}>One giant game job hub. Main Quest brings live job listings from game studios across the world into one convenient place — with smart job match scoring, resume tailoring, and job specific interview prep to help you land your next role faster.</p>
      {/* Divider */}
      <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:24,opacity:.5}}>
        <div style={{flex:1,height:1,background:"linear-gradient(90deg,transparent,rgba(201,168,76,.6))"}}/>
        <span style={{fontFamily:"'Cinzel',serif",fontSize:11,color:"#c9a84c",letterSpacing:2}}>✦ ✦ ✦</span>
        <div style={{flex:1,height:1,background:"linear-gradient(270deg,transparent,rgba(201,168,76,.6))"}}/>
      </div>
      {/* Features */}
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginBottom:24}}>
        {[
          [<I.Globe s={17} c="#f0d080"/>,"Job Hub",`${MQ_STUDIOS_LABEL} studios across the world with ${MQ_ROLES_LABEL} open roles, filtered by state, role, and experience.`,false,"job-board"],
          [<I.Target s={17} c="#f0d080"/>,"Match Score Breakdown","A full breakdown of why each posting fits — skills, experience, role, and keywords, not just a number.","plus","job-match-score-breakdown"],
          [<I.Bell s={17} c="#f0d080"/>,"Live Company Alerts","Turn on notifications for the studios you care about most.",false,"company-alerts"],
          [<I.Lightning s={17} c="#f0d080"/>,"Resume Tailoring","Rewrite your resume to fit any posting with AI - surgical edits, matched keywords, and a fit score.","premium","ai-resume-tailor"],
          [<I.Send s={17} c="#f0d080"/>,"Email-Apply Templates","Save a reusable template that auto-fills for each job you apply to.","plus","email-templates"],
          [<I.Clipboard s={17} c="#f0d080"/>,"Job-Specific Interview Prep","Track every application with one click and generate interview prep tuned to the exact studio and role that you are applying to.","premium","application-tracking"],
        ].map(([ic,title,desc,tier,slug])=>{
          const isP=tier==="premium", isPlus=tier==="plus", paid=isP||isPlus;
          const glow=isP?"0 0 20px rgba(232,120,58,.26)":"";
          return <div key={title} onClick={()=>{const el=document.getElementById("feat-"+slug);el&&el.scrollIntoView({behavior:"smooth"});}} onMouseEnter={e=>{e.currentTarget.style.transform="translateY(-2px)";e.currentTarget.style.boxShadow=isP?"0 6px 26px rgba(232,120,58,.42)":"0 6px 20px rgba(201,168,76,.2)";}} onMouseLeave={e=>{e.currentTarget.style.transform="";e.currentTarget.style.boxShadow=glow;}} style={{cursor:"pointer",transition:"transform .15s,box-shadow .15s",position:"relative",display:"flex",alignItems:"flex-start",gap:10,padding:"10px 12px",background:isP?"linear-gradient(150deg,rgba(232,140,58,.13),rgba(201,168,76,.03))":isPlus?"linear-gradient(150deg,rgba(201,168,76,.09),rgba(201,168,76,.03))":"rgba(201,168,76,.04)",border:`1px solid ${isP?"rgba(240,160,80,.5)":isPlus?"rgba(201,168,76,.3)":"rgba(201,168,76,.1)"}`,borderRadius:10,boxShadow:glow}}>
            {paid&&<span style={{position:"absolute",top:6,right:6,background:isP?"linear-gradient(135deg,#f7d98a,#e8613a)":"linear-gradient(135deg,#c9a84c,#f0d080)",color:isP?"#1a0e06":"#0a0608",borderRadius:20,fontSize:7,fontWeight:800,letterSpacing:.5,padding:"1px 6px",fontFamily:"'Cinzel',serif",textTransform:"uppercase",boxShadow:isP?"0 2px 10px rgba(232,120,58,.5)":"none"}}>{isP?"Premium":"Plus"}</span>}
            <span style={{flexShrink:0,marginTop:1,display:"flex"}}>{ic}</span>
            <div>
              <div style={{fontFamily:"'Cinzel',serif",fontSize:11,fontWeight:700,color:"#f0d080",marginBottom:2,letterSpacing:.3,paddingRight:paid?48:0}}>{title}</div>
              <div style={{fontSize:11,color:"rgba(244,237,216,.48)",lineHeight:1.45}}>{desc}</div>
            </div>
          </div>;
        })}
      </div>
      
      {/* Stats */}
      <div style={{display:"flex",alignItems:"center",gap:0,background:"rgba(201,168,76,.04)",border:"1px solid rgba(201,168,76,.12)",borderRadius:12,overflow:"hidden"}}>
        {[[MQ_STUDIOS_LABEL,"Studios"],["Live","Job Feeds"],[String([...new Set([...Object.keys(COMPANIES_DATA),...Object.keys(COUNTRY_CONTINENT)])].filter(c=>c!=="Remote").length),"Countries"],[MQ_ROLES_LABEL,"Open Roles"]].map(([n,l],i)=>(
          <div key={l} style={{flex:1,padding:"12px 0",textAlign:"center",borderRight:i<3?"1px solid rgba(201,168,76,.12)":"none"}}>
            <div style={{fontFamily:"'Cinzel',serif",fontSize:20,fontWeight:700,background:G,WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent"}}>{n}</div>
            <div style={{fontSize:9,color:"rgba(244,237,216,.35)",textTransform:"uppercase",letterSpacing:1,fontFamily:"'Cinzel',serif"}}>{l}</div>
          </div>
        ))}
      </div>
      {mobile&&<button onClick={()=>onGuest&&onGuest()} style={{width:"100%",marginTop:22,background:"linear-gradient(135deg,#c9a84c,#e8613a)",border:"none",color:"#0a0608",cursor:"pointer",borderRadius:10,padding:"13px",fontSize:13,fontWeight:800,fontFamily:"'Cinzel',serif",letterSpacing:.5,display:"flex",alignItems:"center",justifyContent:"center",gap:8}}>View Jobs →</button>}
      </div>
    </div>
    {/* Center divider bar (desktop only) — a short vertical line, not full height */}
    {!mobile&&<div style={{width:1,alignSelf:"center",height:"55vh",background:"linear-gradient(180deg,transparent,rgba(201,168,76,.35),transparent)",zIndex:1,flexShrink:0}}/>}
    {/* Right form — desktop: right half centered; mobile: overlay popup when opened */}
    <div style={{flex:mobile?"none":1,display:mobile?(mobileFormOpen?"flex":"none"):"flex",alignItems:"center",justifyContent:"center",padding:mobile?"20px 16px":"40px 6vw",position:mobile?"fixed":"relative",inset:mobile?0:"auto",background:mobile?"rgba(4,3,2,.85)":"transparent",backdropFilter:mobile?"blur(4px)":"none",zIndex:mobile?1000:1,overflowY:"auto",minHeight:mobile?"100vh":"100vh"}} onClick={mobile?(e=>{if(e.target===e.currentTarget)setMobileFormOpen(false);}):undefined}>
      <div style={{width:"100%",maxWidth:420,background:"rgba(20,14,28,.88)",backdropFilter:"blur(30px)",border:"1px solid rgba(201,168,76,.22)",borderRadius:22,overflow:"hidden",boxShadow:"0 24px 80px rgba(0,0,0,.5)",position:"relative"}}>
        {/* Mobile close button */}
        {mobile&&<button onClick={()=>setMobileFormOpen(false)} style={{position:"absolute",top:12,right:14,background:"none",border:"none",color:"rgba(244,237,216,.5)",cursor:"pointer",fontSize:20,lineHeight:1,zIndex:5}}>✕</button>}
        <div style={{display:"flex",position:"relative",background:"rgba(0,0,0,.25)"}}>
          <div style={{flex:1,textAlign:"center",color:"#f4edd8",fontSize:11,fontWeight:600,padding:"14px",fontFamily:"'Cinzel',serif",letterSpacing:1,textTransform:"uppercase"}}>Sign In</div>
          <div style={{position:"absolute",bottom:0,left:0,width:"100%",height:2,background:G,borderRadius:2}}/>
        </div>
        <div style={{padding:"24px 24px 28px",display:"flex",flexDirection:"column",gap:14}}>
          <div>
            <div style={{fontFamily:"'Cinzel',serif",fontSize:18,fontWeight:700,color:"#f4edd8",marginBottom:4}}>{mode==="login"?"Welcome Back":"Begin Your Journey"}</div>
            <div style={{fontSize:12,color:"rgba(244,237,216,.5)",fontStyle:"italic"}}>{mode==="login"?"Sign in to track your applications.":"Create your account to get started."}</div>
          </div>
          {mode==="signup"&&<div>
            <div style={{fontSize:10,color:"rgba(201,168,76,.8)",textTransform:"uppercase",letterSpacing:1.5,fontFamily:"'Cinzel',serif",marginBottom:5}}>Full Name</div>
            <div style={{position:"relative"}}><span style={{position:"absolute",left:12,top:"50%",transform:"translateY(-50%)",opacity:.5,pointerEvents:"none",display:"flex"}}><I.Person s={14} c="#c9a84c"/></span><input className="mq-in" placeholder="Your name" value={name} onChange={e=>setName(e.target.value)} onKeyDown={e=>e.key==="Enter"&&submit()} autoFocus/></div>
          </div>}
          <div>
            <div style={{fontSize:10,color:"rgba(201,168,76,.8)",textTransform:"uppercase",letterSpacing:1.5,fontFamily:"'Cinzel',serif",marginBottom:5}}>Email Address</div>
            <div style={{position:"relative"}}><span style={{position:"absolute",left:12,top:"50%",transform:"translateY(-50%)",opacity:.5,pointerEvents:"none",display:"flex"}}><I.Scroll s={14} c="#c9a84c"/></span><input className="mq-in" type="email" placeholder="you@email.com" value={email} onChange={e=>setEmail(e.target.value)} onKeyDown={e=>e.key==="Enter"&&submit()} autoFocus={mode==="login"}/></div>
          </div>
          <div>
            <div style={{fontSize:10,color:"rgba(201,168,76,.8)",textTransform:"uppercase",letterSpacing:1.5,fontFamily:"'Cinzel',serif",marginBottom:5}}>Password</div>
            <div style={{position:"relative"}}><span style={{position:"absolute",left:12,top:"50%",transform:"translateY(-50%)",opacity:.5,pointerEvents:"none",display:"flex"}}><I.Lock s={14} c="#c9a84c"/></span><input className="mq-in" type={show?"text":"password"} placeholder="••••••••" value={pass} onChange={e=>setPass(e.target.value)} onKeyDown={e=>e.key==="Enter"&&submit()} style={{paddingRight:40}}/><button onClick={()=>setShow(s=>!s)} tabIndex={-1} style={{position:"absolute",right:10,top:"50%",transform:"translateY(-50%)",background:"none",border:"none",cursor:"pointer",opacity:.5,display:"flex"}}>{show?<I.EyeOff s={15} c="#c9a84c"/>:<I.Eye s={15} c="#c9a84c"/>}</button></div>{mode==="signup"&&<div style={{position:"relative",marginTop:10}}><span style={{position:"absolute",left:12,top:"50%",transform:"translateY(-50%)",opacity:.5,pointerEvents:"none",display:"flex"}}><I.Lock s={14} c="#c9a84c"/></span><input className="mq-in" type={show?"text":"password"} placeholder="Confirm password" value={pass2} onChange={e=>setPass2(e.target.value)} onKeyDown={e=>e.key==="Enter"&&submit()} style={{paddingRight:40}}/></div>}
          </div>
          {err&&<div style={{background:"rgba(192,50,26,.12)",border:"1px solid rgba(192,50,26,.3)",color:"#ff8080",borderRadius:8,padding:"9px 14px",fontSize:12,display:"flex",alignItems:"center",gap:8}}>⚠ {err}</div>}
          {resetMsg&&<div style={{background:"rgba(126,207,179,.1)",border:"1px solid rgba(126,207,179,.3)",color:"#9fe0c8",borderRadius:8,padding:"9px 14px",fontSize:12,lineHeight:1.4}}>{resetMsg}</div>}
          {mode==="signup"&&<label style={{display:"flex",alignItems:"flex-start",gap:8,fontSize:11,color:"rgba(244,237,216,.55)",lineHeight:1.5,cursor:"pointer"}}>
            <input type="checkbox" checked={agreed} onChange={e=>setAgreed(e.target.checked)} style={{marginTop:2,accentColor:"#c9a84c",cursor:"pointer",flexShrink:0}}/>
            <span>I agree to the <a href="/terms" target="_blank" style={{color:"#c9a84c"}}>Terms of Service</a> and <a href="/privacy" target="_blank" style={{color:"#c9a84c"}}>Privacy Policy</a>.</span>
          </label>}
          {mode==="login"&&<label style={{display:"flex",alignItems:"center",gap:8,fontSize:12,color:"rgba(244,237,216,.6)",cursor:"pointer",userSelect:"none"}}>
            <input type="checkbox" checked={staySignedIn} onChange={e=>setStaySignedIn(e.target.checked)} style={{accentColor:"#c9a84c",cursor:"pointer"}}/>
            <span>Stay signed in on this device</span>
          </label>}
          {mode!=="reset"&&<TurnstileWidget onToken={setTsToken}/>}<button onClick={submit} disabled={loading} style={{background:G,border:"none",color:"#0a0608",cursor:loading?"not-allowed":"pointer",fontSize:12,fontWeight:800,padding:13,borderRadius:10,fontFamily:"'Cinzel',serif",letterSpacing:1.5,textTransform:"uppercase",display:"flex",alignItems:"center",justifyContent:"center",gap:8,opacity:loading?.7:1,transition:"all .2s"}} onMouseEnter={e=>{if(!loading){e.currentTarget.style.transform="translateY(-2px)";e.currentTarget.style.boxShadow="0 8px 24px rgba(201,168,76,.35)"}}} onMouseLeave={e=>{e.currentTarget.style.transform="";e.currentTarget.style.boxShadow=""}}>{loading?"⟳":<>{mode==="login"?"Sign In":"Create Account"} →</>}</button>
          <div style={{display:"flex",alignItems:"center",gap:10,color:"rgba(244,237,216,.2)"}}>
            <div style={{flex:1,height:1,background:"rgba(201,168,76,.12)"}}/>
            <span style={{fontFamily:"'Cinzel',serif",fontSize:11,color:"rgba(201,168,76,.35)",letterSpacing:2}}>✦</span>
            <div style={{flex:1,height:1,background:"rgba(201,168,76,.12)"}}/>
          </div>
          <p style={{textAlign:"center",fontSize:12,color:"rgba(244,237,216,.4)",margin:0}}>
            Don't have an account? <a href="/join" style={{color:"#c9a84c",fontFamily:"'Cinzel',serif",fontSize:12,fontWeight:700,textDecoration:"none"}}>Create one →</a>
          </p>
          {mode==="login"&&<p style={{textAlign:"center",margin:"6px 0 0"}}><button onClick={sendReset} style={{background:"none",border:"none",cursor:"pointer",color:"rgba(201,168,76,.7)",fontFamily:"'Cinzel',serif",fontSize:11.5}}>Forgot password?</button></p>}
          {mfaStep&&<div style={{position:"fixed",inset:0,zIndex:400,background:"rgba(4,3,5,.92)",backdropFilter:"blur(8px)",display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
            <div style={{maxWidth:360,width:"100%",background:"linear-gradient(160deg,#140e0a,#0a0608)",border:"1px solid rgba(201,168,76,.3)",borderRadius:16,padding:"28px 24px",textAlign:"center"}}>
              <div style={{fontFamily:"'Cinzel',serif",fontSize:18,color:"#f0d080",fontWeight:800,marginBottom:8}}>Two-Factor Verification</div>
              <p style={{fontSize:12.5,color:"rgba(244,237,216,.6)",lineHeight:1.5,marginBottom:16}}>Enter the 6-digit code from your authenticator app.</p>
              <input value={mfaCode} onChange={e=>setMfaCode(e.target.value)} onKeyDown={e=>e.key==="Enter"&&verifyMfa()} placeholder="000000" inputMode="numeric" maxLength={6} autoFocus style={{width:"100%",boxSizing:"border-box",background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.25)",color:"#f4edd8",colorScheme:"dark",borderRadius:9,padding:"12px",fontSize:18,letterSpacing:6,textAlign:"center",outline:"none",marginBottom:12}}/>
              {err&&<div style={{fontSize:11.5,color:"#e07060",marginBottom:12}}>{err}</div>}
              <button onClick={verifyMfa} disabled={loading} style={{width:"100%",background:"linear-gradient(135deg,#c9a84c,#e8613a)",border:"none",color:"#0a0608",borderRadius:10,padding:"12px",fontSize:13,fontWeight:800,cursor:"pointer",fontFamily:"'Cinzel',serif",opacity:loading?.7:1}}>{loading?"Verifying…":"Verify →"}</button>
              <button onClick={()=>{setMfaStep(false);setMfaCode("");setErr("");}} style={{background:"none",border:"none",cursor:"pointer",color:"rgba(201,168,76,.6)",fontFamily:"'Cinzel',serif",fontSize:11.5,marginTop:10}}>← Back to sign in</button>
            </div>
          </div>}
          {/* Continue as Guest */}
          <button onClick={()=>onGuest&&onGuest()} style={{width:"100%",marginTop:4,background:"transparent",border:"1px solid rgba(201,168,76,.25)",color:"rgba(244,237,216,.6)",cursor:"pointer",borderRadius:10,padding:"11px",fontSize:12,fontFamily:"'Cinzel',serif",fontWeight:600,letterSpacing:.5,transition:"all .2s"}} onMouseEnter={e=>{e.currentTarget.style.background="rgba(201,168,76,.06)";e.currentTarget.style.color="#f0d080";}} onMouseLeave={e=>{e.currentTarget.style.background="transparent";e.currentTarget.style.color="rgba(244,237,216,.6)";}}>Continue as Guest →</button>
          <p style={{textAlign:"center",fontSize:10.5,color:"rgba(244,237,216,.3)",margin:"8px 0 0",lineHeight:1.4}}>Browse all postings without an account. Sign in any time to unlock match scores, tracking, and alerts.</p>
        </div>
      </div>
    </div>
  </div>
  <FeatureShowcase/>
  </>;
}

// ── COPY BUTTON ───────────────────────────────────────────────────────────────
function CopyBtn({text,label="Copy"}) {
  const [done,setDone]=useState(false);
  const copy=()=>navigator.clipboard.writeText(text).then(()=>{setDone(true);setTimeout(()=>setDone(false),2000)});
  return <button onClick={copy} style={{background:"rgba(201,168,76,.08)",border:"1px solid rgba(201,168,76,.2)",color:"rgba(244,237,216,.6)",cursor:"pointer",borderRadius:6,fontSize:11,padding:"3px 10px",fontFamily:"'Cinzel',serif",display:"inline-flex",alignItems:"center",gap:4,transition:"all .15s"}} onMouseEnter={e=>e.currentTarget.style.background="rgba(201,168,76,.14)"} onMouseLeave={e=>e.currentTarget.style.background="rgba(201,168,76,.08)"}>
    {done?<I.Check s={11} c="#7ecfb3"/>:<I.Copy s={11} c="currentColor"/>}{done?"Copied!":label}
  </button>;
}

// ── AI APPLY MODAL ─────────────────────────────────────────────────────────── 
function AIApplyModal({job,user,onClose,onApplied}) {
  const mobile = useIsMobile();
  const [phase,setPhase]=useState("check");
  const [result,setResult]=useState(null);
  const [err,setErr]=useState("");
  const profile=user?.profile||{};
  const isVol=job.isVolunteer||job.salary?.toLowerCase().includes("volunteer");

  const profileStr=[
    profile.name&&`Name: ${profile.name}`,profile.role&&`Role: ${profile.role}`,
    profile.experience&&`Level: ${profile.experience}`,profile.skills&&`Skills: ${profile.skills}`,
    profile.yearsExp&&`Years: ${profile.yearsExp}`,profile.education&&`Education: ${profile.education}`,
    profile.workHistory&&`History: ${profile.workHistory}`,profile.achievements&&`Achievements: ${profile.achievements}`,
    profile.linkedin&&`LinkedIn: ${profile.linkedin}`,profile.portfolio&&`Portfolio: ${profile.portfolio}`,
  ].filter(Boolean).join("\n");

  const gen=async()=>{
    setPhase("generating");setErr("");
    try{
      const txt=await callAI(`Senior game industry recruiter using XYZ formula. Be brutally honest.\n\nJOB: ${job.company} — ${job.title} (${job.experience||"unspecified"}, ${job.type}${job.isRemote?", Remote":""})\n${isVol?"VOLUNTEER/UNPAID role":`Salary: ${job.salary}`}\nSummary: ${job.summary||""}\n\nAPPLICANT:\n${profileStr||"No profile provided — write strong generic materials the applicant can customize."}\n\nReturn ONLY valid JSON (no markdown fences):\n{"matchScore":72,"matchVerdict":"one honest sentence on fit","missingKeywords":["keyword1","keyword2","keyword3"],"coverLetter":"3 paragraphs under 260 words using the XYZ formula (Accomplished X measured by Y by doing Z). Para 1: specific hook about ${job.company}. Para 2: two achievements matching their requirements. Para 3: address the biggest gap honestly and ask for an interview. Human tone.","resumeBullets":["XYZ-formula bullet 1","XYZ bullet 2","XYZ bullet 3"],"strengthsMatch":["your strength matched to their requirement 1","strength 2","strength 3"],"commonQuestions":[{"q":"Tell me about yourself","a":"90-second pitch tailored to this role"},{"q":"Why ${job.company}?","a":"specific answer referencing their work"},{"q":"Walk me through a relevant project","a":"STAR-format answer"},{"q":"Biggest weakness?","a":"real weakness plus concrete fix"}],"emailSubject":"Application: ${job.title} | [Your Name]","tips":["tip specific to ${job.company}","add the top missing keyword naturally","follow up in 5 days with specific value"]}`);
      const clean=txt.replace(/```json|```/g,"").trim();
      const s=clean.indexOf("{"),e=clean.lastIndexOf("}");
      setResult(JSON.parse(clean.slice(s,e+1)));
      setPhase("result");
    }catch(er){setErr(er?.message||"Could not generate. Please try again in a moment.");setPhase("check");}
  };

  const scoreColor=s=>s>=70?"#7ecfb3":s>=45?"#c9a84c":"#e07060";
  const scoreBg=s=>s>=70?"rgba(126,207,179,.1)":s>=45?"rgba(201,168,76,.1)":"rgba(192,50,26,.1)";
  const G="linear-gradient(135deg,#c9a84c,#e8613a)";
  const inp={background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.18)",color:"#f4edd8",colorScheme:"dark",borderRadius:8,padding:"8px 12px",fontSize:12,fontFamily:"inherit",width:"100%",boxSizing:"border-box",transition:"all .2s"};
  const modal={position:"fixed",inset:0,background:"rgba(0,0,0,.85)",backdropFilter:"blur(16px)",zIndex:9999,display:"flex",alignItems:"center",justifyContent:"center",padding:16,overflowY:"auto"};
  const card={background:"rgba(14,10,20,.98)",border:"1px solid rgba(201,168,76,.25)",borderRadius:mobile?14:20,width:"100%",maxWidth:640,maxHeight:"calc(100vh - 32px)",display:"flex",flexDirection:"column",margin:"auto",flexShrink:0,boxShadow:"0 32px 80px rgba(0,0,0,.6)"};
  const hdr={display:"flex",alignItems:"center",justifyContent:"space-between",padding:"16px 20px 14px",borderBottom:"1px solid rgba(201,168,76,.12)",flexShrink:0};
  const body={flex:1,overflowY:"auto",padding:"18px 20px",minHeight:0};
  const sec={background:"rgba(201,168,76,.04)",border:"1px solid rgba(201,168,76,.1)",borderRadius:10,padding:"12px 14px",marginBottom:10};
  const secHdr={display:"flex",alignItems:"center",gap:8,marginBottom:8};
  const secTitle={flex:1,fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:1,color:"#c9a84c",fontFamily:"'Cinzel',serif"};
  const txt12={fontSize:12,color:"rgba(244,237,216,.65)",lineHeight:1.6};
  const xtBtn={background:"rgba(244,237,216,.06)",border:"1px solid rgba(244,237,216,.1)",color:"rgba(244,237,216,.5)",cursor:"pointer",width:30,height:30,borderRadius:8,display:"flex",alignItems:"center",justifyContent:"center"};

  return <div style={modal} onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
    <div style={card}>
      <div style={hdr}>
        <div style={{display:"flex",alignItems:"center",gap:12}}>
          <div style={{width:38,height:38,background:"rgba(201,168,76,.1)",border:"1px solid rgba(201,168,76,.2)",borderRadius:10,display:"flex",alignItems:"center",justifyContent:"center"}}><I.Robot s={20} c="#c9a84c"/></div>
          <div><div style={{fontFamily:"'Cinzel',serif",fontSize:15,fontWeight:700,color:"#f4edd8",letterSpacing:.5}}>AI Application Assistant</div><div style={{fontSize:11,color:"rgba(244,237,216,.45)"}}>{job.title} · {job.company}</div></div>
        </div>
        <button style={xtBtn} onClick={onClose}><I.X s={12} c="currentColor"/></button>
      </div>
      <div style={body}>
        {phase==="check"&&<div style={{display:"flex",flexDirection:"column",gap:14}}>
          {!profileStr&&<div style={{display:"flex",gap:10,background:"rgba(201,168,76,.08)",border:"1px solid rgba(201,168,76,.2)",borderRadius:10,padding:"11px 14px"}}>
            <I.Bell s={14} c="#c9a84c"/>
            <div style={{fontSize:12,color:"rgba(244,237,216,.6)"}}>Add skills, work history, and experience to Settings → Resume for personalized results.</div>
          </div>}
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8}}>
            {[["Cover Letter","XYZ formula tailored to this role",<I.Scroll s={16} c="#c9a84c"/>],["ATS Score","Honest match assessment",<I.Star s={16} c="#c9a84c"/>],["Resume Bullets","Achievements in XYZ format",<I.Lightning s={16} c="#c9a84c"/>],["Interview Prep","5 predicted Q&As",<I.Compass s={16} c="#c9a84c"/>]].map(([lbl,desc,ic])=>
              <div key={lbl} style={{...sec,marginBottom:0,display:"flex",alignItems:"flex-start",gap:10}}>
                {ic}<div><div style={{fontSize:12,fontWeight:600,color:"#f4edd8",marginBottom:2,fontFamily:"'Cinzel',serif"}}>{lbl}</div><div style={{fontSize:11,color:"rgba(244,237,216,.45)"}}>{desc}</div></div>
              </div>)}
          </div>
          {err&&<div style={{fontSize:12,color:"#e07060",background:"rgba(192,50,26,.08)",border:"1px solid rgba(192,50,26,.2)",borderRadius:8,padding:"8px 12px"}}>{err}</div>}
          <button onClick={gen} style={{background:G,border:"none",color:"#0a0608",cursor:"pointer",borderRadius:12,padding:"13px 20px",fontSize:12,fontWeight:800,fontFamily:"'Cinzel',serif",letterSpacing:1,textTransform:"uppercase",display:"flex",alignItems:"center",justifyContent:"center",gap:8,width:"100%",transition:"all .2s"}}><I.Sparkle s={14} c="#0a0608"/>Generate Application Materials</button>
          <p style={{textAlign:"center",fontSize:11,color:"rgba(244,237,216,.35)",fontStyle:"italic",margin:0}}>Powered by Claude AI · Review all materials before submitting.</p>
        </div>}

        {phase==="generating"&&<div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:14,padding:"32px 0"}}>
          <I.Sparkle s={32} c="#c9a84c"/>
          <div style={{fontFamily:"'Cinzel',serif",fontSize:15,fontWeight:700,color:"#f4edd8",textAlign:"center"}}>Crafting your application…</div>
          <p style={{fontSize:12,color:"rgba(244,237,216,.5)",textAlign:"center",fontStyle:"italic",margin:0}}>Analyzing the role and matching your profile.</p>
        </div>}

        {phase==="result"&&result&&<div style={{display:"flex",flexDirection:"column",gap:0}}>
          {/* Match Score */}
          {result.matchScore!=null&&<div style={{...sec,display:"flex",alignItems:"flex-start",gap:14}}>
            <div style={{display:"flex",alignItems:"baseline",gap:2,flexShrink:0}}><span style={{fontFamily:"'Cinzel',serif",fontSize:34,fontWeight:900,color:scoreColor(result.matchScore),lineHeight:1}}>{result.matchScore}</span><span style={{fontSize:13,color:"rgba(244,237,216,.4)"}}>/ 100</span></div>
            <div style={{flex:1,paddingTop:4}}><div style={{height:6,background:"rgba(244,237,216,.08)",borderRadius:3,overflow:"hidden",marginBottom:8}}><div style={{height:"100%",borderRadius:3,background:scoreColor(result.matchScore),width:`${result.matchScore}%`,transition:"width .6s"}}/></div><p style={{fontSize:12,color:"rgba(244,237,216,.6)",fontStyle:"italic",margin:0}}>{result.matchVerdict}</p></div>
          </div>}
          {/* Missing Keywords */}
          {result.missingKeywords?.length>0&&<div style={{...sec,marginBottom:10,borderColor:"rgba(192,50,26,.25)",background:"rgba(192,50,26,.04)"}}>
            <div style={{...secHdr}}><I.Alert s={14}/><span style={{...secTitle,color:"#e07060"}}>Missing ATS Keywords</span></div>
            <div style={{display:"flex",flexWrap:"wrap",gap:6}}>{result.missingKeywords.map(k=><span key={k} style={{background:"rgba(192,50,26,.1)",border:"1px solid rgba(192,50,26,.3)",color:"#e07060",borderRadius:20,fontSize:11,padding:"2px 10px",fontFamily:"'Cinzel',serif"}}>{k}</span>)}</div>
          </div>}
          {/* Cover Letter */}
          <div style={sec}><div style={secHdr}><I.Scroll s={14} c="#c9a84c"/><span style={secTitle}>Cover Letter</span><CopyBtn text={result.coverLetter}/></div>
            {result.emailSubject&&<div style={{background:"rgba(201,168,76,.07)",borderRadius:6,padding:"6px 10px",marginBottom:8,fontSize:11,color:"rgba(244,237,216,.7)",display:"flex",justifyContent:"space-between",alignItems:"center",gap:8}}><span><b style={{fontFamily:"'Cinzel',serif"}}>Subject:</b> {result.emailSubject.replace("[Name]",profile.name||"Your Name")}</span><CopyBtn text={result.emailSubject.replace("[Name]",profile.name||"Your Name")}/></div>}
            <p style={{...txt12,whiteSpace:"pre-line"}}>{result.coverLetter}</p>
          </div>
          {/* Resume Bullets */}
          {result.resumeBullets?.length>0&&<div style={sec}><div style={secHdr}><I.Star s={14} c="#c9a84c"/><span style={secTitle}>Resume Bullets (XYZ)</span><CopyBtn text={result.resumeBullets.join("\n")}/></div>
            {result.resumeBullets.map((b,i)=><div key={i} style={{display:"flex",gap:8,alignItems:"flex-start",marginBottom:6}}><span style={{flexShrink:0,marginTop:2}}><I.Arrow s={11} c="#c9a84c"/></span><span style={txt12}>{b}</span></div>)}
          </div>}
          {/* Strengths */}
          {result.strengthsMatch?.length>0&&<div style={sec}><div style={secHdr}><I.Flame s={14} c="#c9a84c"/><span style={secTitle}>Strengths Match</span></div>
            {result.strengthsMatch.map((s,i)=><div key={i} style={{display:"flex",gap:8,alignItems:"flex-start",marginBottom:5}}><I.Check s={12} c="#7ecfb3"/><span style={txt12}>{s}</span></div>)}
          </div>}
          {/* Interview Prep */}
          {result.commonQuestions?.length>0&&<div style={sec}><div style={secHdr}><I.Lightning s={14} c="#c9a84c"/><span style={secTitle}>Interview Prep</span></div>
            {result.commonQuestions.map((q,i)=><div key={i} style={{background:"rgba(201,168,76,.03)",border:"1px solid rgba(201,168,76,.08)",borderRadius:8,padding:"9px 11px",marginBottom:6}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:8,marginBottom:5}}><span style={{fontSize:12,fontWeight:600,color:"#f4edd8",fontFamily:"'Cinzel',serif"}}>{q.q}</span><CopyBtn text={q.a}/></div>
              <p style={{...txt12,margin:0}}>{q.a}</p>
            </div>)}
          </div>}
          {/* Tips */}
          {result.tips?.length>0&&<div style={sec}><div style={secHdr}><I.Compass s={14} c="#c9a84c"/><span style={secTitle}>Tips</span></div>
            {result.tips.map((t,i)=><div key={i} style={{display:"flex",gap:8,alignItems:"flex-start",marginBottom:5}}><span style={{color:"#c9a84c",fontWeight:700,flexShrink:0}}>›</span><span style={txt12}>{t}</span></div>)}
          </div>}
          {/* CTA */}
          <div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:10,padding:"8px 0"}}>
            <button onClick={()=>{window.open(job.url,"_blank");setPhase("done");}} style={{background:G,border:"none",color:"#0a0608",cursor:"pointer",borderRadius:10,padding:"12px 28px",fontSize:12,fontWeight:800,fontFamily:"'Cinzel',serif",letterSpacing:1,textTransform:"uppercase",display:"flex",alignItems:"center",gap:8}}><I.Arrow s={13} c="#0a0608"/>Open Careers Page & Apply</button>
            <p style={{...txt12,textAlign:"center",fontStyle:"italic",maxWidth:360,margin:0}}>Copy your cover letter above, then paste into their application form.</p>
          </div>
        </div>}

        {phase==="done"&&<div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:14,padding:"32px 20px",textAlign:"center"}}>
          <div style={{width:60,height:60,borderRadius:"50%",background:"rgba(126,207,179,.1)",border:"1px solid rgba(126,207,179,.3)",display:"flex",alignItems:"center",justifyContent:"center"}}><I.Check s={28} c="#7ecfb3"/></div>
          <div style={{fontFamily:"'Cinzel',serif",fontSize:15,fontWeight:700,color:"#f4edd8"}}>Did you submit your application?</div>
          <p style={{...txt12,margin:0}}>Mark as applied to track it in your Job Applications log.</p>
          <div style={{display:"flex",gap:10}}>
            <button onClick={()=>{onApplied(job);onClose();}} style={{background:"rgba(126,207,179,.15)",border:"1px solid rgba(126,207,179,.35)",color:"#7ecfb3",cursor:"pointer",borderRadius:10,padding:"10px 20px",fontSize:12,fontFamily:"'Cinzel',serif",fontWeight:700,display:"flex",alignItems:"center",gap:6}}><I.Check s={12} c="#0a0608"/>Yes, I Applied!</button>
            <button onClick={onClose} style={{background:"rgba(244,237,216,.04)",border:"1px solid rgba(244,237,216,.1)",color:"rgba(244,237,216,.5)",cursor:"pointer",borderRadius:10,padding:"10px 20px",fontSize:12,fontFamily:"'Cinzel',serif"}}>Not yet</button>
          </div>
        </div>}
      </div>
    </div>
  </div>;
}

// ── AI EMAIL MODAL ────────────────────────────────────────────────────────────
function AIEmailModal({job,user,onClose,onApplied}) {
  const mobile = useIsMobile();
  const [phase,setPhase]=useState("gen");
  const [draft,setDraft]=useState(null);
  const [editBody,setEditBody]=useState("");
  const [editing,setEditing]=useState(false);
  const profile=user?.profile||{};
  const provider=profile.emailProvider||"gmail";
  const toEmail=job.email||`careers@${job.company.toLowerCase().replace(/[^a-z0-9]/g,"")}.com`;
  const fromEmail=profile.emailAddress||user?.email||"";

  const profileStr=[
    profile.name&&`Name: ${profile.name}`,profile.role&&`Role: ${profile.role}`,
    profile.skills&&`Skills: ${profile.skills}`,profile.experience&&`Level: ${profile.experience}`,
    profile.workHistory&&`History: ${profile.workHistory}`,profile.achievements&&`Achievements: ${profile.achievements}`,
  ].filter(Boolean).join("\n");

  useEffect(()=>{
    (async()=>{
      try{
        const etxt=await callAI(`Write a job application email. Return ONLY valid JSON (no markdown fences):\nJOB: ${job.title} at ${job.company}\nSummary: ${job.summary||""}\nAPPLICANT: ${profileStr||"No profile — write a template to customize."}\n{"subject":"concise professional subject line","greeting":"Dear ${job.company} Hiring Team,","body":"3 paragraphs under 250 words: (1) specific hook naming a ${job.company} game or product, (2) 2-3 skills or results matched to their needs, (3) clear ask for an interview. Human tone, not AI-sounding.","closing":"Best regards,","senderName":"${profile.name||"[Your Name]"}"}`,1000);
        const eclean=etxt.replace(/```json|```/g,"").trim();
        const parsed=JSON.parse(eclean.slice(eclean.indexOf("{"),eclean.lastIndexOf("}")+1));
        setDraft(parsed);setEditBody(parsed.body);setPhase("result");
      }catch{setPhase("error");}
    })();
  },[]);

  const fullBody=draft?`${draft.greeting}\n\n${editing?editBody:draft.body}\n\n${draft.closing}\n${draft.senderName}`:"";
  const openProvider=()=>{
    const fn=EMAIL_PROVIDERS[provider]||EMAIL_PROVIDERS.gmail;
    window.open(fn(toEmail,draft?.subject||`Application: ${job.title}`,fullBody),"_blank");
    setPhase("sent");
  };

  const modal={position:"fixed",inset:0,background:"rgba(0,0,0,.85)",backdropFilter:"blur(16px)",zIndex:9999,display:"flex",alignItems:"center",justifyContent:"center",padding:16,overflowY:"auto"};
  const card={background:"rgba(14,10,20,.98)",border:"1px solid rgba(201,168,76,.25)",borderRadius:mobile?14:20,width:"100%",maxWidth:620,maxHeight:"calc(100vh - 32px)",display:"flex",flexDirection:"column",margin:"auto",flexShrink:0,boxShadow:"0 32px 80px rgba(0,0,0,.6)"};
  const txt12={fontSize:12,color:"rgba(244,237,216,.65)",lineHeight:1.6};
  const G="linear-gradient(135deg,#c9a84c,#e8613a)";

  return <div style={modal} onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
    <div style={card}>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"16px 20px 14px",borderBottom:"1px solid rgba(201,168,76,.12)",flexShrink:0}}>
        <div style={{display:"flex",alignItems:"center",gap:12}}>
          <div style={{width:36,height:36,background:"rgba(201,168,76,.1)",border:"1px solid rgba(201,168,76,.2)",borderRadius:10,display:"flex",alignItems:"center",justifyContent:"center"}}><I.Send s={18} c="#c9a84c"/></div>
          <div><div style={{fontFamily:"'Cinzel',serif",fontSize:14,fontWeight:700,color:"#f4edd8"}}>AI Email Application</div><div style={{fontSize:11,color:"rgba(244,237,216,.45)"}}>{job.title} · {job.company}</div></div>
        </div>
        <button onClick={onClose} style={{background:"rgba(244,237,216,.06)",border:"1px solid rgba(244,237,216,.1)",color:"rgba(244,237,216,.5)",cursor:"pointer",width:30,height:30,borderRadius:8,display:"flex",alignItems:"center",justifyContent:"center"}}><I.X s={12} c="currentColor"/></button>
      </div>
      <div style={{flex:1,overflowY:"auto",padding:"18px 20px",minHeight:0}}>
        {(phase==="gen")&&<div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:14,padding:"32px 0"}}><I.Sparkle s={28} c="#c9a84c"/><div style={{fontFamily:"'Cinzel',serif",fontSize:15,fontWeight:700,color:"#f4edd8"}}>Drafting your email…</div></div>}
        {phase==="error"&&<div style={{textAlign:"center",padding:"32px 0"}}><p style={{color:"#e07060",fontSize:13}}>Could not generate email. Check your connection and try again.</p></div>}
        {phase==="result"&&draft&&<div>
          {/* Meta */}
          <div style={{background:"rgba(201,168,76,.04)",border:"1px solid rgba(201,168,76,.1)",borderRadius:10,padding:"12px 14px",marginBottom:10}}>
            {[["To:",toEmail],fromEmail?["From:",fromEmail]:null,["Subject:",draft.subject]].filter(Boolean).map(([lbl,val])=>
              <div key={lbl} style={{display:"flex",alignItems:"center",gap:8,marginBottom:4}}>
                <span style={{fontFamily:"'Cinzel',serif",fontSize:10,color:"rgba(201,168,76,.6)",textTransform:"uppercase",letterSpacing:.8,width:48,flexShrink:0}}>{lbl}</span>
                <span style={{fontSize:12,color:"rgba(244,237,216,.8)",flex:1}}>{val}</span>
                {lbl==="Subject:"&&<CopyBtn text={draft.subject}/>}
              </div>)}
          </div>
          {/* Body */}
          <div style={{background:"rgba(201,168,76,.04)",border:"1px solid rgba(201,168,76,.1)",borderRadius:10,padding:"12px 14px",marginBottom:10}}>
            <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:10}}>
              <span style={{fontFamily:"'Cinzel',serif",fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:1,color:"#c9a84c"}}>Email Body</span>
              <div style={{display:"flex",gap:6}}><CopyBtn text={fullBody} label="Copy All"/><button onClick={()=>setEditing(e=>!e)} style={{background:"rgba(244,237,216,.06)",border:"1px solid rgba(244,237,216,.1)",color:"rgba(244,237,216,.5)",cursor:"pointer",borderRadius:6,fontSize:11,padding:"3px 10px",fontFamily:"inherit"}}>{editing?"Done":"Edit"}</button></div>
            </div>
            <div style={{background:"rgba(0,0,0,.2)",borderRadius:8,padding:"12px 14px"}}>
              <p style={{...txt12,fontWeight:600,margin:"0 0 8px"}}>{draft.greeting}</p>
              {editing?<textarea value={editBody} onChange={e=>setEditBody(e.target.value)} rows={8} style={{width:"100%",background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.18)",color:"#f4edd8",borderRadius:8,padding:"10px 12px",fontSize:12,fontFamily:"inherit",resize:"vertical",boxSizing:"border-box"}}/>:<p style={{...txt12,whiteSpace:"pre-line",margin:"0 0 8px"}}>{draft.body}</p>}
              <p style={{...txt12,margin:0}}>{draft.closing}<br/>{draft.senderName}</p>
            </div>
          </div>
          <div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:8}}>
            <button onClick={openProvider} style={{background:G,border:"none",color:"#0a0608",cursor:"pointer",borderRadius:10,padding:"12px 28px",fontSize:12,fontWeight:800,fontFamily:"'Cinzel',serif",letterSpacing:1,textTransform:"uppercase",display:"flex",alignItems:"center",gap:8}}><I.Send s={13} c="#0a0608"/>Open in {PROVIDER_LABELS[provider]||"Email"}</button>
            <p style={{...txt12,textAlign:"center",fontStyle:"italic",margin:0,maxWidth:360}}>Pre-fills a compose window. Review, attach resume, then send.</p>
          </div>
        </div>}
        {phase==="sent"&&<div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:14,padding:"32px 20px",textAlign:"center"}}>
          <div style={{width:56,height:56,borderRadius:"50%",background:"rgba(126,207,179,.1)",border:"1px solid rgba(126,207,179,.3)",display:"flex",alignItems:"center",justifyContent:"center"}}><I.Send s={24} c="#7ecfb3"/></div>
          <div style={{fontFamily:"'Cinzel',serif",fontSize:14,fontWeight:700,color:"#f4edd8"}}>Email client opened!</div>
          <p style={{fontSize:12,color:"rgba(244,237,216,.55)",margin:0}}>Review the draft, attach your resume, and hit Send. Did you submit?</p>
          <div style={{display:"flex",gap:10}}>
            <button onClick={()=>{onApplied(job);onClose();}} style={{background:"rgba(126,207,179,.15)",border:"1px solid rgba(126,207,179,.35)",color:"#7ecfb3",cursor:"pointer",borderRadius:10,padding:"10px 20px",fontSize:12,fontFamily:"'Cinzel',serif",fontWeight:700,display:"flex",alignItems:"center",gap:6}}><I.Check s={12} c="#0a0608"/>Yes, Sent It!</button>
            <button onClick={onClose} style={{background:"rgba(244,237,216,.04)",border:"1px solid rgba(244,237,216,.1)",color:"rgba(244,237,216,.5)",cursor:"pointer",borderRadius:10,padding:"10px 20px",fontSize:12,fontFamily:"'Cinzel',serif"}}>Not yet</button>
          </div>
        </div>}
      </div>
    </div>
  </div>;
}


// ── RESUME TEXT PARSER (no AI — pure heuristics) ──────────────────────────────
function parseResumeText(text){
  const clean=text.replace(/\r/g,"").replace(/\t/g," ");
  const lines=clean.split("\n").map(l=>l.trim()).filter(Boolean);
  const flat=clean.replace(/\s+/g," ").trim();
  const out={};

  // Email
  const email=flat.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  if(email)out.emailAddress=email[0];

  // Name — usually the first non-empty line, 2-4 words, no digits/@
  for(const l of lines.slice(0,5)){
    if(/@|\d{3}/.test(l))continue;
    const words=l.split(/\s+/);
    if(words.length>=2&&words.length<=4&&/^[A-Za-z][A-Za-z.'-]*$/.test(words[0])&&l.length<46){out.name=l;break;}
  }

// Location — City + state/province/country, searched in the contact area (top lines).
  {
    let lm=null;
    for(const l of lines.slice(0,14)){
      if(/@/.test(l)||/\b(street|st\.|road|rd\.|ave|avenue|blvd|suite|floor|drive|lane|way|apt)\b/i.test(l)) continue;
      const m=l.match(/([A-Z][A-Za-z.'\-]+(?:\s[A-Z][A-Za-z.'\-]+){0,2}),\s*([A-Z]{2}|[A-Z][A-Za-z.'\-]+(?:\s[A-Z][A-Za-z.'\-]+)?)\b/);
      if(m){ lm=m; break; }
    }
    if(lm){ out.location=`${lm[1].trim()}, ${lm[2].trim()}`; if(lm[2].trim().length>2) out.country=lm[2].trim(); }
  }
  
  // Role / current title — look for common title keywords near the top
  const titleRe=/(Senior |Junior |Lead |Principal |Staff )?(Game |Gameplay |Technical |Software |Systems |UI\/?UX |3D |Environment |Character |Narrative |Level )?(Designer|Developer|Engineer|Artist|Programmer|Producer|Animator|Writer|Manager|Director|Analyst)/i;
  for(const l of lines.slice(0,8)){
    const m=l.match(titleRe);
    if(m&&l.length<60){out.role=m[0].trim();break;}
  }
  if(!out.role){const m=flat.match(titleRe);if(m)out.role=m[0].trim();}

  // Education — find a line mentioning a degree
  const eduLine=lines.find(l=>/\b(B\.?S\.?|B\.?A\.?|M\.?S\.?|M\.?A\.?|Bachelor|Master|Associate|Ph\.?D|Diploma|Certificate)\b/i.test(l)&&l.length<120);
  if(eduLine)out.education=eduLine;

  // Skills — find a "Skills" section and grab the following content
  const skillsIdx=lines.findIndex(l=>/^(technical )?skills\b/i.test(l)||/^(core )?competencies\b/i.test(l));
  if(skillsIdx>-1){
    const after=lines.slice(skillsIdx+1,skillsIdx+6).join(", ");
    // stop at next section header
    const cut=after.split(/\b(experience|education|projects|employment|work history)\b/i)[0];
    if(cut&&cut.length>3)out.skills=cut.replace(/^[:\-\s]+/,"").slice(0,400);
  }

  // Years of experience — look for "X years"
  const yrs=flat.match(/(\d{1,2})\+?\s*years?(\s+of)?\s+(experience|exp)/i);
  if(yrs){const n=parseInt(yrs[1]);out.experience=n<2?"Entry Level":n<5?"Mid Level":n<8?"Senior":n<12?"Lead":"Principal";}

// Summary / bio — text under a summary heading (multi-line), else first real paragraph.
  {
    const heads=/^(professional\s+summary|summary|profile|objective|about( me)?|overview)\b/i;
    const si=lines.findIndex(l=>heads.test(l));
    let bio="";
    if(si>-1){
      const inline=lines[si].replace(heads,"").replace(/^[\s:.\-]+/,"").trim();
      if(inline.length>20) bio=inline;
      else {
        const stop=/^(experience|education|skills|projects|employment|work|technical|core|certification|contact|references)\b/i;
        const buf=[];
        for(let i=si+1;i<lines.length&&buf.length<5;i++){ if(stop.test(lines[i])||lines[i].length<3) break; buf.push(lines[i]); }
        bio=buf.join(" ");
      }
    }
    if(!bio){
      const cand=lines.slice(1,14).find(l=>l.length>=60&&!/@|http|linkedin|\b\d{3}[-.\s]\d{3}\b/i.test(l)&&l!==out.name&&l!==out.role&&l!==out.location);
      if(cand) bio=cand;
    }
    if(bio) out.bio=bio.slice(0,400);
  }
  
  // Work history — capture lines under an Experience/Employment heading
  const expIdx=lines.findIndex(l=>/^(work )?(experience|employment|professional experience|work history)\b/i.test(l));
  if(expIdx>-1){
    const stopRe=/^(education|skills|projects|certifications|awards|references|interests)\b/i;
    const collected=[];
    for(let i=expIdx+1;i<lines.length&&collected.length<8;i++){
      if(stopRe.test(lines[i]))break;
      if(lines[i].length>4)collected.push(lines[i]);
    }
    if(collected.length)out.workHistory=collected.join(" • ").slice(0,600);
  }

  // Achievements — lines with measurable wins (numbers, %, "increased/reduced/led")
  const achLines=lines.filter(l=>/\b(increased|reduced|improved|led|shipped|launched|grew|achieved|delivered|saved|generated|\d+%|\$\d)/i.test(l)&&l.length>15&&l.length<200);
  if(achLines.length)out.achievements=achLines.slice(0,5).join(" • ").slice(0,500);

  return out;
}

// Auto-resizing textarea: grows with content up to maxHeight, then scrolls.
function AutoTextarea({value,onChange,placeholder,style,minHeight=70,maxHeight=220}) {
  const ref = useRef(null);
  useEffect(()=>{
    const el=ref.current; if(!el)return;
    el.style.height="auto";
    const h=Math.min(el.scrollHeight,maxHeight);
    el.style.height=h+"px";
    el.style.overflowY=el.scrollHeight>maxHeight?"auto":"hidden";
  },[value,maxHeight]);
  return <textarea ref={ref} value={value} onChange={onChange} placeholder={placeholder}
    style={{...style,minHeight,maxHeight,resize:"none",overflowY:"hidden"}}/>;
}

// ── RESUME SECTION ────────────────────────────────────────────────────────────
// Structured work history via a step-by-step wizard (one field at a time),
// saving each entry as an editable card. Mirrors the job-alert flow.
function WorkHistoryManager({blocks,onChange}){
  const [wiz,setWiz]=useState(null); // {step, editId, draft}
  const [open,setOpen]=useState({}); // which saved cards are expanded
  const list=blocks||[];
  const STEPS=[
    {key:"company",label:"Company",ph:"Company / Studio name",area:false},
    {key:"role",label:"Your Role",ph:"e.g. Gameplay Programmer",area:false},
    {key:"project",label:"Project",ph:"Project or game name (optional)",area:false},
    {key:"timeframe",label:"Timeframe",ph:"e.g. 2022–2024",area:false},
    {key:"description",label:"Description",ph:"Describe the project or game — what was it about?",area:true},
    {key:"achievements",label:"Key Achievements",ph:"What you shipped or achieved (optional)…",area:true},
  ];
  const inp={background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.2)",color:"#f4edd8",colorScheme:"dark",borderRadius:8,padding:"11px 12px",fontSize:13,fontFamily:"inherit",width:"100%",boxSizing:"border-box",outline:"none"};
  const start=()=>setWiz({step:0,editId:null,draft:{company:"",role:"",project:"",timeframe:"",description:"",achievements:""}});
  const edit=(b)=>setWiz({step:0,editId:b.id,draft:{company:b.company||"",role:b.role||"",project:b.project||"",timeframe:b.timeframe||"",description:b.description||b.details||"",achievements:b.achievements||""}});
  const setD=(k,v)=>setWiz(w=>({...w,draft:{...w.draft,[k]:v}}));
  const commit=()=>{const d=wiz.draft;onChange(wiz.editId?list.map(b=>b.id===wiz.editId?{...d,id:wiz.editId}:b):[...list,{...d,id:Date.now().toString(36)+Math.random().toString(36).slice(2,6)}]);setWiz(null);};
  const remove=(id)=>onChange(list.filter(b=>b.id!==id));

  if(wiz){
    const s=STEPS[wiz.step]; const d=wiz.draft; const val=d[s.key]||"";
    const last=wiz.step===STEPS.length-1;
    const canSave=!!(d.company||"").trim();
    return <div style={{background:"rgba(201,168,76,.04)",border:"1px solid rgba(201,168,76,.2)",borderRadius:12,padding:14}}>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:12}}>
        <div style={{fontFamily:"'Cinzel',serif",fontSize:13,fontWeight:700,color:"#f0d080"}}>{wiz.editId?"Edit experience":"New experience"} — {s.label}</div>
        <div style={{fontSize:10,color:"rgba(244,237,216,.4)"}}>Step {wiz.step+1} of {STEPS.length}</div>
      </div>
      <div style={{fontSize:10,color:"rgba(201,168,76,.6)",textTransform:"uppercase",letterSpacing:.6,marginBottom:8,fontFamily:"'Cinzel',serif"}}>{s.label}</div>
      {s.area
        ? <textarea autoFocus value={val} onChange={e=>setD(s.key,e.target.value)} placeholder={s.ph} style={{...inp,minHeight:90,resize:"vertical",lineHeight:1.5}}/>
        : <input autoFocus value={val} onChange={e=>setD(s.key,e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!last){e.preventDefault();setWiz(w=>({...w,step:w.step+1}));}}} placeholder={s.ph} style={inp}/>}
      <div style={{display:"flex",justifyContent:"space-between",gap:8,marginTop:14}}>
        <button onClick={wiz.step===0?()=>setWiz(null):()=>setWiz(w=>({...w,step:w.step-1}))} style={{background:"rgba(244,237,216,.05)",border:"1px solid rgba(201,168,76,.15)",color:"rgba(244,237,216,.6)",cursor:"pointer",borderRadius:8,padding:"9px 16px",fontSize:11,fontFamily:"'Cinzel',serif",fontWeight:600}}>{wiz.step===0?"Cancel":"‹ Previous"}</button>
        {last
          ? <button onClick={commit} disabled={!canSave} style={{background:canSave?"linear-gradient(135deg,#c9a84c,#f0d080)":"rgba(201,168,76,.2)",border:"none",color:"#0a0608",cursor:canSave?"pointer":"default",borderRadius:8,padding:"9px 20px",fontSize:11,fontFamily:"'Cinzel',serif",fontWeight:800,letterSpacing:.5,opacity:canSave?1:.5}}>Save experience</button>
          : <button onClick={()=>setWiz(w=>({...w,step:w.step+1}))} style={{background:"rgba(201,168,76,.14)",border:"1px solid rgba(201,168,76,.4)",color:"#f0d080",cursor:"pointer",borderRadius:8,padding:"9px 16px",fontSize:11,fontFamily:"'Cinzel',serif",fontWeight:700}}>Next ›</button>}
      </div>
      {last&&!canSave&&<div style={{fontSize:10,color:"rgba(244,237,216,.4)",marginTop:8,textAlign:"right"}}>A company name is required to save.</div>}
    </div>;
  }

  return <div style={{display:"flex",flexDirection:"column",gap:10}}>
    {list.map(b=>{
      const desc=b.description||b.details||"";
      const sub=[b.role,b.project,b.timeframe].filter(Boolean).join(" · ");
      const hasMore=!!(desc||b.achievements);
      const isOpen=!!open[b.id];
      return <div key={b.id} style={{background:"rgba(201,168,76,.04)",border:"1px solid rgba(201,168,76,.15)",borderRadius:10,padding:"12px 13px"}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:8}}>
          <div style={{flex:1,minWidth:0}}>
            <div style={{fontSize:13,fontWeight:700,color:"#f4edd8"}}>{b.company||"—"}</div>
            {sub&&<div style={{fontSize:11,color:"rgba(244,237,216,.5)",marginTop:2}}>{sub}</div>}
          </div>
          <div style={{display:"flex",gap:6,flexShrink:0,alignItems:"center"}}>
            {hasMore&&<button onClick={()=>setOpen(o=>({...o,[b.id]:!o[b.id]}))} title={isOpen?"Collapse":"Expand"} style={{background:"rgba(201,168,76,.08)",border:"1px solid rgba(201,168,76,.2)",color:"rgba(244,237,216,.6)",cursor:"pointer",borderRadius:7,width:26,height:24,display:"flex",alignItems:"center",justifyContent:"center"}}><I.Chevron s={11} c="currentColor" dir={isOpen?"up":"down"}/></button>}
            <button onClick={()=>edit(b)} style={{background:"rgba(201,168,76,.1)",border:"1px solid rgba(201,168,76,.25)",color:"#f0d080",cursor:"pointer",borderRadius:7,padding:"4px 9px",fontSize:10,fontFamily:"'Cinzel',serif",fontWeight:600}}>Edit</button>
            <button onClick={()=>remove(b.id)} title="Delete" style={{background:"rgba(232,97,58,.1)",border:"1px solid rgba(232,97,58,.3)",color:"#e8a070",cursor:"pointer",borderRadius:7,width:26,height:24,fontSize:13,lineHeight:1}}>×</button>
          </div>
        </div>
        {isOpen&&<>
          {desc&&<div style={{fontSize:11,color:"rgba(244,237,216,.55)",marginTop:10,lineHeight:1.5,whiteSpace:"pre-wrap"}}>{desc}</div>}
          {b.achievements&&<div style={{display:"flex",gap:6,fontSize:11,color:"rgba(126,207,179,.75)",marginTop:8,lineHeight:1.5}}><span style={{color:"#7ecfb3",flexShrink:0}}>✦</span><span style={{whiteSpace:"pre-wrap"}}>{b.achievements}</span></div>}
        </>}
      </div>;
    })}
    <button onClick={start} style={{display:"flex",alignItems:"center",justifyContent:"center",gap:7,width:"100%",background:"rgba(201,168,76,.06)",border:"1px dashed rgba(201,168,76,.35)",color:"#f0d080",cursor:"pointer",borderRadius:10,padding:"11px",fontSize:12,fontWeight:700,fontFamily:"'Cinzel',serif",letterSpacing:.5}}><span style={{fontSize:16,lineHeight:1}}>+</span> Add work experience</button>
  </div>;
}

// ── RESUME SECTION ────────────────────────────────────────────────────────────
function ResumeSection({profile,updateField}) {
  const mobile = useIsMobile();
  const [ps,setPs]=useState("idle");
  const [msg,setMsg]=useState("");
  const [lookNote,setLookNote]=useState("");
  const fileRef=useRef(null);

  const toB64=(file)=>new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(r.result.split(",")[1]);r.onerror=rej;r.readAsDataURL(file);});
  // Persist (or clear) the resume .docx SERVER-side instead of stuffing it into profile.data.
  // Keeping the (large) base64 out of the profile blob means it no longer rides along on every
  // profile read / write / alert-cron scan. The tailor endpoint loads it on demand.
  const saveResumeDocx=async(b64)=>{ try{ const {data}=await supabase.auth.getSession(); const tk=data&&data.session&&data.session.access_token; if(!tk)return false; const r=await fetch("/api/profile/resume-docx",{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${tk}`},body:JSON.stringify({docxB64:b64||""})}); return r.ok; }catch(e){ return false; } };

const upload=async(e)=>{
    const file=e.target.files?.[0]; if(!file)return;
    const ext="."+file.name.split(".").pop().toLowerCase();
    if(![".pdf",".docx",".doc",".txt"].includes(ext)){setMsg("Use PDF, DOCX, or TXT.");setPs("error");return;}
    if(file.size>10*1024*1024){setMsg("File must be under 10MB.");setPs("error");return;}
    setPs("reading");setMsg("Reading file…");
    try{
      let text="";
      if(ext===".pdf"){
        setMsg("Extracting PDF text…");
        // Load PDF.js dynamically (no AI, runs entirely in the browser)
        if(typeof window.pdfjsLib==="undefined"){
          await new Promise((res,rej)=>{const s=document.createElement("script");s.src="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";s.onload=res;s.onerror=rej;document.head.appendChild(s);});
          window.pdfjsLib.GlobalWorkerOptions.workerSrc="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
        }
        const buf=await new Promise((res,rej)=>{const r=new FileReader();r.onload=ev=>res(ev.target.result);r.onerror=rej;r.readAsArrayBuffer(file);});
        const pdf=await window.pdfjsLib.getDocument({data:buf}).promise;
        for(let i=1;i<=pdf.numPages;i++){
          const page=await pdf.getPage(i);
          const tc=await page.getTextContent();
          text+=tc.items.map(it=>it.str).join(" ")+"\n";
        }
      } else if(ext===".txt"){
        text=await new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(r.result);r.onerror=rej;r.readAsText(file);});
      } else {
        // DOCX: load mammoth dynamically
        setMsg("Extracting DOCX text…");
        if(typeof window.mammoth==="undefined"){
          await new Promise((res,rej)=>{const s=document.createElement("script");s.src="https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.8.0/mammoth.browser.min.js";s.onload=res;s.onerror=rej;document.head.appendChild(s);});
        }
        const buf=await new Promise((res,rej)=>{const r=new FileReader();r.onload=ev=>res(ev.target.result);r.onerror=rej;r.readAsArrayBuffer(file);});
        const result=await window.mammoth.extractRawText({arrayBuffer:buf});
        text=result.value||"";
      }
      if(!text||text.trim().length<20){throw new Error("Could not read text from this file. Try a different file or fill fields manually.");}
      setPs("parsing");setMsg("Parsing resume…");
      // Heuristic (non-AI) field extraction
      const parsed=parseResumeText(text);
      Object.entries(parsed).forEach(([k,v])=>{if(k!=="skills"&&v&&typeof v==="string"&&v.trim())updateField(k,v.trim());});
      // Key Skills come ONLY from the resume — detect known skills in the actual text.
      updateField("skills",_skillsFromResume(text));
      // Always store the full text so the user has it
      updateField("resumeText",text.replace(/\s+/g," ").trim().slice(0,8000));
      updateField("resumeFileName",file.name);
      // Store the file itself server-side so a tailored resume can keep its look; clear any older
      // one when this upload can't be kept (.txt, or too big).
      const keeps=(ext===".docx"||ext===".pdf")&&file.size<=4.4*1024*1024;
      const stored=await saveResumeDocx(keeps ? await toB64(file) : "");
      track("resume_upload",{});
      setPs("done");setMsg("Resume text extracted! Review and edit the fields below.");
      setLookNote(keeps&&stored?"":(ext===".docx"||ext===".pdf")?(keeps?"Your details were filled in, but we couldn't store the file itself. Upload it again so tailored versions keep its look.":"This file is over 4.4 MB, so tailored versions will use a plain layout. Upload a smaller copy to keep its look."):"Tailored versions of this file will use a plain layout. Upload a PDF or Word (.docx) copy to keep its look.");
    }catch(err){setPs("error");setMsg(err.message||"Could not parse. Try a different file or paste text manually.");}
    if(fileRef.current)fileRef.current.value="";
  };

  const inp={background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.18)",color:"#f4edd8",colorScheme:"dark",borderRadius:8,padding:"8px 12px",fontSize:12,fontFamily:"inherit",width:"100%",boxSizing:"border-box"};
  const lbl={fontSize:10,color:"rgba(201,168,76,.7)",textTransform:"uppercase",letterSpacing:.8,fontFamily:"'Cinzel',serif",marginBottom:4,display:"block"};
  const fld={display:"flex",flexDirection:"column",gap:4,marginBottom:12};
  const G="linear-gradient(135deg,#c9a84c,#e8613a)";
  const zoneColor=ps==="done"?"rgba(126,207,179,.35)":ps==="error"?"rgba(192,50,26,.35)":"rgba(201,168,76,.25)";
  const zoneBg=ps==="done"?"rgba(126,207,179,.04)":ps==="error"?"rgba(192,50,26,.04)":"rgba(201,168,76,.03)";
  const msgColor=ps==="done"?"#7ecfb3":ps==="error"?"#e07060":"rgba(244,237,216,.7)";

  return <div>
    <p style={{fontSize:12,color:"rgba(244,237,216,.5)",fontStyle:"italic",marginBottom:14}}>Upload your resume (PDF, DOCX, or TXT) to auto-fill your profile fields. Review and edit below. <span style={{color:"rgba(201,168,76,.75)"}}>PDF and Word (.docx) files are stored privately with your account, so resumes you tailor with AI keep your exact fonts and layout.</span></p>
    {lookNote&&<p style={{fontSize:11.5,color:"#e8a070",marginBottom:12,lineHeight:1.5}}>{lookNote}</p>}
    {/* Active resume card (shown when a resume is saved) OR the upload zone */}
    {(profile.resumeText&&ps!=="reading"&&ps!=="parsing"&&ps!=="error")?(
      <div style={{border:"1px solid rgba(126,207,179,.3)",borderRadius:12,padding:"16px 18px",display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,background:"rgba(126,207,179,.05)",marginBottom:16}}>
        <div style={{display:"flex",alignItems:"center",gap:12,minWidth:0}}>
          <div style={{flexShrink:0}}><I.Scroll s={24} c="#7ecfb3"/></div>
          <div style={{minWidth:0}}>
            <div style={{fontFamily:"'Cinzel',serif",fontSize:12,fontWeight:700,color:"#7ecfb3",marginBottom:2}}>Active Resume</div>
            <div style={{fontSize:12,color:"rgba(244,237,216,.7)",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{profile.resumeFileName||"Resume on file"}</div>
          </div>
        </div>
        <button title="Remove resume" onClick={()=>{if(window.confirm("Remove the uploaded resume? Your other profile fields will stay.")){updateField("resumeText","");updateField("resumeFileName","");saveResumeDocx("");setPs("idle");setMsg("");}}} style={{background:"rgba(192,50,26,.1)",border:"1px solid rgba(192,50,26,.3)",color:"#e07060",cursor:"pointer",borderRadius:8,width:30,height:30,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,fontSize:15,fontWeight:700,lineHeight:1}}>✕</button>
      </div>
    ):(
    <div onClick={()=>ps!=="parsing"&&ps!=="reading"&&fileRef.current?.click()} onDragOver={e=>{e.preventDefault();}} onDrop={e=>{e.preventDefault();const f=e.dataTransfer.files[0];if(f){const dt=new DataTransfer();dt.items.add(f);fileRef.current.files=dt.files;upload({target:fileRef.current});}}} style={{border:`1.5px dashed ${zoneColor}`,borderRadius:12,padding:"24px 20px",display:"flex",flexDirection:"column",alignItems:"center",gap:8,cursor:ps==="parsing"||ps==="reading"?"default":"pointer",transition:"all .2s",background:zoneBg,marginBottom:16,textAlign:"center"}}>
      <input ref={fileRef} type="file" accept=".pdf,.docx,.doc,.txt" style={{display:"none"}} onChange={upload}/>
      {ps==="idle"&&<><I.Scroll s={26} c="#c9a84c"/><div style={{fontFamily:"'Cinzel',serif",fontSize:12,fontWeight:700,color:"#f4edd8"}}>Upload Resume</div><div style={{fontSize:11,color:"rgba(244,237,216,.4)"}}>PDF, DOCX, or TXT · Max 10MB</div><div style={{background:G,border:"none",color:"#0a0608",borderRadius:8,padding:"7px 18px",fontSize:11,fontWeight:700,fontFamily:"'Cinzel',serif",cursor:"pointer",marginTop:4}}>Choose File or Drag & Drop</div></>}
      {(ps==="reading"||ps==="parsing")&&<><I.Sparkle s={26} c="#c9a84c"/><div style={{fontSize:12,color:"rgba(244,237,216,.7)",fontFamily:"'Cinzel',serif"}}>{msg}</div></>}
      {ps==="error"&&<><I.X s={26} c="#e07060"/><div style={{fontSize:12,color:"#e07060",fontFamily:"'Cinzel',serif"}}>{msg}</div><div style={{background:G,border:"none",color:"#0a0608",borderRadius:8,padding:"7px 18px",fontSize:11,fontWeight:700,fontFamily:"'Cinzel',serif",cursor:"pointer"}}>Try Again</div></>}
    </div>
    )}
    <div style={fld}><label style={lbl}>Key Skills <span style={{textTransform:"none",color:"rgba(244,237,216,.4)",fontWeight:400,letterSpacing:0}}>· detected from your resume, tap × to remove</span></label>
      {(()=>{const sk=(profile.skills||"").split(",").map(s=>s.trim()).filter(Boolean);
        return sk.length
          ? <div style={{display:"flex",flexWrap:"wrap",gap:6}}>{sk.map((s,i)=><span key={i} style={{display:"inline-flex",alignItems:"center",gap:6,background:"rgba(201,168,76,.1)",border:"1px solid rgba(201,168,76,.28)",color:"#f0d080",borderRadius:14,fontSize:11,padding:"3px 6px 3px 11px",textTransform:"capitalize"}}>{s}<button onClick={()=>updateField("skills",sk.filter(x=>x!==s).join(", "))} title="Remove skill" style={{background:"rgba(192,50,26,.15)",border:"none",color:"#e0906a",cursor:"pointer",borderRadius:"50%",width:16,height:16,fontSize:11,lineHeight:1,display:"flex",alignItems:"center",justifyContent:"center",padding:0,flexShrink:0}}>×</button></span>)}</div>
          : <div style={{fontSize:11.5,color:"rgba(244,237,216,.42)",fontStyle:"italic",padding:"10px 12px",background:"rgba(201,168,76,.02)",border:"1px dashed rgba(201,168,76,.15)",borderRadius:8,lineHeight:1.5}}>Upload your resume above to detect your skills. These come straight from your resume, so your match score reflects what employers actually see.</div>;
      })()}
    </div>
    <div style={{display:"grid",gridTemplateColumns:mobile?"1fr":"1fr 1fr",gap:12,marginBottom:12}}>
      <div style={fld}><label style={lbl}>Experience Level</label><select style={inp} value={profile.experience||""} onChange={e=>updateField("experience",e.target.value)}><option value="">Select</option><option value="Entry Level">Entry Level (0-2 yrs)</option><option value="Mid Level">Mid Level (2-5 yrs)</option><option value="Senior">Senior (5-8 yrs)</option><option value="Lead">Lead (8-12 yrs)</option><option value="Principal">Principal (12+ yrs)</option><option value="Director">Director (15+ yrs)</option></select></div>
      <div style={fld}><label style={lbl}>Target Salary</label><input style={inp} value={profile.targetSalary||""} onChange={e=>updateField("targetSalary",e.target.value)} placeholder="e.g. $90k–$120k"/></div>
    </div>
    <div style={fld}><label style={lbl}>Education</label><input style={inp} value={profile.education||""} onChange={e=>updateField("education",e.target.value)} placeholder="e.g. BS Computer Science, DigiPen, 2022"/></div>
    <div style={fld}><label style={lbl}>Work History</label><WorkHistoryManager blocks={profile.workBlocks||[]} onChange={v=>updateField("workBlocks",v)}/></div>
  </div>;
}

// ── EMAIL TEMPLATE TAB ────────────────────────────────────────────────────────
// User writes a template with [x] placeholders. One dropdown per [x], in order.
// Each dropdown maps that [x] to either Company Name or Position Title.
// On email-apply, placeholders are filled from the job being applied to.
function EmailTemplateTab({profile,upd,canAI}){
  const text=profile.emailTemplate||"";
  const mappings=profile.emailTemplateMap||[];
  // Count [x] placeholders in order
  const placeholderCount=(text.match(/\[x\]/gi)||[]).length;
  // Dropdown options for [x] — job info plus any links the user has filled in.
  const OPTIONS=[["company","Company Name"],["position","Position Title"],["ai_company","AI: Company info"],
    ...(profile.linkedin?[["linkedin","LinkedIn URL"]]:[]),
    ...(profile.portfolio?[["portfolio","Portfolio URL"]]:[]),
    ...(profile.github?[["github","GitHub URL"]]:[]),
    ...(profile.artstation?[["artstation","ArtStation URL"]]:[]),
    ...(profile.behance?[["behance","Behance URL"]]:[]),
  ];
  const hasResume=!!(profile.resumeText||profile.resumeFileName);
  const [gen,setGen]=useState(false);
  const [tplModal,setTplModal]=useState(null); // styled confirm/alert for AI generation
  const doGenerate=async()=>{
    setTplModal(null); setGen(true);
    try{
      const { data }=await supabase.auth.getSession();
      const tk=data&&data.session&&data.session.access_token;
      const r=await aiFetch("/api/ai/email-template",{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${tk}`},body:JSON.stringify({name:profile.name||""})});
      const j=await r.json().catch(()=>({}));
      if(r.ok&&j.text){
        const map=[]; const conv=j.text.replace(/\{(company|position)\}/gi,(m,k)=>{ map.push(k.toLowerCase()); return "[x]"; });
        upd("emailTemplate",conv); upd("emailTemplateMap",map);
      } else { setTplModal({kind:"alert",title:"Couldn’t generate",msg:j.error||"Could not generate right now. Please try again in a moment."}); }
    }catch(e){ setTplModal({kind:"alert",title:"Something went wrong",msg:"Please check your connection and try again."}); }
    setGen(false);
  };
  const generateTemplate=()=>{
    if(!canAI){ setTplModal({kind:"alert",title:"Premium feature",msg:"AI template generation is a Premium feature — upgrade to Premium to use it."}); return; }
    const hasT=!!(text&&text.trim());
    setTplModal({kind:"confirm",title:hasT?"Overwrite template?":"Generate template?",msg:hasT?"This uses one AI usage token and will overwrite your current template.":"This uses one AI usage token."});
  };

  const inp={background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.18)",color:"#f4edd8",colorScheme:"dark",borderRadius:8,padding:"10px 12px",fontSize:12,fontFamily:"inherit",width:"100%",boxSizing:"border-box"};
  const lbl={fontSize:10,color:"rgba(201,168,76,.7)",textTransform:"uppercase",letterSpacing:.8,fontFamily:"'Cinzel',serif",marginBottom:6,display:"block"};

  const setMapping=(i,val)=>{
    const next=[...mappings];
    next[i]=val;
    upd("emailTemplateMap",next);
  };

  // Build a live preview using sample values
  const OPT_LABELS=Object.fromEntries(OPTIONS);
  const preview=(()=>{
    if(!text)return "";
    let n=-1;
    return text.replace(/\[x\]/gi,()=>{
      n++;
      const m=mappings[n];
      if(m&&OPT_LABELS[m])return `[${OPT_LABELS[m].replace(/ URL$/,"")}]`;
      return "[x]";
    });
  })();

  return <div>
    {tplModal&&<div onClick={()=>setTplModal(null)} style={{position:"fixed",inset:0,zIndex:2000,background:"rgba(4,3,5,.82)",backdropFilter:"blur(6px)",display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
      <div onClick={e=>e.stopPropagation()} style={{maxWidth:360,width:"100%",background:"linear-gradient(160deg,#1a120c,#0a0608)",border:"1px solid rgba(201,168,76,.3)",borderRadius:16,padding:"22px 20px",boxShadow:"0 30px 80px rgba(0,0,0,.7)"}}>
        <div style={{fontFamily:"'Cinzel',serif",fontSize:16,fontWeight:800,color:"#f0d080",marginBottom:8}}>{tplModal.title}</div>
        <div style={{fontSize:12.5,color:"rgba(244,237,216,.7)",lineHeight:1.5,marginBottom:18}}>{tplModal.msg}</div>
        <div style={{display:"flex",gap:8,justifyContent:"flex-end"}}>
          {tplModal.kind==="confirm"?<><button onClick={()=>setTplModal(null)} style={{background:"rgba(201,168,76,.08)",border:"1px solid rgba(201,168,76,.25)",color:"rgba(244,237,216,.7)",borderRadius:9,padding:"8px 16px",fontSize:12,fontWeight:700,cursor:"pointer",fontFamily:"'Cinzel',serif"}}>Cancel</button><button onClick={doGenerate} style={{background:"linear-gradient(135deg,#c9a84c,#e8613a)",border:"none",color:"#0a0608",borderRadius:9,padding:"8px 18px",fontSize:12,fontWeight:800,cursor:"pointer",fontFamily:"'Cinzel',serif"}}>Generate</button></>:<button onClick={()=>setTplModal(null)} style={{background:"linear-gradient(135deg,#c9a84c,#e8613a)",border:"none",color:"#0a0608",borderRadius:9,padding:"8px 20px",fontSize:12,fontWeight:800,cursor:"pointer",fontFamily:"'Cinzel',serif"}}>OK</button>}
        </div>
      </div>
    </div>}
    {/* Preferred email provider (moved here from Links) */}
    <div data-tour="tpl-provider" style={{marginBottom:16}}>
      <label style={lbl}>Preferred Email Provider</label>
      <p style={{fontSize:11,color:"rgba(244,237,216,.45)",marginBottom:8,lineHeight:1.4}}>When you Apply by Email, we'll open a pre-filled draft in this provider's web compose window.</p>
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:6}}>{[["gmail","Gmail"],["outlook","Outlook"],["yahoo","Yahoo Mail"],["icloud","iCloud Mail"],["default","Default Mail App"]].map(([id,label])=><button key={id} onClick={()=>upd("emailProvider",id)} style={{background:profile.emailProvider===id?"rgba(201,168,76,.15)":"rgba(244,237,216,.04)",border:`1px solid ${profile.emailProvider===id?"rgba(201,168,76,.4)":"rgba(244,237,216,.1)"}`,color:profile.emailProvider===id?"#f0d080":"rgba(244,237,216,.5)",cursor:"pointer",borderRadius:8,padding:"8px 12px",fontSize:12,fontFamily:"'Cinzel',serif",display:"flex",alignItems:"center",gap:6,justifyContent:"center"}}>{profile.emailProvider===id&&<I.Check s={11} c="#0a0608"/>}{label}</button>)}</div>
    </div>
    <p style={{fontSize:12,color:"rgba(244,237,216,.5)",fontStyle:"italic",marginBottom:14,lineHeight:1.5}}>Write/paste your email template below. Type <strong style={{color:"#c9a84c"}}>[x]</strong> anywhere you want auto-filled info. A dropdown appears for each [x] so you can assign it to a value like Company Name, Position Title, or one of your links. When you Apply by Email, the [x]'s are filled in from that job.</p>
    <div data-tour="tpl-editor" style={{marginBottom:14}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8,flexWrap:"wrap",marginBottom:6}}><label style={{...lbl,marginBottom:0}}>Email Template<TourAnchor id="email-template"/></label><button data-tour="tpl-ai" onClick={generateTemplate} disabled={gen||!canAI} title={canAI?"":"Premium feature"} style={{display:"inline-flex",alignItems:"center",gap:6,background:(gen||!canAI)?"rgba(201,168,76,.08)":"linear-gradient(135deg,#c9a84c,#e8613a)",border:"none",color:(gen||!canAI)?"#c9a84c":"#0a0608",borderRadius:8,padding:"6px 13px",fontSize:11,fontWeight:800,cursor:(gen||!canAI)?"default":"pointer",fontFamily:"'Cinzel',serif",letterSpacing:.3,opacity:(gen||!canAI)?.6:1}}>{gen?"Generating…":canAI?"✦ Generate with AI":"✦ Generate (Premium)"}</button></div>
      {gen?<div style={{...inp,minHeight:160,lineHeight:1.5,display:"flex",flexDirection:"column",justifyContent:"center",gap:9}}>
        <div style={{fontSize:11.5,color:"#f0d080",fontFamily:"'Cinzel',serif",display:"flex",alignItems:"center",gap:8,marginBottom:4}}><span style={{width:8,height:8,borderRadius:"50%",background:"#c9a84c",animation:"pnew 1.1s ease-in-out infinite"}}/>Writing your template…</div>
        {["92%","85%","60%","78%","40%"].map((w,i)=><div key={i} style={{height:9,width:w,borderRadius:5,background:"rgba(244,237,216,.08)",animation:"mqskel 1.3s ease-in-out infinite",animationDelay:`${i*0.12}s`}}/>)}
      </div>:<textarea style={{...inp,minHeight:160,resize:"vertical",lineHeight:1.5}} value={text} onChange={e=>upd("emailTemplate",e.target.value)} placeholder={"Dear [x] Hiring Team,\n\nI'm excited to apply for the [x] role at [x]. ..."}/>}
    </div>
    {placeholderCount>0&&<div data-tour="tpl-map" style={{marginBottom:14}}>
      <label style={lbl}>Assign each [x] ({placeholderCount} found)</label>
      <div style={{display:"flex",flexDirection:"column",gap:8}}>
        {Array.from({length:placeholderCount}).map((_,i)=>
          <div key={i} style={{display:"flex",alignItems:"center",gap:10}}>
            <span style={{fontSize:11,color:"rgba(244,237,216,.5)",fontFamily:"'Cinzel',serif",minWidth:64}}>[x] #{i+1}</span>
            <select style={{...inp,flex:1}} value={mappings[i]||""} onChange={e=>setMapping(i,e.target.value)}>
              <option value="">— Select —</option>
              {OPTIONS.map(([v,l])=><option key={v} value={v}>{l}</option>)}
            </select>
          </div>
        )}
      </div>
    </div>}
    {text&&<div data-tour="tpl-preview">
      <label style={lbl}>Preview</label>
      <div style={{background:"rgba(201,168,76,.03)",border:"1px solid rgba(201,168,76,.1)",borderRadius:8,padding:12,fontSize:12,color:"rgba(244,237,216,.65)",whiteSpace:"pre-wrap",lineHeight:1.5}}>{preview}</div>
    </div>}
  </div>;
}

// Validates and manages a single profile link with per-type URL checking.
function LinkField({fieldKey,label,icon,placeholder,value,onChange}) {
  const [editing,setEditing]=useState(!value);
  const [draft,setDraft]=useState(value||"");
  const [error,setError]=useState("");

  // Per-type validation: the URL must match the expected domain for that link type.
  const validators={
    linkedin:{re:/^https?:\/\/(www\.)?linkedin\.com\/.+/i,msg:"Enter a valid LinkedIn URL (linkedin.com/...)"},
    portfolio:{re:/^https?:\/\/.+\..+/i,msg:"Enter a valid website URL (https://...)"},
    github:{re:/^https?:\/\/(www\.)?github\.com\/.+/i,msg:"Enter a valid GitHub URL (github.com/...)"},
    artstation:{re:/^https?:\/\/(www\.)?artstation\.com\/.+/i,msg:"Enter a valid ArtStation URL (artstation.com/...)"},
    behance:{re:/^https?:\/\/(www\.)?behance\.net\/.+/i,msg:"Enter a valid Behance URL (behance.net/...)"},
    otherWebsite:{re:/^https?:\/\/.+\..+/i,msg:"Enter a valid website URL (https://...)"},
  };

  const validate=(url)=>{
    const u=url.trim();
    if(!u)return "Please enter a link.";
    const v=validators[fieldKey];
    if(v&&!v.re.test(u))return v.msg;
    return "";
  };

  const save=()=>{
    const err=validate(draft);
    if(err){setError(err);return;}
    setError("");
    onChange(draft.trim());
    setEditing(false);
  };

  const clear=()=>{
    setDraft("");
    setError("");
    onChange("");
    setEditing(true);
  };

  const inpStyle={background:"rgba(201,168,76,.06)",border:`1px solid ${error?"#c0532a":"rgba(201,168,76,.18)"}`,color:"#f4edd8",colorScheme:"dark",borderRadius:8,padding:"10px 12px",fontSize:12,fontFamily:"inherit",width:"100%",boxSizing:"border-box",outline:"none"};
  const lblStyle={fontSize:10,color:"rgba(201,168,76,.7)",textTransform:"uppercase",letterSpacing:.8,fontFamily:"'Cinzel',serif",marginBottom:6,display:"flex",alignItems:"center",gap:6};

  if(!editing&&value){
    // Verified/connected state: icon + name + green check + X to change
    return <div style={{marginBottom:12}}>
      <div style={{display:"flex",alignItems:"center",gap:10,background:"rgba(126,207,179,.06)",border:"1px solid rgba(126,207,179,.3)",borderRadius:8,padding:"10px 12px"}}>
        <span style={{color:"#7ecfb3",display:"flex"}}>{icon}</span>
        <span style={{fontSize:12,color:"#f4edd8",fontWeight:600}}>{label}</span>
        <a href={value} target="_blank" rel="noreferrer" style={{fontSize:11,color:"rgba(244,237,216,.45)",textDecoration:"none",flex:1,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{value.replace(/^https?:\/\/(www\.)?/,"")}</a>
        <span title="Connected" style={{color:"#7ecfb3",display:"flex",flexShrink:0}}><I.Check s={14} c="#7ecfb3"/></span>
        <button onClick={clear} title="Change link" style={{background:"rgba(192,50,26,.1)",border:"1px solid rgba(192,50,26,.3)",color:"#e07060",cursor:"pointer",borderRadius:6,width:24,height:24,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,fontSize:12,lineHeight:1}}>✕</button>
      </div>
    </div>;
  }

  // Editing state: input + validate-on-blur/save
  return <div style={{marginBottom:12}}>
    <label style={lblStyle}>{icon}{label}</label>
    <div style={{display:"flex",gap:6}}>
      <input style={inpStyle} value={draft} onChange={e=>{setDraft(e.target.value);if(error)setError("");}} onKeyDown={e=>e.key==="Enter"&&save()} placeholder={placeholder}/>
      <button onClick={save} style={{background:"rgba(201,168,76,.15)",border:"1px solid rgba(201,168,76,.4)",color:"#f0d080",cursor:"pointer",borderRadius:8,padding:"0 14px",fontSize:11,fontWeight:700,fontFamily:"'Cinzel',serif",flexShrink:0}}>Verify</button>
    </div>
    {error&&<div style={{fontSize:10.5,color:"#e07060",marginTop:5}}>{error}</div>}
  </div>;
}

// A user-added website (label + URL): type both, then Verify (or press Enter) — it's checked
// and shown as a verified link like the preset sites. ✕ edits it again; the bin removes it.
function CustomLinkField({link,onSave,onRemove}){
  const [editing,setEditing]=useState(!(link.label&&link.url));
  const [label,setLabel]=useState(link.label||"");
  const [url,setUrl]=useState(link.url||"");
  const [error,setError]=useState("");
  const verify=()=>{
    const l=label.trim(); let u=url.trim();
    if(!l){ setError("Give this link a name (e.g. Twitch, itch.io)."); return; }
    if(u&&!/^https?:\/\//i.test(u)) u="https://"+u;
    if(!/^https?:\/\/[^\s/.]+(\.[^\s/.]+)+(\/\S*)?$/i.test(u)){ setError("Enter a valid website URL (https://...)"); return; }
    setError(""); setUrl(u); onSave({label:l,url:u}); setEditing(false);
  };
  const inp={background:"rgba(201,168,76,.06)",border:`1px solid ${error?"#c0532a":"rgba(201,168,76,.18)"}`,color:"#f4edd8",colorScheme:"dark",borderRadius:8,padding:"10px 12px",fontSize:12,fontFamily:"inherit",width:"100%",boxSizing:"border-box",outline:"none"};
  const lbl={fontSize:10,color:"rgba(201,168,76,.7)",textTransform:"uppercase",letterSpacing:.8,fontFamily:"'Cinzel',serif",marginBottom:6,display:"block"};
  if(!editing&&link.url){
    return <div style={{marginBottom:12}}>
      <div style={{display:"flex",alignItems:"center",gap:10,background:"rgba(126,207,179,.06)",border:"1px solid rgba(126,207,179,.3)",borderRadius:8,padding:"10px 12px"}}>
        <span style={{color:"#7ecfb3",display:"flex"}}><I.Globe s={12} c="currentColor"/></span>
        <span style={{fontSize:12,color:"#f4edd8",fontWeight:600,whiteSpace:"nowrap"}}>{link.label}</span>
        <a href={link.url} target="_blank" rel="noreferrer" style={{fontSize:11,color:"rgba(244,237,216,.45)",textDecoration:"none",flex:1,minWidth:0,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{link.url.replace(/^https?:\/\/(www\.)?/,"")}</a>
        <span title="Verified" style={{color:"#7ecfb3",display:"flex",flexShrink:0}}><I.Check s={14} c="#7ecfb3"/></span>
        <button onClick={()=>setEditing(true)} title="Edit link" style={{background:"rgba(192,50,26,.1)",border:"1px solid rgba(192,50,26,.3)",color:"#e07060",cursor:"pointer",borderRadius:6,width:24,height:24,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,fontSize:12,lineHeight:1}}>✕</button>
      </div>
    </div>;
  }
  const onKey=e=>{ if(e.key==="Enter"){ e.preventDefault(); verify(); } };
  return <div style={{marginBottom:14,padding:12,background:"rgba(201,168,76,.03)",border:"1px solid rgba(201,168,76,.12)",borderRadius:10}}>
    <div style={{display:"flex",gap:8,alignItems:"flex-end",flexWrap:"wrap"}}>
      <div style={{flex:"1 1 110px",minWidth:0}}><label style={lbl}>Label</label><input value={label} onChange={e=>{setLabel(e.target.value);if(error)setError("");}} onKeyDown={onKey} placeholder="e.g. Twitch" style={inp}/></div>
      <div style={{flex:"2 1 190px",minWidth:0}}><label style={lbl}>URL</label><input value={url} onChange={e=>{setUrl(e.target.value);if(error)setError("");}} onKeyDown={onKey} placeholder="https://..." style={inp}/></div>
      <button onClick={verify} style={{background:"rgba(201,168,76,.15)",border:"1px solid rgba(201,168,76,.4)",color:"#f0d080",cursor:"pointer",borderRadius:8,height:38,padding:"0 14px",fontSize:11,fontWeight:700,fontFamily:"'Cinzel',serif",flexShrink:0}}>Verify</button>
      <button onClick={onRemove} title="Remove this link" style={{flexShrink:0,background:"rgba(232,97,58,.1)",border:"1px solid rgba(232,97,58,.3)",color:"#e8a070",cursor:"pointer",borderRadius:8,width:38,height:38,fontSize:17,lineHeight:1}}>×</button>
    </div>
    {error&&<div style={{fontSize:10.5,color:"#e07060",marginTop:6}}>{error}</div>}
  </div>;
}

// ── ACCOUNT PANEL ─────────────────────────────────────────────────────────────
// Slide-over panel shown when a guest clicks the account avatar.
function GuestPanel({onClose,onSignIn}) {
  const compact = useIsMobile(1000);
  useEffect(()=>{ if(typeof document==="undefined")return; const b=document.body.style.overflow,h=document.documentElement.style.overflow; document.body.style.overflow="hidden"; document.documentElement.style.overflow="hidden"; return ()=>{ document.body.style.overflow=b; document.documentElement.style.overflow=h; }; },[]);
  const mobile=useIsMobile();
  const G="linear-gradient(135deg,#c9a84c,#e8613a)";
  return <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,.7)",backdropFilter:"blur(8px)",zIndex:200,display:"flex",justifyContent:"flex-end"}} onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
    <div style={{width:"100%",maxWidth:compact?"100%":460,height:"100vh",background:"rgba(10,7,14,.97)",borderLeft:"1px solid rgba(201,168,76,.18)",display:"flex",flexDirection:"column",overflow:"hidden"}}>
      <div style={{display:"flex",alignItems:"center",gap:12,padding:"18px 18px 14px",borderBottom:"1px solid rgba(201,168,76,.1)",flexShrink:0}}>
        <div style={{width:42,height:42,borderRadius:"50%",background:"rgba(201,168,76,.12)",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}><I.Person s={22} c="rgba(244,237,216,.5)"/></div>
        <div style={{flex:1}}>
          <div style={{fontSize:15,fontWeight:600,color:"#f4edd8"}}>Guest</div>
          <div style={{fontSize:11,color:"rgba(244,237,216,.4)"}}>Browsing without an account</div>
        </div>
        <button onClick={onClose} style={{background:"none",border:"none",color:"rgba(244,237,216,.4)",cursor:"pointer",fontSize:20,lineHeight:1}}>✕</button>
      </div>
      <div style={{flex:1,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:"30px 26px",textAlign:"center",gap:16}}>
        <div style={{display:"flex"}}><I.Sword s={40} c="#c9a84c"/></div>
        <div style={{fontFamily:"'Cinzel',serif",fontSize:18,fontWeight:700,color:"#f4edd8"}}>Unlock your full potential</div>
        <p style={{fontSize:13,color:"rgba(244,237,216,.55)",lineHeight:1.6,maxWidth:300,margin:0}}>Sign in or create a free account to unlock your profile, job match scores, application tracking, email templates, and company alerts.</p>
        <div style={{display:"flex",flexDirection:"column",gap:8,width:"100%",maxWidth:260,marginTop:6}}>
          {[[<I.Target s={15} c="#c9a84c"/>,"Job match scoring"],[<I.Clipboard s={15} c="#c9a84c"/>,"Application tracking"],[<I.Send s={15} c="#c9a84c"/>,"Saved email templates"],[<I.Bell s={15} c="#c9a84c"/>,"Company job alerts"]].map(([ic,t])=>
            <div key={t} style={{display:"flex",alignItems:"center",gap:10,padding:"9px 13px",background:"rgba(201,168,76,.04)",border:"1px solid rgba(201,168,76,.1)",borderRadius:9,textAlign:"left"}}>
              <span style={{display:"flex",flexShrink:0}}>{ic}</span><span style={{fontSize:12.5,color:"rgba(244,237,216,.7)"}}>{t}</span>
            </div>)}
        </div>
        <button onClick={onSignIn} style={{width:"100%",maxWidth:260,background:G,border:"none",color:"#0a0608",cursor:"pointer",borderRadius:10,padding:"13px",fontSize:13,fontWeight:800,fontFamily:"'Cinzel',serif",letterSpacing:.5,marginTop:8}}>Sign In or Sign Up →</button>
      </div>
    </div>
  </div>;
}

// Account-tab row prompting unverified users to verify their email.
function VerifyEmailRow({ user }){
  const [busy,setBusy]=useState(false);
  const [msg,setMsg]=useState("");
  if(!(user&&user.profile&&user.profile.email_verified===false)) return null;
  const send=async()=>{
    setBusy(true); setMsg("");
    try{
      const { data }=await supabase.auth.getSession();
      const tk=data&&data.session&&data.session.access_token;
      const r=await fetch("/api/auth/resend-verification",{method:"POST",headers:{Authorization:`Bearer ${tk}`}});
      const j=await r.json().catch(()=>({}));
      setMsg(r.ok?(j.already?"Your email is already verified — refresh the page.":"Verification email sent — check your inbox (and your spam/junk folder)."):(j.error||"Could not send. Please try again."));
    }catch(e){ setMsg("Could not send. Please try again."); }
    setBusy(false);
  };
  return <div style={{marginBottom:18,padding:14,background:"linear-gradient(150deg,rgba(201,168,76,.1),rgba(232,97,58,.05))",border:"1px solid rgba(201,168,76,.35)",borderRadius:12}}>
    <div style={{fontFamily:"'Cinzel',serif",fontWeight:800,fontSize:13,color:"#f0d080",marginBottom:4}}>Verify your email</div>
    <div style={{fontSize:11.5,color:"rgba(244,237,216,.6)",lineHeight:1.5,marginBottom:11}}>Confirm your email to unlock match scores, AI tools, tracking, and alerts.</div>
    <button onClick={send} disabled={busy} style={{width:"100%",background:"linear-gradient(135deg,#c9a84c,#e8613a)",border:"none",color:"#0a0608",cursor:busy?"default":"pointer",fontSize:12,fontWeight:800,padding:11,borderRadius:10,fontFamily:"'Cinzel',serif",letterSpacing:.5,opacity:busy?.6:1}}>{busy?"Sending…":"Verify Email"}</button>
    {msg&&<div style={{fontSize:11,color:"#7ecfb3",marginTop:9,textAlign:"center"}}>{msg}</div>}
  </div>;
}

function MfaSection(){
  const [state,setState]=useState("loading");   // loading | off | enrolling | on
  const [factorId,setFactorId]=useState("");
  const [qr,setQr]=useState(""); const [secret,setSecret]=useState("");
  const [code,setCode]=useState(""); const [err,setErr]=useState(""); const [busy,setBusy]=useState(false);
  const [confirmRemove,setConfirmRemove]=useState(false);

  const refresh=async()=>{
    try{
      const { data }=await supabase.auth.mfa.listFactors();
      const v=((data&&data.totp)||[]).find(f=>f.status==="verified");
      if(v){ setFactorId(v.id); setState("on"); } else { setState("off"); }
    }catch(e){ setState("off"); }
  };
  useEffect(()=>{ refresh(); },[]);

  const startEnroll=async()=>{
    setErr(""); setBusy(true);
    try{
      // remove any leftover unverified factors first (Supabase caps enrolled factors)
      const { data:list }=await supabase.auth.mfa.listFactors();
      for(const f of (((list&&list.totp)||[]))) if(f.status!=="verified") await supabase.auth.mfa.unenroll({ factorId:f.id }).catch(()=>{});
      const { data, error }=await supabase.auth.mfa.enroll({ factorType:"totp" });
      if(error){ setErr(error.message||"Could not start setup."); setBusy(false); return; }
      setFactorId(data.id); setQr((data.totp&&data.totp.qr_code)||""); setSecret((data.totp&&data.totp.secret)||"");
      setState("enrolling");
    }catch(e){ setErr("Could not start setup."); }
    setBusy(false);
  };

  const verify=async()=>{
    setErr(""); setBusy(true);
    try{
      const { data:ch, error:ce }=await supabase.auth.mfa.challenge({ factorId });
      if(ce){ setErr(ce.message||"Verification failed."); setBusy(false); return; }
      const { error:ve }=await supabase.auth.mfa.verify({ factorId, challengeId:ch.id, code:code.replace(/\s/g,"") });
      if(ve){ setErr("Incorrect code — check the app and try again."); setBusy(false); return; }
      setCode(""); setState("on");
    }catch(e){ setErr("Verification failed."); }
    setBusy(false);
  };

  const remove=async()=>{
    setBusy(true);
    try{ await supabase.auth.mfa.unenroll({ factorId }); }catch(e){}
    setBusy(false); setConfirmRemove(false); setState("off");
  };

  const inp={background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.18)",color:"#f4edd8",colorScheme:"dark",borderRadius:8,padding:"10px 12px",fontSize:15,letterSpacing:4,textAlign:"center",outline:"none",width:"100%",boxSizing:"border-box"};
  const goldBtn={background:"linear-gradient(135deg,#c9a84c,#e8613a)",border:"none",color:"#0a0608",borderRadius:9,padding:"10px",fontSize:12,fontWeight:800,cursor:"pointer",fontFamily:"'Cinzel',serif"};

  return (
    <div style={{marginTop:14,borderTop:"1px solid rgba(201,168,76,.1)",paddingTop:14}}>
      <div style={{fontSize:10,color:"rgba(201,168,76,.6)",textTransform:"uppercase",letterSpacing:.8,fontFamily:"'Cinzel',serif",marginBottom:8}}>Two-Factor Authentication</div>
      {state==="loading" && <div style={{fontSize:12,color:"rgba(244,237,216,.4)"}}>Checking…</div>}

      {state==="off" && <div>
        <p style={{fontSize:12,color:"rgba(244,237,216,.55)",lineHeight:1.5,margin:"0 0 10px"}}>Add an extra layer of security. You'll enter a 6-digit code from an authenticator app (Google Authenticator, Authy, 1Password) when you sign in.</p>
        <button onClick={startEnroll} disabled={busy} style={{...goldBtn,width:"100%",opacity:busy?.7:1}}>{busy?"Starting…":"Enable Two-Factor Authentication"}</button>
        {err && <div style={{fontSize:11.5,color:"#e07060",marginTop:8}}>{err}</div>}
      </div>}

      {state==="enrolling" && <div>
        <p style={{fontSize:12,color:"rgba(244,237,216,.6)",lineHeight:1.5,margin:"0 0 10px"}}>1. Scan this with your authenticator app:</p>
        <div style={{display:"flex",justifyContent:"center",marginBottom:10}}>
          <div style={{background:"#fff",padding:8,borderRadius:10,width:168,height:168,display:"flex",alignItems:"center",justifyContent:"center"}}>
            {qr ? (qr.trim().startsWith("<svg") ? <div style={{width:150,height:150}} dangerouslySetInnerHTML={{__html:qr}}/> : <img src={qr} alt="QR code" style={{width:150,height:150}}/>) : <span style={{color:"#888",fontSize:11}}>No QR</span>}
          </div>
        </div>
        {secret && <div style={{fontSize:10.5,color:"rgba(244,237,216,.45)",textAlign:"center",marginBottom:12,wordBreak:"break-all"}}>Or enter this key manually:<br/><span style={{color:"#c9a84c",fontFamily:"monospace",letterSpacing:1}}>{secret}</span></div>}
        <p style={{fontSize:12,color:"rgba(244,237,216,.6)",margin:"0 0 8px"}}>2. Enter the 6-digit code it shows:</p>
        <input style={inp} value={code} onChange={e=>setCode(e.target.value)} onKeyDown={e=>e.key==="Enter"&&verify()} placeholder="000000" inputMode="numeric" maxLength={6}/>
        {err && <div style={{fontSize:11.5,color:"#e07060",marginTop:8}}>{err}</div>}
        <div style={{display:"flex",gap:8,marginTop:10}}>
          <button onClick={()=>{setState("off");setErr("");setCode("");}} style={{flex:"0 0 auto",background:"rgba(201,168,76,.08)",border:"1px solid rgba(201,168,76,.25)",color:"rgba(244,237,216,.7)",borderRadius:9,padding:"10px 14px",fontSize:12,fontWeight:700,cursor:"pointer",fontFamily:"'Cinzel',serif"}}>Cancel</button>
          <button onClick={verify} disabled={busy||code.replace(/\s/g,"").length<6} style={{...goldBtn,flex:1,opacity:(busy||code.replace(/\s/g,"").length<6)?.6:1}}>{busy?"Verifying…":"Verify & Enable"}</button>
        </div>
      </div>}

      {state==="on" && <div>
        <div style={{display:"flex",alignItems:"center",gap:8,fontSize:12.5,color:"#7ecfb3",marginBottom:10}}><span>✓</span> Two-factor authentication is on.</div>
        {!confirmRemove
          ? <button onClick={()=>setConfirmRemove(true)} style={{width:"100%",background:"rgba(244,237,216,.04)",border:"1px solid rgba(201,168,76,.14)",color:"rgba(244,237,216,.5)",cursor:"pointer",fontSize:12,padding:10,borderRadius:10,fontFamily:"'Cinzel',serif",fontWeight:600}}>Turn off two-factor</button>
          : <div><div style={{fontSize:12,color:"rgba(244,237,216,.6)",marginBottom:8,lineHeight:1.4}}>Turn off 2FA? Your account will be less secure.</div><div style={{display:"flex",gap:8}}><button onClick={()=>setConfirmRemove(false)} style={{flex:1,background:"rgba(201,168,76,.08)",border:"1px solid rgba(201,168,76,.25)",color:"rgba(244,237,216,.7)",borderRadius:9,padding:"9px",fontSize:12,fontWeight:700,cursor:"pointer",fontFamily:"'Cinzel',serif"}}>Keep on</button><button onClick={remove} disabled={busy} style={{flex:1,background:"rgba(192,50,26,.18)",border:"1px solid rgba(192,50,26,.4)",color:"#ff9080",borderRadius:9,padding:"9px",fontSize:12,fontWeight:700,cursor:"pointer",fontFamily:"'Cinzel',serif"}}>{busy?"…":"Turn off"}</button></div></div>}
      </div>}
    </div>
  );
}

function OnboardingCard({user,isPlus,onOpenAccount,onOpenInbox,onDismiss,onFollowHint}){
  const prof=(user&&user.profile)||{};
  const mobile=useIsMobile();
  const [openProfile,setOpenProfile]=useState(true);
  const sub=[
    {key:"role",label:"Add your target role",done:!!String(prof.role||"").trim(),tab:"profile"},
    {key:"exp",label:"Set your experience level",done:!!String(prof.experience||prof.yearsExp||"").trim(),tab:"profile"},
    {key:"skills",label:"List your key skills",done:!!String(prof.skills||"").trim(),tab:"profile"},
    {key:"work",label:"Add your work history",done:((prof.workBlocks||[]).some(b=>b&&(b.company||b.role||b.description||b.project)))||!!String(prof.workHistory||"").trim(),tab:"profile"},
    {key:"resume",label:"Upload your résumé",done:!!String(prof.resumeText||"").trim(),tab:"resume"},
    {key:"links",label:"Add a portfolio or LinkedIn link",done:!!(prof.linkedin||prof.portfolio||prof.github||prof.artstation||prof.behance),tab:"links"},
  ];
  const profileDone=sub.every(s=>s.done);
  const subDoneN=sub.filter(s=>s.done).length;
  const verifyDone=!!prof.email_verified;
  const alert=isPlus
    ?{key:"alert",label:"Set a job alert",hint:"Get pinged the moment a matching role goes live.",done:alertHasCriteria(prof.jobAlerts),cta:"Set alert",act:onOpenInbox}
    :{key:"follow",label:"Follow a studio",hint:"Tap the 🔔 on any studio to hear about new roles. Upgrade to Plus for role-based alerts.",done:(prof.notifyCompanies||[]).length>0,cta:"Show me how",act:onFollowHint};
  const total=1+sub.length+1;
  const complete=(verifyDone?1:0)+subDoneN+(alert.done?1:0);
  if(complete>=total) return null;
  const pct=Math.round((complete/total)*100);
  const G="#c9a84c", GB="#f0d080";
  const dot=(done)=> done
    ? <span style={{flexShrink:0,width:20,height:20,borderRadius:"50%",background:"rgba(126,207,179,.18)",border:"1px solid rgba(126,207,179,.5)",display:"flex",alignItems:"center",justifyContent:"center"}}><I.Check s={11} c="#7ecfb3"/></span>
    : <span style={{flexShrink:0,width:20,height:20,borderRadius:"50%",background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.3)"}}/>;
  const ctaBtn=(label,act)=><button onClick={act} style={{flexShrink:0,background:"rgba(201,168,76,.12)",border:"1px solid rgba(201,168,76,.3)",color:GB,cursor:"pointer",borderRadius:7,padding:"4px 11px",fontSize:10.5,fontWeight:700,fontFamily:"'Cinzel',serif",letterSpacing:.3,whiteSpace:"nowrap"}}>{label} →</button>;
  const row=(done,label,right)=>(
    <div style={{display:"flex",alignItems:"center",gap:10,padding:"8px 0"}}>
      {dot(done)}
      <span style={{flex:1,fontSize:12.5,color:done?"rgba(244,237,216,.45)":"#f4edd8",textDecoration:done?"line-through":"none",fontWeight:done?400:500}}>{label}</span>
      {!done&&right}
    </div>
  );
  return (
    <div style={{background:"linear-gradient(135deg,rgba(201,168,76,.07),rgba(16,10,22,.5))",border:"1px solid rgba(201,168,76,.22)",borderRadius:14,padding:mobile?"14px 15px":"16px 20px",marginBottom:16,position:"relative"}}>
      <button onClick={onDismiss} title="Dismiss" style={{position:"absolute",top:12,right:12,background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.18)",color:"rgba(244,237,216,.5)",cursor:"pointer",width:26,height:26,borderRadius:8,display:"flex",alignItems:"center",justifyContent:"center"}}><I.X s={11} c="currentColor"/></button>
      <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:4,paddingRight:30}}>
        <I.Sparkle s={16} c={GB}/>
        <span style={{fontFamily:"'Cinzel',serif",fontSize:15,fontWeight:700,color:"#f4edd8",letterSpacing:.5}}>Finish setting up your account</span>
      </div>
      <div style={{fontSize:11.5,color:"rgba(244,237,216,.5)",marginBottom:12}}>A complete profile means sharper match scores and better job alerts.</div>
      <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:6}}>
        <div style={{flex:1,height:6,borderRadius:4,background:"rgba(244,237,216,.08)",overflow:"hidden"}}><div style={{height:"100%",width:`${pct}%`,background:`linear-gradient(90deg,${G},#e8613a)`,borderRadius:4,transition:"width .3s"}}/></div>
        <span style={{fontSize:11,color:GB,fontWeight:700,fontFamily:"'Cinzel',serif",whiteSpace:"nowrap"}}>{complete}/{total}</span>
      </div>
      <div style={{borderTop:"1px solid rgba(201,168,76,.1)",marginTop:6}}>
        {row(verifyDone,"Verify your email",ctaBtn("Verify",()=>onOpenAccount("account")))}
        <div style={{borderTop:"1px solid rgba(201,168,76,.06)"}}>
          <div style={{display:"flex",alignItems:"center",gap:10,padding:"8px 0",cursor:"pointer"}} onClick={()=>setOpenProfile(o=>!o)}>
            {dot(profileDone)}
            <span style={{flex:1,fontSize:12.5,color:profileDone?"rgba(244,237,216,.45)":"#f4edd8",textDecoration:profileDone?"line-through":"none",fontWeight:profileDone?400:500}}>Complete your profile</span>
            <span style={{fontSize:10.5,color:"rgba(201,168,76,.7)",fontWeight:700,fontFamily:"'Cinzel',serif"}}>{subDoneN}/{sub.length}</span>
            <span style={{display:"flex",transform:openProfile?"rotate(90deg)":"none",transition:"transform .15s"}}><I.Chevron s={13} c="rgba(244,237,216,.5)"/></span>
          </div>
          {openProfile&&<div style={{paddingLeft:14,marginLeft:9,borderLeft:"1px solid rgba(201,168,76,.12)",marginBottom:4}}>
            {sub.map(s=><div key={s.key} style={{display:"flex",alignItems:"center",gap:9,padding:"5px 0"}}>
              {dot(s.done)}
              <span style={{flex:1,fontSize:11.5,color:s.done?"rgba(244,237,216,.4)":"rgba(244,237,216,.85)",textDecoration:s.done?"line-through":"none"}}>{s.label}</span>
              {!s.done&&<button onClick={()=>onOpenAccount(s.tab)} style={{flexShrink:0,background:"none",border:"none",color:GB,cursor:"pointer",fontSize:10.5,fontWeight:700,fontFamily:"'Cinzel',serif",whiteSpace:"nowrap"}}>Add →</button>}
            </div>)}
          </div>}
        </div>
        <div style={{borderTop:"1px solid rgba(201,168,76,.06)"}}>
          {row(alert.done,alert.label,ctaBtn(alert.cta,alert.act))}
          {!alert.done&&<div style={{fontSize:10.5,color:"rgba(244,237,216,.4)",paddingLeft:30,paddingBottom:6,marginTop:-4}}>{alert.hint}</div>}
        </div>
      </div>
    </div>
  );
}

function StudentTrialSection({ user, premium }) {
  const prof = (user && user.profile) || {};
  const until = prof.premiumUntil ? Number(prof.premiumUntil) : 0;
  const trialActive = until && until > Date.now();
  const stripePrem = premium && premium.isPremium && !trialActive;
  const redeemed = !!prof.studentTrialRedeemed;

  if (prof.segment !== "student") return null; // only shown to self-identified students

  const [step, setStep] = useState("ask"); // ask|code|email|otp|done
  const [code, setCode] = useState("");
  const [schoolEmail, setSchoolEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function token() { const { data } = await supabase.auth.getSession(); return data && data.session && data.session.access_token; }
  async function validateCode() {
    setErr(""); setBusy(true);
    try { const r = await fetch("/api/student/validate-code", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: code.trim() }) }); const j = await r.json(); if (j.valid) setStep("email"); else setErr(j.reason || "That code isn't valid."); }
    catch (e) { setErr("Couldn't check that code."); } finally { setBusy(false); }
  }
  async function sendOtp() {
    setErr(""); setBusy(true);
    try { const t = await token(); const r = await fetch("/api/student/send-otp", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` }, body: JSON.stringify({ email: schoolEmail.trim() }) }); const j = await r.json(); if (r.ok) setStep("otp"); else setErr(j.error || "Couldn't send a code."); }
    catch (e) { setErr("Couldn't send a code."); } finally { setBusy(false); }
  }
  async function redeem() {
    setErr(""); setBusy(true);
    try { const t = await token(); const r = await fetch("/api/student/redeem", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}` }, body: JSON.stringify({ email: schoolEmail.trim(), otp: otp.trim(), code: code.trim() }) }); const j = await r.json(); if (r.ok) setStep("done"); else setErr(j.error || "Couldn't verify that code."); }
    catch (e) { setErr("Something went wrong."); } finally { setBusy(false); }
  }

  const head = <div style={{ fontSize: 10, color: "rgba(201,168,76,.6)", textTransform: "uppercase", letterSpacing: .8, fontFamily: "'Cinzel',serif", marginBottom: 8, marginTop: 20 }}>Student Trial</div>;
  const inp = { width: "100%", boxSizing: "border-box", background: "rgba(201,168,76,.06)", border: "1px solid rgba(201,168,76,.25)", color: "#f4edd8", borderRadius: 9, padding: "10px 12px", fontSize: 13, outline: "none", fontFamily: "inherit" };
  const btn = { width: "100%", marginTop: 10, border: "none", borderRadius: 9, padding: "10px", fontSize: 12.5, fontWeight: 800, fontFamily: "'Cinzel',serif", background: "linear-gradient(135deg,#c9a84c,#f0d080)", color: "#0a0608", cursor: "pointer" };
  const box = { padding: 14, background: "rgba(201,168,76,.05)", border: "1px solid rgba(201,168,76,.18)", borderRadius: 10, fontSize: 12.5, color: "rgba(244,237,216,.7)", lineHeight: 1.6 };

  if (trialActive) return <>{head}<div style={box}>🎓 <b style={{ color: "#f0d080" }}>Student Premium active</b> — ends {new Date(until).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}. After that you'll move to Basic, no charge.</div></>;
  if (stripePrem) return <>{head}<div style={box}>You already have Premium — no student trial needed.</div></>;
  if (redeemed) return <>{head}<div style={box}>Your student trial has been used. Reach out to <a href="/support" style={{ color: "#c9a84c" }}>support</a> if you think this is a mistake.</div></>;

  return (
    <>
      {head}
      <div style={box}>
        <div style={{ marginBottom: 10 }}>Have a student code? Redeem it for 30 days of Premium, free.</div>
        {step === "ask" && <button style={btn} onClick={() => setStep("code")}>I have a code</button>}
        {step === "code" && <><input style={inp} value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="Enter your student code" /><button style={{ ...btn, opacity: (!code.trim() || busy) ? .6 : 1 }} disabled={!code.trim() || busy} onClick={validateCode}>{busy ? "Checking…" : "Continue"}</button></>}
        {step === "email" && <>
          <div style={{ fontSize: 11.5, marginBottom: 8 }}>Enter your <b style={{ color: "#f0d080" }}>school email</b> — this only verifies you're a student, it's not your login.</div>
          <input style={inp} value={schoolEmail} onChange={e => setSchoolEmail(e.target.value)} placeholder="you@university.edu" type="email" />
          <button style={{ ...btn, opacity: (!schoolEmail.trim() || busy) ? .6 : 1 }} disabled={!schoolEmail.trim() || busy} onClick={sendOtp}>{busy ? "Sending…" : "Send code"}</button>
          <div style={{ fontSize: 10.5, color: "rgba(244,237,216,.4)", marginTop: 8 }}>Standard university email required (.edu, .ac.uk, etc.). Trouble? <a href="/support" style={{ color: "#c9a84c" }}>Contact support</a>.</div>
        </>}
        {step === "otp" && <>
          <div style={{ fontSize: 11.5, marginBottom: 8 }}>Code sent to <b style={{ color: "#f0d080" }}>{schoolEmail}</b>.</div>
          <input style={{ ...inp, textAlign: "center", letterSpacing: 6, fontSize: 18 }} value={otp} onChange={e => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="______" inputMode="numeric" />
          <button style={{ ...btn, opacity: (otp.length < 6 || busy) ? .6 : 1 }} disabled={otp.length < 6 || busy} onClick={redeem}>{busy ? "Verifying…" : "Verify & unlock Premium"}</button>
        </>}
        {step === "done" && <div style={{ textAlign: "center" }}><div style={{ fontSize: 30, marginBottom: 4 }}>🎉</div><div style={{ color: "#f0d080", fontWeight: 700, fontFamily: "'Cinzel',serif", marginBottom: 6 }}>Premium unlocked for 30 days!</div><button style={btn} onClick={() => window.location.reload()}>Reload to see your features</button></div>}
        {err && <div style={{ color: "#e8a070", fontSize: 11.5, marginTop: 8 }}>{err}</div>}
      </div>
    </>
  );
}

// Dims the account panel and plays a gold swirl that closes into a circle, then a checkmark
// and "Saved". Mounted for ~1.9s by AccountPanel after a successful save.
function SaveFxOverlay(){
  return <div aria-live="polite" style={{position:"absolute",inset:0,zIndex:20,display:"flex",alignItems:"center",justifyContent:"center",background:"rgba(6,4,10,.66)",backdropFilter:"blur(2px)",animation:"mqsvFade 1.9s ease forwards"}}>
    <style>{`@keyframes mqsvFade{0%{opacity:0}10%{opacity:1}82%{opacity:1}100%{opacity:0}}@keyframes mqsvPop{0%{transform:scale(.82);opacity:0}100%{transform:scale(1);opacity:1}}@keyframes mqsvSwirl{0%{transform:rotate(-90deg);stroke-dashoffset:200}55%{transform:rotate(420deg);stroke-dashoffset:130}100%{transform:rotate(630deg);stroke-dashoffset:0}}@keyframes mqsvDraw{to{stroke-dashoffset:0}}@keyframes mqsvText{0%{opacity:0;transform:translateY(4px)}100%{opacity:1;transform:none}}`}</style>
    <div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:12,animation:"mqsvPop .28s cubic-bezier(.2,.9,.3,1.2) both"}}>
      <svg width="88" height="88" viewBox="0 0 88 88" aria-hidden="true">
        <defs><linearGradient id="mqsvG" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f0d080"/><stop offset="1" stopColor="#e8613a"/></linearGradient></defs>
        <circle cx="44" cy="44" r="35" fill="rgba(201,168,76,.06)" stroke="rgba(201,168,76,.16)" strokeWidth="4"/>
        <circle cx="44" cy="44" r="35" fill="none" stroke="url(#mqsvG)" strokeWidth="4.5" strokeLinecap="round" strokeDasharray="220" strokeDashoffset="200" style={{transformOrigin:"44px 44px",transformBox:"view-box",animation:"mqsvSwirl .8s cubic-bezier(.55,.1,.35,1) forwards",filter:"drop-shadow(0 0 6px rgba(240,208,128,.45))"}}/>
        <path d="M28 45 L39.5 56.5 L61 33" fill="none" stroke="#f0d080" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="52" strokeDashoffset="52" style={{animation:"mqsvDraw .34s ease-out .78s forwards"}}/>
      </svg>
      <div style={{fontFamily:"'Cinzel',serif",fontSize:16,fontWeight:700,letterSpacing:1.5,color:"#f0d080",textTransform:"uppercase",opacity:0,animation:"mqsvText .3s ease-out .85s forwards"}}>Saved</div>
    </div>
  </div>;
}

function AccountPanel({user,onClose,onUpdate,onLogout,onUpgrade,onPatch,initialTab}) {
  const compact = useIsMobile(1000);
  useEffect(()=>{ if(typeof document==="undefined")return; const b=document.body.style.overflow,h=document.documentElement.style.overflow; document.body.style.overflow="hidden"; document.documentElement.style.overflow="hidden"; return ()=>{ document.body.style.overflow=b; document.documentElement.style.overflow=h; }; },[]);
  const mobile = useIsMobile();
  const [tab,setTab]=useState(initialTab||"profile");
  const [p,setP]=useState({name:user.name||"",bio:user.profile?.bio||"",location:user.profile?.location||"",country:user.profile?.country||"",linkedin:user.profile?.linkedin||"",portfolio:user.profile?.portfolio||"",github:user.profile?.github||"",role:user.profile?.role||"",experience:user.profile?.experience||user.profile?.yearsExp||"",openTo:user.profile?.openTo||[],skills:user.profile?.skills||"",education:user.profile?.education||"",workHistory:user.profile?.workHistory||"",workBlocks:user.profile?.workBlocks||(user.profile?.workHistory?[{id:"legacy",company:"",role:"",project:"",timeframe:"",description:user.profile.workHistory,achievements:""}]:[]),achievements:user.profile?.achievements||"",targetSalary:user.profile?.targetSalary||"",resumeText:user.profile?.resumeText||"",emailAddress:user.profile?.emailAddress||"",emailProvider:user.profile?.emailProvider||"gmail",emailTemplate:user.profile?.emailTemplate||"",emailTemplateMap:user.profile?.emailTemplateMap||[],autoAttachResume:user.profile?.autoAttachResume||false,resumeFileName:user.profile?.resumeFileName||"",artstation:user.profile?.artstation||"",behance:user.profile?.behance||"",otherWebsite:user.profile?.otherWebsite||"",notifyCompanies:user.profile?.notifyCompanies||[],alertAll:user.profile?.alertAll||false,notifications:user.profile?.notifications!==false,emailAlerts:user.profile?.emailAlerts||false,jobAlerts:user.profile?.jobAlerts||{roles:[],seniority:[],companies:"",locations:"",matchAll:false,emailEnabled:true},customLinks:user.profile?.customLinks||[]});
  const [saved,setSaved]=useState(false);
  const [saveFx,setSaveFx]=useState(0); // timestamp of the last successful save → plays the "Saved" overlay
  useEffect(()=>{ if(!saveFx) return; const t=setTimeout(()=>setSaveFx(0),1900); return ()=>clearTimeout(t); },[saveFx]);
  const [pwOpen,setPwOpen]=useState(false),[pwOld,setPwOld]=useState(""),[pwNew,setPwNew]=useState(""),[pwNew2,setPwNew2]=useState(""),[pwMsg,setPwMsg]=useState(""),[pwBusy,setPwBusy]=useState(false);
  const pwInp={background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.18)",color:"#f4edd8",colorScheme:"dark",borderRadius:8,padding:"10px 12px",fontSize:13,outline:"none",width:"100%",boxSizing:"border-box"};
  const changePassword=async()=>{
    setPwMsg("");
    if(pwNew.length<6){ setPwMsg("New password must be at least 6 characters."); return; }
    if(pwNew!==pwNew2){ setPwMsg("New passwords do not match."); return; }
    setPwBusy(true);
    try{
      const { error:e1 }=await supabase.auth.signInWithPassword({ email:user.email, password:pwOld });
      if(e1){ setPwBusy(false); setPwMsg("Current password is incorrect."); return; }
      const { error:e2 }=await supabase.auth.updateUser({ password:pwNew });
      setPwBusy(false);
      if(e2){ setPwMsg(e2.message||"Could not update password."); return; }
      setPwOld("");setPwNew("");setPwNew2("");setPwMsg("✓ Password updated."); notifyEmail("password-changed");
    }catch(e){ setPwBusy(false); setPwMsg("Something went wrong. Please try again."); }
  };
  const [saveErr,setSaveErr]=useState("");
  const upd=(k,v)=>setP(prev=>({...prev,[k]:v}));
  const toggleOt=(v)=>setP(prev=>({...prev,openTo:prev.openTo.includes(v)?prev.openTo.filter(x=>x!==v):[...prev.openTo,v]}));
  const save = async () => {
    // Route through patchProfile so the write MERGES over the latest server data and
    // preserves cron-managed fields (inbox, seenInboxKeys, ...) instead of overwriting
    // them with this panel's login-time snapshot.
    if (user?.id) {
      const r = await onPatch({ ...p }, { name: p.name });
      if (!r || !r.ok) {
        const msg = (r && r.error && (r.error.message || r.error)) || "Save failed — please try again.";
        console.error("Profile save error:", msg);
        setSaveErr(typeof msg === "string" ? msg : "Save failed — please try again.");
        setTimeout(() => setSaveErr(""), 5000);
        return;
      }
    }
    setSaveErr("");
    setSaved(true);
    setSaveFx(Date.now());
  };
  // Any edit to the profile flips the button back to "Save Changes"; reopening resets it too (fresh mount).
  const didMountSave=useRef(false);
  useEffect(()=>{ if(!didMountSave.current){didMountSave.current=true;return;} setSaved(false); },[p]);
  // ── Premium subscription ──
  const [premium,setPremium]=useState(null);      // null = still loading
  const [billingBusy,setBillingBusy]=useState(false);
  const studentUntil=(user&&user.profile&&user.profile.studentTrialRedeemed&&user.profile.premiumUntil)?Number(user.profile.premiumUntil):0;
  const isStudent=studentUntil>Date.now();
  useEffect(()=>{
    if(!user?.id){ setPremium({isPremium:false}); return; }
    let alive=true;
    fetch(`/api/stripe/status?userId=${encodeURIComponent(user.id)}`)
      .then(r=>r.json()).then(d=>{ if(alive) setPremium(d); })
      .catch(()=>{ if(alive) setPremium({isPremium:false}); });
    return()=>{ alive=false; };
  },[user?.id]);
  const [showDelete,setShowDelete]=useState(false);
  const [delWord,setDelWord]=useState("");
  const [delBusy,setDelBusy]=useState(false);
  const [delErr,setDelErr]=useState("");
  const [delPending,setDelPending]=useState(null);
  useEffect(()=>{ if(!user||!user.id)return; let alive=true; supabase.from("profiles").select("deletion_requested_at").eq("id",user.id).single().then(({data})=>{ if(alive&&data&&data.deletion_requested_at) setDelPending(data.deletion_requested_at); }).catch(()=>{}); return()=>{alive=false;}; },[user&&user.id]);
  const requestDelete=async()=>{
    setDelBusy(true);setDelErr("");
    try{
      const {data}=await supabase.auth.getSession();
      const token=data&&data.session&&data.session.access_token;
      const r=await fetch("/api/account/delete",{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${token}`},body:JSON.stringify({confirm:delWord})});
      const d=await r.json().catch(()=>({}));
      if(!r.ok){setDelErr(d.error||"Couldn't schedule deletion.");setDelBusy(false);return;}
      alert("Your account is scheduled for deletion in 14 days. Log back in anytime before then to cancel it — you'll now be signed out.");
      onLogout();
    }catch(e){setDelErr("Something went wrong.");setDelBusy(false);}
  };
  const cancelDelete=async()=>{
    try{
      const {data}=await supabase.auth.getSession();
      const token=data&&data.session&&data.session.access_token;
      await fetch("/api/account/delete",{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${token}`},body:JSON.stringify({cancel:true})});
      setDelPending(null);
    }catch(e){}
  };
  const goPremium=async(plan)=>{
    setBillingBusy(true);
    try{
      const r=await fetch("/api/stripe/create-checkout-session",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({userId:user.id,email:user.email,plan})});
      const d=await r.json();
      if(d.url){ window.location.href=d.url; } else { alert(d.error||"Couldn't start checkout."); setBillingBusy(false); }
    }catch(e){ alert("Couldn't start checkout — please try again."); setBillingBusy(false); }
  };
  const managePlan=async()=>{
    setBillingBusy(true);
    try{
      const r=await fetch("/api/stripe/create-portal-session",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({userId:user.id})});
      const d=await r.json();
      if(d.url){ window.location.href=d.url; } else { alert(d.error||"Couldn't open billing portal."); setBillingBusy(false); }
    }catch(e){ alert("Couldn't open billing portal — please try again."); setBillingBusy(false); }
  };
  const initials=p.name.split(" ").map(w=>w[0]).join("").slice(0,2).toUpperCase()||"?";
  const G="linear-gradient(135deg,#c9a84c,#e8613a)";
  const inp={background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.18)",color:"#f4edd8",colorScheme:"dark",borderRadius:8,padding:"8px 12px",fontSize:12,fontFamily:"inherit",width:"100%",boxSizing:"border-box"};
  const lbl={fontSize:10,color:"rgba(201,168,76,.7)",textTransform:"uppercase",letterSpacing:.8,fontFamily:"'Cinzel',serif",marginBottom:4,display:"block"};
  const fld={display:"flex",flexDirection:"column",gap:4,marginBottom:12};
  const tabs=[["profile","Profile",<I.Person s={14} c="currentColor"/>],["resume","Resume",<I.Scroll s={14} c="currentColor"/>],["links","Links",<I.Link s={14} c="currentColor"/>],["template","Email Template",<I.Send s={14} c="currentColor"/>],["account","Account",<I.Lock s={14} c="currentColor"/>]];

  return <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,.7)",backdropFilter:"blur(8px)",zIndex:200,display:"flex",justifyContent:"flex-end",alignItems:"stretch",flexDirection:"row"}} onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
    <div style={{width:"100%",maxWidth:compact?"100%":460,height:"100vh",background:"rgba(10,7,14,.97)",borderLeft:"1px solid rgba(201,168,76,.18)",display:"flex",flexDirection:"column",overflow:"hidden",position:"relative"}}>
      {saveFx>0&&<SaveFxOverlay key={saveFx}/>}
      {/* Header */}
      <div style={{display:"flex",alignItems:"center",gap:12,padding:"18px 18px 14px",borderBottom:"1px solid rgba(201,168,76,.1)",flexShrink:0}}>
        <div style={{width:42,height:42,borderRadius:"50%",background:G,display:"flex",alignItems:"center",justifyContent:"center",fontSize:14,fontWeight:800,color:"#0a0608",fontFamily:"'Cinzel',serif",flexShrink:0}}>{initials}</div>
        <div style={{flex:1}}><div style={{fontFamily:"'Cinzel',serif",fontWeight:600,fontSize:14,color:"#f4edd8"}}>{p.name||"Your Name"}</div><div style={{fontSize:11,color:"rgba(244,237,216,.4)"}}>{user.email}</div></div>
        <button onClick={onClose} style={{background:"rgba(201,168,76,.07)",border:"1px solid rgba(201,168,76,.15)",color:"rgba(244,237,216,.5)",cursor:"pointer",width:30,height:30,borderRadius:8,display:"flex",alignItems:"center",justifyContent:"center"}}><I.X s={12} c="currentColor"/></button>
      </div>
      {/* Year Wrapped — re-open last year's recap once it's been seen */}
      {(()=>{ const y=wrappedYear(); if(y<2026)return null; let seen=false; try{seen=!!localStorage.getItem(`mq_wrapped_seen_${y}`);}catch(e){} seen=seen||!!(user.profile&&user.profile.wrappedSeen&&user.profile.wrappedSeen[y]); if(!seen)return null;
        return <button onClick={()=>{try{window.dispatchEvent(new CustomEvent("mq-wrapped",{detail:{year:y}}));}catch(e){}}} style={{display:"flex",alignItems:"center",gap:10,margin:"10px 14px 4px",padding:"11px 14px",borderRadius:12,border:"1px solid rgba(201,168,76,.4)",background:"radial-gradient(220px 90px at 0% 0%, rgba(139,32,32,.35), transparent), linear-gradient(135deg, rgba(201,168,76,.14), rgba(232,97,58,.10))",color:"#f4edd8",cursor:"pointer",textAlign:"left",flexShrink:0}}>
          <span style={{fontSize:18}}>✦</span>
          <span style={{flex:1}}><span style={{display:"block",fontFamily:"'Cinzel',serif",fontWeight:800,fontSize:13,color:"#f0d080"}}>Your {y} Wrapped</span><span style={{fontSize:11,color:"rgba(244,237,216,.55)"}}>Your year on Main Quest — applications, interviews, offers</span></span>
          <span style={{fontSize:11.5,color:"#f0d080",fontFamily:"'Cinzel',serif",fontWeight:700}}>Review →</span>
        </button>; })()}
      {/* Tab nav */}
      <div style={{display:"flex",padding:"6px 10px",gap:2,borderBottom:"1px solid rgba(201,168,76,.07)",flexShrink:0,overflowX:"auto",WebkitOverflowScrolling:"touch"}}>
        {tabs.map(([id,label,icon])=><button key={id} onClick={()=>setTab(id)} style={{flex:1,minWidth:mobile?56:0,background:tab===id?"rgba(201,168,76,.1)":"none",border:"none",cursor:"pointer",color:tab===id?"#c9a84c":"rgba(244,237,216,.4)",fontSize:9,padding:"7px 3px",borderRadius:8,display:"flex",flexDirection:"column",alignItems:"center",gap:3,fontFamily:"'Cinzel',serif",letterSpacing:.3,transition:"all .15s"}}>{icon}{label}</button>)}
      </div>
      {/* Body */}
      <div style={{flex:1,overflowY:"auto",padding:"16px 18px",minHeight:0}}>
        {tab==="profile"&&<div>
          <div style={{width:56,height:56,borderRadius:"50%",background:G,display:"flex",alignItems:"center",justifyContent:"center",fontSize:20,fontWeight:800,color:"#0a0608",fontFamily:"'Cinzel',serif",margin:"0 auto 16px"}}>{initials}</div>
          <div style={{display:"grid",gridTemplateColumns:mobile?"1fr":"1fr 1fr",gap:12,marginBottom:12}}><div style={fld}><label style={lbl}>Display Name</label><input style={inp} value={p.name} onChange={e=>upd("name",e.target.value)} placeholder="Your name"/></div><div style={fld}><label style={lbl}>City / State / Region</label><input style={inp} value={p.location} onChange={e=>upd("location",e.target.value)} placeholder="e.g. Austin, TX"/></div></div>
          <div style={{display:"grid",gridTemplateColumns:mobile?"1fr":"1fr 1fr",gap:12,marginBottom:12}}><div style={fld}><label style={lbl}>Country</label><select style={{...inp,cursor:"pointer"}} value={p.country||""} onChange={e=>upd("country",e.target.value)}><option value="" style={{background:"#140d14"}}>Select country…</option>{COUNTRY_OPTIONS.map(c=><option key={c} value={c} style={{background:"#140d14"}}>{c}</option>)}</select></div></div>
          <div style={fld}><label style={lbl}>Target Role</label><RoleBubbleInput value={p.role} onChange={v=>upd("role",v)} placeholder="e.g. Game Designer — press Enter to add"/></div>
          <div style={fld}><label style={lbl}>Experience Level</label><select style={inp} value={p.experience||""} onChange={e=>upd("experience",e.target.value)}><option value="">Select</option><option value="Entry Level">Entry Level (0-2 yrs)</option><option value="Mid Level">Mid Level (2-5 yrs)</option><option value="Senior">Senior (5-8 yrs)</option><option value="Lead">Lead (8-12 yrs)</option><option value="Principal">Principal (12+ yrs)</option><option value="Director">Director (15+ yrs)</option></select></div>
          <div style={fld}><label style={lbl}>Bio</label><textarea style={{...inp,minHeight:70,resize:"vertical"}} value={p.bio} onChange={e=>upd("bio",e.target.value)} placeholder="Short professional summary..."/></div>
          <div style={fld}><label style={lbl}>Open To</label><div style={{display:"flex",flexWrap:"wrap",gap:6}}>{["Full-time","Contract","Remote","Hybrid","On-site","Relocation"].map(opt=><button key={opt} onClick={()=>toggleOt(opt)} style={{background:p.openTo.includes(opt)?"rgba(201,168,76,.18)":"rgba(244,237,216,.05)",border:`1px solid ${p.openTo.includes(opt)?"rgba(201,168,76,.4)":"rgba(244,237,216,.1)"}`,color:p.openTo.includes(opt)?"#f0d080":"rgba(244,237,216,.5)",cursor:"pointer",borderRadius:20,fontSize:11,padding:"4px 14px",fontFamily:"inherit"}}>{opt}</button>)}</div></div>
        </div>}
        {tab==="resume"&&<ResumeSection profile={p} updateField={upd}/>}
        {tab==="links"&&<div>
          <p style={{fontSize:12,color:"rgba(244,237,216,.5)",fontStyle:"italic",marginBottom:14}}>Add your professional links. Each is checked to make sure it matches the right site before it's saved.</p>
          {[["linkedin","LinkedIn",<I.Globe s={12} c="currentColor"/>,"https://linkedin.com/in/yourname"],["portfolio","Portfolio",<I.Globe s={12} c="currentColor"/>,"https://yourportfolio.com"],["github","GitHub",<I.Link s={12} c="currentColor"/>,"https://github.com/yourhandle"],["artstation","ArtStation",<I.Globe s={12} c="currentColor"/>,"https://artstation.com/yourname"],["behance","Behance",<I.Globe s={12} c="currentColor"/>,"https://behance.net/yourname"]].map(([k,label,icon,ph])=>
            <LinkField key={k} fieldKey={k} label={label} icon={icon} placeholder={ph} value={p[k]||""} onChange={v=>upd(k,v)}/>)}
          {/* Custom websites — add as many as you like for sites not listed above. */}
          {(p.customLinks||[]).map(cl=><CustomLinkField key={cl.id} link={cl} onSave={v=>upd("customLinks",(p.customLinks||[]).map(c=>c.id===cl.id?{...c,...v}:c))} onRemove={()=>upd("customLinks",(p.customLinks||[]).filter(c=>c.id!==cl.id))}/>)}
          <button onClick={()=>upd("customLinks",[...(p.customLinks||[]),{id:Date.now().toString(36)+Math.random().toString(36).slice(2,6),label:"",url:""}])} style={{display:"flex",alignItems:"center",justifyContent:"center",gap:7,width:"100%",background:"rgba(201,168,76,.06)",border:"1px dashed rgba(201,168,76,.35)",color:"#f0d080",cursor:"pointer",borderRadius:10,padding:"11px",fontSize:12,fontWeight:700,fontFamily:"'Cinzel',serif",letterSpacing:.5,marginTop:2}}><span style={{fontSize:17,lineHeight:1}}>+</span> Add another website</button>
        </div>}
        {tab==="template"&&(premium&&!(premium.isAdmin||planRank(premium.plan)>=1)?<div style={{position:"relative",minHeight:320}}>
          <div className="mq-locked-preview" style={{opacity:.28,pointerEvents:"none",filter:"grayscale(.3)"}}><EmailTemplateTab profile={p} upd={upd}/></div>
          <div className="mq-lock-card" style={{position:"absolute",inset:0,display:"flex",alignItems:"flex-start",justifyContent:"center",paddingTop:70}}>
            <div style={{display:"flex",flexDirection:"column",alignItems:"center",gap:7,background:"rgba(16,10,22,.95)",border:"1px solid rgba(201,168,76,.35)",borderRadius:12,padding:"20px 24px",maxWidth:290,textAlign:"center",boxShadow:"0 16px 50px rgba(0,0,0,.6)"}}>
              <I.Lock s={24} c="#c9a84c"/>
              <div style={{fontFamily:"'Cinzel',serif",fontSize:14,fontWeight:700,color:"#f0d080"}}>Plus Feature</div>
              <div style={{fontSize:11.5,color:"rgba(244,237,216,.55)",lineHeight:1.5}}>Save a reusable email template that auto-fills the right details for every job you apply to.</div>
              <UpgradeLink label="Upgrade now" mt={4}/>
              <TourButton id="email-template"/>
            </div>
          </div>
        </div>:<EmailTemplateTab profile={p} upd={upd} canAI={!!(premium&&(premium.isPremium||premium.isAdmin))}/>)}
        {tab==="account"&&<div>
          <VerifyEmailRow user={user}/>
          {/* Membership / Premium */}
          <div style={{fontSize:10,color:"rgba(201,168,76,.6)",textTransform:"uppercase",letterSpacing:.8,fontFamily:"'Cinzel',serif",marginBottom:8}}>Membership</div>
          {premium===null?
            <div style={{fontSize:12,color:"rgba(244,237,216,.4)",padding:14,background:"rgba(201,168,76,.03)",border:"1px solid rgba(201,168,76,.08)",borderRadius:10,marginBottom:18}}>Checking your subscription…</div>
          : premium.isPremium?
            <div style={{padding:16,background:"linear-gradient(135deg,rgba(201,168,76,.14),rgba(232,97,58,.08))",border:"1px solid rgba(201,168,76,.4)",borderRadius:12,marginBottom:18}}>
              <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:6}}>
                <span style={{fontFamily:"'Cinzel',serif",fontWeight:800,fontSize:15,background:G,WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent",letterSpacing:.5}}>{premium.status==="lifetime"?"Lifetime":"Premium"}</span>
                <span style={{background:premium.status==="past_due"?"rgba(232,97,58,.16)":"rgba(126,207,179,.14)",border:`1px solid ${premium.status==="past_due"?"rgba(232,97,58,.4)":"rgba(126,207,179,.35)"}`,color:premium.status==="past_due"?"#e8613a":"#7ecfb3",borderRadius:20,fontSize:9,padding:"2px 9px",fontFamily:"'Cinzel',serif",fontWeight:700,letterSpacing:.5}}>{(premium.status||"active").toUpperCase().replace("_"," ")}</span>
                {premium.isAdmin&&<span style={{background:"rgba(255,140,26,.18)",border:"1px solid rgba(255,140,26,.7)",color:"#ff8c1a",borderRadius:20,fontSize:9,padding:"2px 9px",fontFamily:"'Cinzel',serif",fontWeight:800,letterSpacing:.7,boxShadow:"0 0 10px rgba(255,140,26,.35)"}}>★ ADMIN</span>}{isStudent&&<span style={{background:"rgba(126,207,179,.16)",border:"1px solid rgba(126,207,179,.55)",color:"#7ecfb3",borderRadius:20,fontSize:9,padding:"2px 9px",fontFamily:"'Cinzel',serif",fontWeight:800,letterSpacing:.7}}>🎓 STUDENT</span>}
              </div>
              <div style={{fontSize:11.5,color:"rgba(244,237,216,.55)",marginBottom:(premium.status==="lifetime"||isStudent)?0:12,lineHeight:1.5}}>{isStudent?`Student Premium — your trial ends ${new Date(studentUntil).toLocaleDateString("en-US",{month:"long",day:"numeric",year:"numeric"})}. After that you’ll move to Basic, no charge.`:<>Thanks for supporting Main Quest.{premium.status==="lifetime"?" You have lifetime access — no renewals, ever.":premium.periodEnd?` Renews ${new Date(premium.periodEnd).toLocaleDateString()}.`:""}</>}</div>
              {premium.status!=="lifetime"&&!isStudent&&<button onClick={managePlan} disabled={billingBusy} style={{width:"100%",background:"rgba(201,168,76,.12)",border:"1px solid rgba(201,168,76,.35)",color:"#f0d080",cursor:billingBusy?"default":"pointer",fontSize:12,fontWeight:700,padding:11,borderRadius:10,fontFamily:"'Cinzel',serif",letterSpacing:.5,opacity:billingBusy?.6:1}}>{billingBusy?"Opening…":"Manage or Cancel Subscription"}</button>}
            </div>
          :
            <div style={{padding:16,background:"linear-gradient(135deg,rgba(201,168,76,.1),rgba(232,97,58,.06))",border:"1px solid rgba(201,168,76,.3)",borderRadius:12,marginBottom:18}}>
              {premium&&premium.plan==="plus"&&<div style={{display:"inline-flex",alignItems:"center",gap:5,marginBottom:8,background:"rgba(126,207,179,.14)",border:"1px solid rgba(126,207,179,.45)",color:"#7ecfb3",borderRadius:20,fontSize:10,fontWeight:800,padding:"2px 10px",fontFamily:"'Cinzel',serif",letterSpacing:.6,textTransform:"uppercase"}}>✦ Plus Member</div>}
              <div style={{fontFamily:"'Cinzel',serif",fontWeight:800,fontSize:15,background:G,WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent",letterSpacing:.5,marginBottom:4}}>Upgrade to Premium</div>
              <div style={{fontSize:11.5,color:"rgba(244,237,216,.55)",marginBottom:12,lineHeight:1.5}}>You’re on the <strong style={{color:"#f0d080",textTransform:"capitalize"}}>{(premium&&premium.plan)||"basic"}</strong> plan. Upgrade to unlock more features.</div>
              <button onClick={()=>{onClose&&onClose();onUpgrade&&onUpgrade();}} style={{width:"100%",background:"linear-gradient(135deg,#c9a84c,#e8613a)",border:"none",color:"#0a0608",borderRadius:10,padding:"12px",fontSize:12.5,fontWeight:800,cursor:"pointer",fontFamily:"'Cinzel',serif",letterSpacing:.3}}>View Plans &amp; Upgrade</button>
              <div style={{fontSize:10.5,color:"rgba(244,237,216,.38)",marginTop:10,textAlign:"center"}}>{billingBusy?"Starting checkout…":"Have a launch code? Enter it at checkout."}</div>
            </div>
          }
          {premium&&premium.isAdmin&&<div style={{marginBottom:18,padding:14,background:"rgba(255,140,26,.08)",border:"1px solid rgba(255,140,26,.4)",borderRadius:12}}>
            <div style={{fontFamily:"'Cinzel',serif",fontWeight:800,fontSize:13,color:"#ff8c1a",marginBottom:10,letterSpacing:.5}}>★ Admin Tools</div>
            <a href="/admin" style={{display:"block",textAlign:"center",background:"rgba(255,140,26,.16)",border:"1px solid rgba(255,140,26,.5)",color:"#ffb066",textDecoration:"none",fontSize:12,fontWeight:700,padding:10,borderRadius:9,fontFamily:"'Cinzel',serif",letterSpacing:.5,marginBottom:8}}>Admin Dashboard</a>
            <a href="/admin/companies" style={{display:"block",textAlign:"center",background:"rgba(255,140,26,.16)",border:"1px solid rgba(255,140,26,.5)",color:"#ffb066",textDecoration:"none",fontSize:12,fontWeight:700,padding:10,borderRadius:9,fontFamily:"'Cinzel',serif",letterSpacing:.5,marginBottom:8}}>Company Editor</a>
            <a href="/verify" style={{display:"block",textAlign:"center",background:"rgba(255,140,26,.16)",border:"1px solid rgba(255,140,26,.5)",color:"#ffb066",textDecoration:"none",fontSize:12,fontWeight:700,padding:10,borderRadius:9,fontFamily:"'Cinzel',serif",letterSpacing:.5}}>ATS Verification Tool</a>
          </div>}
          <div style={{fontSize:10,color:"rgba(201,168,76,.6)",textTransform:"uppercase",letterSpacing:.8,fontFamily:"'Cinzel',serif",margin:"18px 0 8px"}}>Account Details</div>
          {[["Email",user.email],["Applications Tracked",Object.keys(user.applied||{}).length]].map(([l,v])=>
            <div key={l} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"12px 0",borderBottom:"1px solid rgba(201,168,76,.07)"}}><span style={{fontSize:12,color:"rgba(244,237,216,.5)",fontFamily:"'Cinzel',serif"}}>{l}</span><span style={{fontSize:13,color:"#f4edd8",fontWeight:500,display:"flex",alignItems:"center",gap:6}}>{v}{l==="Email"&&user.profile&&user.profile.email_verified&&<span style={{display:"inline-flex",alignItems:"center",gap:3,background:"rgba(126,207,179,.15)",border:"1px solid rgba(126,207,179,.4)",color:"#7ecfb3",borderRadius:20,fontSize:8,padding:"1px 6px",fontWeight:700,fontFamily:"'Cinzel',serif",whiteSpace:"nowrap"}}>✓ Verified</span>}</span></div>)}
          <div style={{marginTop:20,padding:14,background:"rgba(192,50,26,.05)",border:"1px solid rgba(192,50,26,.2)",borderRadius:10}}>
            <div style={{fontSize:11,color:"#e07060",fontFamily:"'Cinzel',serif",fontWeight:600,marginBottom:10,letterSpacing:.5}}>⚠ Danger Zone</div>
            <div style={{display:"flex",flexWrap:"wrap",gap:8}}>
              <button onClick={async ()=>{if(window.confirm("Clear all tracked applications?")){if(user?.id){await supabase.from("applications").delete().eq("user_id",user.id);}onUpdate({...user,applied:{}});}}} style={{background:"rgba(192,50,26,.1)",border:"1px solid rgba(192,50,26,.3)",color:"#e07060",cursor:"pointer",fontSize:12,padding:"7px 16px",borderRadius:8,fontFamily:"inherit"}}>Clear All Applications</button>
              {!delPending&&<button onClick={()=>{setShowDelete(true);setDelWord("");setDelErr("");}} style={{background:"rgba(192,50,26,.16)",border:"1px solid rgba(192,50,26,.45)",color:"#e8613a",cursor:"pointer",fontSize:12,padding:"7px 16px",borderRadius:8,fontFamily:"inherit",fontWeight:600}}>Delete Account</button>}
            </div>
            {delPending&&<div style={{marginTop:11,padding:"11px 13px",background:"rgba(192,50,26,.12)",border:"1px solid rgba(192,50,26,.4)",borderRadius:8}}>
              <div style={{fontSize:11,color:"#e8613a",fontWeight:600,marginBottom:8,lineHeight:1.5}}>⚠ Your account is scheduled for permanent deletion on {new Date(new Date(delPending).getTime()+14*864e5).toLocaleDateString()}. Cancel below to keep it.</div>
              <button onClick={cancelDelete} style={{background:"rgba(126,207,179,.12)",border:"1px solid rgba(126,207,179,.4)",color:"#7ecfb3",cursor:"pointer",fontSize:11.5,padding:"6px 14px",borderRadius:8,fontFamily:"'Cinzel',serif",fontWeight:600}}>Cancel deletion</button>
            </div>}
          </div>
          {showDelete&&<div onClick={()=>!delBusy&&setShowDelete(false)} style={{position:"fixed",inset:0,zIndex:400,background:"rgba(4,3,5,.85)",backdropFilter:"blur(6px)",display:"flex",alignItems:"center",justifyContent:"center",padding:16}}>
            <div onClick={e=>e.stopPropagation()} style={{maxWidth:380,width:"100%",background:"rgba(18,10,12,.99)",border:"1px solid rgba(192,50,26,.4)",borderRadius:16,padding:"24px 22px",boxShadow:"0 30px 90px rgba(0,0,0,.75)"}}>
              <div style={{display:"flex",justifyContent:"center",marginBottom:10}}><I.Lock s={26} c="#e8613a"/></div>
              <div style={{fontFamily:"'Cinzel',serif",fontSize:16,fontWeight:700,color:"#e8613a",textAlign:"center",marginBottom:10}}>Delete your account?</div>
              <div style={{fontSize:12,color:"rgba(244,237,216,.65)",lineHeight:1.6,marginBottom:14}}>This schedules your account for permanent deletion. You'll have <b style={{color:"#f0d080"}}>14 days</b> to recover it by logging back in and cancelling. After that, your profile, applications, and saved jobs are erased for good.</div>
              <div style={{fontSize:11,color:"rgba(244,237,216,.5)",marginBottom:6}}>Type <b style={{color:"#e8613a",letterSpacing:1}}>GODSPEED</b> (all caps) to confirm:</div>
              <input value={delWord} onChange={e=>setDelWord(e.target.value)} placeholder="GODSPEED" autoFocus style={{width:"100%",boxSizing:"border-box",background:"rgba(192,50,26,.06)",border:`1px solid ${delWord==="GODSPEED"?"rgba(126,207,179,.5)":"rgba(192,50,26,.3)"}`,color:"#f4edd8",borderRadius:8,padding:"9px 12px",fontSize:14,fontFamily:"'Cinzel',serif",letterSpacing:2,textAlign:"center",outline:"none"}}/>
              {delErr&&<div style={{color:"#e0705a",fontSize:11,marginTop:8}}>{delErr}</div>}
              <button onClick={requestDelete} disabled={delWord!=="GODSPEED"||delBusy} style={{width:"100%",marginTop:14,background:delWord==="GODSPEED"?"linear-gradient(135deg,#c0321a,#8b2020)":"rgba(192,50,26,.15)",border:"none",color:delWord==="GODSPEED"?"#fff":"rgba(244,237,216,.4)",borderRadius:9,padding:"10px",fontSize:12.5,fontWeight:800,fontFamily:"'Cinzel',serif",cursor:(delWord==="GODSPEED"&&!delBusy)?"pointer":"default",letterSpacing:.5}}>{delBusy?"Scheduling…":"Delete My Account"}</button>
              <button onClick={()=>setShowDelete(false)} disabled={delBusy} style={{width:"100%",marginTop:8,background:"none",border:"none",color:"rgba(244,237,216,.45)",fontSize:11.5,cursor:"pointer",fontFamily:"inherit"}}>Never mind, keep my account</button>
            </div>
          </div>}
          {/* Notifications */}
          <div style={{marginTop:14,borderTop:"1px solid rgba(201,168,76,.1)",paddingTop:14}}>
            <StudentTrialSection user={user} premium={premium}/>
            <div style={{fontSize:10,color:"rgba(201,168,76,.6)",textTransform:"uppercase",letterSpacing:.8,fontFamily:"'Cinzel',serif",marginBottom:8}}>Notifications</div>
            {[
              {k:"notifications",label:"In-app notifications",desc:"New matching postings appear in your inbox",boolOn:true},
              {k:"emailJobAlerts",label:"Job match emails",desc:"Email me when new postings match my alerts",boolOn:true},
              {k:"newDeviceAlerts",label:"New sign-in alerts",desc:"Email me when my account is used on a new device",boolOn:true},
              {k:"weeklyDigest",label:"Weekly email digest",desc:"A weekly summary of new roles for me",boolOn:false},
            ].map(row=>{
              const raw=user&&user.profile?user.profile[row.k]:undefined;
              const cur=row.boolOn?(raw!==false):(!!raw);
              return <div key={row.k} style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,padding:"8px 0"}}>
                <div><div style={{fontSize:12.5,fontWeight:500,color:"#f4edd8"}}>{row.label}</div><div style={{fontSize:10.5,color:"rgba(244,237,216,.4)",marginTop:2,lineHeight:1.35}}>{row.desc}</div></div>
                <button onClick={()=>onPatch&&onPatch({[row.k]:!cur})} style={{width:42,height:24,background:cur?"#c9a84c":"rgba(244,237,216,.08)",border:"none",borderRadius:12,cursor:"pointer",position:"relative",flexShrink:0}}><div style={{position:"absolute",width:18,height:18,background:"#f4edd8",borderRadius:"50%",top:3,left:3,transition:"transform .2s",transform:cur?"translateX(18px)":"none"}}/></button>
              </div>;
            })}
          </div>

          <AnalyticsToggle/>

          {/* Security */}
          <div style={{marginTop:14,borderTop:"1px solid rgba(201,168,76,.1)",paddingTop:14}}>
            <div style={{fontSize:10,color:"rgba(201,168,76,.6)",textTransform:"uppercase",letterSpacing:.8,fontFamily:"'Cinzel',serif",marginBottom:8}}>Security</div>
            <MfaSection/>
            <button onClick={()=>{setPwOpen(true);setPwMsg("");setPwOld("");setPwNew("");setPwNew2("");}} style={{marginTop:12,background:"none",border:"none",color:"rgba(201,168,76,.65)",cursor:"pointer",fontSize:12,fontFamily:"'Cinzel',serif",textDecoration:"underline",padding:0}}>Change password</button>
          </div>

          {/* Change-password modal */}
          {pwOpen&&<div onClick={()=>setPwOpen(false)} style={{position:"fixed",inset:0,zIndex:3000,background:"rgba(4,3,5,.82)",backdropFilter:"blur(6px)",display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
            <div onClick={e=>e.stopPropagation()} style={{maxWidth:360,width:"100%",background:"linear-gradient(160deg,#1a120c,#0a0608)",border:"1px solid rgba(201,168,76,.3)",borderRadius:16,padding:"24px 22px",boxShadow:"0 30px 80px rgba(0,0,0,.7)"}}>
              <div style={{fontFamily:"'Cinzel',serif",fontSize:16,fontWeight:800,color:"#f0d080",marginBottom:14}}>Change Password</div>
              <div style={{display:"flex",flexDirection:"column",gap:8}}>
                <input type="password" value={pwOld} onChange={e=>setPwOld(e.target.value)} placeholder="Current password" style={pwInp}/>
                <input type="password" value={pwNew} onChange={e=>setPwNew(e.target.value)} placeholder="New password" style={pwInp}/>
                <input type="password" value={pwNew2} onChange={e=>setPwNew2(e.target.value)} onKeyDown={e=>e.key==="Enter"&&changePassword()} placeholder="Confirm new password" style={pwInp}/>
                {pwMsg&&<div style={{fontSize:11.5,color:pwMsg.indexOf("\u2713")===0?"#7ecfb3":"#e07060",lineHeight:1.4}}>{pwMsg}</div>}
                <div style={{display:"flex",gap:8,marginTop:4}}>
                  <button onClick={()=>setPwOpen(false)} style={{flex:"0 0 auto",background:"rgba(201,168,76,.08)",border:"1px solid rgba(201,168,76,.25)",color:"rgba(244,237,216,.7)",borderRadius:9,padding:"10px 16px",fontSize:12,fontWeight:700,cursor:"pointer",fontFamily:"'Cinzel',serif"}}>Close</button>
                  <button onClick={changePassword} disabled={pwBusy} style={{flex:1,background:"linear-gradient(135deg,#c9a84c,#e8613a)",border:"none",color:"#0a0608",borderRadius:9,padding:"10px",fontSize:12,fontWeight:800,cursor:"pointer",fontFamily:"'Cinzel',serif",opacity:pwBusy?.7:1}}>{pwBusy?"Updating\u2026":"Update Password"}</button>
                </div>
              </div>
            </div>
          </div>}
          <button onClick={onLogout} style={{width:"100%",marginTop:10,background:"rgba(244,237,216,.04)",border:"1px solid rgba(201,168,76,.14)",color:"rgba(244,237,216,.5)",cursor:"pointer",fontSize:12,padding:10,borderRadius:10,fontFamily:"'Cinzel',serif",fontWeight:600,letterSpacing:.5}}>Sign Out of Main Quest</button>
        </div>}
      </div>
      {/* Footer */}
      <div style={{padding:"12px 18px",borderTop:"1px solid rgba(201,168,76,.1)",flexShrink:0}}>
        {saveErr&&<div style={{fontSize:11,color:"#e88060",background:"rgba(232,97,58,.1)",border:"1px solid rgba(232,97,58,.3)",borderRadius:8,padding:"7px 10px",marginBottom:8,textAlign:"center"}}>Couldn't save: {saveErr}</div>}
        <button onClick={save} style={{width:"100%",background:saveErr?"rgba(232,97,58,.85)":G,border:"none",color:"#0a0608",cursor:"pointer",fontSize:12,fontWeight:800,padding:12,borderRadius:10,fontFamily:"'Cinzel',serif",letterSpacing:1,textTransform:"uppercase",transition:"all .2s",marginBottom:mobile?"calc(env(safe-area-inset-bottom, 0px) + 76px)":0}}>{saved?"✓ Saved!":saveErr?"Retry Save":"Save Changes"}</button>
      </div>
    </div>
  </div>;
}

// ── NO OPENINGS CARD ──────────────────────────────────────────────────────────
// Turn a company's `registerInterestLink` into an href. The field is dual-purpose:
//   - an email     ("careers@studio.com")  → prefilled mailto:
//   - a mailto:    ("mailto:x@studio.com") → used as-is
//   - a URL        ("https://studio.com/register" or "studio.com/register")
// Returns null when the field is empty, so no button is rendered.
function riLinkToHref(link, companyName){
  const v=(link==null?"":String(link)).trim();
  if(!v) return null;
  if(/^mailto:/i.test(v)) return v;
  // An email address: no scheme, no slashes, exactly one @ with a dotted domain.
  if(/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(v))
    return `mailto:${v}?subject=${encodeURIComponent(`Registering interest in opportunities at ${companyName}`)}`;
  if(/^https?:\/\//i.test(v)) return v;
  return `https://${v.replace(/^\/+/,"")}`; // bare domain like "studio.com/register"
}

function NoOpenCard({company,companyName,user,onApplied}) {
  const synthetic={id:`noop-${companyName}`,title:"General Application",company:companyName,url:company.url,applyUrl:company.url,email:company.email||"",summary:`Open application to ${companyName}.`,responsibilities:[],requirements:[],experience:"",type:"Full-time",salary:"",isRemote:false,isVolunteer:!!company.volunteer};
  const btn=(lbl,icon,onClick,style={})=><button onClick={onClick} style={{background:"rgba(201,168,76,.1)",border:"1px solid rgba(201,168,76,.25)",color:"#f0d080",cursor:"pointer",borderRadius:7,padding:"5px 11px",fontSize:10,fontFamily:"'Cinzel',serif",fontWeight:700,display:"inline-flex",alignItems:"center",gap:5,transition:"all .15s",...style}}>{icon}{lbl}</button>;
  // Register Interest destination. This uses ONLY the company's dedicated
  // registerInterestLink — never the contact page or careers page, because studios
  // often have a separate "register your interest" form or inbox. The field accepts
  // either a URL ("https://…") or a bare email ("jobs@studio.com"); we detect which.
  const riHref=riLinkToHref(company.registerInterestLink,companyName);
  const riIsMail=!!riHref&&riHref.startsWith("mailto:");
  return <>
    <div style={{background:"rgba(201,168,76,.03)",border:"1px dashed rgba(201,168,76,.15)",borderRadius:10,padding:"12px 14px",display:"flex",flexDirection:"column",gap:10}}>
     <div style={{display:"flex",alignItems:"flex-start",gap:12}}>
      <I.Scroll s={18} c="rgba(201,168,76,.45)"/>
      <div style={{flex:1}}><p style={{fontSize:12,fontWeight:600,color:"rgba(244,237,216,.6)",margin:"0 0 2px",display:"flex",alignItems:"center",gap:7,flexWrap:"wrap"}}>{company.volunteer&&<span style={{background:"rgba(126,207,179,.12)",border:"1px solid rgba(126,207,179,.3)",color:"#7ecfb3",borderRadius:20,fontSize:9,padding:"1px 8px",fontFamily:"'Cinzel',serif",fontWeight:700}}>Volunteer</span>}<span>{company.volunteer?"Volunteer opportunities — reach out to get involved.":company.registerInterest?(company.registerInterest==="email"?"No open roles right now — they invite you to email your resume.":"No open roles right now — they invite you to submit an open application."):"No current listings — they may still be hiring."}</span></p><p style={{fontSize:11,color:"rgba(244,237,216,.4)",margin:0}}>{company.registerInterest&&riHref?(riIsMail?"Use Open Application to email them directly.":"Use Open Application to open their registration page."):company.registerInterest?"No registration link on file yet — try their careers page.":"Visit their careers page or send a general application email."}</p></div>
      <div style={{display:"flex",flexDirection:"column",gap:5,flexShrink:0}}>
        {company.url&&<a href={company.url} target="_blank" rel="noreferrer" style={{textDecoration:"none"}}>{btn("Careers",<I.Arrow s={10} c="#f0d080"/>,(()=>{}))}</a>}
        {company.contact&&<a href={company.contact} target="_blank" rel="noreferrer" style={{textDecoration:"none"}}>{btn("Contact Page",<I.Link s={10} c="#8fd0e8"/>,(()=>{}),{background:"rgba(96,160,232,.1)",border:"1px solid rgba(96,160,232,.3)",color:"#8fd0e8"})}</a>}
        {company.email&&<a href={`mailto:${company.email}?subject=${encodeURIComponent(`Inquiry about opportunities at ${companyName}`)}`} style={{textDecoration:"none"}}>{btn("Email",<I.Send s={10} c="#7ecfb3"/>,(()=>{}),{background:"rgba(126,207,179,.1)",border:"1px solid rgba(126,207,179,.3)",color:"#7ecfb3"})}</a>}
      </div>
     </div>
     {company.registerInterest&&riHref&&<div style={{display:"flex",justifyContent:"flex-start"}}>
       <a href={riHref} {...(riIsMail?{}:{target:"_blank",rel:"noreferrer"})} title={riIsMail?`Email ${riHref.replace(/^mailto:/,"").split("?")[0]}`:`Open ${riHref}`} style={{textDecoration:"none"}}>
         {btn("Open Application",riIsMail?<I.Send s={10} c="#f0d080"/>:<I.Arrow s={10} c="#f0d080"/>,(()=>{}),{background:"rgba(201,168,76,.14)",border:"1px solid rgba(201,168,76,.45)"})}
       </a>
     </div>}
    </div>
  </>;
}

// ── ATS SCORER ───────────────────────────────────────────────────────────────
// Module-level caches so scores aren't recomputed on every render/filter/sort.
const _MATCH_STOP=new Set(["and","the","for","with","this","that","are","you","will","have","from","our","your","able","more","some","they","into","its","can","use","all","any","work","team","years","year","role","who","what","when","their","has","was","were","been","being","but","not","other","such","than","then","them","these","those","also","may","must","should","would","could","about","across","within","using","including","etc","strong","plus","preferred","required","experience","skills","ability","knowledge","understanding","to","in","of","a","an","or","on","at","by","as","be","is","it","do","we","he","she","per","via","out","up","off","over","under","new","one","two","get","got","make","made","help","like","well","good","great","join","build","building","create","creating","develop","developing"]);
const _matchTokenize=t=>(t.match(/[a-z][a-z0-9+#.]{2,}/g)||[]).filter(w=>!_MATCH_STOP.has(w));
let _profileCache={key:null,profileSet:null,skillSet:null,corpus:null,yexp:""};
const _scoreCache=new Map(); // jobId+profileKey -> result

// A short signature of the profile so we know when to invalidate caches.
function _profileKey(p){
  if(!p)return "";
  return `${(p.skills||"").length}|${(p.education||"").length}|${(p.role||"").length}|${(p.workHistory||"").length}|${(p.achievements||"").length}|${(p.bio||"").length}|${p.yearsExp||""}|${(p.resumeText||"").length}|${p.experience||""}|${(p.location||"").length}|${p.country||""}|${(p.openTo||[]).join(",")}|${JSON.stringify(p.workBlocks||[]).length}`;
}

// A curated vocabulary of real skills / tools / tech so "missing keywords" reflects
// genuine skill gaps, not generic words like "degree", "level", "editor", "games".
const _SKILL_KW=new Set([
  // engines
  "unreal","unity","godot","cryengine","frostbite","lumberyard","gamemaker","cocos","phaser","construct","source",
  // languages
  "c++","c#","python","java","javascript","typescript","lua","rust","kotlin","swift","hlsl","glsl","sql","php","ruby","scala","assembly","cuda","bash","powershell",
  // graphics / rendering
  "shader","shaders","rendering","opengl","vulkan","directx","metal","raytracing","lighting","materials","postprocessing","vfx","particles","rasterization","pbr",
  // gameplay / systems
  "gameplay","multiplayer","networking","netcode","replication","physics","collision","pathfinding","navmesh","simulation","procedural","blueprint","blueprints","kinematics","ragdoll",
  // ai / data
  "ai","tensorflow","pytorch","reinforcement","behavior","goap",
  // animation / art tools
  "animation","rigging","skinning","blendshapes","maya","blender","houdini","zbrush","substance","photoshop","aseprite","spine","modeling","texturing","sculpting","retopology","uv",
  // audio
  "wwise","fmod","audio","mixing",
  // tools / pipeline / devops
  "perforce","git","svn","jira","jenkins","teamcity","docker","kubernetes","terraform","pipeline","automation","devops","gitlab","bitbucket",
  // backend / data
  "backend","frontend","fullstack","api","rest","graphql","microservices","aws","azure","gcp","redis","postgres","postgresql","mysql","mongodb","websockets","grpc","kafka","dynamodb","serverless","nginx",
  // web / frameworks
  "react","node","nodejs","angular","vue","django","flask","spring","dotnet","unity3d",
  // disciplines / process
  "agile","scrum","kanban","playtesting","profiling","optimization","optimisation","localization","monetization","monetisation","analytics","telemetry","usability","prototyping","wireframing","liveops",
  // platforms
  "playstation","xbox","nintendo","switch","ios","android","steam","webgl","html5","wasm",
  // concepts / math
  "algorithms","multithreading","concurrency","quaternions","trigonometry","shaders",
  // design
  "combat","progression","balancing","economy","narrative","systems",
]);

// Multi-word game-dev skills, matched as phrases so we surface real skills
// ("procedural generation") instead of stray single words ("procedural").
const _SKILL_PHRASES=[
  "procedural generation","procedural animation","procedural content","procedural systems",
  "behavior tree","behaviour tree","behavior trees","behaviour trees","state machine","state machines","finite state machine",
  "gameplay systems","gameplay programming","gameplay engineering","gameplay mechanics","gameplay ability system","gameplay ability",
  "level design","game design","system design","systems design","technical design","narrative design","combat systems","progression systems","dialogue systems","quest systems","economy design",
  "animation systems","animation programming","facial animation","character animation","character rigging","motion capture","technical animator",
  "ai systems","ai programming","artificial intelligence","machine learning","navigation mesh",
  "physics simulation","physics programming","collision detection","rigid body",
  "network programming","multiplayer networking","client server","tools programming","engine programming","graphics programming","rendering pipeline","render pipeline","shader programming","technical art","technical artist",
  "asset pipeline","build pipeline","content pipeline","version control","source control","continuous integration",
  "unit testing","automated testing","test automation","usability testing","user testing","play testing","playtesting","quality assurance",
  "performance optimization","memory management","memory optimization","cpu profiling","gpu profiling",
  "world building","open world","world design","environment art","environment design","concept art","3d modeling","3d modelling","3d animation","visual effects","special effects",
  "user research","user experience","user interface","ui design","ux design","ui ux","game feel","live service","free to play",
  "unreal engine","unreal blueprints","unity engine","object oriented","data structures","design patterns","data analysis","backend development","frontend development","full stack",
  "spatial audio","audio programming","sound design","technical sound design","usability systems",
];
// Generic words that read as noise alone — only surfaced as part of a phrase.
const _WEAK_SOLO=new Set(["procedural","behavior","behaviour","usability","generation","spatial","modular","scalable","iterative","deterministic","replication","collaborative","balancing"]);
// Extract canonical skills: phrases first (claiming their words), then strong
// single-word skills that were not part of a matched phrase.
function _extractSkills(text){
  const low=" "+String(text||"").toLowerCase().replace(/[^a-z0-9+#. ]+/g," ").replace(/\s+/g," ")+" ";
  const out=[]; const claimed=new Set();
  for(const ph of _SKILL_PHRASES){
    if(low.indexOf(" "+ph+" ")>=0 && out.indexOf(ph)<0){ out.push(ph); ph.split(" ").forEach(w=>claimed.add(w)); }
  }
  for(const w of _matchTokenize(low)){
    if(_SKILL_KW.has(w) && !_WEAK_SOLO.has(w) && !claimed.has(w) && out.indexOf(w)<0) out.push(w);
  }
  return out;
}

// Map an experience-level label to a rank (for the seniority modifier).
// Extract known skills (from the curated vocabulary) found anywhere in resume text.
function _skillsFromResume(text){
  return _extractSkills(String(text||"")).slice(0,40).join(", ");
}
const _EXP_RANK={"director":6,"principal":5,"lead":4,"manager":4,"senior":3,"mid level":2,"mid-level":2,"mid":2,"junior":1,"entry level":1,"entry":1};
function _expRank(s){ if(!s)return null; const t=String(s).toLowerCase(); for(const k of Object.keys(_EXP_RANK)) if(t.includes(k)) return _EXP_RANK[k]; return null; }

// Best-effort detection of the user's country from their free-text location.
function _detectCountry(loc){
  if(!loc) return null;
  const t=String(loc).toLowerCase();
  if(/\b(u\.?s\.?a?|united states|america)\b/.test(t)) return "United States";
  const m=t.match(/,\s*([a-z]{2})\b/); // trailing ", NY" style abbreviation
  if(m){ const ab=m[1].toUpperCase(); if(US_STATES_GEO[ab]) return "United States"; if(CA_PROVINCES_GEO[ab]) return "Canada"; }
  for(const pc in US_STATES_GEO){ if(t.includes(US_STATES_GEO[pc].name.toLowerCase())) return "United States"; }
  for(const pc in CA_PROVINCES_GEO){ if(t.includes(CA_PROVINCES_GEO[pc].name.toLowerCase())) return "Canada"; }
  if(/\bcanada\b/.test(t)) return "Canada";
  for(const c of Object.keys(COUNTRY_CONTINENT)){ if(t.includes(c.toLowerCase())) return c; }
  return null;
}
// The job's country (via the same placement resolver the tree uses).
function _jobCountry(job){
  if(job.isRemote) return "REMOTE";
  const p=jobPlace(job);
  if(p==="REMOTE") return "REMOTE";
  if(typeof p==="string") return null; // unknown
  return isContinent(p.top) ? p.sub : p.top; // continent→country, else US/Canada
}
const _isInternship=(job)=>/\b(intern|internship|co-?op)\b/i.test(`${job.title||""} ${job.experience||""}`);

function computeMatchScore(job,profile){
  if(!profile)return null;
  const pKey=_profileKey(profile);

  // (Re)build the profile token sets only when the profile actually changes.
  if(_profileCache.key!==pKey){
    const skillsText=(profile.skills||"").toLowerCase();
    const workBlocksText=(profile.workBlocks||[]).map(b=>[b.company,b.role,b.project,b.timeframe,b.description,b.details,b.achievements].filter(Boolean).join(" ")).join(" ");
    const corpus=[profile.skills||"",profile.role||"",profile.bio||"",profile.workHistory||"",workBlocksText,profile.achievements||"",profile.education||"",profile.resumeText||""].join(" ").toLowerCase();
    if(!corpus.trim()||corpus.replace(/\s/g,"").length<25){
      _profileCache={key:pKey,profileSet:null,skillSet:null,corpus:"",yexp:""};
    } else {
      _profileCache={key:pKey,profileSet:new Set(_matchTokenize(corpus)),skillSet:new Set(_matchTokenize(skillsText)),corpus,yexp:(profile.yearsExp||"").toLowerCase()};
    }
    _scoreCache.clear(); // profile changed → old scores are stale
  }
  if(!_profileCache.profileSet)return null; // not enough profile data

  // Return cached score for this job if we already computed it.
  const cacheKey=(job.id||job.title)+"|"+pKey;
  if(_scoreCache.has(cacheKey))return _scoreCache.get(cacheKey);

  const tokenize=_matchTokenize;
  const profileSet=_profileCache.profileSet;
  const skillSet=_profileCache.skillSet;

  // Job keyword sets: title, "required" (requirements bullets), "preferred" (responsibilities + body).
  const titleKws=new Set(tokenize((job.title||"").toLowerCase()));
  const reqKws=[...new Set(tokenize((job.requirements||[]).join(" ").toLowerCase()))];
  const reqSet=new Set(reqKws);
  const prefKws=[...new Set(tokenize([...(job.responsibilities||[]),job.summary||"",job.fullDescription||""].join(" ").toLowerCase()))].filter(k=>!reqSet.has(k));
  const allJobKws=new Set([...titleKws,...reqKws,...prefKws]);
  if(allJobKws.size<3)return null; // not enough job data to score reliably

  const factors=[]; const notes=[]; let missingSkills=[]; let matchedSkills=[]; let seniorityMult=1; let locationMult=1;

  // 1) Skills — 40%: required (×1.0) + preferred (×0.5) coverage by the profile.
  const denom=reqKws.length*1+prefKws.length*0.5;
  const reqMatched=reqKws.filter(k=>profileSet.has(k));
  const prefMatched=prefKws.filter(k=>profileSet.has(k));
  if(denom>0){
    // Raw coverage under-rates good candidates (nobody lists every keyword verbatim), so we
    // curve it: partial coverage counts for meaningfully more, and adding keywords moves the
    // needle more at the low end (where tailoring helps most).
    const rawCov=(reqMatched.length*1+prefMatched.length*0.5)/denom; // 0..1
    const skillsPct=Math.round(Math.min(100,Math.pow(rawCov,0.6)*120));
    factors.push({name:"Skills",pct:skillsPct,weight:40});
    const allSkillKws=[...new Set([...reqKws,...prefKws])];
    const _jobSkills=_extractSkills([job.title||"",(job.requirements||[]).join(" "),(job.responsibilities||[]).join(" "),job.summary||"",job.fullDescription||""].join(" "));
    const _profHasSkill=(sk)=> sk.indexOf(" ")>=0 ? (_profileCache.corpus||"").indexOf(sk)>=0 : profileSet.has(sk);
    matchedSkills=_jobSkills.filter(_profHasSkill).slice(0,12);
    missingSkills=_jobSkills.filter(sk=>!_profHasSkill(sk)).slice(0,12);
    if(skillsPct<60&&missingSkills.length) notes.push(`You're missing several skills this role lists. If you have any, add them to Key Skills — e.g. ${missingSkills.slice(0,3).join(", ")}.`);
  }

  // 2) Experience — 25%: seniority modifier. Being under-leveled is penalized hard —
  // one level below is a slight ding, two+ levels below drops the score dramatically.
  const pRank=_expRank(profile.experience), jRank=_expRank(job.experience);
  if(pRank&&jRank){
    const diff=jRank-pRank; // >0 means the job wants a higher level than the user
    const expPct=diff<=0?100:diff===1?85:diff===2?55:diff===3?35:20;
    // Multiplier applied to the WHOLE score so a big level gap can't be masked by strong skills.
    seniorityMult=diff<=1?1:diff===2?0.6:diff===3?0.45:0.35;
    factors.push({name:"Experience",pct:expPct,weight:25});
    if(diff===1) notes.push(`This is a ${job.experience} role and you're listed as ${profile.experience} — one level below, so only a slight ding.`);
    else if(diff>=2) notes.push(`This is a ${job.experience} role but you're listed as ${profile.experience} — ${diff} levels below. That gap heavily lowers your overall match; roles closer to your level will score much higher.`);
  }

  // 3) Role — 15%: target role + past roles vs the job title.
  const titleArr=[...titleKws];
  const roleTokens=new Set(tokenize([(profile.role||""),...(profile.workBlocks||[]).map(b=>b.role||"")].join(" ").toLowerCase()));
  if(titleArr.length&&roleTokens.size){
    const hit=titleArr.filter(k=>roleTokens.has(k)).length;
    const rolePct=Math.round(Math.min(1,(hit/titleArr.length)*1.3)*100);
    factors.push({name:"Role",pct:rolePct,weight:15});
    if(rolePct<50) notes.push(`This posting's title doesn't closely match your target role. If it's a fit, add a matching title to Target Role.`);
  }

  // 4) Location — 10%: remote = full. On-site in a different country is penalized hard
  // (employers hire locally to avoid visa sponsorship); internships harder still, since
  // companies rarely relocate interns. "Open to Relocation" softens the non-visa cases.
  const openTo=(profile.openTo||[]).map(x=>String(x).toLowerCase());
  const willRelocate=openTo.includes("relocation");
  const isIntern=_isInternship(job);
  if(job.isRemote){ factors.push({name:"Location",pct:100,weight:10}); }
  else {
    const uT=new Set((profile.location||"").toLowerCase().split(/[^a-z]+/).filter(w=>w.length>2));
    const jT=(job.location||"").toLowerCase().split(/[^a-z]+/).filter(w=>w.length>2);
    const uCountry=(profile.country&&profile.country.trim())||_detectCountry(profile.location), jCountry=_jobCountry(job);
    const diffCountry=uCountry&&jCountry&&jCountry!=="REMOTE"&&uCountry!==jCountry;
    if(uT.size&&jT.length){
      const shared=jT.some(w=>uT.has(w));
      let locPct;
      if(shared){ locPct=100; }
      else if(isIntern){
        locPct=diffCountry?2:(willRelocate?13:8);
        locationMult=diffCountry?0.2:(willRelocate?0.5:0.4); // interns almost never relocated → tanks the whole match
        notes.push(`This internship is ${diffCountry?"in a different country/continent":"in a different state or region"} from your location. Companies almost never relocate or sponsor interns, so selection is very unlikely — this drops the match to near zero.`);
      } else if(diffCountry&&!job.isHybrid){
        locPct=willRelocate?42:16;
        locationMult=willRelocate?0.8:0.55; // on-site abroad → visa/local-first hiring
        notes.push(`This on-site role is in ${job.location||"another country"}. Employers usually hire locally to avoid visa sponsorship${willRelocate?"":" — and you haven't marked yourself open to relocation"}.`);
      } else {
        locPct=willRelocate?75:(job.isHybrid?35:30);
        if(!willRelocate) notes.push(`This ${job.isHybrid?"hybrid":"on-site"} role is in ${job.location||"a different area"}. Turning on "Open to Relocation" in your profile would raise this.`);
      }
      factors.push({name:"Location",pct:locPct,weight:10});
    } else if(willRelocate){ factors.push({name:"Location",pct:75,weight:10}); }
  }

  // Combine, redistributing weight across only the factors we could actually score.
  const totalW=factors.reduce((a,f)=>a+f.weight,0)||1;
  let weighted=factors.reduce((a,f)=>a+(f.pct/100)*(f.weight/totalW),0); // 0..1
  weighted*=seniorityMult*locationMult; // big seniority or location gaps dramatically lower the whole score
  let score10=Math.round(Math.min(10,Math.max(0,weighted*10))*10)/10;
  if(score10<0.5&&factors.length) score10=0.5; // gentle floor so a real match isn't a demoralizing 0

  const rating=score10>=9?"Excellent Match":score10>=7.5?"Strong Match":score10>=6?"Moderate Match":score10>=4?"Weak Match":"Poor Match";

  const result={score:score10,rating,factors,missingSkills,matchedSkills,notes,reqMatched:reqMatched.length,reqTotal:reqKws.length};
  _scoreCache.set(cacheKey,result);
  return result;
}
// Right-side panel showing the full "why this score" breakdown for one job (Premium).
// Strip Markdown to readable plain text (for the diff preview).
function _stripMd(md){
  return String(md||"")
    .replace(/^#{1,6}\s+/gm,"")
    .replace(/\*\*([^*]+)\*\*/g,"$1")
    .replace(/\*([^*]+)\*/g,"$1")
    .replace(/^\s*[-*+]\s+/gm,"• ")
    .replace(/\n{3,}/g,"\n\n")
    .trim();
}
// Word-level diff (LCS): returns tokens of the NEW text flagged as added vs the original.
function _wordDiff(oldStr,newStr){
  const o=String(oldStr||"").split(/(\s+)/), n=String(newStr||"").split(/(\s+)/);
  const m=o.length,k=n.length, norm=(t)=>t.toLowerCase();
  if(m*k>4000000){ return n.map(t=>({text:t,added:false})); } // safety for huge inputs
  const dp=Array.from({length:m+1},()=>new Array(k+1).fill(0));
  for(let i=m-1;i>=0;i--)for(let j=k-1;j>=0;j--)dp[i][j]=norm(o[i])===norm(n[j])?dp[i+1][j+1]+1:Math.max(dp[i+1][j],dp[i][j+1]);
  const res=[]; let i=0,j=0;
  while(i<m&&j<k){
    if(norm(o[i])===norm(n[j])){res.push({text:n[j],added:false});i++;j++;}
    else if(dp[i+1][j]>=dp[i][j+1]){i++;}
    else {res.push({text:n[j],added:true});j++;}
  }
  while(j<k){res.push({text:n[j],added:true});j++;}
  return res;
}

// gzip↔base64 helpers so the (multi-MB) job snapshot fits under Vercel's 4.5MB body limit.
async function _gzB64(obj){
  try{
    if(typeof CompressionStream==="undefined")return null;
    const stream=new Blob([JSON.stringify(obj)]).stream().pipeThrough(new CompressionStream("gzip"));
    const buf=new Uint8Array(await new Response(stream).arrayBuffer());
    let bin="";const CH=8192;for(let i=0;i<buf.length;i+=CH)bin+=String.fromCharCode.apply(null,buf.subarray(i,i+CH));
    return btoa(bin);
  }catch(e){return null;}
}
async function _ungzB64(b64){
  try{
    if(typeof DecompressionStream==="undefined")return null;
    const bin=atob(b64);const bytes=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
    const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    return JSON.parse(await new Response(stream).text());
  }catch(e){return null;}
}

// Start downloading the job board the moment this page's code loads — in parallel with the
// login checks — when the visitor is going to land on the board (a saved login, or a
// ?guest=1 link). First-time visitors on the sign-in screen don't download it.
// fetchLiveJobs uses this once.
let __mqCachePrefetch=null;
// Fetch the board snapshot: a company → jobs map, or null if there isn't a fresh one.
// New servers send it as plain gzip JSON (the browser unpacks it natively); older ones send
// base64 inside JSON, which still works.
async function _mqFetchBoard(signal){
  try{
    const r=await fetch("/api/jobs/cache?raw=1",signal?{signal}:undefined);
    if(!r.ok) return null;
    if(r.headers.get("x-mq-fresh")==="1") return await r.json();
    const cj=await r.json().catch(()=>null);
    if(cj&&cj.fresh&&cj.gz) return await _ungzB64(cj.gz);
  }catch(e){}
  return null;
}
function _mqStartBoardDownload(){ if(!__mqCachePrefetch) __mqCachePrefetch=_mqFetchBoard(); }
if(typeof window!=="undefined"){
  try{
    let likely=/[?&]guest=1(&|$)/.test(window.location.search);
    for(let i=0;!likely&&i<window.localStorage.length;i++){ const k=window.localStorage.key(i)||""; if(k.startsWith("sb-")&&k.endsWith("-auth-token")) likely=true; }
    if(likely) __mqCachePrefetch=_mqFetchBoard();
  }catch(e){}
}

// Landing-page counts: studios counted from the directory (rounded down to the hundred),
// open roles as a fixed headline number (update when the board grows past the next mark).
const MQ_STUDIOS_LABEL=(()=>{ try{ const n=new Set(Object.values(COMPANIES_DATA).flatMap(r=>Object.values(r).flat().map(c=>c.name))).size; return (Math.floor(n/100)*100).toLocaleString("en-US")+"+"; }catch(e){ return "1,900+"; } })();
const MQ_ROLES_LABEL="6,000+";

// Opens the full-page upgrade modal from anywhere (top bar, premium locks) without prop-drilling.
async function banGate(){
  try{
    const { data }=await supabase.auth.getSession();
    const tk=data&&data.session&&data.session.access_token; if(!tk) return false;
    const r=await fetch("/api/auth/ban-status",{headers:{Authorization:`Bearer ${tk}`}});
    const j=await r.json().catch(()=>({}));
    if(j&&j.banned){ try{await supabase.auth.signOut();}catch(e){} if(typeof window!=="undefined") window.location.href="/banned"+(j.reason?("?reason="+encodeURIComponent(j.reason)):""); return true; }
  }catch(e){}
  return false;
}
function openUpgrade(){ if(typeof window!=="undefined") window.dispatchEvent(new Event("mq-open-upgrade")); }

// Glowy gold "Upgrade" link — shown in the top bar and under every premium lock (free tier only).
function OnboardingReopenButton({onClick}){
  return <button onClick={(e)=>{e.stopPropagation();onClick&&onClick();}} title="Finish your setup tasks" style={{display:"inline-flex",alignItems:"center",gap:5,background:"rgba(201,168,76,.1)",border:"1px solid rgba(201,168,76,.32)",cursor:"pointer",color:"#f0d080",fontFamily:"'Cinzel',serif",fontWeight:700,fontSize:11,letterSpacing:.3,borderRadius:20,padding:"4px 10px"}} onMouseEnter={e=>e.currentTarget.style.background="rgba(201,168,76,.18)"} onMouseLeave={e=>e.currentTarget.style.background="rgba(201,168,76,.1)"}><I.Sparkle s={11} c="#f0d080"/>Finish setup</button>;
}
function FreeCreditPill({credits}){
  return <span title="Use it on any AI feature" style={{display:"inline-flex",alignItems:"center",gap:5,background:"linear-gradient(135deg,rgba(126,207,179,.14),rgba(201,168,76,.1))",border:"1px solid rgba(126,207,179,.4)",color:"#7ecfb3",fontFamily:"'Cinzel',serif",fontWeight:700,fontSize:11,letterSpacing:.3,borderRadius:20,padding:"4px 10px"}}><I.Sparkle s={11} c="#7ecfb3"/>{credits} free AI {credits===1?"use":"uses"}</span>;
}
function UpgradeLink({label,size,mt}){
  return <button onClick={(e)=>{e.stopPropagation();openUpgrade();}} style={{display:"inline-flex",alignItems:"center",gap:5,background:"none",border:"none",cursor:"pointer",color:"#f0d080",fontFamily:"'Cinzel',serif",fontWeight:700,fontSize:size||12,letterSpacing:.4,padding:0,marginTop:mt||0,animation:"mqglow 2.4s ease-in-out infinite"}} onMouseEnter={e=>e.currentTarget.style.color="#ffe6ad"} onMouseLeave={e=>e.currentTarget.style.color="#f0d080"}>
    <svg width={(size||12)+1} height={(size||12)+1} viewBox="0 0 24 24" fill="#f0d080"><path d="M3 7l4.5 3L12 4l4.5 6L21 7l-1.6 11H4.6L3 7zm3 13h12v1.5H6V20z"/></svg>
    {label||"Upgrade"}
  </button>;
}

// Full-page upgrade modal — plans, feature showcase, and Stripe checkout buttons.
function UpgradeModal({user,onClose,plan}){
  const [busy,setBusy]=useState("");
  const [plusCycle,setPlusCycle]=useState("monthly");
  const [premCycle,setPremCycle]=useState("monthly");
  const currentPlan=plan||(user&&user.plan)||"basic";
  const rank={basic:0,plus:1,premium:2};
  const go=async(plan,cyc)=>{
    if(!user||!user.id){onClose&&onClose();return;}
    setBusy(plan+":"+cyc);
    try{
      const r=await fetch("/api/stripe/create-checkout-session",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({userId:user.id,email:user.email,plan,cycle:cyc})});
      const d=await r.json();
      if(d.url){window.location.href=d.url;}else{alert(d.error||"Couldn't start checkout.");setBusy("");}
    }catch(e){alert("Couldn't start checkout — please try again.");setBusy("");}
  };
  const downgrade=async()=>{
    if(!user||!user.id){onClose&&onClose();return;}
    if(typeof window!=="undefined"&&!window.confirm("Downgrade to the free Basic plan? A paid subscription stays active until the end of your current billing period.")) return;
    setBusy("downgrade");
    try{
      const {data}=await supabase.auth.getSession();
      const token=data&&data.session&&data.session.access_token;
      const r=await fetch("/api/stripe/downgrade",{method:"POST",headers:{"Content-Type":"application/json",...(token?{Authorization:`Bearer ${token}`}:{})},body:JSON.stringify({userId:user.id})});
      const d=await r.json();
      if(d.url){window.location.href=d.url;return;}
      if(d.ok){if(typeof window!=="undefined")window.location.reload();return;}
      alert(d.error||"Couldn't downgrade.");setBusy("");
    }catch(e){alert("Couldn't downgrade — please try again.");setBusy("");}
  };
  const gold="linear-gradient(135deg,#c9a84c,#e8613a)";
  const plusPrices={monthly:"$3.99",yearly:"$39.99"};
  const premPrices={monthly:"$7.99",yearly:"$79.99",lifetime:"$189.99"};
  const cycLabel={monthly:"/mo",yearly:"/yr",lifetime:" once"};
  const PLUS_M=3.99,PLUS_Y=39.99,PREM_M=7.99,PREM_Y=79.99;
  const pctPlus=Math.round((1-PLUS_Y/(PLUS_M*12))*100), pctPrem=Math.round((1-PREM_Y/(PREM_M*12))*100);
  const fullPlusY=(PLUS_M*12).toFixed(2), fullPremY=(PREM_M*12).toFixed(2);
  const Toggle=({opts,val,set})=><div onClick={e=>e.stopPropagation()} style={{display:"flex",gap:0,justifyContent:"center",marginBottom:14}}><div style={{display:"inline-flex",background:"rgba(10,7,8,.4)",border:"1px solid rgba(201,168,76,.25)",borderRadius:16,padding:2,flexWrap:"wrap",justifyContent:"center"}}>{opts.map(o=><button key={o} type="button" onClick={()=>set(o)} style={{background:val===o?gold:"transparent",color:val===o?"#0a0608":"rgba(244,237,216,.65)",border:"none",borderRadius:14,padding:"5px 11px",fontSize:10.5,fontWeight:700,fontFamily:"'Cinzel',serif",cursor:"pointer",textTransform:"capitalize"}}>{o}</button>)}</div></div>;
  return <div onClick={onClose} style={{position:"fixed",inset:0,zIndex:300,background:"rgba(4,3,5,.88)",backdropFilter:"blur(10px)",overflowY:"auto",display:"flex",alignItems:"flex-start",justifyContent:"center",padding:"clamp(16px,5vh,56px) 16px"}}>
    <div onClick={e=>e.stopPropagation()} style={{maxWidth:960,width:"100%",background:"radial-gradient(140% 90% at 50% 0%, rgba(40,26,18,.98), rgba(14,10,16,.99))",border:"1px solid rgba(201,168,76,.32)",borderRadius:20,padding:"clamp(22px,4vw,36px)",position:"relative",boxShadow:"0 40px 120px rgba(0,0,0,.75)"}}>
      <button onClick={onClose} title="Close" style={{position:"absolute",top:16,right:16,width:30,height:30,borderRadius:"50%",background:"rgba(201,168,76,.08)",border:"1px solid rgba(201,168,76,.2)",color:"rgba(244,237,216,.6)",cursor:"pointer",fontSize:16,lineHeight:1,display:"flex",alignItems:"center",justifyContent:"center"}}>×</button>
      <div style={{textAlign:"center",marginBottom:24}}>
        <h2 style={{fontFamily:"'Cinzel Decorative',serif",fontSize:26,fontWeight:700,color:"#f0d080",marginBottom:6}}>Choose your plan</h2>
        <p style={{fontSize:13,color:"rgba(244,237,216,.55)"}}>Upgrade anytime · cancel anytime.</p>
      </div>
      <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(230px,1fr))",gap:16}}>
        {/* BASIC */}
        {(()=>{const isCur=currentPlan==="basic";return <div style={{background:"rgba(16,10,22,.5)",border:"1px solid rgba(201,168,76,.14)",borderRadius:14,padding:"22px 18px 18px",display:"flex",flexDirection:"column"}}>
          <div style={{fontFamily:"'Cinzel',serif",fontSize:16,fontWeight:800,color:"#f0d080",marginBottom:6}}>Basic</div>
          <div style={{marginBottom:14}}><span style={{fontSize:26,fontWeight:800,color:"#f4edd8",fontFamily:"'Cinzel',serif"}}>Free</span></div>
          <div style={{display:"flex",flexDirection:"column",gap:7,marginBottom:18,flex:1}}>{["Full job board access","Apply & track applications","Follow 5 companies for alerts","Job match score"].map((f,i)=><div key={i} style={{display:"flex",gap:7,fontSize:12,color:"rgba(244,237,216,.72)",lineHeight:1.4}}><span style={{color:"#7ecfb3",flexShrink:0}}>✓</span>{f}</div>)}</div>
          {isCur?<div style={{textAlign:"center",padding:"10px",fontSize:12,fontWeight:700,color:"rgba(244,237,216,.5)",border:"1px solid rgba(201,168,76,.15)",borderRadius:10,fontFamily:"'Cinzel',serif"}}>Current plan</div>:<button onClick={downgrade} disabled={!!busy} style={{width:"100%",background:"rgba(244,237,216,.06)",border:"1px solid rgba(244,237,216,.25)",color:"rgba(244,237,216,.75)",borderRadius:10,padding:"11px",fontSize:12.5,fontWeight:800,cursor:"pointer",fontFamily:"'Cinzel',serif",opacity:busy?.7:1}}>{busy==="downgrade"?"…":"Downgrade"}</button>}
        </div>;})()}
        {/* PLUS */}
        {(()=>{const isCur=currentPlan==="plus";const canBuy=rank.plus>rank[currentPlan];return <div style={{background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.4)",borderRadius:14,padding:"22px 18px 18px",display:"flex",flexDirection:"column"}}>
          <div style={{fontFamily:"'Cinzel',serif",fontSize:16,fontWeight:800,color:"#f0d080",marginBottom:6}}>Plus</div>
          <div style={{marginBottom:12}}>{plusCycle==="yearly"&&<span style={{fontSize:15,color:"rgba(244,237,216,.4)",textDecoration:"line-through",marginRight:7,fontFamily:"'Cinzel',serif"}}>${fullPlusY}</span>}<span style={{fontSize:26,fontWeight:800,color:"#f4edd8",fontFamily:"'Cinzel',serif"}}>{plusPrices[plusCycle]}</span><span style={{fontSize:12,color:"rgba(244,237,216,.5)"}}> {cycLabel[plusCycle]}</span>{plusCycle==="yearly"&&<div style={{fontSize:11,color:"#7ecfb3",fontWeight:700,marginTop:3,fontFamily:"'Cinzel',serif"}}>Save {pctPlus}% vs monthly</div>}</div>
          <Toggle opts={["monthly","yearly"]} val={plusCycle} set={setPlusCycle}/>
          <div style={{display:"flex",flexDirection:"column",gap:7,marginBottom:18,flex:1}}>{["Everything in Basic","Match score breakdown","Email autofill templates","Targeted job notifications","Follow up to 15 companies"].map((f,i)=><div key={i} style={{display:"flex",gap:7,fontSize:12,color:"rgba(244,237,216,.72)",lineHeight:1.4}}><span style={{color:"#7ecfb3",flexShrink:0}}>✓</span>{f}</div>)}</div>
          {isCur?<div style={{textAlign:"center",padding:"10px",fontSize:12,fontWeight:700,color:"rgba(244,237,216,.5)",border:"1px solid rgba(201,168,76,.15)",borderRadius:10,fontFamily:"'Cinzel',serif"}}>Current plan</div>:canBuy?<button onClick={()=>go("plus",plusCycle)} disabled={!!busy} style={{background:gold,border:"none",color:"#0a0608",borderRadius:10,padding:"11px",fontSize:12.5,fontWeight:800,cursor:"pointer",fontFamily:"'Cinzel',serif",opacity:busy?.7:1}}>{busy==="plus:"+plusCycle?"Starting…":"Choose Plus"}</button>:<div style={{textAlign:"center",padding:"10px",fontSize:11,color:"rgba(244,237,216,.35)"}}>Included</div>}
        </div>;})()}
        {/* PREMIUM */}
        {(()=>{const isCur=currentPlan==="premium";const canBuy=rank.premium>rank[currentPlan];return <div style={{background:"linear-gradient(160deg, rgba(232,140,58,.12), rgba(201,168,76,.06))",border:"1px solid rgba(240,160,80,.55)",borderRadius:14,padding:"22px 18px 18px",display:"flex",flexDirection:"column",position:"relative",boxShadow:"0 0 34px rgba(232,120,58,.28), inset 0 0 30px rgba(240,160,80,.06)"}}>
          <div style={{position:"absolute",top:-10,left:"50%",transform:"translateX(-50%)",background:"linear-gradient(135deg,#f0d080,#e8613a)",color:"#1a0e06",fontSize:9,fontWeight:800,padding:"2px 10px",borderRadius:20,fontFamily:"'Cinzel',serif",textTransform:"uppercase",letterSpacing:.5,whiteSpace:"nowrap",boxShadow:"0 4px 16px rgba(232,120,58,.5)"}}>Most Popular</div>
          <div style={{fontFamily:"'Cinzel',serif",fontSize:16,fontWeight:800,background:"linear-gradient(135deg,#f7d98a,#f0a050)",WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent",marginBottom:6}}>Premium</div>
          <div style={{marginBottom:12}}>{premCycle==="yearly"&&<span style={{fontSize:15,color:"rgba(244,237,216,.4)",textDecoration:"line-through",marginRight:7,fontFamily:"'Cinzel',serif"}}>${fullPremY}</span>}<span style={{fontSize:26,fontWeight:800,color:"#f7d98a",fontFamily:"'Cinzel',serif"}}>{premPrices[premCycle]}</span><span style={{fontSize:12,color:"rgba(244,237,216,.5)"}}> {cycLabel[premCycle]}</span>{premCycle==="yearly"&&<div style={{fontSize:11,color:"#7ecfb3",fontWeight:700,marginTop:3,fontFamily:"'Cinzel',serif"}}>Save {pctPrem}% vs monthly</div>}</div>
          <Toggle opts={["monthly","yearly","lifetime"]} val={premCycle} set={setPremCycle}/>
          <div style={{display:"flex",flexDirection:"column",gap:7,marginBottom:18,flex:1}}>{["Everything in Plus","AI resume tailoring","AI email autofill","AI email template generation","AI interview prep","Unlimited company alerts","40 AI uses / month"].map((f,i)=><div key={i} style={{display:"flex",gap:7,fontSize:12,color:"rgba(244,237,216,.78)",lineHeight:1.4}}><span style={{color:"#f0a050",flexShrink:0}}>✓</span>{f}</div>)}</div>
          {isCur?<div style={{textAlign:"center",padding:"10px",fontSize:12,fontWeight:700,color:"rgba(244,237,216,.5)",border:"1px solid rgba(201,168,76,.15)",borderRadius:10,fontFamily:"'Cinzel',serif"}}>Current plan</div>:canBuy?<button onClick={()=>go("premium",premCycle)} disabled={!!busy} style={{background:"linear-gradient(135deg,#f0b850,#e8613a)",border:"none",color:"#1a0e06",borderRadius:10,padding:"11px",fontSize:12.5,fontWeight:800,cursor:"pointer",fontFamily:"'Cinzel',serif",opacity:busy?.7:1,boxShadow:"0 6px 20px rgba(232,120,58,.4)"}}>{busy==="premium:"+premCycle?"Starting…":"Choose Premium"}</button>:<div style={{textAlign:"center",padding:"10px",fontSize:11,color:"rgba(244,237,216,.35)"}}>Included</div>}
        </div>;})()}
      </div>
      <p style={{textAlign:"center",fontSize:10.5,color:"rgba(244,237,216,.35)",marginTop:18,lineHeight:1.5}}>Payments are processed securely by Stripe. Refunds are limited once AI features are used — see our Terms.</p>
    </div>
  </div>;
}
const _resumeToken=async()=>{ const {data}=await supabase.auth.getSession(); return data&&data.session&&data.session.access_token; };
const _resumeFileName=(j)=>{ const safe=(s)=>String(s||"").replace(/[^a-z0-9]+/gi,"_").replace(/^_|_$/g,""); return `${safe(j.company)}_${safe(j.title)}_resume`.slice(0,84); };
const _saveResumeEdits=async(id,edits,resumeText)=>{ const tk=await _resumeToken(); const r=await fetch("/api/resumes",{method:"PATCH",headers:{"Content-Type":"application/json",Authorization:`Bearer ${tk}`},body:JSON.stringify({id,edits,resumeText})}); return r.ok; };
function TailorResume({job,profile,missingSkills,wide}){
  const [open,setOpen]=useState(false);
  const [sel,setSel]=useState(()=>new Set());
  const [busy,setBusy]=useState(false);
  const [md,setMd]=useState(null);
  const [file,setFile]=useState(null); // {hash,kind,blocks,edits,savedId}: the result keeps the user's own design
  const [kept,setKept]=useState(false); // saved to Generated Resumes?
  const [hasFile,setHasFile]=useState(true);
  const [edited,setEdited]=useState("");
  const [initialEdit,setInitialEdit]=useState("");
  const [err,setErr]=useState("");
  const [remaining,setRemaining]=useState(null);
  useEffect(()=>{ if(!open)return; (async()=>{ try{ const {data}=await supabase.auth.getSession(); const token=data&&data.session&&data.session.access_token; if(!token)return; const r=await fetch("/api/ai/tailor-resume",{headers:{Authorization:`Bearer ${token}`}}); const j=await r.json().catch(()=>({})); if(typeof j.remaining==="number")setRemaining(j.remaining); if(j.hasFile===false)setHasFile(false); }catch(e){} })(); },[open]);
  const editRef=useRef(null);
  useEffect(()=>{
    if(!md||!editRef.current)return;
    const esc=(s)=>String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
    const toks=_wordDiff(_stripMd(profile.resumeText),_stripMd(md));
    editRef.current.innerHTML=toks.map(t=>t.added?`<span style="background:rgba(126,207,179,.22);color:#7ecfb3;border-radius:2px">${esc(t.text)}</span>`:esc(t.text)).join("");
    const init=_stripMd(md);setEdited(init);setInitialEdit(init);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[md]);
  if(!profile||!profile.resumeText) return (
    <div style={{marginTop:14,paddingTop:14,borderTop:"1px solid rgba(201,168,76,.15)",fontSize:10.5,color:"rgba(244,237,216,.4)",lineHeight:1.5}}>Upload a resume in your profile to unlock AI tailoring for this role.</div>
  );
  const base=computeMatchScore(job,profile);
  const after=md?computeMatchScore(job,{...profile,resumeText:md}):null;
  const kws=(missingSkills||[]).slice(0,12);
  // Poll the background job until the tailored resume is ready (works even if the
  // request returned 202 and the heavy work is still running on the server).
  const jobPollRef=useRef(null);
  useEffect(()=>()=>{ if(jobPollRef.current)clearInterval(jobPollRef.current); },[]);
  const pollJob=(jobId)=>{
    if(jobPollRef.current)clearInterval(jobPollRef.current);
    const tick=async()=>{
      try{
        const {data}=await supabase.auth.getSession();
        const token=data&&data.session&&data.session.access_token; if(!token)return;
        const r=await fetch("/api/ai/jobs?id="+encodeURIComponent(jobId),{headers:{Authorization:`Bearer ${token}`}});
        const j=await r.json().catch(()=>({})); const aj=j&&j.job; if(!aj)return;
        if(aj.status==="done"){
          if(jobPollRef.current){clearInterval(jobPollRef.current);jobPollRef.current=null;}
          const rez=aj.result||{};
          if(rez.edits)setFile(rez);setMd(rez.resume||"");setBusy(false);
          track("resume_tailor",{company:job.company,meta:{keywords:[...sel].length,formatted:!!rez.edits}});
        } else if(aj.status==="error"){
          if(jobPollRef.current){clearInterval(jobPollRef.current);jobPollRef.current=null;}
          setErr(aj.error||"Something went wrong. Try again.");setBusy(false);
        }
      }catch(e){}
    };
    tick();
    jobPollRef.current=setInterval(tick,4000);
  };
  const run=async()=>{
    setBusy(true);setErr("");setMd(null);setFile(null);
    try{
      const {data}=await supabase.auth.getSession();
      const token=data&&data.session&&data.session.access_token;
      if(!token){setErr("Please sign in.");setBusy(false);return;}
      const r=await aiFetch("/api/ai/tailor-resume",{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${token}`},body:JSON.stringify({resumeText:profile.resumeText,keywords:[...sel],job:{title:job.title,company:job.company,location:job.location||"",url:job.url||"",requirements:job.requirements,responsibilities:job.responsibilities}})});
      const j=await r.json().catch(()=>({}));
      if(r.status===202&&j.jobId){ if(typeof j.remaining==="number")setRemaining(j.remaining); try{window.dispatchEvent(new Event("mq-ai-job-started"));}catch(e){} pollJob(j.jobId); return; }
      if(!r.ok){setErr(j.error||"Something went wrong. Try again.");setBusy(false);return;}
      if(j.edits)setFile(j);setKept(!!j.savedId);setMd(j.resume);if(typeof j.remaining==="number")setRemaining(j.remaining);track("resume_tailor",{company:job.company,meta:{keywords:[...sel].length,formatted:!!j.edits}});
    }catch(e){setErr("Something went wrong. Try again.");}
    setBusy(false);
  };
  const unedited=(edited||"").trim()===(initialEdit||"").trim();
  const dl=()=>{const safe=(s)=>String(s||"").replace(/[^a-z0-9]+/gi,"_").replace(/^_|_$/g,"");const fn=`${safe(job.company)}_${safe(job.title)}_resume.docx`.slice(0,90);
    downloadResumeDocx(edited||md,fn); // no usable file → build a clean docx
  };
  const chip=(k)=>{const on=sel.has(k);return <button key={k} onClick={()=>setSel(s=>{const n=new Set(s);on?n.delete(k):n.add(k);return n;})} style={{background:on?"rgba(126,207,179,.16)":"rgba(224,90,58,.08)",border:`1px solid ${on?"rgba(126,207,179,.5)":"rgba(224,90,58,.3)"}`,color:on?"#7ecfb3":"#e0705a",borderRadius:12,fontSize:10,padding:"3px 9px",cursor:"pointer",fontFamily:"inherit"}}>{on?"✓ ":""}{k}</button>;};
  const primaryBtn={width:"100%",background:"linear-gradient(135deg,#c9a84c,#e8613a)",border:"none",color:"#0a0608",borderRadius:9,padding:"9px 12px",fontSize:11.5,fontWeight:800,fontFamily:"'Cinzel',serif",letterSpacing:.4,cursor:"pointer"};
  return <div style={{marginTop:14,paddingTop:14,borderTop:"1px solid rgba(201,168,76,.15)"}}>
    {!open&&!md&&<div style={{display:"flex",alignItems:"center",gap:6}}><button data-tour="tr-open" onClick={()=>setOpen(true)} style={primaryBtn}>✦ Tailor my resume for this role</button><TourAnchor id="resume-tailor"/></div>}
    {open&&!md&&<div>
      <div style={{fontSize:10.5,color:"#f0d080",fontFamily:"'Cinzel',serif",marginBottom:8,lineHeight:1.5}}>Pick keywords to weave in — the AI only uses ones your real experience can honestly support:</div>
      {kws.length?<div data-tour="tr-keywords" style={{display:"flex",flexWrap:"wrap",gap:5,marginBottom:12}}>{kws.map(chip)}</div>:<div style={{fontSize:10,color:"rgba(244,237,216,.4)",marginBottom:12}}>No missing keywords — your resume already covers this role well.</div>}
      {err&&<div style={{color:"#e0705a",fontSize:10.5,marginBottom:8}}>{err}</div>}
      {!hasFile&&!busy&&<div style={{fontSize:10.5,color:"#e8a070",lineHeight:1.5,marginBottom:8}}>Want it back in your own design? Upload your resume again in Account → Resume (PDF or Word) first. Otherwise you'll get a plain layout.</div>}
      {remaining===0&&<div style={{fontSize:10,color:"#e0705a",lineHeight:1.4,marginBottom:6}}>You've used all your monthly AI credits — resets on the 1st.</div>}
      <button data-tour="tr-run" onClick={run} disabled={busy||sel.size===0||remaining===0} style={{...primaryBtn,position:"relative",opacity:(busy||sel.size===0||remaining===0)?.5:1,cursor:(busy||sel.size===0||remaining===0)?"default":"pointer"}}>{busy?<span style={{display:"inline-flex",alignItems:"center",gap:8,justifyContent:"center"}}><span style={{width:13,height:13,borderRadius:"50%",border:"2px solid rgba(10,6,8,.35)",borderTopColor:"#0a0608",animation:"mqspin .7s linear infinite",display:"inline-block"}}/>Tailoring your resume…</span>:<>{`Tailor with AI${sel.size?` (${sel.size})`:""}`}{remaining!==null&&remaining>0&&<span style={{position:"absolute",right:10,top:"50%",transform:"translateY(-50%)",display:"inline-flex",alignItems:"center",gap:1,fontSize:9.5,fontWeight:800,opacity:.85}}><svg width="9" height="9" viewBox="0 0 24 24" fill="#0a0608"><path d="M13 2L4 14h6l-1 8 10-12h-6l0-8z"/></svg>-1</span>}</>}</button>
      {busy&&<div style={{fontSize:11,color:"rgba(244,237,216,.55)",textAlign:"center",marginTop:8,lineHeight:1.5,fontStyle:"italic"}}>You can keep browsing while this runs — your tailored resume saves to Generated Resumes automatically, and the Saved tab pulses when it’s ready.</div>}
      {busy&&<div style={{marginTop:12,background:"rgba(0,0,0,.22)",border:"1px solid rgba(201,168,76,.12)",borderRadius:8,padding:"11px 12px"}}>
        {[0,1,2].map(s=><div key={s} style={{marginBottom:s<2?14:0}}>
          <div style={{height:10,width:s%2?"42%":"55%",borderRadius:5,background:"rgba(201,168,76,.16)",animation:"mqskel 1.3s ease-in-out infinite",marginBottom:8}}/>
          {["94%","88%","70%"].map((w,l)=><div key={l} style={{height:8,width:w,borderRadius:4,background:"rgba(244,237,216,.07)",animation:"mqskel 1.3s ease-in-out infinite",animationDelay:`${(l+1)*0.12}s`,marginBottom:6}}/>)}
        </div>)}
      </div>}
      {!busy&&<button onClick={()=>{setOpen(false);setSel(new Set());setErr("");}} style={{width:"100%",background:"none",border:"none",color:"rgba(244,237,216,.4)",fontSize:10,cursor:"pointer",marginTop:7,fontFamily:"inherit"}}>Cancel</button>}
    </div>}
    {md&&<div>
      <div style={{display:"flex",alignItems:"center",justifyContent:"center",gap:10,marginBottom:12,padding:"10px 0",background:"rgba(126,207,179,.06)",borderRadius:9}}>
        <div style={{textAlign:"center"}}><div style={{fontSize:9,color:"rgba(244,237,216,.5)",textTransform:"uppercase",letterSpacing:.5}}>Before</div><div style={{fontSize:20,fontWeight:800,fontFamily:"'Cinzel',serif",color:"rgba(244,237,216,.6)"}}>{base?base.score:"—"}</div></div>
        <div style={{fontSize:16,color:"#7ecfb3"}}>→</div>
        <div style={{textAlign:"center"}}><div style={{fontSize:9,color:"#7ecfb3",textTransform:"uppercase",letterSpacing:.5}}>After</div><div style={{fontSize:22,fontWeight:800,fontFamily:"'Cinzel',serif",color:"#7ecfb3"}}>{after?after.score:"—"}</div></div>
      </div>
      {file?<TailoredFile key={file.savedId||file.hash} hash={file.hash} kind={file.kind} blocks={file.blocks} edits={file.edits} wide={wide} getToken={_resumeToken} name={_resumeFileName(job)} onSave={file.savedId?((e,t)=>_saveResumeEdits(file.savedId,e,t)):undefined}/>:<><div style={{marginBottom:12}}>
        <div style={{fontSize:10,color:"rgba(244,237,216,.5)",marginBottom:7}}>Additions are <span style={{color:"#7ecfb3",background:"rgba(126,207,179,.22)",padding:"0 3px",borderRadius:3}}>highlighted</span> — and you can <b style={{color:"rgba(244,237,216,.7)"}}>type directly into the tailored version</b> to tweak wording before downloading.</div>
        <div style={{display:"flex",flexDirection:wide?"row":"column",gap:10}}>
          <div style={{flex:1,minWidth:0}}><div style={{fontSize:9,textTransform:"uppercase",letterSpacing:.5,fontFamily:"'Cinzel',serif",marginBottom:5,color:"rgba(244,237,216,.45)"}}>Original</div><div style={{background:"rgba(0,0,0,.25)",border:"1px solid rgba(201,168,76,.14)",borderRadius:8,padding:"9px 11px",maxHeight:wide?360:230,overflowY:"auto",fontSize:10.5,lineHeight:1.5,whiteSpace:"pre-wrap",wordBreak:"break-word",color:"rgba(244,237,216,.6)"}}>{_stripMd(profile.resumeText)}</div></div>
          <div style={{flex:1,minWidth:0}}><div style={{fontSize:9,textTransform:"uppercase",letterSpacing:.5,fontFamily:"'Cinzel',serif",marginBottom:5,color:"#7ecfb3"}}>Tailored — editable &#9998;</div><div ref={editRef} contentEditable suppressContentEditableWarning onInput={e=>setEdited(e.currentTarget.innerText)} style={{background:"rgba(0,0,0,.28)",border:"1px solid rgba(126,207,179,.3)",borderRadius:8,padding:"9px 11px",maxHeight:wide?360:230,overflowY:"auto",fontSize:10.5,lineHeight:1.5,whiteSpace:"pre-wrap",wordBreak:"break-word",color:"rgba(244,237,216,.9)",outline:"none"}}/></div>
        </div>
      </div>
      <button onClick={dl} style={primaryBtn}>⤓ Download {unedited?"tailored resume (.docx)":"with your edits (.docx)"}</button></>}
      <button onClick={()=>{setMd(null);setOpen(true);}} style={{width:"100%",background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.2)",color:"#c9a84c",fontSize:10.5,cursor:"pointer",marginTop:7,padding:"7px",borderRadius:8,fontFamily:"inherit"}}>Adjust keywords &amp; retry{remaining!==null?` (${remaining} left)`:""}</button>
      <div style={{fontSize:9.5,color:"rgba(244,237,216,.4)",marginTop:9,lineHeight:1.5}}>{kept?"Also kept in Saved → Generated Resumes. ":"Download it to keep it. "}Always review before applying; the AI only rephrases your real experience, but you know your background best.</div>
    </div>}
  </div>;
}

function ScoreBreakdownPanel({job,profile,isPlus,isPremium,onClose,inline}){
  const match=computeMatchScore(job,profile);
  const scoreColor=match?(match.score>=7.5?"#7ecfb3":match.score>=5?"#c9a84c":match.score>=3?"#e8a070":"#c0703a"):"#c9a84c";
  return <div style={inline?{position:"relative",width:"100%",background:"rgba(16,10,22,.95)",border:"1px solid rgba(201,168,76,.35)",borderRadius:10,padding:"16px 14px"}:{position:"fixed",top:96,right:16,left:"auto",width:"min(46vw,720px)",maxHeight:"calc(100vh - 112px)",overflowY:"auto",overscrollBehavior:"contain",zIndex:60,background:"rgba(16,10,22,.97)",backdropFilter:"blur(24px)",border:"1px solid rgba(201,168,76,.3)",borderRadius:14,padding:20,boxShadow:"0 24px 70px rgba(0,0,0,.7)"}}>
    <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:12}}>
      <div style={{display:"flex",alignItems:"center",gap:8}}><I.Target s={16} c="#c9a84c"/><span style={{fontFamily:"'Cinzel',serif",fontSize:14,fontWeight:700,color:"#f0d080",letterSpacing:.5}}>Match Breakdown</span></div>
      <button onClick={onClose} title="Close" style={{background:"none",border:"none",color:"rgba(244,237,216,.4)",cursor:"pointer",fontSize:20,lineHeight:1}}>×</button>
    </div>
    <div style={{marginBottom:14,paddingBottom:12,borderBottom:"1px solid rgba(201,168,76,.12)"}}>
      <div style={{fontSize:13,fontWeight:700,color:"#f4edd8",lineHeight:1.3}}>{job.title}</div>
      <div style={{fontSize:11,color:"rgba(244,237,216,.5)",marginTop:2}}>{job.company}{job.location?` · ${job.location}`:""}</div>
    </div>
    {!isPlus ?
      <div style={{textAlign:"center",padding:"24px 10px"}}>
        <div style={{display:"flex",justifyContent:"center",marginBottom:10}}><I.Lock s={26} c="#c9a84c"/></div>
        <div style={{fontFamily:"'Cinzel',serif",fontSize:13,fontWeight:700,color:"#f0d080",marginBottom:6}}>Plus Feature</div>
        <div style={{fontSize:11.5,color:"rgba(244,237,216,.55)",lineHeight:1.5}}>Upgrade to Plus to see your full match breakdown — which skills and keywords you're missing, and how to improve for this role.</div><div style={{marginTop:9}}><UpgradeLink label="Upgrade now"/></div><TourButton id="match-breakdown"/>
      </div>
    : !match ?
      <div style={{fontSize:12,color:"rgba(244,237,216,.55)",lineHeight:1.6,padding:"10px 0"}}>Add more to your profile — Key Skills, Experience Level, and Work History — to see how you match this role.</div>
    :
      <>
        <div style={{display:"flex",alignItems:"baseline",justifyContent:"space-between",marginBottom:16}}>
          <span style={{fontFamily:"'Cinzel',serif",fontSize:13,fontWeight:700,color:scoreColor}}>{match.rating}</span>
          <span><span style={{fontSize:26,fontWeight:800,color:scoreColor,fontFamily:"'Cinzel',serif"}}>{match.score.toFixed(1)}</span><span style={{fontSize:12,color:"rgba(244,237,216,.4)"}}> / 10</span></span>
        </div>
        <div style={{fontSize:9,color:"rgba(201,168,76,.7)",textTransform:"uppercase",letterSpacing:.6,fontFamily:"'Cinzel',serif",marginBottom:9}}>Factors<TourAnchor id="match-breakdown"/></div>
        <div data-tour="mb-factors" style={{display:"flex",flexDirection:"column",gap:10,marginBottom:16}}>
          {match.factors.map(f=>{const fc=f.pct>=70?"#7ecfb3":f.pct>=45?"#c9a84c":"#e0863a";return <div key={f.name}>
            <div style={{display:"flex",justifyContent:"space-between",fontSize:11,color:"rgba(244,237,216,.75)",marginBottom:3}}><span>{f.name} <span style={{opacity:.45,fontSize:9}}>· {f.weight}%</span></span><span style={{color:fc,fontWeight:700}}>{f.pct}%</span></div>
            <div style={{height:6,borderRadius:4,background:"rgba(244,237,216,.1)",overflow:"hidden"}}><div style={{height:"100%",width:`${Math.max(2,f.pct)}%`,background:fc,borderRadius:4,transition:"width .3s"}}/></div>
          </div>;})}
        </div>
        {(match.matchedSkills.length>0||match.missingSkills.length>0)&&<div data-tour="mb-skills" style={{display:"flex",gap:10,marginBottom:16}}>
          <div style={{flex:1,minWidth:0}}>
            <div style={{fontSize:9,color:"rgba(126,207,179,.9)",textTransform:"uppercase",letterSpacing:.6,fontFamily:"'Cinzel',serif",marginBottom:7}}>✓ Matching</div>
            {match.matchedSkills.length?<div style={{display:"flex",flexWrap:"wrap",gap:4}}>{match.matchedSkills.map(s=><span key={s} style={{background:"rgba(126,207,179,.12)",border:"1px solid rgba(126,207,179,.35)",color:"#7ecfb3",borderRadius:12,fontSize:10,padding:"2px 8px"}}>{s}</span>)}</div>:<div style={{fontSize:10,color:"rgba(244,237,216,.3)"}}>None yet</div>}
          </div>
          <div style={{flex:1,minWidth:0}}>
            <div style={{fontSize:9,color:"rgba(224,110,90,.95)",textTransform:"uppercase",letterSpacing:.6,fontFamily:"'Cinzel',serif",marginBottom:7}}>Missing</div>
            {match.missingSkills.length?<div style={{display:"flex",flexWrap:"wrap",gap:4}}>{match.missingSkills.map(s=><span key={s} style={{background:"rgba(224,90,58,.1)",border:"1px solid rgba(224,90,58,.3)",color:"#e0705a",borderRadius:12,fontSize:10,padding:"2px 8px",textDecoration:"line-through"}}>{s}</span>)}</div>:<div style={{fontSize:10,color:"rgba(244,237,216,.3)"}}>None</div>}
          </div>
        </div>}
        {match.notes.length>0&&<div data-tour="mb-improve" style={{marginBottom:14}}>
          <div style={{fontSize:9,color:"rgba(201,168,76,.7)",textTransform:"uppercase",letterSpacing:.6,fontFamily:"'Cinzel',serif",marginBottom:8}}>How to Improve</div>
          {match.notes.map((n,i)=><div key={i} style={{display:"flex",gap:7,fontSize:11.5,color:"rgba(244,237,216,.65)",lineHeight:1.5,marginBottom:8}}><span style={{color:"#c9a84c",flexShrink:0}}>›</span><span>{n}</span></div>)}
        </div>}
        <div style={{fontSize:10,color:"rgba(244,237,216,.35)",lineHeight:1.5,borderTop:"1px solid rgba(201,168,76,.1)",paddingTop:10}}>An estimate comparing your profile to this posting — one signal among many, not a guarantee. A lower score doesn't mean you shouldn't apply.</div>
        {isPremium?<TailorResume job={job} profile={profile} missingSkills={match.missingSkills} wide={true}/>:<div style={{marginTop:14,paddingTop:12,borderTop:"1px solid rgba(201,168,76,.15)",textAlign:"center"}}><div style={{fontSize:11,color:"rgba(244,237,216,.55)",lineHeight:1.5}}><b style={{color:"#f0d080"}}>✦ AI resume tailoring</b> (Premium) rewrites your resume around this role's missing keywords.</div><TourButton id="resume-tailor"/></div>}
      </>
    }
  </div>;
}

function ATSPill({ats,onClick}){
  if(!ats)return null;
  const{score,potential}=ats;
  const col=score>=70?"#7ecfb3":score>=45?"#c9a84c":"#e07060";
  const bg=score>=70?"rgba(126,207,179,.1)":score>=45?"rgba(201,168,76,.1)":"rgba(192,50,26,.1)";
  const br=score>=70?"rgba(126,207,179,.3)":score>=45?"rgba(201,168,76,.3)":"rgba(192,50,26,.3)";
  return <button onClick={onClick} title={`ATS Match: ${score}/100 — click AI Apply to improve`} style={{display:"inline-flex",alignItems:"center",gap:3,background:bg,border:`1px solid ${br}`,color:col,borderRadius:20,padding:"2px 9px",cursor:"pointer",flexShrink:0,marginLeft:"auto",fontFamily:"'Cinzel',serif"}}>
    <span style={{fontSize:12,fontWeight:800,lineHeight:1}}>{score}</span>
    <span style={{fontSize:9,opacity:.7}}>ATS</span>
    {potential>score&&<span style={{fontSize:9,opacity:.55,borderLeft:`1px solid ${col}`,paddingLeft:4,marginLeft:2}}>↑{potential}</span>}
  </button>;
}

// ── JOB CARD ──────────────────────────────────────────────────────────────────
// Placeholder shown where the job list goes while the board loads: rows shaped like the real
// region → studio rows, gently pulsing, with a thin progress line on top.
// The moment loading ends. One band of light travels down the window, but it's only drawn inside the
// page's own pieces: each gets a small window onto the same moving band, so together they read as a
// single wave. Every skeleton bar turns into the real thing as the light reaches it.
const WAVE_MS=1400, WAVE_H=280; // keep in step with .mq-band
function _runWave(){
  const vh=window.innerHeight||1, box=document.createElement("div"), put=(cls,r,radius)=>{ const g=document.createElement("div"); g.className=cls; g.style.left=r.left+"px"; g.style.top=r.top+"px"; g.style.width=r.width+"px"; g.style.height=r.height+"px"; g.style.borderRadius=radius; box.appendChild(g); return g; };
  box.setAttribute("aria-hidden","true"); box.style.cssText="position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:120";
  const when=(y,lead)=>Math.round(Math.max(0,WAVE_MS*(Math.min(vh,Math.max(0,y))+WAVE_H*.3)/(vh+WAVE_H)-lead))+"ms";
  // keep the bars pulsing in time with the ones they replace
  const beat=document.getAnimations?document.getAnimations().find(a=>a.animationName==="mqskel"):null, ph=beat&&beat.currentTime?-(beat.currentTime%1300)+"ms":"0ms";
  const seen=r=>r.width>0&&r.height>0&&r.bottom>0&&r.top<vh;
  // the rows are measured where they'll settle, not where their entrance starts
  const list=document.querySelector(".mq-reveal"), base=list&&list.parentElement.getBoundingClientRect(), rows=list?[...list.children].map(el=>{ const top=base.top+el.offsetTop; return {el,r:{left:base.left+el.offsetLeft,top,width:el.offsetWidth,height:el.offsetHeight,bottom:top+el.offsetHeight}}; }):[];
  const jobs=[];
  document.querySelectorAll("[data-sk],[data-skbox]>*").forEach(el=>{
    const cs=getComputedStyle(el), kind=el.getAttribute("data-sk"), b=el.getBoundingClientRect(), d=when(b.top+b.height/2,240);
    jobs.push([el,d]); if(el.closest("footer"))return; // the footer was below the fold until now
    for(const r of el.getClientRects()) if(seen(r)) jobs.push([r,d,kind,kind==="t"?"6px":cs.borderRadius,cs.fontSize,cs.lineHeight]);
  });
  document.querySelectorAll(".mq-fade").forEach(el=>{ const b=el.getBoundingClientRect(); jobs.push([el,when(b.top+Math.min(b.height,vh)/2,200)]); });
  document.querySelectorAll(".mq-leave>*>*").forEach(el=>{ const b=el.getBoundingClientRect(); jobs.push([el,when(b.top+Math.min(b.height,90)/2,260)]); });
  rows.forEach(({el,r})=>jobs.push([el,when(r.top+Math.min(r.height,90)/2,220)]));
  const lit=[...document.querySelectorAll("[data-wave],[data-sk=''],[data-skbox]:not(footer *)>*")].filter(el=>el.hasAttribute("data-wave")||!el.parentElement.closest("[data-wave]")).map(el=>[el.getBoundingClientRect(),getComputedStyle(el).borderRadius]).concat(rows.map(({el,r})=>[r,getComputedStyle(el).borderRadius])).filter(([r])=>seen(r));
  for(const [t,d,kind,radius,fs,lh] of jobs){
    if(t instanceof Element){ t.style.setProperty("--d",d); continue; }
    const g=put("mq-ghost",t,radius); g.style.setProperty("--d",d); g.style.setProperty("--ph",ph); if(kind==="lines"){ g.dataset.k="lines"; g.style.fontSize=fs; g.style.lineHeight=lh; } else if(kind==="num")g.dataset.k="num";
  }
  for(const [r,radius] of lit){ const g=put("mq-clip",r,radius), w=document.createElement("div"); w.className="mq-band"; w.style.top=-r.top+"px"; g.appendChild(w); }
  document.body.appendChild(box);
  const off=()=>{ box.remove(); window.removeEventListener("scroll",off); }; window.addEventListener("scroll",off,{passive:true,once:true}); // it's pinned to the window, so let go if the page moves
  return off;
}
function BoardSkeleton({mobile,pct}){
  const bar=(w,h,a)=>({height:h,width:w,borderRadius:h/2,background:`rgba(201,168,76,${a})`,animation:"mqskel 1.3s ease-in-out infinite"});
  const rows=[[["46%","30%"],["58%","22%"],["38%","26%"],["52%","18%"]],[["41%","24%"],["63%","20%"],["49%","28%"]],[["55%","22%"],["36%","30%"]]];
  return <div aria-busy="true" aria-label="Loading jobs" style={{display:"flex",flexDirection:"column",gap:8}}>
    <div style={{display:"flex",alignItems:"center",gap:10,padding:"2px 2px 4px"}}>
      <span style={{fontSize:10.5,color:"rgba(201,168,76,.75)",fontFamily:"'Cinzel',serif",letterSpacing:.4,whiteSpace:"nowrap"}}>Gathering jobs from across the world…</span>
      <div style={{flex:1,height:3,background:"rgba(201,168,76,.1)",borderRadius:3,overflow:"hidden"}}><div style={{height:"100%",width:`${pct||4}%`,background:"linear-gradient(90deg,#c9a84c,#e8613a)",transition:"width .4s ease"}}/></div>
    </div>
    {rows.map((group,g)=><div key={g} style={{border:"1px solid rgba(201,168,76,.14)",borderRadius:12,background:"rgba(201,168,76,.03)",overflow:"hidden"}}>
      <div style={{display:"flex",alignItems:"center",gap:10,padding:mobile?"11px 12px":"12px 14px",borderBottom:"1px solid rgba(201,168,76,.08)"}}>
        <div style={{...bar(18,18,.16),borderRadius:5}}/><div style={bar(g===0?"34%":"26%",12,.2)}/><div style={{flex:1}}/><div style={bar(46,14,.12)}/>
      </div>
      {group.map(([a,b],i)=><div key={i} style={{display:"flex",alignItems:"center",gap:10,padding:mobile?"10px 12px 10px 22px":"10px 14px 10px 30px",animationDelay:`${(g*4+i)*80}ms`}}>
        <span style={{width:6,height:6,borderRadius:"50%",background:"rgba(201,168,76,.25)",flexShrink:0}}/>
        <div style={{flex:1,display:"flex",flexDirection:"column",gap:6}}><div style={bar(a,10,.16)}/><div style={bar(b,7,.08)}/></div>
        <div style={bar(30,12,.1)}/>
      </div>)}
    </div>)}
  </div>;
}

const JobCard = memo(function JobCard({job,user,guest,onRequestLogin,onApplied,onShowBreakdown,isPlus,isPremium,onToggleSave,activeBreakdown,flatView,notifyOn,onToggleNotify,applyCounts}) {
  const [flipped,setFlipped]=useState(false);
  const smallBreak=useIsMobile(1024); // on small screens flip the card instead of the cut-off side panel
  const mobile = useIsMobile();
  const [prompt,setPrompt]=useState(false);
  const [expanded,setExpanded]=useState(false);
  const isApplied=user?.applied?.[job.id];
  const appliedCount=(applyCounts&&applyCounts[`${job.company}|${job.title}|${job.location||""}`])||0;
  const _unver=!!(user&&user.profile&&user.profile.email_verified===false);
  const hasResume=!!(user&&user.profile&&(user.profile.resumeText||"").trim());
  const match=hasResume?computeMatchScore(job,user?.profile):null;
  const scoreColor=match?(match.score>=7.5?"#7ecfb3":match.score>=5?"#c9a84c":match.score>=3?"#e8a070":"#c0703a"):"#888";
  // Does the user have enough profile data to score? (skills/resume/role/experience)
  const hasProfileData=!!(user&&user.profile&&((user.profile.skills||"").trim()||(user.profile.role||"").trim()||(user.profile.workHistory||"").trim()||(user.profile.workBlocks||[]).length||(user.profile.education||"").trim()));
  const [showScoreInfo,setShowScoreInfo]=useState(false);
  const [showShare,setShowShare]=useState(false);
  const [copied,setCopied]=useState(false);
  const [showDisclaimer,setShowDisclaimer]=useState(false);
  const EXP_COLOR={"Entry Level":{bg:"rgba(78,240,197,.1)",br:"rgba(78,240,197,.25)",c:"#4ef0c5"},"Mid Level":{bg:"rgba(124,111,255,.1)",br:"rgba(124,111,255,.25)",c:"#a99fff"},"Senior":{bg:"rgba(255,111,176,.1)",br:"rgba(255,111,176,.25)",c:"#ff6fb0"},"Lead":{bg:"rgba(255,180,50,.1)",br:"rgba(255,180,50,.25)",c:"#ffb432"},"Principal":{bg:"rgba(255,140,80,.1)",br:"rgba(255,140,80,.25)",c:"#ff9a50"},"Director":{bg:"rgba(220,80,255,.1)",br:"rgba(220,80,255,.25)",c:"#dc50ff"}};
  const ec=EXP_COLOR[job.experience]||{bg:"rgba(244,237,216,.06)",br:"rgba(244,237,216,.12)",c:"rgba(244,237,216,.5)"};
  const cmeta=COMPANY_META[job.company]||{};
  const cContact=cmeta.contact?String(cmeta.contact).trim():"";
  const cEmail=cmeta.email&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(cmeta.email).trim())?String(cmeta.email).trim():"";
  const riHref=riLinkToHref(cmeta.registerInterestLink,job.company);
  const isSaved=!!user?.saved?.[job.id];
  const secBtn={textDecoration:"none",display:"inline-flex",alignItems:"center",gap:5,background:"rgba(201,168,76,.05)",border:"1px solid rgba(201,168,76,.2)",color:"#c9a84c",cursor:"pointer",borderRadius:7,padding:mobile?"8px 12px":"7px 13px",fontSize:10.5,fontWeight:600,fontFamily:"'Cinzel',serif",letterSpacing:.3};
  const onApply=()=>{
    track("job_apply_click",{jobKey:`${job.company}|${job.title}|${job.location||""}`,company:job.company,meta:{uid:(user&&user.id)||null}});
    if(job.isEmailApply&&job.applyEmail){
      const subj=job.company==="Break Away Games"?"BreakAway Online Job Posting":`Application: ${job.title} at ${job.company}`;
      const prof=user?.profile||{};
      const tmpl=isPlus?prof.emailTemplate:""; // Plus feature — paused (not deleted) on downgrade
      const map=prof.emailTemplateMap||[];
      const provider=prof.emailProvider||"default";
      // Fill the template; aiBlurb fills any [x] slots mapped to "ai_company".
      const fillBody=(aiBlurb)=>{
        let body="";
        if(tmpl){
          let n=-1;
          body=tmpl.replace(/\[x\]/gi,()=>{
            n++;
            const m=map[n];
            if(m==="company")return job.company;
            if(m==="position")return job.title;
            if(m==="ai_company")return aiBlurb||"";
            if(m&&prof[m])return prof[m];
            return "";
          });
        }
        if(job.emailSpecifics){ body+=(body?"\n\n":"")+`[Reminder — ${job.company} asks you to include: ${job.emailSpecifics}]`; }
        return body;
      };
      const buildUrl=(body)=>{
        const to=encodeURIComponent(job.applyEmail), su=encodeURIComponent(subj), bo=encodeURIComponent(body);
        if(provider==="gmail") return `https://mail.google.com/mail/?view=cm&fs=1&to=${to}&su=${su}&body=${bo}`;
        if(provider==="outlook") return `https://outlook.office.com/mail/deeplink/compose?to=${to}&subject=${su}&body=${bo}`;
        if(provider==="yahoo") return `https://compose.mail.yahoo.com/?to=${to}&subject=${su}&body=${bo}`;
        return `mailto:${job.applyEmail}?subject=${su}&body=${bo}`;
      };
      const attachReminder=()=>{ if(prof.autoAttachResume&&(prof.resumeText||prof.resumeFileName)){ setTimeout(()=>{try{alert("Your draft is open. Don't forget to attach your resume — browsers can't attach it automatically for security reasons.");}catch{}},400); } };
      const usesAI=tmpl&&map.includes("ai_company");
      if(usesAI){
        // Open the window in the click gesture, generate the blurb, then redirect it.
        const w=window.open("","_blank");
        try{ if(w) w.document.write('<body style="background:#0a0608;color:#c9a84c;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0"><div>Generating company info…</div></body>'); }catch(e){}
        (async()=>{
          let blurb="", errMsg="";
          try{
            const { data }=await supabase.auth.getSession();
            const tk=data&&data.session&&data.session.access_token;
            const r=await aiFetch("/api/ai/email-company",{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${tk}`},body:JSON.stringify({company:job.company})});
            const j=await r.json().catch(()=>({}));
            if(r.ok&&j.text){ blurb=j.text; }
            else { errMsg=(j&&j.error)||("Request failed ("+r.status+")"); console.error("email-company failed:",r.status,j); }
          }catch(e){ errMsg="Network error reaching the AI service."; console.error("email-company exception:",e); }
          const url=buildUrl(fillBody(blurb));
          if(!blurb&&errMsg){
            // Surface the reason instead of a silent blank, then open the draft anyway.
            try{ if(w){ w.document.body.innerHTML='<div style="padding:26px;font-family:system-ui,sans-serif;color:#f0d080;background:#0a0608;min-height:100vh;line-height:1.6">AI company info couldn\u2019t be added:<br><b>'+String(errMsg).replace(/[<>&]/g,"")+'</b><br><br>Opening your email draft\u2026</div>'; } }catch(e){}
            setTimeout(()=>{ try{ if(w){ w.location.href=url; } else { window.open(url,"_blank"); } }catch(e){ window.open(url,"_blank"); } }, 3200);
          } else {
            try{ if(w){ w.location.href=url; } else { window.open(url,"_blank"); } }catch(e){ window.open(url,"_blank"); }
          }
          attachReminder();
        })();
      } else {
        window.open(buildUrl(fillBody("")),"_blank");
        attachReminder();
      }
    } else {
      window.open(job.url,"_blank");
    }
    setTimeout(()=>setPrompt(true),2500);
  };
    const confirm=(yes)=>{setPrompt(false);if(yes)onApplied(job);};
  const G="linear-gradient(135deg,#c9a84c,#e8613a)";
  const chip=(children,style={})=><span style={{background:"rgba(201,168,76,.07)",border:"1px solid rgba(201,168,76,.15)",borderRadius:20,fontSize:10,padding:"2px 9px",color:"rgba(244,237,216,.65)",...style}}>{children}</span>;
  return <div style={{perspective:"1400px"}}><div style={{position:"relative",transformStyle:"preserve-3d",transition:"transform .55s ease",transform:flipped?"rotateY(180deg)":"none"}}><div style={{backfaceVisibility:"hidden",WebkitBackfaceVisibility:"hidden",position:flipped?"absolute":"relative",top:0,left:0,width:"100%"}}><div style={{background:"rgba(16,10,22,.6)",border:`1px solid ${isApplied?"rgba(126,207,179,.3)":job.isNew?"rgba(192,50,26,.35)":"rgba(201,168,76,.12)"}`,borderRadius:10,padding:"13px 15px",transition:"all .2s",cursor:"default",position:"relative",boxShadow:activeBreakdown?"0 0 0 2px rgba(201,168,76,.6), 0 6px 26px rgba(201,168,76,.14)":"none"}} onMouseEnter={e=>{e.currentTarget.style.background="rgba(201,168,76,.05)";e.currentTarget.style.transform="translateX(3px)";}} onMouseLeave={e=>{e.currentTarget.style.background="rgba(16,10,22,.6)";e.currentTarget.style.transform="";}}>
    <div style={{display:"flex",gap:12,alignItems:"stretch"}}>
    <div style={{flex:1,minWidth:0}}>
    {/* Company + site */}
    {job.company&&<div style={{display:"flex",alignItems:"center",gap:9,marginBottom:4,flexWrap:"wrap"}}>
      <a href={`/companies/${_companySlug(job.company)}`} target="_blank" rel="noopener" onClick={e=>e.stopPropagation()} style={{textDecoration:"none"}} title={`See all roles at ${job.company}`}><span style={{fontSize:11,fontWeight:700,color:"#c9a84c",fontFamily:"'Cinzel',serif",letterSpacing:.5,textTransform:"uppercase",cursor:"pointer",borderBottom:"1px dotted rgba(201,168,76,.4)"}}>{job.company}</span></a>
      {cmeta.url&&<a href={cmeta.url} target="_blank" rel="noreferrer" title="Open the company's site / careers page" onClick={e=>e.stopPropagation()} style={{textDecoration:"none",display:"inline-flex",alignItems:"center",gap:4,background:"rgba(201,168,76,.07)",border:"1px solid rgba(201,168,76,.22)",color:"#c9a84c",borderRadius:6,padding:"1px 8px",fontSize:9,fontFamily:"'Cinzel',serif",fontWeight:600,letterSpacing:.3}}><I.Globe s={9} c="#c9a84c"/>Site</a>}
      {flatView&&user&&job.company&&<span onClick={e=>{e.stopPropagation();onToggleNotify&&onToggleNotify(job.company);}} title={_unver?"Verify your email from the Account tab to use alerts":(notifyOn?`Alerts on for all ${job.company} jobs — click to turn off`:`Get alerts for new ${job.company} jobs`)} style={{display:"inline-flex",alignItems:"center",cursor:"pointer",background:notifyOn?"rgba(201,168,76,.14)":"rgba(201,168,76,.05)",border:`1px solid ${notifyOn?"rgba(201,168,76,.45)":"rgba(201,168,76,.18)"}`,borderRadius:6,padding:"2px 7px",opacity:_unver?.4:1}}><I.Bell s={10} c={notifyOn?"#c9a84c":"rgba(244,237,216,.55)"} fill={notifyOn?"#c9a84c":"none"}/></span>}
      <span style={{position:"relative",marginLeft:"auto",flexShrink:0,display:"flex",alignItems:"center",gap:6}}>{job.isNew&&<NewBadge/>}{appliedCount>0&&<span title={`${appliedCount} ${appliedCount===1?"person has":"people have"} clicked Apply on this role`} style={{display:"inline-flex",alignItems:"center",gap:3,background:"rgba(126,207,179,.10)",border:"1px solid rgba(126,207,179,.28)",color:"#7ecfb3",borderRadius:20,fontSize:9,fontWeight:700,padding:"2px 7px",letterSpacing:.4,fontFamily:"'Cinzel',serif",whiteSpace:"nowrap"}}><I.Person s={9} c="#7ecfb3"/>{appliedCount} applied</span>}
        <button onClick={e=>{e.stopPropagation(); if(!user){onRequestLogin&&onRequestLogin();return;} onToggleSave&&onToggleSave(job);}} title={_unver?"Verify your email from the Account tab to save jobs":(isSaved?"Remove from saved":"Save this job")} style={{display:"flex",alignItems:"center",justifyContent:"center",width:26,height:26,borderRadius:7,background:isSaved?"rgba(201,168,76,.16)":"rgba(201,168,76,.06)",border:`1px solid ${isSaved?"rgba(201,168,76,.5)":"rgba(201,168,76,.18)"}`,color:"#c9a84c",cursor:_unver?"not-allowed":"pointer",opacity:_unver?.4:1}}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill={isSaved?"#c9a84c":"none"} stroke="#c9a84c" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
        </button>
        <span style={{position:"relative",display:"flex"}}>
          <button onClick={e=>{e.stopPropagation(); if(mobile&&typeof navigator!=="undefined"&&navigator.share){ const _u=(typeof window!=="undefined"?window.location.origin:"")+"/j/"+encodeJob(job); const _t=`${job.title} at ${job.company}${job.location?" · "+job.location:""} — via Main Quest`; track("job_share",{jobKey:`${job.company}|${job.title}|${job.location||""}`,company:job.company,meta:{via:"native"}}); try{navigator.share({title:job.title+" at "+job.company,text:_t,url:_u});}catch(err){} } else { setShowShare(v=>!v); } }} title="Share this job" style={{display:"flex",alignItems:"center",justifyContent:"center",width:26,height:26,borderRadius:7,background:showShare?"rgba(201,168,76,.15)":"rgba(201,168,76,.06)",border:`1px solid ${showShare?"rgba(201,168,76,.4)":"rgba(201,168,76,.18)"}`,color:"#c9a84c",cursor:"pointer"}}>
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg>
        </button>
        {showShare&&<div onClick={e=>e.stopPropagation()} style={{position:"absolute",top:"100%",right:0,marginTop:6,width:184,background:"rgba(20,14,10,.98)",border:"1px solid rgba(201,168,76,.3)",borderRadius:10,padding:6,zIndex:120,boxShadow:"0 10px 28px rgba(0,0,0,.55)",fontFamily:"system-ui,sans-serif"}}>
          {[["Copy link","copy"],["Email","email"],["Share on X","x"],["Share on LinkedIn","linkedin"]].concat(typeof navigator!=="undefined"&&navigator.share?[["More…","native"]]:[]).map(([label,kind])=>(
            <button key={kind} onClick={()=>{
              const u=(typeof window!=="undefined"?window.location.origin:"")+"/j/"+encodeJob(job);
              const text=`${job.title} at ${job.company}${job.location?" · "+job.location:""} — via Main Quest`;
              track("job_share",{jobKey:`${job.company}|${job.title}|${job.location||""}`,company:job.company,meta:{via:kind}});
              if(kind==="copy"){ try{navigator.clipboard.writeText(u);}catch(e){} setCopied(true); setTimeout(()=>setCopied(false),1800); return; }
              if(kind==="email"){ window.location.href=`mailto:?subject=${encodeURIComponent(job.title+" at "+job.company)}&body=${encodeURIComponent(text+"\n\n"+u)}`; }
              else if(kind==="x"){ window.open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(u)}`,"_blank"); }
              else if(kind==="linkedin"){ window.open(`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(u)}`,"_blank"); }
              else if(kind==="native"){ try{navigator.share({title:job.title+" at "+job.company,text,url:u});}catch(e){} }
              setShowShare(false);
            }} style={{display:"block",width:"100%",textAlign:"left",background:"none",border:"none",color:kind==="copy"&&copied?"#7ecfb3":"rgba(244,237,216,.85)",cursor:"pointer",fontSize:12,padding:"8px 10px",borderRadius:6,fontFamily:"inherit"}} onMouseEnter={e=>e.currentTarget.style.background="rgba(201,168,76,.1)"} onMouseLeave={e=>e.currentTarget.style.background="none"}>{kind==="copy"&&copied?"✓ Copied!":label}</button>
          ))}
        </div>}
      </span></span>
    </div>}
    {/* Title row */}
        <div style={{display:"flex",alignItems:"center",gap:7,flexWrap:"wrap",marginBottom:7}}>
      
      <span style={{fontSize:14,fontWeight:600,color:"#f4edd8"}}>{job.title}</span>
      {job.isVolunteer?<span style={{background:"rgba(126,207,179,.12)",border:"1px solid rgba(126,207,179,.3)",color:"#7ecfb3",borderRadius:20,fontSize:10,padding:"2px 9px",fontFamily:"'Cinzel',serif",fontWeight:700}}>Volunteer</span>:job.experience?<span style={{background:ec.bg,border:`1px solid ${ec.br}`,color:ec.c,borderRadius:20,fontSize:10,padding:"2px 9px",fontFamily:"'Cinzel',serif",fontWeight:700,flexShrink:0}}>{job.experience}</span>:null}
      {job.juniorFriendly&&job.experience!=="Entry Level"&&<span title="Early-career friendly: junior title, internship, new-grad wording, or 2 years or less asked for" style={{background:"rgba(126,207,179,.1)",border:"1px solid rgba(126,207,179,.35)",color:"#7ecfb3",borderRadius:20,fontSize:10,padding:"2px 9px",fontFamily:"'Cinzel',serif",fontWeight:700,flexShrink:0}}>Junior-friendly</span>}
      {isApplied&&<span style={{background:"rgba(126,207,179,.12)",border:"1px solid rgba(126,207,179,.3)",color:"#7ecfb3",borderRadius:20,fontSize:10,padding:"2px 9px",fontWeight:600}}><I.Check s={10} c="#7ecfb3"/> Applied</span>}
    </div>
    {/* Meta chips */}
    <div style={{display:"flex",flexWrap:"wrap",gap:5,marginBottom:7}}>
      {job.locationLabel&&job.locationLabel!=="Other"&&chip(<span style={{display:"inline-flex",alignItems:"center",gap:4}}><I.Map s={9} c="rgba(201,168,76,.6)"/>{job.locationLabel}</span>,{background:"rgba(201,168,76,.1)",border:"1px solid rgba(201,168,76,.22)",color:"rgba(244,237,216,.8)"})}
      {chip(job.type)}
      {job.isRemote&&chip("Remote OK",{background:"rgba(126,207,179,.08)",border:"1px solid rgba(126,207,179,.2)",color:"#7ecfb3"})}
      {job.salary&&job.salary!=="Salary not listed"&&chip(job.salary,{background:"rgba(232,97,58,.08)",border:"1px solid rgba(232,97,58,.2)",color:"#e8b070"})}
      {job.postedStr&&chip(`Posted ${job.postedStr}`,{color:"rgba(244,237,216,.4)"})}
    </div>
    {/* Summary */}
    {job.summary&&<p style={{fontSize:12,color:"rgba(244,237,216,.6)",lineHeight:1.5,fontStyle:"italic",margin:"0 0 7px"}}>{job.summary}</p>}
    {/* Email-apply specifics: exactly what the company asks you to include */}
    {job.emailSpecifics&&<div style={{background:"rgba(232,97,58,.08)",border:"1px solid rgba(232,97,58,.25)",borderRadius:8,padding:"8px 11px",margin:"0 0 8px",display:"flex",gap:8,alignItems:"flex-start"}}>
      <span style={{display:"inline-flex",marginTop:1,flexShrink:0}}><I.Send s={12} c="#e8a070"/></span>
      <div><span style={{fontSize:10,fontWeight:700,color:"#e8a070",fontFamily:"'Cinzel',serif",letterSpacing:.3,textTransform:"uppercase"}}>Include in your email</span>
      <p style={{fontSize:12,color:"rgba(244,237,216,.7)",lineHeight:1.5,margin:"2px 0 0"}}>{job.emailSpecifics}</p></div>
    </div>}
    {/* Expand */}
    <button onClick={()=>setExpanded(e=>{if(!e)track("job_view",{jobKey:`${job.company}|${job.title}|${job.location||""}`,company:job.company});return !e;})} style={{background:"none",border:"none",cursor:"pointer",color:"rgba(201,168,76,.55)",fontSize:11,fontFamily:"'Cinzel',serif",display:"flex",alignItems:"center",gap:5,padding:"3px 0",marginBottom:7,letterSpacing:.3}}>
      <span>{expanded?"Hide details":"View description & requirements"}</span>
      <span style={{display:"inline-block",transition:"transform .2s",transform:expanded?"rotate(180deg)":"none",fontSize:13}}>▾</span>
    </button>
    {expanded&&<div style={{background:"rgba(201,168,76,.03)",border:"1px solid rgba(201,168,76,.1)",borderRadius:8,padding:"12px 14px",marginBottom:8}}>
      {job.responsibilities?.length>0&&<><div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:1,color:"#c9a84c",fontFamily:"'Cinzel',serif",marginBottom:6}}>Responsibilities</div>{job.responsibilities.map((r,i)=><div key={i} style={{display:"flex",gap:6,alignItems:"flex-start",marginBottom:4}}><span style={{color:"#c9a84c",fontWeight:700,flexShrink:0}}>›</span><span style={{fontSize:12,color:"rgba(244,237,216,.65)",lineHeight:1.5}}>{r}</span></div>)}</>}
      {job.requirements?.length>0&&<><div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:1,color:"#c9a84c",fontFamily:"'Cinzel',serif",marginBottom:6,marginTop:job.responsibilities?.length>0?10:0}}>Requirements</div>{job.requirements.map((r,i)=><div key={i} style={{display:"flex",gap:6,alignItems:"flex-start",marginBottom:4}}><span style={{color:"#c9a84c",fontWeight:700,flexShrink:0}}>›</span><span style={{fontSize:12,color:"rgba(244,237,216,.65)",lineHeight:1.5}}>{r}</span></div>)}</>}
      {(!job.responsibilities?.length&&!job.requirements?.length)&&<>{job.fullDescription?<p style={{fontSize:12,color:"rgba(244,237,216,.6)",lineHeight:1.6,margin:"0 0 8px",whiteSpace:"pre-wrap"}}>{job.fullDescription}</p>:<p style={{fontSize:12,color:"rgba(244,237,216,.4)",fontStyle:"italic",margin:"0 0 8px"}}>Visit the careers page for the full job description.</p>}<a href={job.url} target="_blank" rel="noreferrer" style={{fontSize:11,color:"#c9a84c",textDecoration:"none",fontFamily:"'Cinzel',serif"}}>View Full Posting →</a></>}
    </div>}
    {/* Apply prompt */}
    {prompt&&user&&<div style={{background:"rgba(201,168,76,.08)",border:"1px solid rgba(201,168,76,.25)",borderRadius:8,padding:"9px 13px",display:"flex",alignItems:"center",gap:8,flexWrap:"wrap",marginBottom:8,fontSize:12,color:"rgba(244,237,216,.7)"}}>
      Did you apply?
      <button onClick={()=>confirm(true)} style={{background:"rgba(126,207,179,.15)",border:"1px solid rgba(126,207,179,.35)",color:"#7ecfb3",cursor:"pointer",borderRadius:6,fontSize:11,padding:"4px 12px",fontFamily:"'Cinzel',serif"}}>Yes!</button>
      <button onClick={()=>confirm(false)} style={{background:"rgba(244,237,216,.05)",border:"1px solid rgba(244,237,216,.1)",color:"rgba(244,237,216,.4)",cursor:"pointer",borderRadius:6,fontSize:11,padding:"4px 12px",fontFamily:"inherit"}}>Not yet</button>
    </div>}
    {prompt&&guest&&<div style={{background:"rgba(201,168,76,.08)",border:"1px solid rgba(201,168,76,.25)",borderRadius:8,padding:"9px 13px",display:"flex",alignItems:"center",gap:8,flexWrap:"wrap",marginBottom:8,fontSize:12,color:"rgba(244,237,216,.7)"}}>
      Sign up or log in to track this application.
      <button onClick={()=>onRequestLogin&&onRequestLogin()} style={{background:"rgba(201,168,76,.18)",border:"1px solid rgba(201,168,76,.4)",color:"#f0d080",cursor:"pointer",borderRadius:6,fontSize:11,padding:"4px 12px",fontFamily:"'Cinzel',serif",fontWeight:700}}>Sign In</button>
      <button onClick={()=>setPrompt(false)} style={{background:"rgba(244,237,216,.05)",border:"1px solid rgba(244,237,216,.1)",color:"rgba(244,237,216,.4)",cursor:"pointer",borderRadius:6,fontSize:11,padding:"4px 12px",fontFamily:"inherit"}}>Dismiss</button>
    </div>}
    {/* Action buttons */}
    <div style={{display:"flex",gap:8,flexWrap:mobile?"nowrap":"wrap",alignItems:"center"}}>
      <button onClick={onApply} style={{background:G,border:"none",color:"#0a0608",cursor:"pointer",borderRadius:7,padding:mobile?"9px 16px":"8px 18px",fontSize:11,fontWeight:800,fontFamily:"'Cinzel',serif",letterSpacing:.5,display:"inline-flex",alignItems:"center",gap:6,flex:"none",justifyContent:"center"}} onMouseEnter={e=>{e.currentTarget.style.transform="translateY(-1px)";e.currentTarget.style.boxShadow="0 4px 16px rgba(201,168,76,.35)";}} onMouseLeave={e=>{e.currentTarget.style.transform="";e.currentTarget.style.boxShadow="";}}>{job.isEmailApply?<><I.Send s={12} c="#0a0608"/>Apply by Email</>:<><I.Arrow s={12} c="#0a0608"/>View &amp; Apply</>}</button>
      {(cContact||cEmail)&&<div style={mobile?{position:"absolute",bottom:12,right:12,zIndex:5,display:"flex",gap:6,flexWrap:"wrap"}:{position:"absolute",bottom:13,right:15,zIndex:4,display:"flex",gap:6,flexWrap:"wrap",justifyContent:"flex-end"}}>
        {cContact&&<a href={cContact.startsWith("http")?cContact:"https://"+cContact} target="_blank" rel="noreferrer" onClick={e=>e.stopPropagation()} title="Company contact page" style={secBtn}><I.Link s={11} c="#c9a84c"/>Contact</a>}
        {cEmail&&<a href={`mailto:${cEmail}?subject=${encodeURIComponent("Inquiry — "+job.title+" at "+job.company)}`} onClick={e=>e.stopPropagation()} title={`Email ${cEmail}`} style={secBtn}><I.Send s={11} c="#c9a84c"/>Email</a>}
      </div>}
    </div>
    </div>
    {/* Match score square */}
    {guest&&!_isOpenAppJob(job)&&<div onClick={e=>{e.stopPropagation();onRequestLogin&&onRequestLogin();}} title="Sign up or log in to access this feature" style={{flexShrink:0,alignSelf:mobile?"flex-start":"stretch",width:mobile?58:66,position:"relative",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:2,background:"rgba(201,168,76,.05)",border:"1px solid rgba(201,168,76,.18)",borderRadius:10,padding:"6px 4px",alignSelf:"flex-start",cursor:"pointer",overflow:"hidden"}} onMouseEnter={e=>{const t=e.currentTarget.querySelector(".gtip");if(t)t.style.opacity=1;}} onMouseLeave={e=>{const t=e.currentTarget.querySelector(".gtip");if(t)t.style.opacity=0;}}>
      <div style={{filter:"blur(5px)",opacity:.5,display:"flex",flexDirection:"column",alignItems:"center"}}>
        <div style={{fontSize:mobile?17:20,fontWeight:800,color:"#c9a84c",fontFamily:"'Cinzel',serif",lineHeight:1}}>8.4</div>
        <div style={{fontSize:8,color:"#c9a84c",opacity:.7,fontFamily:"'Cinzel',serif"}}>/ 10</div>
        <div style={{fontSize:7,color:"rgba(244,237,216,.4)",textTransform:"uppercase",letterSpacing:.5,marginTop:1}}>Match</div>
      </div>
      <div style={{position:"absolute",inset:0,display:"flex",alignItems:"center",justifyContent:"center"}}><I.Lock s={14} c="rgba(201,168,76,.8)"/></div>
      <div className="gtip" style={{position:"absolute",top:"100%",right:0,marginTop:6,width:160,background:"rgba(20,14,10,.98)",border:"1px solid rgba(201,168,76,.4)",borderRadius:8,padding:"8px 10px",fontSize:10,lineHeight:1.4,color:"rgba(244,237,216,.85)",zIndex:100,opacity:0,transition:"opacity .15s",pointerEvents:"none",fontFamily:"system-ui,sans-serif",textAlign:"center"}}>Sign up or log in to access your match score</div>
    </div>}
    {/* Match score square — shows score when profile has data, otherwise a prompt */}
    {user&&!_isOpenAppJob(job)&&<div onClick={e=>{e.stopPropagation(); if(!match){setShowScoreInfo(v=>!v);} else if(smallBreak){setFlipped(true);} else if(onShowBreakdown){onShowBreakdown(job);}}} title="Click for the full match breakdown" style={{flexShrink:0,alignSelf:mobile?"flex-start":"stretch",width:mobile?58:66,position:"relative",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:2,background:match?`${scoreColor}1a`:"rgba(201,168,76,.05)",border:`1px solid ${match?scoreColor+"55":"rgba(201,168,76,.18)"}`,borderRadius:10,padding:"6px 4px",alignSelf:"flex-start",cursor:"pointer"}}>
      {/* Info icon — hover for the disclaimer */}
      <span onMouseEnter={()=>setShowDisclaimer(true)} onMouseLeave={()=>setShowDisclaimer(false)} onClick={e=>{e.stopPropagation();setShowDisclaimer(v=>!v);}} title="What is this?" style={{position:"absolute",top:3,right:3,width:13,height:13,borderRadius:"50%",border:`1px solid ${match?scoreColor:"rgba(201,168,76,.5)"}99`,color:match?scoreColor:"rgba(201,168,76,.7)",fontSize:9,fontWeight:700,display:"flex",alignItems:"center",justifyContent:"center",cursor:"help",fontFamily:"Georgia,serif",lineHeight:1,userSelect:"none"}}>i</span>
      {showDisclaimer&&<div onClick={e=>e.stopPropagation()} style={{position:"absolute",top:"100%",right:0,marginTop:6,width:206,background:"rgba(20,14,10,.98)",border:"1px solid rgba(201,168,76,.3)",borderRadius:8,padding:"9px 11px",fontSize:10.5,lineHeight:1.5,color:"rgba(244,237,216,.8)",zIndex:101,boxShadow:"0 8px 24px rgba(0,0,0,.5)",textAlign:"left",fontFamily:"system-ui,sans-serif",fontStyle:"normal",letterSpacing:0,textTransform:"none"}}>This is an estimated guess comparing the skills and experience in your profile to this job's listed requirements. It's a rough guide only — a lower score doesn't mean you shouldn't apply, and a high score isn't a guarantee. Use it as one signal among many.</div>}
      {showScoreInfo&&<div onClick={e=>e.stopPropagation()} style={{position:"absolute",top:"100%",right:0,marginTop:6,width:258,maxHeight:360,overflowY:"auto",background:"rgba(20,14,10,.98)",border:`1px solid ${match?scoreColor+"55":"rgba(201,168,76,.3)"}`,borderRadius:10,padding:"12px 13px",zIndex:100,boxShadow:"0 8px 24px rgba(0,0,0,.5)",textAlign:"left",fontFamily:"system-ui,sans-serif",fontStyle:"normal",letterSpacing:0,textTransform:"none",overscrollBehavior:"contain"}}>
        {match?(isPlus?<>
          <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:9}}>
            <span style={{fontFamily:"'Cinzel',serif",fontSize:12,fontWeight:700,color:scoreColor}}>{match.rating}</span>
            <span style={{fontSize:12,fontWeight:800,color:scoreColor}}>{match.score.toFixed(1)}/10</span>
          </div>
          <div style={{display:"flex",flexDirection:"column",gap:6,marginBottom:(match.missingSkills.length||match.notes.length)?10:6}}>
            {match.factors.map(f=>{const fc=f.pct>=70?"#7ecfb3":f.pct>=45?"#c9a84c":"#e0863a";return <div key={f.name}>
              <div style={{display:"flex",justifyContent:"space-between",fontSize:10,color:"rgba(244,237,216,.7)",marginBottom:2}}><span>{f.name} <span style={{opacity:.45}}>· {f.weight}%</span></span><span style={{color:fc,fontWeight:700}}>{f.pct}%</span></div>
              <div style={{height:4,borderRadius:3,background:"rgba(244,237,216,.1)",overflow:"hidden"}}><div style={{height:"100%",width:`${Math.max(2,f.pct)}%`,background:fc,borderRadius:3}}/></div>
            </div>;})}
          </div>
          {(match.matchedSkills.length>0||match.missingSkills.length>0)&&<div style={{display:"flex",gap:8,marginBottom:9}}>
            <div style={{flex:1,minWidth:0}}>
              <div style={{fontSize:8.5,color:"rgba(126,207,179,.9)",textTransform:"uppercase",letterSpacing:.5,fontFamily:"'Cinzel',serif",marginBottom:4}}>✓ Matching</div>
              {match.matchedSkills.length?<div style={{display:"flex",flexWrap:"wrap",gap:3}}>{match.matchedSkills.slice(0,6).map(s=><span key={s} style={{background:"rgba(126,207,179,.12)",border:"1px solid rgba(126,207,179,.35)",color:"#7ecfb3",borderRadius:10,fontSize:9,padding:"1px 6px"}}>{s}</span>)}</div>:<div style={{fontSize:9,color:"rgba(244,237,216,.3)"}}>None yet</div>}
            </div>
            <div style={{flex:1,minWidth:0}}>
              <div style={{fontSize:8.5,color:"rgba(224,110,90,.95)",textTransform:"uppercase",letterSpacing:.5,fontFamily:"'Cinzel',serif",marginBottom:4}}>Missing</div>
              {match.missingSkills.length?<div style={{display:"flex",flexWrap:"wrap",gap:3}}>{match.missingSkills.slice(0,6).map(s=><span key={s} style={{background:"rgba(224,90,58,.1)",border:"1px solid rgba(224,90,58,.3)",color:"#e0705a",borderRadius:10,fontSize:9,padding:"1px 6px",textDecoration:"line-through"}}>{s}</span>)}</div>:<div style={{fontSize:9,color:"rgba(244,237,216,.3)"}}>None</div>}
            </div>
          </div>}
          {match.notes.length>0&&<div style={{marginBottom:9}}>
            <div style={{fontSize:9,color:"rgba(201,168,76,.7)",textTransform:"uppercase",letterSpacing:.6,fontFamily:"'Cinzel',serif",marginBottom:5}}>How to improve</div>
            {match.notes.slice(0,3).map((n,i)=><div key={i} style={{fontSize:10,color:"rgba(244,237,216,.62)",lineHeight:1.45,marginBottom:5,display:"flex",gap:5}}><span style={{color:"#c9a84c",flexShrink:0}}>›</span><span>{n}</span></div>)}
          </div>}
          <div style={{fontSize:9.5,color:"rgba(244,237,216,.4)",lineHeight:1.45,borderTop:"1px solid rgba(201,168,76,.12)",paddingTop:8}}>An estimate comparing your profile to this posting — one signal among many, not a guarantee.</div>
          <TailorResume job={job} profile={user&&user.profile} missingSkills={match.missingSkills} wide={false}/>
        </>:<div style={{textAlign:"center",padding:"6px 4px"}}><div style={{display:"flex",justifyContent:"center",marginBottom:8}}><I.Lock s={20} c="#c9a84c"/></div><div style={{fontFamily:"'Cinzel',serif",fontSize:12,fontWeight:700,color:"#f0d080",marginBottom:5}}>Premium Feature</div><div style={{fontSize:10,color:"rgba(244,237,216,.55)",lineHeight:1.5}}>Upgrade to see your full match breakdown and what to improve.</div><div style={{marginTop:8}}><UpgradeLink label="Upgrade now" size={11}/></div><TourButton id="match-breakdown"/></div>):<div style={{fontSize:10.5,lineHeight:1.5,color:"rgba(244,237,216,.8)"}}>This compares the skills and experience in your profile to this job's listed requirements. It's a rough guide only — a lower score doesn't mean you shouldn't apply.</div>}
      </div>}
      {match?<>
        <div style={{fontSize:mobile?17:20,fontWeight:800,color:scoreColor,fontFamily:"'Cinzel',serif",lineHeight:1}}>{match.score.toFixed(1)}</div>
        <div style={{fontSize:8,color:scoreColor,opacity:.7,fontFamily:"'Cinzel',serif",letterSpacing:.3}}>/ 10</div>
        <div style={{fontSize:7,color:"rgba(244,237,216,.4)",textTransform:"uppercase",letterSpacing:.5,marginTop:1}}>Match</div>
      </>:<>
        <div style={{fontSize:mobile?17:20,fontWeight:800,color:"rgba(244,237,216,.3)",fontFamily:"'Cinzel',serif",lineHeight:1}}>—</div>
        <div style={{fontSize:7,color:"rgba(201,168,76,.6)",textAlign:"center",lineHeight:1.25,marginTop:2,padding:"0 1px"}}>Upload a resume to see your match score</div>
      </>}
    </div>}
    </div>
  </div></div><div style={{backfaceVisibility:"hidden",WebkitBackfaceVisibility:"hidden",transform:"rotateY(180deg)",position:flipped?"relative":"absolute",top:0,left:0,width:"100%"}}>{flipped&&<ScoreBreakdownPanel job={job} profile={user&&user.profile} isPlus={isPlus} isPremium={isPremium} onClose={()=>setFlipped(false)} inline/>}</div></div></div>;
});

// Lower-cased title/company per job, computed once and reused on every keystroke.
const _mqSearchCache = typeof WeakMap !== "undefined" ? new WeakMap() : null;
function _mqSearchText(job){
  if(_mqSearchCache){ const c=_mqSearchCache.get(job); if(c) return c; }
  const t={title:String(job.title||"").toLowerCase(),company:String(job.company||"").toLowerCase()};
  if(_mqSearchCache) _mqSearchCache.set(job,t);
  return t;
}

// Isolated, debounced search box. It keeps its own input state so typing only
// re-renders this small component — the heavy job tree only updates once the
// debounced value is pushed up via onSearch, keeping search smooth.
const SearchBox = memo(function SearchBox({value,onSearch,resetKey}){
  const [local,setLocal]=useState(value||"");
  const timer=useRef(null);
  // The box owns its text. It's replaced only when the search is reset from outside
  // (resetKey changes: Clear All, a notification jumping to a studio…) — never when the
  // board's copy of the term changes, because the board updates at low priority and its
  // copy can be older than what you've typed since.
  const firstReset=useRef(true);
  useEffect(()=>{ if(firstReset.current){ firstReset.current=false; return; } clearTimeout(timer.current); setLocal(value||""); },[resetKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>()=>clearTimeout(timer.current),[]);
  // Results update as you type: a short pause, then a low-priority (interruptible) render.
  const push=(v)=>{ clearTimeout(timer.current); startTransition(()=>onSearch(v.trim())); };
  const onType=(v)=>{ setLocal(v); clearTimeout(timer.current); timer.current=setTimeout(()=>push(v),300); };
  const run=()=>push(local);
  const clear=()=>{ clearTimeout(timer.current); setLocal(""); onSearch(""); };
  return <div style={{flex:1,minWidth:180,display:"flex",gap:6,alignItems:"stretch"}}>
    <div data-sk="" style={{flex:1,position:"relative",borderRadius:8}}>
      <span style={{position:"absolute",left:10,top:"50%",transform:"translateY(-50%)",fontSize:12,opacity:.4,pointerEvents:"none"}}><I.Compass s={12} c="currentColor"/></span>
      <input value={local} onChange={e=>onType(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();run();}else if(e.key==="Escape"&&local){e.preventDefault();clear();}}} placeholder="Search studio or role" enterKeyHint="search" autoComplete="off" style={{width:"100%",boxSizing:"border-box",background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.18)",color:"#f4edd8",borderRadius:8,padding:"8px 32px 8px 32px",fontSize:12,fontFamily:"inherit",outline:"none"}}/>
      {local&&<span onClick={clear} title="Clear search" style={{position:"absolute",right:10,top:"50%",transform:"translateY(-50%)",fontSize:13,color:"rgba(232,97,58,.7)",cursor:"pointer",lineHeight:1,userSelect:"none"}}>✕</span>}
    </div>
    <button data-sk="" onClick={run} title="Search" style={{flexShrink:0,display:"flex",alignItems:"center",justifyContent:"center",background:"rgba(201,168,76,.14)",border:"1px solid rgba(201,168,76,.35)",color:"#f0d080",cursor:"pointer",borderRadius:8,padding:"0 13px"}}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><circle cx="11" cy="11" r="7"/><path d="M20.5 20.5l-4.2-4.2"/></svg>
    </button>
  </div>;
});


// ── FILTER + SORT HELPERS ─────────────────────────────────────────────────────
function CheckGroup({opts,sel,onChange}) {
  const toggle=v=>onChange(sel.includes(v)?sel.filter(x=>x!==v):[...sel,v]);
  return <div style={{display:"flex",flexDirection:"column",gap:3}}>{opts.map(o=><label key={o} onClick={()=>toggle(o)} style={{display:"flex",alignItems:"center",gap:7,padding:"4px 5px",borderRadius:6,cursor:"pointer",userSelect:"none"}} onMouseEnter={e=>e.currentTarget.style.background="rgba(201,168,76,.06)"} onMouseLeave={e=>e.currentTarget.style.background=""}>
    <div style={{width:15,height:15,borderRadius:4,border:`1.5px solid ${sel.includes(o)?"#c9a84c":"rgba(201,168,76,.25)"}`,background:sel.includes(o)?"#c9a84c":"rgba(201,168,76,.04)",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0,transition:"all .15s"}}>{sel.includes(o)&&<I.Check s={9} c="#0a0608"/>}</div>
    <span style={{fontSize:12,color:"rgba(244,237,216,.65)"}}>{o}</span>
  </label>)}</div>;
}

// Tag-bubble input: type a role + Enter to add it as a removable bubble. Stores
// the roles as a comma-separated string so the rest of the app (matching,
// résumé parsing) can keep reading profile.role as plain text.
function RoleBubbleInput({value,onChange,placeholder}) {
  const roles=(value||"").split(",").map(s=>s.trim()).filter(Boolean);
  const [draft,setDraft]=useState("");
  const add=()=>{const t=draft.trim();if(!t)return;if(!roles.some(r=>r.toLowerCase()===t.toLowerCase()))onChange([...roles,t].join(", "));setDraft("");};
  const remove=r=>onChange(roles.filter(x=>x!==r).join(", "));
  return <div onClick={e=>{const inp=e.currentTarget.querySelector("input");inp&&inp.focus();}} style={{display:"flex",flexWrap:"wrap",alignItems:"center",gap:6,background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.18)",borderRadius:8,padding:"7px 10px",minHeight:38,cursor:"text"}}>
    {roles.map(r=><span key={r} style={{display:"inline-flex",alignItems:"center",gap:5,background:"rgba(201,168,76,.16)",border:"1px solid rgba(201,168,76,.35)",borderRadius:14,padding:"3px 8px 3px 10px",fontSize:12,color:"#f0d080",fontFamily:"'Cinzel',serif",letterSpacing:.2}}>
      {r}
      <span onClick={e=>{e.stopPropagation();remove(r);}} title="Remove" style={{cursor:"pointer",fontSize:12,color:"rgba(232,97,58,.85)",lineHeight:1,userSelect:"none"}}>✕</span>
    </span>)}
    <input value={draft} onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();add();}else if(e.key==="Backspace"&&!draft&&roles.length){remove(roles[roles.length-1]);}}} onBlur={add} placeholder={roles.length?"":(placeholder||"Type a role and press Enter")} style={{flex:1,minWidth:120,background:"none",border:"none",outline:"none",color:"#f4edd8",fontSize:12,fontFamily:"inherit",padding:"2px 0"}}/>
  </div>;
}

// Position titles, chunked into collapsible categories. Each category has a
// check-all checkbox that toggles every title within it.
function TitleCategoryGroup({sel,onChange}) {
  const toggle=v=>onChange(sel.includes(v)?sel.filter(x=>x!==v):[...sel,v]);
  const [openCats,setOpenCats]=useState({});
  return <div style={{display:"flex",flexDirection:"column",gap:4,maxHeight:280,overflowY:"auto",overflowX:"hidden",paddingRight:2}}>
    {Object.entries(TITLE_CATEGORIES).map(([cat,titles])=>{
      const allOn=titles.every(t=>sel.includes(t));
      const someOn=titles.some(t=>sel.includes(t));
      const open=openCats[cat];
      const toggleCat=()=>{ if(allOn) onChange(sel.filter(t=>!titles.includes(t))); else onChange([...new Set([...sel,...titles])]); };
      return <div key={cat} style={{border:"1px solid rgba(201,168,76,.08)",borderRadius:7,overflow:"hidden",flexShrink:0}}>
        <div style={{display:"flex",alignItems:"center",gap:6,padding:"5px 7px",background:"rgba(201,168,76,.04)"}}>
          <div onClick={toggleCat} title="Toggle all in category" style={{width:14,height:14,borderRadius:4,border:`1.5px solid ${allOn?"#c9a84c":someOn?"rgba(201,168,76,.6)":"rgba(201,168,76,.25)"}`,background:allOn?"#c9a84c":someOn?"rgba(201,168,76,.3)":"rgba(201,168,76,.04)",display:"flex",alignItems:"center",justifyContent:"center",cursor:"pointer",flexShrink:0}}>{allOn&&<I.Check s={8} c="#0a0608"/>}{!allOn&&someOn&&<div style={{width:6,height:2,background:"#0a0608"}}/>}</div>
          <span onClick={()=>setOpenCats(o=>({...o,[cat]:!o[cat]}))} style={{flex:1,minWidth:0,fontSize:10,fontWeight:700,color:"rgba(244,237,216,.7)",fontFamily:"'Cinzel',serif",letterSpacing:.2,cursor:"pointer",whiteSpace:"normal",overflowWrap:"break-word",lineHeight:1.25}}>{cat}</span>
          <span onClick={()=>setOpenCats(o=>({...o,[cat]:!o[cat]}))} style={{cursor:"pointer",display:"inline-flex",flexShrink:0}}><I.Chevron s={10} c="rgba(244,237,216,.4)" dir={open?"up":"down"}/></span>
        </div>
        {open&&<div style={{padding:"3px 6px 5px"}}>
          {titles.map(t=><label key={t} onClick={()=>toggle(t)} style={{display:"flex",alignItems:"center",gap:7,padding:"3px 5px",borderRadius:6,cursor:"pointer",userSelect:"none"}} onMouseEnter={e=>e.currentTarget.style.background="rgba(201,168,76,.06)"} onMouseLeave={e=>e.currentTarget.style.background=""}>
            <div style={{width:14,height:14,borderRadius:4,border:`1.5px solid ${sel.includes(t)?"#c9a84c":"rgba(201,168,76,.25)"}`,background:sel.includes(t)?"#c9a84c":"rgba(201,168,76,.04)",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>{sel.includes(t)&&<I.Check s={8} c="#0a0608"/>}</div>
            <span style={{fontSize:11,color:"rgba(244,237,216,.65)",whiteSpace:"normal",overflowWrap:"break-word",lineHeight:1.25}}>{t}</span>
          </label>)}
        </div>}
      </div>;
    })}
  </div>;
}

function FSection({title,count,children,onClear}) {
  const [open,setOpen]=useState(false);
  return <div style={{border:"1px solid rgba(201,168,76,.1)",borderRadius:10,overflow:"hidden",marginBottom:4,flexShrink:0}}>
    <button onClick={()=>setOpen(o=>!o)} style={{width:"100%",background:"rgba(201,168,76,.05)",border:"none",cursor:"pointer",display:"flex",alignItems:"center",gap:8,padding:"9px 12px",fontFamily:"'Cinzel',serif",color:"rgba(244,237,216,.6)",fontSize:10,fontWeight:600,textTransform:"uppercase",letterSpacing:.8,transition:"background .15s"}} onMouseEnter={e=>e.currentTarget.style.background="rgba(201,168,76,.09)"} onMouseLeave={e=>e.currentTarget.style.background="rgba(201,168,76,.05)"}>
      <span style={{flex:1,textAlign:"left"}}>{title}</span>
      {count>0&&<span style={{background:"#c9a84c",color:"#0a0608",borderRadius:20,fontSize:9,padding:"1px 7px",fontWeight:800}}>{count}</span>}
      <span style={{fontSize:9,color:"rgba(244,237,216,.4)"}}><I.Chevron s={11} c="currentColor" dir={open?"up":"down"}/></span>
      {count>0&&onClear&&<span onClick={e=>{e.stopPropagation();onClear();}} title="Clear this category" style={{fontSize:11,color:"rgba(232,97,58,.7)",cursor:"pointer",padding:"0 2px",lineHeight:1}}>✕</span>}
    </button>
    {open&&<div style={{padding:"8px 10px 10px"}}>{children}</div>}
  </div>;
}

// ── MAIN APP ──────────────────────────────────────────────────────────────────
// US state polygons (Natural Earth, public domain), simplified for the Journey map.
// Each: { name, rings: [[[lon,lat],...]], c: [lon,lat] centroid }
const US_STATES_GEO={"AK":{"name":"Alaska","rings":[[[-139.06,60.0],[-137.59,59.23],[-137.44,58.9],[-136.58,59.15],[-136.32,59.6],[-135.26,59.7],[-133.4,58.41],[-131.82,56.59],[-130.1,56.11],[-130.04,55.3],[-130.85,54.81],[-131.03,56.09],[-132.12,55.57],[-132.21,55.75],[-131.55,56.21],[-132.82,57.06],[-133.47,57.17],[-133.65,57.64],[-133.12,57.57],[-133.54,57.83],[-133.19,57.88],[-134.03,58.07],[-133.88,58.52],[-134.21,58.23],[-134.78,58.45],[-135.36,59.42],[-135.5,59.2],[-135.09,58.25],[-135.9,58.4],[-136.04,58.82],[-135.83,58.9],[-136.15,59.05],[-136.23,58.77],[-136.99,59.03],[-136.06,58.45],[-136.61,58.24],[-139.8,59.55],[-139.51,59.95],[-139.29,59.61],[-138.99,59.84],[-139.43,60.01],[-140.42,59.71],[-141.41,59.9],[-141.41,60.12],[-144.15,60.02],[-144.9,60.34],[-144.69,60.67],[-145.25,60.38],[-145.9,60.48],[-145.67,60.65],[-146.57,60.73],[-146.39,60.81],[-146.6,61.05],[-146.28,61.11],[-147.99,60.95],[-147.75,61.22],[-148.56,60.83],[-148.26,60.68],[-148.64,60.49],[-147.96,60.48],[-148.43,59.99],[-149.4,60.11],[-149.6,59.77],[-149.71,59.92],[-150.93,59.25],[-151.95,59.27],[-151.05,59.77],[-151.85,59.78],[-151.32,60.74],[-150.44,61.02],[-149.08,60.88],[-150.05,61.17],[-149.43,61.5],[-150.95,61.2],[-152.37,60.34],[-153.03,60.3],[-152.66,60.0],[-154.18,59.16],[-153.42,58.96],[-153.44,58.75],[-154.25,58.16],[-156.44,57.36],[-156.63,57.01],[-158.41,56.44],[-158.48,56.08],[-161.18,55.39],[-161.52,55.62],[-162.07,55.14],[-162.63,55.25],[-162.67,55.0],[-163.34,54.84],[-163.28,55.12],[-161.7,55.91],[-160.29,55.81],[-160.54,56.01],[-160.3,56.31],[-158.68,56.79],[-158.32,57.3],[-157.46,57.51],[-157.7,57.68],[-157.61,58.05],[-157.19,58.19],[-157.52,58.42],[-156.81,59.13],[-158.19,58.61],[-158.5,58.85],[-158.08,58.98],[-158.81,58.97],[-158.95,58.4],[-160.36,59.05],[-162.14,58.64],[-161.64,59.11],[-161.98,59.15],[-161.83,59.59],[-162.42,60.28],[-161.95,60.68],[-162.68,60.27],[-162.57,59.99],[-163.91,59.81],[-165.35,60.54],[-164.81,60.89],[-163.73,60.59],[-163.42,60.76],[-163.91,60.85],[-163.59,60.9],[-165.11,60.93],[-164.87,61.11],[-165.57,61.1],[-166.17,61.65],[-165.81,61.7],[-166.08,61.8],[-165.61,61.87],[-165.71,62.1],[-165.19,62.47],[-164.76,62.5],[-164.59,62.71],[-164.79,62.62],[-164.8,62.92],[-164.41,63.22],[-163.29,63.05],[-162.28,63.53],[-160.93,63.66],[-160.99,64.25],[-161.49,64.43],[-160.89,64.8],[-161.76,64.82],[-162.71,64.38],[-163.2,64.65],[-163.14,64.42],[-166.14,64.58],[-166.93,65.16],[-166.16,65.29],[-168.09,65.66],[-164.46,66.59],[-163.64,66.57],[-164.03,66.22],[-163.7,66.08],[-161.03,66.19],[-162.61,66.89],[-162.36,66.95],[-161.59,66.46],[-160.23,66.42],[-161.86,66.7],[-161.72,67.02],[-163.53,67.1],[-164.13,67.61],[-166.79,68.36],[-166.38,68.43],[-166.21,68.89],[-163.54,69.17],[-161.88,70.33],[-162.07,70.16],[-160.12,70.59],[-159.87,70.28],[-159.39,70.52],[-160.08,70.63],[-159.68,70.79],[-157.91,70.86],[-156.47,71.41],[-155.58,71.12],[-156.15,70.93],[-155.97,70.84],[-155.17,71.1],[-154.2,70.8],[-152.3,70.85],[-152.47,70.65],[-151.77,70.56],[-151.94,70.45],[-142.71,70.03],[-141.0,69.65],[-141.0,60.3],[-139.08,60.34],[-139.06,60.0]],[[-171.46,63.64],[-170.43,63.7],[-168.72,63.31],[-169.68,62.96],[-170.53,63.38],[-171.79,63.42],[-171.75,63.7],[-171.46,63.64]],[[-166.14,60.38],[-165.73,60.31],[-165.59,59.91],[-166.15,59.76],[-167.44,60.21],[-166.14,60.38]],[[-152.42,58.36],[-151.98,58.24],[-153.38,58.09],[-152.42,58.36]],[[-134.68,58.16],[-134.24,58.14],[-133.82,57.63],[-134.31,58.03],[-133.91,57.37],[-134.44,57.06],[-134.92,58.35],[-134.68,58.16]],[[-135.73,58.24],[-135.61,57.99],[-134.95,58.02],[-135.34,57.77],[-134.93,57.48],[-135.56,57.67],[-135.91,57.45],[-136.57,57.97],[-135.73,58.24]],[[-152.9,57.82],[-152.22,57.58],[-152.94,57.5],[-152.68,57.35],[-153.97,56.77],[-153.79,56.99],[-154.24,57.14],[-154.34,56.92],[-154.71,57.34],[-154.12,57.65],[-153.69,57.31],[-153.84,57.86],[-152.9,57.82]],[[-134.97,57.35],[-134.62,56.72],[-134.68,56.22],[-135.45,57.25],[-135.81,57.01],[-135.45,57.53],[-134.97,57.35]],[[-133.37,57.0],[-132.95,56.88],[-133.0,56.62],[-133.33,56.83],[-133.18,56.47],[-133.6,56.46],[-133.98,57.01],[-133.37,57.0]],[[-133.99,56.84],[-133.74,56.65],[-134.19,56.08],[-134.08,56.46],[-134.37,56.84],[-133.99,56.84]],[[-132.11,56.11],[-132.37,55.94],[-132.7,56.2],[-132.38,56.5],[-132.11,56.11]],[[-133.57,56.34],[-132.17,55.48],[-132.63,55.47],[-131.98,55.21],[-132.02,54.73],[-133.12,55.33],[-133.03,55.59],[-133.68,55.79],[-133.24,55.92],[-133.74,55.96],[-133.57,56.34]],[[-130.98,55.49],[-131.19,55.21],[-131.45,55.41],[-131.81,55.22],[-131.62,55.83],[-131.27,55.96],[-130.98,55.49]],[[-132.86,54.89],[-132.62,54.89],[-132.71,54.68],[-133.43,55.3],[-132.86,54.89]],[[-163.48,54.98],[-163.08,54.67],[-164.9,54.54],[-164.48,54.91],[-163.48,54.98]],[[-166.62,53.9],[-166.23,53.93],[-166.77,53.48],[-167.81,53.32],[-166.74,53.71],[-167.04,53.94],[-166.62,53.9]],[[-167.96,53.35],[-169.09,52.83],[-168.29,53.5],[-167.83,53.51],[-167.96,53.35]],[[-174.68,52.04],[-175.3,52.02],[-174.02,52.33],[-174.68,52.04]]],"c":[-152.62,61.44]},"AL":{"name":"Alabama","rings":[[[-87.49,30.38],[-88.01,30.23],[-87.79,30.29],[-88.01,30.69],[-88.4,30.37],[-88.2,35.02],[-85.62,35.0],[-84.92,32.29],[-85.01,31.0],[-87.59,31.0],[-87.49,30.38]]],"c":[-87.14,31.51]},"AR":{"name":"Arkansas","rings":[[[-89.7,36.0],[-91.07,33.97],[-91.15,33.02],[-94.04,33.01],[-94.05,33.55],[-94.48,33.65],[-94.62,36.5],[-90.16,36.5],[-90.38,35.99],[-89.7,36.0]]],"c":[-91.94,34.82]},"AZ":{"name":"Arizona","rings":[[[-109.05,31.33],[-111.04,31.32],[-114.84,32.51],[-114.48,32.84],[-114.72,33.33],[-114.51,33.9],[-114.13,34.29],[-114.61,34.91],[-114.74,36.01],[-114.04,36.18],[-114.04,37.0],[-109.05,37.0],[-109.05,31.33]]],"c":[-112.95,34.0]},"CA":{"name":"California","rings":[[[-114.61,34.99],[-114.13,34.32],[-114.7,33.42],[-114.52,32.77],[-117.13,32.53],[-117.47,33.3],[-118.51,34.02],[-120.64,34.58],[-120.66,35.12],[-121.88,36.33],[-121.81,36.85],[-122.5,37.54],[-122.45,37.8],[-122.07,37.48],[-122.31,38.01],[-121.53,38.06],[-122.39,38.14],[-122.52,37.83],[-123.0,37.99],[-122.91,38.2],[-123.7,38.91],[-123.83,39.78],[-124.36,40.37],[-124.07,41.38],[-124.23,42.0],[-120.0,42.0],[-120.0,39.0],[-114.61,34.99]]],"c":[-120.45,37.06]},"CO":{"name":"Colorado","rings":[[[-109.05,37.0],[-109.05,41.0],[-102.03,41.0],[-102.01,37.0],[-109.05,37.0]]],"c":[-106.24,38.6]},"CT":{"name":"Connecticut","rings":[[[-71.8,42.01],[-71.84,41.34],[-73.72,41.1],[-73.48,41.22],[-73.48,42.06],[-71.8,42.01]]],"c":[-72.69,41.62]},"DE":{"name":"Delaware","rings":[[[-75.04,38.46],[-75.71,38.46],[-75.68,39.83],[-75.42,39.82],[-75.57,39.48],[-75.04,38.46]]],"c":[-75.41,39.09]},"FL":{"name":"Florida","rings":[[[-87.49,30.38],[-87.59,31.0],[-85.01,31.0],[-84.88,30.72],[-82.11,30.37],[-81.96,30.81],[-81.5,30.73],[-80.09,26.99],[-80.37,25.33],[-81.11,25.14],[-80.94,25.26],[-81.72,25.98],[-82.01,26.96],[-82.29,26.87],[-82.71,27.5],[-82.4,27.84],[-82.84,27.85],[-82.65,28.89],[-83.69,29.93],[-84.31,30.06],[-85.32,29.68],[-85.6,30.29],[-86.45,30.4],[-86.26,30.49],[-87.2,30.34],[-87.0,30.57],[-87.49,30.38]]],"c":[-83.81,28.95]},"GA":{"name":"Georgia","rings":[[[-85.01,31.0],[-84.92,32.29],[-85.62,35.0],[-83.11,35.0],[-83.36,34.71],[-81.58,33.07],[-80.87,32.03],[-81.5,30.73],[-81.96,30.81],[-82.11,30.37],[-84.88,30.72],[-85.01,31.0]]],"c":[-83.33,32.23]},"HI":{"name":"Hawaii","rings":[[[-156.49,20.93],[-155.99,20.76],[-156.41,20.61],[-156.7,20.95],[-156.49,20.93]],[[-155.58,19.01],[-155.88,19.07],[-156.05,19.75],[-155.83,20.28],[-154.8,19.52],[-155.58,19.01]]],"c":[-155.62,19.44]},"IA":{"name":"Iowa","rings":[[[-91.44,40.38],[-91.73,40.62],[-95.77,40.6],[-96.62,42.73],[-96.6,43.5],[-91.25,43.5],[-91.07,42.79],[-90.15,41.98],[-90.44,41.56],[-91.05,41.37],[-90.95,41.02],[-91.44,40.38]]],"c":[-92.38,41.7]},"ID":{"name":"Idaho","rings":[[[-117.04,48.99],[-116.05,48.99],[-116.05,48.0],[-115.71,47.45],[-114.34,46.66],[-114.53,45.58],[-113.8,45.6],[-112.85,44.4],[-111.37,44.75],[-111.05,44.5],[-111.05,42.0],[-117.02,42.0],[-116.91,44.2],[-117.2,44.44],[-116.48,45.64],[-117.04,46.4],[-117.04,48.99]]],"c":[-115.03,45.8]},"IL":{"name":"Illinois","rings":[[[-91.44,40.38],[-90.95,41.02],[-91.05,41.37],[-90.18,41.88],[-90.65,42.51],[-87.04,42.49],[-87.22,41.76],[-87.52,41.76],[-87.53,38.74],[-88.47,37.09],[-89.41,37.1],[-89.52,37.64],[-90.37,38.25],[-90.13,38.85],[-90.58,38.91],[-91.38,39.75],[-91.44,40.38]]],"c":[-89.7,39.99]},"IN":{"name":"Indiana","rings":[[[-88.04,37.79],[-87.52,38.81],[-87.52,41.76],[-84.8,41.76],[-84.8,38.82],[-85.41,38.73],[-86.02,37.98],[-86.36,38.18],[-86.6,37.87],[-88.04,37.79]]],"c":[-86.51,38.95]},"KS":{"name":"Kansas","rings":[[[-102.01,37.0],[-102.02,40.0],[-95.35,40.0],[-94.93,39.86],[-95.06,39.51],[-94.62,39.12],[-94.62,37.0],[-102.01,37.0]]],"c":[-97.58,38.69]},"KY":{"name":"Kentucky","rings":[[[-89.15,36.99],[-88.47,37.09],[-87.89,37.91],[-86.6,37.87],[-86.36,38.18],[-86.02,37.98],[-85.41,38.73],[-84.8,38.82],[-84.77,39.12],[-83.69,38.65],[-82.88,38.71],[-81.97,37.54],[-83.73,36.59],[-89.45,36.5],[-89.15,36.99]]],"c":[-86.02,37.84]},"LA":{"name":"Louisiana","rings":[[[-94.04,33.01],[-91.15,33.02],[-90.94,32.28],[-91.66,31.0],[-89.74,31.0],[-89.82,30.61],[-89.52,30.19],[-90.23,30.38],[-90.41,30.14],[-89.4,30.05],[-89.72,29.62],[-89.02,29.14],[-89.38,28.98],[-90.16,29.54],[-90.14,29.14],[-90.75,29.13],[-91.89,29.84],[-92.26,29.56],[-93.83,29.73],[-93.53,31.05],[-94.04,32.0],[-94.04,33.01]]],"c":[-91.17,30.56]},"MA":{"name":"Massachusetts","rings":[[[-71.8,42.01],[-73.51,42.08],[-73.25,42.75],[-70.81,42.88],[-70.61,42.62],[-71.05,42.33],[-70.43,41.76],[-70.0,41.83],[-70.11,42.08],[-69.93,41.71],[-71.17,41.49],[-71.39,42.02],[-71.8,42.01]]],"c":[-71.22,42.12]},"MD":{"name":"Maryland","rings":[[[-77.03,38.89],[-78.1,39.68],[-79.49,39.21],[-79.48,39.72],[-75.78,39.72],[-75.71,38.46],[-75.04,38.43],[-75.66,37.95],[-75.86,38.36],[-76.21,38.36],[-76.26,38.6],[-76.0,38.6],[-76.33,38.95],[-75.96,39.59],[-76.57,39.27],[-76.39,38.37],[-76.67,38.54],[-76.34,38.09],[-77.23,38.41],[-77.03,38.89]]],"c":[-76.66,38.8]},"ME":{"name":"Maine","rings":[[[-69.05,47.29],[-68.24,47.35],[-67.81,47.08],[-67.8,45.73],[-67.43,45.6],[-67.47,45.28],[-66.99,44.83],[-68.06,44.38],[-68.45,44.51],[-68.53,44.26],[-68.76,44.57],[-69.23,43.99],[-70.18,43.77],[-70.73,43.07],[-71.08,45.29],[-70.42,45.74],[-70.01,46.71],[-69.36,47.35],[-69.05,47.29]]],"c":[-68.88,45.48]},"MI":{"name":"Michigan","rings":[[[-89.5,48.0],[-88.16,48.23],[-84.88,46.9],[-84.56,46.46],[-84.15,46.54],[-83.98,46.08],[-83.62,46.12],[-83.59,45.82],[-82.55,45.35],[-82.14,43.57],[-83.12,41.95],[-83.46,41.74],[-87.22,41.76],[-87.03,44.09],[-86.26,45.23],[-87.12,45.45],[-87.65,45.12],[-88.15,45.95],[-90.39,46.55],[-89.5,48.0]]],"c":[-85.85,45.45]},"MN":{"name":"Minnesota","rings":[[[-97.23,48.99],[-95.16,48.99],[-95.16,49.37],[-94.94,49.35],[-94.62,48.74],[-93.0,48.61],[-91.52,48.06],[-89.5,48.0],[-89.96,47.29],[-90.65,47.31],[-92.29,46.66],[-92.29,46.08],[-92.9,45.66],[-92.68,45.43],[-92.77,44.73],[-91.38,43.99],[-91.25,43.5],[-96.45,43.5],[-96.45,45.3],[-96.85,45.63],[-96.56,46.14],[-97.23,48.99]]],"c":[-93.67,46.83]},"MO":{"name":"Missouri","rings":[[[-89.7,36.0],[-90.38,35.99],[-90.16,36.5],[-94.62,36.5],[-94.62,39.12],[-95.06,39.51],[-94.93,39.86],[-95.77,40.6],[-91.73,40.62],[-91.38,39.75],[-90.58,38.91],[-90.13,38.85],[-90.37,38.25],[-89.52,37.64],[-89.49,37.21],[-89.15,36.99],[-89.7,36.0]]],"c":[-91.61,38.14]},"MS":{"name":"Mississippi","rings":[[[-88.17,35.0],[-88.4,30.37],[-89.52,30.19],[-89.82,30.61],[-89.74,31.0],[-91.66,31.0],[-90.94,32.28],[-91.21,33.68],[-90.54,34.73],[-90.29,35.0],[-88.17,35.0]]],"c":[-89.86,32.62]},"MT":{"name":"Montana","rings":[[[-114.06,48.99],[-104.03,48.99],[-104.01,45.0],[-111.05,45.0],[-111.05,44.5],[-111.37,44.75],[-112.91,44.42],[-113.8,45.6],[-114.53,45.58],[-114.34,46.66],[-115.7,47.44],[-116.05,48.0],[-116.05,48.99],[-114.06,48.99]]],"c":[-112.36,46.64]},"NC":{"name":"North Carolina","rings":[[[-83.11,35.0],[-84.32,34.99],[-83.87,35.51],[-82.05,36.12],[-81.66,36.61],[-75.97,36.55],[-75.82,36.11],[-76.15,36.28],[-76.56,36.02],[-76.73,36.23],[-76.73,35.96],[-75.74,35.77],[-76.17,35.35],[-77.04,35.53],[-76.51,35.27],[-76.97,35.03],[-76.36,34.94],[-77.41,34.73],[-78.01,33.91],[-78.56,33.88],[-79.65,34.8],[-80.78,34.83],[-81.09,35.16],[-83.11,35.0]]],"c":[-78.77,35.4]},"ND":{"name":"North Dakota","rings":[[[-101.37,48.99],[-97.23,48.99],[-96.56,45.94],[-104.01,45.94],[-104.03,48.99],[-101.37,48.99]]],"c":[-100.76,47.97]},"NE":{"name":"Nebraska","rings":[[[-102.02,40.0],[-102.03,41.0],[-104.02,41.0],[-104.03,43.0],[-97.24,42.86],[-96.38,42.42],[-95.35,40.0],[-102.02,40.0]]],"c":[-100.39,41.28]},"NH":{"name":"New Hampshire","rings":[[[-71.52,45.01],[-71.08,45.29],[-70.78,42.94],[-72.47,42.73],[-72.36,43.59],[-71.52,45.01]]],"c":[-71.62,44.09]},"NJ":{"name":"New Jersey","rings":[[[-75.07,39.98],[-74.73,40.15],[-75.19,40.6],[-74.81,41.3],[-73.91,40.99],[-74.26,40.53],[-73.97,40.4],[-74.08,39.79],[-74.06,39.99],[-74.92,38.94],[-75.52,39.49],[-75.07,39.98]]],"c":[-74.63,40.18]},"NM":{"name":"New Mexico","rings":[[[-109.05,31.33],[-109.05,37.0],[-103.0,37.0],[-103.07,32.0],[-106.67,32.0],[-106.45,31.77],[-108.21,31.78],[-108.21,31.33],[-109.05,31.33]]],"c":[-106.97,32.84]},"NV":{"name":"Nevada","rings":[[[-114.04,37.0],[-114.04,36.18],[-114.74,36.01],[-114.61,34.99],[-120.0,39.0],[-120.0,42.0],[-114.04,42.0],[-114.04,37.0]]],"c":[-115.69,38.02]},"NY":{"name":"New York","rings":[[[-79.76,42.54],[-78.94,42.86],[-79.17,43.47],[-76.82,43.63],[-75.18,44.9],[-73.35,45.01],[-73.25,42.75],[-73.48,41.22],[-73.99,40.75],[-73.93,41.22],[-73.91,40.99],[-74.94,41.47],[-75.35,42.0],[-79.76,42.0],[-79.76,42.54]],[[-72.51,40.99],[-71.9,41.06],[-74.03,40.64],[-72.27,41.15],[-72.51,40.99]]],"c":[-76.11,42.49]},"OH":{"name":"Ohio","rings":[[[-83.12,41.95],[-82.44,41.67],[-80.52,42.32],[-80.52,40.65],[-80.87,39.66],[-82.07,38.96],[-82.39,38.43],[-84.82,39.09],[-84.8,41.7],[-83.12,41.95]]],"c":[-82.47,40.64]},"OK":{"name":"Oklahoma","rings":[[[-94.62,36.5],[-94.48,33.65],[-95.22,33.96],[-96.32,33.71],[-96.93,33.95],[-97.12,33.73],[-100.0,34.59],[-100.0,36.5],[-103.0,36.5],[-103.0,37.0],[-94.62,37.0],[-94.62,36.5]]],"c":[-97.49,35.3]},"OR":{"name":"Oregon","rings":[[[-120.0,42.0],[-124.36,42.12],[-124.54,42.81],[-124.15,43.69],[-123.99,46.22],[-123.04,46.16],[-122.73,45.67],[-122.2,45.59],[-119.02,46.0],[-116.9,46.0],[-116.52,45.72],[-117.2,44.44],[-116.91,44.2],[-117.02,42.0],[-120.0,42.0]]],"c":[-120.57,44.31]},"PA":{"name":"Pennsylvania","rings":[[[-80.52,42.32],[-79.76,42.54],[-79.76,42.0],[-75.35,42.0],[-74.7,41.36],[-75.19,40.69],[-74.73,40.15],[-75.78,39.72],[-80.52,39.72],[-80.52,42.32]]],"c":[-77.68,41.28]},"RI":{"name":"Rhode Island","rings":[[[-71.84,41.34],[-71.8,42.01],[-71.39,42.02],[-71.23,41.71],[-71.84,41.34]]],"c":[-71.62,41.68]},"SC":{"name":"South Carolina","rings":[[[-80.87,32.03],[-81.58,33.07],[-83.36,34.71],[-83.12,35.0],[-81.09,35.16],[-80.78,34.83],[-79.65,34.8],[-78.56,33.88],[-79.94,32.67],[-80.63,32.51],[-80.58,32.29],[-80.8,32.45],[-80.87,32.03]]],"c":[-80.91,33.49]},"SD":{"name":"South Dakota","rings":[[[-96.45,43.5],[-96.48,42.51],[-98.44,43.0],[-104.03,43.0],[-104.01,45.94],[-96.56,45.94],[-96.85,45.63],[-96.45,45.3],[-96.45,43.5]]],"c":[-98.41,44.26]},"TN":{"name":"Tennessee","rings":[[[-85.62,35.0],[-90.29,35.0],[-89.56,36.5],[-81.66,36.61],[-82.05,36.12],[-83.87,35.51],[-84.32,34.99],[-85.62,35.0]]],"c":[-85.37,35.59]},"TX":{"name":"Texas","rings":[[[-94.48,33.65],[-94.05,33.55],[-94.04,32.0],[-93.53,31.05],[-93.71,30.11],[-93.89,29.69],[-94.76,29.38],[-94.53,29.55],[-95.02,29.7],[-94.89,29.37],[-95.85,28.64],[-96.23,28.49],[-96.01,28.63],[-96.64,28.71],[-96.42,28.46],[-97.16,28.14],[-97.44,27.33],[-97.77,27.46],[-97.14,26.03],[-97.36,25.87],[-99.11,26.45],[-99.51,27.55],[-101.38,29.74],[-102.34,29.86],[-103.09,29.04],[-103.42,29.07],[-104.4,29.57],[-104.92,30.58],[-106.67,32.0],[-103.07,32.0],[-103.04,36.5],[-100.0,36.5],[-100.0,34.59],[-99.69,34.42],[-97.15,33.74],[-96.93,33.95],[-96.32,33.71],[-95.22,33.96],[-94.48,33.65]]],"c":[-97.99,30.58]},"UT":{"name":"Utah","rings":[[[-109.05,37.0],[-114.04,37.0],[-114.04,42.0],[-111.05,42.0],[-111.05,41.0],[-109.05,41.0],[-109.05,37.0]]],"c":[-111.05,39.57]},"VA":{"name":"Virginia","rings":[[[-77.12,38.94],[-77.31,38.4],[-76.26,37.89],[-76.49,37.68],[-77.11,38.17],[-76.31,37.57],[-76.45,37.27],[-76.76,37.51],[-76.28,37.05],[-77.25,37.33],[-76.0,36.91],[-75.86,36.55],[-83.67,36.61],[-81.97,37.54],[-81.59,37.21],[-80.37,37.47],[-79.64,38.57],[-79.24,38.48],[-78.32,39.45],[-77.12,38.94]],[[-75.66,37.95],[-75.38,38.02],[-75.93,37.15],[-75.66,37.95]]],"c":[-78.06,37.78]},"VT":{"name":"Vermont","rings":[[[-73.35,45.01],[-71.52,45.01],[-72.36,43.59],[-72.47,42.73],[-73.28,42.81],[-73.35,45.01]]],"c":[-72.72,44.03]},"WA":{"name":"Washington","rings":[[[-122.79,48.99],[-117.04,48.99],[-116.9,46.0],[-122.2,45.59],[-122.73,45.67],[-123.04,46.16],[-124.07,46.28],[-123.89,46.66],[-124.11,46.86],[-123.84,46.96],[-124.14,46.95],[-124.71,48.38],[-122.78,48.14],[-122.66,47.88],[-123.14,47.39],[-122.53,47.92],[-122.58,47.29],[-123.03,47.14],[-122.7,47.11],[-122.35,47.37],[-122.24,48.01],[-122.79,48.99]]],"c":[-122.56,47.31]},"WI":{"name":"Wisconsin","rings":[[[-90.65,42.51],[-91.12,42.88],[-91.32,43.94],[-92.8,44.79],[-92.68,45.43],[-92.9,45.66],[-92.29,46.08],[-92.29,46.66],[-90.65,47.31],[-89.96,47.29],[-90.41,46.59],[-90.12,46.34],[-88.15,45.95],[-87.65,45.12],[-87.12,45.45],[-86.26,45.23],[-87.03,44.09],[-87.04,42.49],[-90.65,42.51]]],"c":[-90.06,45.07]},"WV":{"name":"West Virginia","rings":[[[-81.97,37.54],[-82.59,38.1],[-82.61,38.45],[-80.87,39.66],[-80.64,40.6],[-80.52,39.72],[-79.48,39.72],[-79.49,39.21],[-78.78,39.63],[-77.78,39.49],[-77.84,39.15],[-78.32,39.45],[-79.24,38.48],[-79.64,38.57],[-80.37,37.47],[-81.59,37.21],[-81.97,37.54]]],"c":[-80.22,38.82]},"WY":{"name":"Wyoming","rings":[[[-104.02,41.0],[-111.05,41.0],[-111.05,45.0],[-104.04,45.0],[-104.02,41.0]]],"c":[-106.84,42.6]}};
const CA_PROVINCES_GEO={"AB":{"name":"Alberta","rings":[[[-110.0,48.99],[-114.06,48.99],[-114.73,49.59],[-114.99,50.55],[-118.22,52.39],[-118.8,53.15],[-119.89,53.52],[-120,60.0],[-110.0,60.0],[-110.0,48.99]]],"c":[-115.07,52.62]},"BC":{"name":"British Columbia","rings":[[[-120,60.0],[-119.89,53.52],[-118.8,53.15],[-118.22,52.39],[-114.99,50.55],[-114.73,49.59],[-114.06,48.99],[-123.09,48.99],[-122.88,49.4],[-123.28,49.34],[-123.19,49.68],[-123.53,49.4],[-124.03,49.6],[-123.58,49.68],[-123.83,50.14],[-124.28,49.77],[-124.78,50.02],[-124.86,50.87],[-125.06,50.51],[-126.09,50.5],[-126.45,50.59],[-125.9,50.7],[-126.51,50.68],[-126.52,51.06],[-127.71,51.15],[-127.42,51.61],[-126.69,51.7],[-127.85,51.67],[-127.44,52.36],[-126.71,52.06],[-127.19,52.46],[-127.01,52.84],[-128.1,51.79],[-128.36,52.16],[-128.05,52.91],[-129.17,53.53],[-127.93,53.27],[-128.68,53.55],[-128.53,53.86],[-129.56,53.25],[-130.34,53.72],[-129.63,54.23],[-130.43,54.42],[-129.56,55.46],[-130.09,55.11],[-130.06,56.07],[-131.82,56.59],[-133.4,58.41],[-135.05,59.58],[-136.32,59.6],[-137.44,58.9],[-139.06,60.0],[-120,60.0]],[[-132.66,54.13],[-132.17,53.96],[-132.53,53.65],[-131.67,54.14],[-132.01,53.27],[-132.75,53.31],[-132.43,53.34],[-133.1,54.01],[-132.66,54.13]],[[-128.55,52.94],[-128.68,52.29],[-129.18,52.99],[-129.03,53.28],[-128.55,52.94]],[[-131.75,53.2],[-131.63,52.92],[-131.97,52.88],[-131.22,52.15],[-132.55,53.14],[-131.75,53.2]],[[-127.2,50.64],[-125.48,50.32],[-123.28,48.46],[-125.02,48.71],[-124.81,49.21],[-125.54,48.95],[-126.55,49.42],[-126.13,49.67],[-127.86,50.13],[-127.47,50.58],[-128.35,50.7],[-127.2,50.64]]],"c":[-126.38,52.86]},"MB":{"name":"Manitoba","rings":[[[-88.95,56.85],[-95.15,52.82],[-95.16,48.99],[-101.37,48.99],[-102.0,60.0],[-94.77,60.0],[-94.96,59.07],[-94.29,58.72],[-94.33,58.3],[-94.12,58.74],[-93.18,58.73],[-92.43,57.32],[-92.8,56.92],[-90.9,57.26],[-88.95,56.85]]],"c":[-94.22,56.64]},"NB":{"name":"New Brunswick","rings":[[[-64.03,46.01],[-65.88,45.22],[-67.32,45.15],[-67.8,45.73],[-67.81,47.08],[-69.05,47.29],[-68.11,48.0],[-65.0,47.85],[-64.7,47.72],[-65.32,47.1],[-64.83,47.06],[-64.65,46.36],[-64.03,46.01]]],"c":[-66.04,46.66]},"NL":{"name":"Newfoundland","rings":[[[-57.1,51.44],[-57.1,52.0],[-63.76,52.01],[-64.06,52.49],[-63.41,52.69],[-63.72,53.11],[-64.6,51.6],[-65.14,52.15],[-66.41,52.18],[-66.43,53.01],[-67.07,52.75],[-66.94,53.36],[-67.76,54.06],[-67.6,54.55],[-67.15,54.62],[-67.41,55.07],[-66.72,54.75],[-66.77,55.33],[-65.68,54.74],[-63.7,54.62],[-63.11,55.34],[-64.12,56.3],[-63.6,57.72],[-64.4,58.12],[-63.5,58.75],[-64.85,58.95],[-64.32,59.02],[-64.39,59.51],[-64.82,59.54],[-64.85,60.25],[-63.42,59.19],[-63.94,59.03],[-62.93,58.77],[-63.54,58.33],[-62.61,58.5],[-63.26,58.01],[-61.9,57.86],[-62.5,57.49],[-61.33,57.01],[-61.37,56.68],[-62.5,56.8],[-61.43,56.36],[-61.71,56.23],[-61.45,56.0],[-60.34,55.78],[-60.62,55.06],[-59.76,55.31],[-59.44,55.18],[-59.84,54.81],[-59.26,55.2],[-57.4,54.59],[-60.4,53.65],[-60.1,53.49],[-60.33,53.27],[-57.93,54.1],[-58.19,54.23],[-57.42,54.16],[-57.33,53.47],[-56.52,53.77],[-55.97,53.47],[-55.8,52.64],[-56.32,52.54],[-55.75,52.47],[-56.01,52.39],[-55.7,52.14],[-57.1,51.44]],[[-55.46,51.54],[-56.03,51.33],[-55.8,51.03],[-56.82,49.61],[-56.18,50.11],[-55.5,49.98],[-56.14,49.62],[-55.23,49.51],[-55.35,49.08],[-54.5,49.53],[-53.62,49.32],[-54.11,48.39],[-53.03,48.63],[-53.87,48.02],[-53.67,47.65],[-52.87,48.11],[-53.17,47.51],[-52.65,47.55],[-53.07,46.68],[-53.59,46.64],[-53.6,47.15],[-54.17,46.88],[-53.85,47.44],[-54.19,47.86],[-55.79,46.87],[-54.78,47.66],[-59.26,47.63],[-59.34,47.93],[-58.33,48.52],[-59.17,48.56],[-57.99,48.99],[-58.21,49.39],[-57.79,49.49],[-57.04,51.01],[-55.46,51.54]]],"c":[-62.0,55.14]},"NS":{"name":"Nova Scotia","rings":[[[-64.31,45.84],[-61.96,45.87],[-61.03,45.29],[-64.29,44.55],[-65.34,43.55],[-66.13,43.81],[-66.02,44.56],[-64.45,45.34],[-64.14,45.02],[-63.37,45.36],[-64.91,45.37],[-64.31,45.84]],[[-61.11,45.94],[-60.74,45.75],[-60.3,46.31],[-59.83,45.97],[-61.45,45.72],[-60.49,47.01],[-60.49,46.27],[-61.11,45.94]]],"c":[-64.19,45.03]},"NT":{"name":"Northwest Territories","rings":[[[-110.0,60.0],[-123.82,60.0],[-124.58,60.95],[-126.86,60.77],[-127.17,61.46],[-129.25,62.15],[-129.61,63.06],[-130.13,63.28],[-129.84,63.49],[-130.12,63.79],[-132.59,64.79],[-132.35,65.06],[-132.77,65.2],[-132.19,65.6],[-132.34,65.98],[-133.62,65.97],[-134.06,67.0],[-136.19,67.04],[-136.44,68.9],[-135.23,68.69],[-135.91,69.11],[-134.41,69.68],[-133.88,69.51],[-134.17,69.25],[-129.54,70.11],[-133.42,68.84],[-132.71,68.81],[-131.79,69.43],[-130.97,69.21],[-130.12,69.72],[-128.85,69.75],[-127.68,70.26],[-127.99,70.57],[-125.52,69.35],[-124.56,70.15],[-124.12,69.69],[-124.34,69.36],[-123.03,69.81],[-121.53,69.78],[-120.68,69.57],[-120.68,68.0],[-112.5,65.5],[-110.67,65.5],[-108.97,64.78],[-102.0,64.23],[-102.0,60.0],[-110.0,60.0]],[[-110.0,78.69],[-110.0,78.32],[-113.29,78.33],[-110.0,78.69]],[[-110.0,78.09],[-110.87,77.83],[-110.2,77.52],[-110.89,77.43],[-112.37,77.36],[-113.28,77.81],[-110.0,78.09]],[[-115.55,77.36],[-116.33,77.14],[-115.81,76.94],[-116.25,76.9],[-115.95,76.71],[-117.23,76.28],[-117.99,76.41],[-117.88,76.81],[-118.99,76.14],[-119.58,76.33],[-119.91,75.86],[-122.9,76.13],[-119.09,77.31],[-115.55,77.36]],[[-110.0,75.54],[-110.0,74.85],[-112.52,74.42],[-114.38,74.67],[-111.03,75.23],[-113.71,75.07],[-113.47,75.42],[-114.02,75.43],[-115.73,74.97],[-117.6,75.27],[-115.14,75.68],[-117.16,75.64],[-114.99,75.9],[-116.66,75.96],[-114.78,76.17],[-115.83,76.3],[-114.77,76.51],[-110.0,75.54]],[[-118.33,75.58],[-119.39,75.62],[-117.51,76.1],[-118.33,75.58]],[[-119.74,74.11],[-117.51,74.23],[-115.39,73.5],[-118.96,72.68],[-120.18,72.21],[-120.62,71.51],[-122.84,71.1],[-125.85,71.98],[-123.8,73.77],[-124.7,74.35],[-121.5,74.55],[-119.74,74.11]],[[-110.0,72.98],[-110.0,70.0],[-117.06,70.0],[-116.86,69.65],[-117.16,70.09],[-111.63,70.31],[-113.76,70.69],[-117.59,70.63],[-118.38,70.97],[-115.3,71.49],[-117.94,71.39],[-118.23,71.47],[-117.74,71.66],[-118.99,71.8],[-118.13,72.63],[-114.64,73.37],[-114.05,73.07],[-114.52,72.59],[-113.07,73.0],[-111.27,72.71],[-111.68,72.3],[-110.21,72.66],[-110.66,73.01],[-110.0,72.98]]],"c":[-126.41,66.45]},"NU":{"name":"Nunavut","rings":[[[-94.77,60.0],[-102.0,60.0],[-102.0,64.23],[-108.97,64.78],[-110.67,65.5],[-112.5,65.5],[-120.68,68.0],[-120.68,69.57],[-115.44,68.94],[-113.96,68.4],[-115.43,67.9],[-115.13,67.82],[-110.07,67.99],[-107.99,67.26],[-108.5,67.09],[-107.26,66.4],[-107.75,66.96],[-107.16,66.88],[-107.96,67.82],[-105.75,68.59],[-108.72,68.3],[-106.16,68.92],[-104.49,68.06],[-102.32,67.74],[-98.41,67.81],[-98.63,68.07],[-97.45,67.62],[-97.14,67.8],[-98.19,67.92],[-98.65,68.36],[-95.97,68.25],[-96.37,67.51],[-95.42,67.01],[-96.42,67.05],[-95.79,66.62],[-96.04,66.94],[-95.26,67.26],[-95.65,67.74],[-95.46,68.02],[-93.45,68.62],[-93.85,69.0],[-94.6,68.8],[-93.53,69.48],[-95.96,69.8],[-96.55,70.21],[-95.88,70.55],[-96.55,70.81],[-96.45,71.24],[-95.56,71.34],[-95.87,71.57],[-94.73,71.98],[-93.75,71.74],[-92.95,71.26],[-92.98,70.85],[-91.56,70.18],[-92.32,70.24],[-91.98,70.04],[-92.89,69.67],[-90.42,69.46],[-91.24,69.29],[-90.48,68.88],[-90.25,68.27],[-89.28,69.26],[-88.04,68.81],[-87.83,68.3],[-88.35,68.29],[-88.31,67.95],[-87.36,67.18],[-86.56,67.48],[-85.69,68.67],[-84.87,68.77],[-85.51,69.85],[-82.62,69.69],[-82.23,69.25],[-81.32,69.14],[-81.96,68.88],[-81.28,68.66],[-82.55,68.45],[-81.29,67.5],[-81.39,67.19],[-82.64,66.59],[-83.52,66.37],[-84.85,67.03],[-85.11,66.89],[-83.8,66.24],[-86.71,66.52],[-85.96,66.12],[-87.45,65.34],[-91.41,65.96],[-87.0,65.11],[-88.11,64.18],[-90.04,64.14],[-90.25,63.64],[-93.7,64.15],[-92.16,63.69],[-92.47,63.56],[-90.97,63.44],[-90.7,63.06],[-92.36,62.82],[-91.94,62.59],[-92.55,62.55],[-92.53,62.17],[-93.21,62.36],[-92.91,62.22],[-93.58,61.94],[-93.31,61.77],[-94.76,60.5],[-94.77,60.0]],[[-110.0,74.85],[-110.0,75.54],[-108.91,75.59],[-110.0,76.24],[-109.22,76.79],[-108.47,76.74],[-108.12,76.23],[-108.41,76.09],[-107.72,76.0],[-108.02,75.8],[-106.91,75.68],[-106.4,76.06],[-105.48,75.75],[-106.09,75.09],[-110.0,74.85]],[[-116.86,69.65],[-117.06,70.0],[-110.0,70.0],[-110.0,72.98],[-108.75,72.55],[-107.79,71.63],[-107.31,71.89],[-108.24,73.11],[-108.03,73.35],[-105.62,72.93],[-104.39,71.58],[-104.51,71.06],[-100.91,69.81],[-103.43,69.67],[-103.12,69.2],[-102.15,69.49],[-101.79,69.18],[-102.9,68.82],[-105.11,68.92],[-106.66,69.44],[-109.47,68.68],[-112.86,68.48],[-113.69,69.2],[-116.86,69.65]],[[-83.73,65.8],[-83.23,65.7],[-84.47,66.09],[-83.73,65.8]],[[-84.92,65.26],[-84.5,65.46],[-82.05,64.64],[-81.68,64.21],[-81.89,64.02],[-80.26,63.8],[-81.05,63.46],[-83.3,64.14],[-85.39,63.12],[-85.77,63.7],[-87.18,63.6],[-86.25,64.14],[-85.81,65.83],[-85.24,65.8],[-84.92,65.26]],[[-82.0,62.95],[-83.02,62.21],[-83.91,62.43],[-83.38,62.9],[-82.0,62.95]],[[-79.55,62.41],[-79.27,62.19],[-79.67,61.64],[-80.27,61.82],[-79.55,62.41]],[[-78.94,56.27],[-79.18,55.89],[-79.18,56.21],[-80.01,55.91],[-79.46,56.54],[-79.54,56.18],[-79.27,56.6],[-78.94,56.27]],[[-80.73,52.75],[-82.04,53.05],[-81.14,53.21],[-80.73,52.75]],[[-69.49,83.02],[-66.42,82.93],[-68.47,82.65],[-64.9,82.9],[-61.21,82.34],[-68.69,81.29],[-64.78,81.49],[-72.06,80.12],[-70.56,80.07],[-71.39,79.76],[-76.9,79.51],[-74.53,79.05],[-78.58,79.08],[-74.43,78.72],[-76.42,78.51],[-75.19,78.33],[-78.01,77.95],[-78.49,77.37],[-82.06,77.3],[-78.0,76.85],[-80.8,76.17],[-82.53,76.72],[-82.23,76.47],[-88.4,76.41],[-88.5,76.77],[-88.55,76.42],[-89.57,76.49],[-89.5,76.83],[-88.56,77.07],[-86.81,77.18],[-88.02,77.78],[-84.49,77.37],[-82.6,77.99],[-84.86,77.5],[-85.55,77.93],[-84.22,78.18],[-84.91,78.24],[-84.78,78.53],[-85.59,78.11],[-87.55,78.18],[-86.81,78.77],[-81.75,78.98],[-84.41,79.0],[-83.58,79.05],[-86.42,79.85],[-86.5,80.26],[-83.72,80.23],[-80.48,79.61],[-80.12,79.67],[-82.99,80.32],[-76.86,80.86],[-78.72,80.95],[-76.89,81.43],[-81.01,80.65],[-85.15,80.52],[-86.62,80.63],[-83.29,81.15],[-87.71,80.66],[-89.26,80.91],[-84.94,81.29],[-89.62,81.03],[-89.98,81.12],[-87.6,81.53],[-91.68,81.64],[-88.06,82.1],[-85.04,81.98],[-86.62,82.22],[-84.9,82.45],[-79.42,81.85],[-82.45,82.4],[-80.81,82.59],[-81.01,82.78],[-78.75,82.68],[-80.15,82.91],[-79.89,82.94],[-76.01,82.54],[-75.57,82.61],[-77.12,83.01],[-72.66,82.72],[-73.44,82.95],[-69.49,83.02]],[[-91.89,81.13],[-88.86,80.17],[-87.68,80.37],[-87.92,80.1],[-86.98,79.89],[-87.3,79.58],[-85.04,79.28],[-87.62,78.68],[-88.04,79.0],[-88.25,78.67],[-87.98,78.54],[-88.74,78.58],[-88.82,78.19],[-90.04,78.61],[-89.49,78.17],[-91.41,78.19],[-94.17,78.97],[-91.3,79.37],[-95.1,79.29],[-95.73,79.42],[-94.4,79.74],[-95.86,79.67],[-96.77,80.14],[-94.26,80.19],[-96.39,80.32],[-95.55,80.37],[-96.15,80.55],[-95.93,80.72],[-93.93,80.56],[-95.51,80.84],[-95.27,81.0],[-93.24,81.13],[-94.18,81.34],[-91.89,81.13]],[[-98.79,79.98],[-98.95,79.72],[-100.13,80.0],[-98.79,79.98]],[[-103.43,79.32],[-102.58,78.88],[-101.7,79.08],[-100.01,78.73],[-99.0,78.0],[-99.96,77.79],[-101.07,78.19],[-104.51,78.29],[-105.0,78.52],[-103.37,78.74],[-105.58,79.11],[-103.43,79.32]],[[-96.2,78.53],[-94.92,78.39],[-95.33,78.23],[-94.93,78.08],[-96.99,77.81],[-97.66,78.09],[-96.94,78.15],[-98.05,78.33],[-98.34,78.75],[-96.2,78.53]],[[-95.48,77.79],[-93.13,77.66],[-96.28,77.63],[-95.48,77.79]],[[-94.29,76.91],[-93.21,76.75],[-93.53,76.45],[-91.31,76.68],[-90.54,76.5],[-91.42,76.46],[-89.28,76.3],[-91.41,76.22],[-88.92,75.45],[-82.15,75.83],[-79.66,75.45],[-80.38,75.03],[-79.4,74.92],[-81.94,74.47],[-83.52,74.9],[-83.53,74.59],[-84.43,74.51],[-91.51,74.65],[-92.39,75.26],[-92.19,75.85],[-93.09,76.35],[-95.27,76.26],[-96.9,76.75],[-94.29,76.91]],[[-97.7,76.47],[-97.53,76.11],[-97.89,75.76],[-97.34,75.42],[-97.88,75.42],[-97.66,75.15],[-97.99,75.05],[-100.23,75.01],[-100.73,75.35],[-99.19,75.7],[-102.8,75.6],[-100.97,75.8],[-102.14,76.28],[-101.79,76.45],[-99.87,75.92],[-100.11,76.12],[-99.54,76.15],[-100.89,76.48],[-97.7,76.47]],[[-104.02,76.58],[-103.03,76.43],[-104.6,76.58],[-104.02,76.58]],[[-102.23,76.01],[-103.31,75.76],[-103.04,75.92],[-104.41,76.11],[-102.73,76.31],[-102.23,76.01]],[[-93.54,75.03],[-93.57,74.67],[-94.53,74.64],[-96.6,75.03],[-94.88,75.63],[-93.54,75.03]],[[-93.17,74.16],[-90.35,73.87],[-92.12,72.75],[-94.21,72.76],[-93.54,72.44],[-94.14,72.0],[-95.19,72.03],[-95.63,73.7],[-93.17,74.16]],[[-98.27,73.87],[-99.42,73.9],[-97.66,74.07],[-98.27,73.87]],[[-100.0,73.95],[-97.11,73.79],[-97.63,73.5],[-97.27,73.39],[-98.43,72.96],[-96.54,72.7],[-96.61,71.83],[-98.32,71.85],[-98.2,71.44],[-99.17,71.37],[-102.71,72.76],[-102.2,73.08],[-101.27,72.72],[-100.13,72.91],[-100.54,73.2],[-99.83,73.21],[-101.52,73.49],[-100.52,73.45],[-100.99,73.77],[-100.0,73.95]],[[-86.59,71.01],[-84.82,71.03],[-84.7,71.63],[-85.91,71.99],[-84.28,72.04],[-85.65,72.72],[-84.26,72.8],[-85.45,73.11],[-81.61,73.7],[-80.28,72.77],[-81.23,72.31],[-80.61,72.45],[-80.93,71.91],[-79.83,72.45],[-78.59,71.88],[-78.7,72.35],[-77.52,72.18],[-78.42,72.57],[-76.89,72.72],[-75.07,72.32],[-75.92,71.72],[-74.27,72.04],[-75.2,71.71],[-74.7,71.68],[-75.0,71.22],[-73.87,71.77],[-74.2,71.4],[-71.64,71.52],[-71.19,71.28],[-72.63,70.83],[-70.67,71.05],[-71.89,70.43],[-71.28,70.5],[-71.43,70.13],[-70.08,70.83],[-68.5,70.61],[-70.06,70.04],[-67.86,70.28],[-67.19,69.76],[-69.25,69.51],[-66.68,69.26],[-69.04,69.1],[-67.75,69.04],[-67.88,68.78],[-69.32,68.86],[-66.71,68.45],[-66.92,68.07],[-66.21,68.28],[-66.53,67.85],[-65.94,68.07],[-65.4,67.67],[-64.98,68.04],[-65.02,67.79],[-63.85,67.57],[-64.59,67.32],[-63.04,67.24],[-63.7,66.82],[-62.12,67.05],[-61.3,66.65],[-62.55,66.41],[-61.99,66.04],[-62.62,66.02],[-62.38,65.83],[-62.66,65.64],[-63.46,65.85],[-63.61,64.93],[-65.4,65.76],[-64.45,66.32],[-65.83,66.0],[-65.66,66.2],[-66.99,66.63],[-67.23,66.31],[-67.88,66.47],[-67.35,65.93],[-68.75,66.2],[-67.12,65.44],[-66.7,64.82],[-65.43,64.73],[-65.07,64.44],[-65.58,64.29],[-64.41,63.71],[-64.66,63.25],[-65.19,63.76],[-64.67,62.92],[-65.16,62.93],[-65.11,62.63],[-67.89,63.73],[-67.72,63.42],[-68.91,63.7],[-65.98,62.21],[-66.32,61.87],[-71.35,63.07],[-71.99,63.42],[-71.38,63.58],[-72.5,63.82],[-73.45,64.4],[-73.27,64.58],[-74.06,64.42],[-74.68,64.83],[-74.69,64.5],[-76.86,64.24],[-78.17,64.62],[-77.33,65.45],[-75.45,64.84],[-75.8,65.3],[-73.55,65.49],[-74.42,66.17],[-72.22,67.25],[-73.85,68.7],[-74.42,68.58],[-74.85,69.07],[-76.59,68.7],[-76.56,69.01],[-75.65,69.21],[-79.07,70.6],[-79.41,70.4],[-78.81,70.18],[-79.09,69.93],[-81.65,70.09],[-80.92,69.73],[-85.78,70.04],[-86.4,70.47],[-87.9,70.25],[-89.46,71.06],[-87.14,71.01],[-89.69,71.42],[-90.03,71.95],[-88.71,73.4],[-85.01,73.78],[-86.67,72.76],[-86.22,71.9],[-85.02,71.35],[-86.59,71.01]],[[-79.54,73.65],[-77.21,73.5],[-76.09,72.88],[-79.5,72.76],[-80.86,73.67],[-79.54,73.65]],[[-105.29,72.92],[-106.95,73.51],[-104.59,73.58],[-105.29,72.92]],[[-97.44,69.64],[-95.27,68.83],[-96.6,68.46],[-99.56,69.03],[-98.04,69.46],[-98.08,69.83],[-97.44,69.64]],[[-75.68,68.32],[-75.08,68.17],[-75.2,67.46],[-76.69,67.24],[-77.22,67.51],[-76.74,68.23],[-75.68,68.32]]],"c":[-73.21,68.38]},"ON":{"name":"Ontario","rings":[[[-95.16,49.37],[-95.15,52.82],[-88.95,56.85],[-87.48,56.02],[-85.68,55.6],[-85.22,55.35],[-85.37,55.08],[-82.39,55.07],[-82.29,53.03],[-81.6,52.43],[-81.83,52.22],[-80.66,51.76],[-80.44,51.39],[-80.85,51.13],[-80.27,51.32],[-79.52,50.92],[-79.36,47.02],[-78.78,46.39],[-76.55,45.54],[-74.58,45.63],[-74.34,45.21],[-76.82,43.63],[-78.85,43.58],[-79.17,43.47],[-79.04,42.8],[-82.69,41.68],[-83.15,42.14],[-82.14,43.57],[-82.55,45.35],[-83.98,46.08],[-84.15,46.54],[-88.38,48.3],[-91.52,48.06],[-94.62,48.74],[-95.16,49.37]]],"c":[-83.39,48.96]},"PE":{"name":"Prince Edward Island","rings":[[[-63.81,46.47],[-62.02,46.42],[-62.8,45.97],[-64.4,46.69],[-63.99,47.06],[-63.81,46.47]]],"c":[-63.47,46.51]},"QC":{"name":"Quebec","rings":[[[-66.7,48.02],[-68.11,48.0],[-68.5,47.48],[-69.24,47.46],[-70.69,45.43],[-71.52,45.01],[-74.71,45.0],[-72.11,46.55],[-70.52,47.03],[-68.24,48.63],[-65.52,49.27],[-64.22,48.87],[-64.51,48.84],[-64.35,48.42],[-65.26,48.02],[-66.7,48.02]],[[-64.61,60.31],[-64.82,59.54],[-64.39,59.51],[-64.32,59.02],[-64.85,58.95],[-63.5,58.75],[-64.39,58.14],[-63.6,57.72],[-64.12,56.3],[-63.11,55.34],[-63.7,54.62],[-65.68,54.74],[-66.77,55.33],[-66.72,54.75],[-67.41,55.07],[-67.15,54.62],[-67.6,54.55],[-67.76,54.06],[-66.94,53.36],[-67.07,52.75],[-66.43,53.01],[-66.41,52.18],[-65.14,52.15],[-64.6,51.6],[-63.72,53.11],[-63.41,52.69],[-64.06,52.49],[-63.76,52.01],[-57.1,52.0],[-57.1,51.44],[-58.51,51.3],[-60.08,50.25],[-66.5,50.21],[-67.37,49.35],[-68.28,49.2],[-69.67,48.2],[-71.02,48.46],[-69.77,48.1],[-70.71,47.14],[-74.32,45.53],[-73.97,45.35],[-74.34,45.21],[-74.58,45.63],[-76.41,45.5],[-78.9,46.49],[-79.56,47.48],[-79.52,51.54],[-78.9,51.2],[-78.98,51.77],[-78.45,52.26],[-79.0,54.0],[-79.71,54.67],[-77.78,55.29],[-76.53,56.5],[-76.89,57.76],[-78.52,58.68],[-77.73,59.68],[-77.35,59.58],[-77.29,60.02],[-77.59,60.09],[-77.6,60.83],[-78.18,60.82],[-77.51,61.56],[-78.11,62.32],[-77.37,62.57],[-74.63,62.12],[-73.71,62.47],[-71.64,61.62],[-71.85,61.44],[-71.42,61.16],[-69.5,61.04],[-69.67,60.08],[-70.65,60.03],[-69.73,59.92],[-69.68,59.34],[-69.34,59.3],[-69.53,58.87],[-70.15,58.76],[-68.38,58.74],[-68.36,58.16],[-69.04,57.9],[-68.02,58.49],[-67.68,57.99],[-66.36,58.79],[-66.0,58.43],[-66.04,58.82],[-65.38,59.06],[-65.7,59.21],[-65.48,59.47],[-65.04,59.39],[-65.43,59.78],[-64.61,60.31]],[[-61.8,49.09],[-64.49,49.89],[-62.86,49.71],[-61.8,49.09]]],"c":[-69.68,55.6]},"SK":{"name":"Saskatchewan","rings":[[[-110.0,48.99],[-110.0,60.0],[-102.0,60.0],[-101.37,48.99],[-110.0,48.99]]],"c":[-106.67,53.39]},"YT":{"name":"Yukon","rings":[[[-123.82,60.0],[-139.06,60.0],[-139.08,60.34],[-141.0,60.3],[-141.0,69.65],[-136.44,68.9],[-136.17,67.02],[-134.06,67.0],[-133.62,65.97],[-132.34,65.98],[-132.19,65.6],[-132.77,65.2],[-132.35,65.06],[-132.59,64.79],[-130.12,63.79],[-129.84,63.49],[-130.13,63.28],[-129.61,63.06],[-129.25,62.15],[-127.17,61.46],[-126.86,60.77],[-124.58,60.95],[-123.82,60.0]]],"c":[-132.08,63.69]}};
const STATE_NAME_TO_POSTAL=(()=>{const m={};for(const[pc,s]of Object.entries(US_STATES_GEO))m[s.name.toLowerCase()]=pc;for(const[pc,s]of Object.entries(CA_PROVINCES_GEO))m[s.name.toLowerCase()]=pc;return m;})();

// ── JOURNEY MODE (gamified exploration map) ───────────────────────────────────
// Stage 1: stylized US vector map with fog-of-war. The user's home state starts
// revealed; applying to a job in a state clears its fog. Company pins are
// scattered deterministically within each state. Session-only persistence.

// Deterministic string-seeded PRNG (so pins stay put between renders).
function seededRandStr(seed){
  let h=1779033703^seed.length;
  for(let i=0;i<seed.length;i++){h=Math.imul(h^seed.charCodeAt(i),3432918353);h=h<<13|h>>>19;}
  return ()=>{h=Math.imul(h^h>>>16,2246822507);h=Math.imul(h^h>>>13,3266489909);h=(h^h>>>16)>>>0;return h/4294967296;};
}

// Point-in-polygon (ring is [[lon,lat],...]).
function pointInRing(lon,lat,ring){
  let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const xi=ring[i][0],yi=ring[i][1],xj=ring[j][0],yj=ring[j][1];
    if(((yi>lat)!==(yj>lat))&&(lon<(xj-xi)*(lat-yi)/(yj-yi)+xi))inside=!inside;
  }
  return inside;
}

// Scatter n points inside a state's polygon, deterministically.
function scatterPins(postal,state,n){
  const rings=state.rings; const big=rings.reduce((a,b)=>a.length>b.length?a:b);
  const lons=big.map(p=>p[0]),lats=big.map(p=>p[1]);
  const minX=Math.min(...lons),maxX=Math.max(...lons),minY=Math.min(...lats),maxY=Math.max(...lats);
  const rnd=seededRandStr(postal+"_pins");
  const pts=[]; let tries=0;
  while(pts.length<n&&tries<n*40){
    tries++;
    const lon=minX+rnd()*(maxX-minX), lat=minY+rnd()*(maxY-minY);
    if(rings.some(r=>pointInRing(lon,lat,r))) pts.push([lon,lat]);
  }
  // Fallback: if polygon scatter failed, cluster around centroid.
  while(pts.length<n){ const a=rnd()*6.28,r=rnd()*0.6; pts.push([state.c[0]+Math.cos(a)*r,state.c[1]+Math.sin(a)*r]); }
  return pts;
}

function JourneyMode({user,allJobs,appliedJobs,onGoToJobs}){
  const mobile=useIsMobile();
  // Map projection bounds for the contiguous US (excludes far AK/HI for framing).
  const VIEW={minLon:-125,maxLon:-66,minLat:24,maxLat:50};
  const W=mobile?360:920, H=mobile?260:560;
  const project=(lon,lat)=>{
    const x=((lon-VIEW.minLon)/(VIEW.maxLon-VIEW.minLon))*W;
    const y=H-((lat-VIEW.minLat)/(VIEW.maxLat-VIEW.minLat))*H;
    return [x,y];
  };
  const ringToPath=(ring)=>{
    let d="";
    for(let i=0;i<ring.length;i++){const[x,y]=project(ring[i][0],ring[i][1]);d+=(i===0?"M":"L")+x.toFixed(1)+" "+y.toFixed(1);}
    return d+"Z";
  };

  // Determine the user's home state (from profile location free-text).
  const homeState=useMemo(()=>{
    const loc=(user?.profile?.location||"").toLowerCase();
    if(!loc) return null;
    // Match full state name or postal code.
    for(const[name,pc] of Object.entries(STATE_NAME_TO_POSTAL)){ if(loc.includes(name)) return pc; }
    const words=loc.replace(/[^a-z ]/g," ").split(/\s+/);
    for(const w of words){ if(US_STATES_GEO[w.toUpperCase()]) return w.toUpperCase(); }
    return null;
  },[user]);

  // States revealed by completed applications (session-only for now).
  const exploredFromApps=useMemo(()=>{
    const set=new Set();
    for(const j of appliedJobs){
      const st=(j.state||"").toLowerCase();
      const pc=STATE_NAME_TO_POSTAL[st];
      if(pc) set.add(pc);
    }
    return set;
  },[appliedJobs]);

  // Session-explored states (home + applied). Stored in component state so it
  // updates live; resets on reload (prototype behavior).
  const [explored,setExplored]=useState(()=>{
    const s=new Set(exploredFromApps); if(homeState) s.add(homeState); return s;
  });
  useEffect(()=>{
    setExplored(prev=>{
      const s=new Set(prev); if(homeState)s.add(homeState);
      exploredFromApps.forEach(pc=>s.add(pc)); return s;
    });
  },[homeState,exploredFromApps]);

  // Company counts per state (for pin density), from allJobs grouped by state.
  const stateCompanyCounts=useMemo(()=>{
    const counts={};
    for(const j of allJobs){
      const pc=STATE_NAME_TO_POSTAL[(j.state||"").toLowerCase()];
      if(!pc) continue;
      counts[pc]=counts[pc]||new Set();
      counts[pc].add(j.company||j.companyName||"?");
    }
    const out={}; for(const k in counts) out[k]=counts[k].size; return out;
  },[allJobs]);

  const [hover,setHover]=useState(null);
  const exploredCount=explored.size;
  const totalStates=Object.keys(US_STATES_GEO).filter(pc=>!["AK","HI"].includes(pc)).length;

  return <div style={{display:"flex",flexDirection:"column",gap:14}}>
    {/* Header / progress */}
    <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",flexWrap:"wrap",gap:10}}>
      <div>
        <h2 style={{fontFamily:"'Cinzel Decorative',serif",fontSize:mobile?20:26,fontWeight:700,background:"linear-gradient(135deg,#f0d080,#e8613a)",WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent",letterSpacing:1,margin:0}}>Journey Mode</h2>
        <p style={{fontSize:12,color:"rgba(244,237,216,.5)",margin:"4px 0 0"}}>Explore the realm by applying to quests. Each application lights up new territory.</p>
      </div>
      <div style={{display:"flex",alignItems:"center",gap:8,background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.2)",borderRadius:10,padding:"8px 14px"}}>
        <I.Compass s={18} c="#c9a84c"/>
        <div>
          <div style={{fontSize:9,color:"rgba(244,237,216,.4)",textTransform:"uppercase",letterSpacing:1,fontFamily:"'Cinzel',serif"}}>Territory Explored</div>
          <div style={{fontSize:15,fontWeight:800,color:"#f0d080",fontFamily:"'Cinzel',serif"}}>{exploredCount} / {totalStates}</div>
        </div>
      </div>
    </div>

    {/* The map */}
    <div style={{position:"relative",background:"radial-gradient(ellipse at 50% 40%,rgba(40,28,16,.6),rgba(8,6,8,.9))",border:"1px solid rgba(201,168,76,.25)",borderRadius:16,padding:mobile?8:18,overflow:"hidden"}}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{width:"100%",height:"auto",display:"block"}} onMouseLeave={()=>setHover(null)}>
        <defs>
          <radialGradient id="fogGrad" cx="50%" cy="50%" r="60%">
            <stop offset="0%" stopColor="rgba(20,16,24,.78)"/>
            <stop offset="100%" stopColor="rgba(8,6,10,.93)"/>
          </radialGradient>
          <filter id="pinGlow" x="-80%" y="-80%" width="260%" height="260%">
            <feGaussianBlur stdDeviation="2.2" result="b"/>
            <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
          </filter>
        </defs>

        {/* State shapes */}
        {Object.entries(US_STATES_GEO).map(([pc,st])=>{
          if(["AK","HI"].includes(pc)) return null;
          const isExplored=explored.has(pc);
          const isHover=hover===pc;
          const path=st.rings.map(ringToPath).join(" ");
          return <path key={pc} d={path}
            fill={isExplored?(isHover?"rgba(201,168,76,.22)":"rgba(201,168,76,.13)"):"rgba(30,24,20,.5)"}
            stroke={isExplored?"rgba(201,168,76,.55)":"rgba(201,168,76,.12)"}
            strokeWidth={isHover?1.4:0.7}
            style={{transition:"fill .25s, stroke .25s",cursor:"pointer"}}
            onMouseEnter={()=>setHover(pc)}/>;
        })}

        {/* Company pins — only show in explored states */}
        {Object.entries(US_STATES_GEO).map(([pc,st])=>{
          if(["AK","HI"].includes(pc)||!explored.has(pc)) return null;
          const n=Math.min(stateCompanyCounts[pc]||0, mobile?8:18);
          if(!n) return null;
          const pins=scatterPins(pc,st,n);
          return <g key={pc+"_pins"}>
            {pins.map((p,i)=>{const[x,y]=project(p[0],p[1]);return <circle key={i} cx={x} cy={y} r={mobile?1.5:2}
              fill="#ffcf7a" opacity={0.85} filter="url(#pinGlow)"/>;})}
          </g>;
        })}

        {/* Fog of war over unexplored states */}
        {Object.entries(US_STATES_GEO).map(([pc,st])=>{
          if(["AK","HI"].includes(pc)||explored.has(pc)) return null;
          const path=st.rings.map(ringToPath).join(" ");
          return <path key={pc+"_fog"} d={path} fill="url(#fogGrad)" stroke="rgba(0,0,0,.4)" strokeWidth="0.5"
            style={{cursor:"pointer"}} onMouseEnter={()=>setHover(pc)} onMouseLeave={()=>setHover(null)}/>;
        })}
      </svg>

      {/* Hover label */}
      {hover&&<div style={{position:"absolute",top:mobile?10:16,left:mobile?12:20,background:"rgba(12,9,6,.92)",border:"1px solid rgba(201,168,76,.35)",borderRadius:8,padding:"6px 12px",pointerEvents:"none"}}>
        <div style={{fontSize:12,fontWeight:700,color:"#f0d080",fontFamily:"'Cinzel',serif"}}>{US_STATES_GEO[hover]?.name}</div>
        <div style={{fontSize:10,color:"rgba(244,237,216,.55)"}}>
          {explored.has(hover)
            ?`${stateCompanyCounts[hover]||0} studios discovered`
            :"Unexplored — apply to a quest here to reveal"}
        </div>
      </div>}

      {/* Legend */}
      <div style={{display:"flex",gap:14,flexWrap:"wrap",marginTop:10,paddingTop:10,borderTop:"1px solid rgba(201,168,76,.1)"}}>
        <span style={{display:"flex",alignItems:"center",gap:6,fontSize:10,color:"rgba(244,237,216,.5)"}}><span style={{width:11,height:11,borderRadius:3,background:"rgba(201,168,76,.18)",border:"1px solid rgba(201,168,76,.5)"}}/>Explored</span>
        <span style={{display:"flex",alignItems:"center",gap:6,fontSize:10,color:"rgba(244,237,216,.5)"}}><span style={{width:11,height:11,borderRadius:3,background:"rgba(20,16,24,.85)",border:"1px solid rgba(0,0,0,.4)"}}/>Fog of war</span>
        <span style={{display:"flex",alignItems:"center",gap:6,fontSize:10,color:"rgba(244,237,216,.5)"}}><span style={{width:8,height:8,borderRadius:"50%",background:"#ffcf7a",boxShadow:"0 0 5px #ffcf7a"}}/>Studio</span>
      </div>
    </div>

    {/* Home / empty state prompts */}
    {!homeState&&<div style={{background:"rgba(232,97,58,.08)",border:"1px solid rgba(232,97,58,.25)",borderRadius:10,padding:"12px 16px",fontSize:12.5,color:"rgba(244,237,216,.7)",lineHeight:1.5}}>
      Set your location in your <strong style={{color:"#f0d080"}}>Profile</strong> to reveal your home territory on the map and begin your journey.
    </div>}
    <div style={{display:"flex",justifyContent:"center"}}>
      <button onClick={onGoToJobs} style={{background:"linear-gradient(135deg,#c9a84c,#e8613a)",border:"none",color:"#0a0608",cursor:"pointer",borderRadius:10,padding:"11px 22px",fontSize:13,fontWeight:800,fontFamily:"'Cinzel',serif",letterSpacing:.5,display:"flex",alignItems:"center",gap:8}}>
        <I.Map s={15} c="#0a0608"/>Find Quests to Explore
      </button>
    </div>
  </div>;
}

let __mqBoardCache=null;                 // {jobs,ts} — survives client-side nav, resets on hard refresh
const __MQ_BOARD_TTL=15*60*1000;         // treat an in-memory board younger than 15 min as still good
function __mqFreshBoard(){ return !!(__mqBoardCache && (Date.now()-__mqBoardCache.ts)<__MQ_BOARD_TTL && __mqBoardCache.jobs && Object.keys(__mqBoardCache.jobs).length>0); }
let __mqAuthCache=null; // {user,guest} — remembers who's signed in across client-side nav (this tab only); cleared on hard refresh
function __mqAuthKnown(){ return !!(__mqAuthCache && (__mqAuthCache.user || __mqAuthCache.guest)); }

// Top banner shown to signed-in users who have not verified their email yet.
function VerifyBanner({ onToast }){
  const [busy,setBusy]=useState(false);
  const resend=async()=>{
    setBusy(true);
    try{
      const { data }=await supabase.auth.getSession();
      const tk=data&&data.session&&data.session.access_token;
      const r=await fetch("/api/auth/resend-verification",{method:"POST",headers:{Authorization:`Bearer ${tk}`}});
      const j=await r.json().catch(()=>({}));
      if(r.ok) onToast(j.already?"Your email is already verified.":"Verification email sent — check your inbox (and your spam/junk folder).");
      else onToast(j.error||"Could not send the email. Please try again.");
    }catch(e){ onToast("Could not send the email. Please try again."); }
    setBusy(false);
  };
  return <div style={{position:"fixed",top:0,left:0,right:0,zIndex:420,background:"linear-gradient(90deg,rgba(42,26,12,.98),rgba(30,18,20,.98))",borderBottom:"1px solid rgba(201,168,76,.35)",padding:"9px 16px",display:"flex",alignItems:"center",justifyContent:"center",gap:14,flexWrap:"wrap",boxShadow:"0 4px 20px rgba(0,0,0,.4)"}}>
    <span style={{fontSize:12.5,color:"#f0d080",fontFamily:"'Cinzel',serif",textAlign:"center"}}>Verify your email to unlock features like match scores, AI tools, tracking, and alerts.</span>
    <button onClick={resend} disabled={busy} style={{background:"linear-gradient(135deg,#c9a84c,#f0d080)",border:"none",color:"#0a0608",borderRadius:8,padding:"5px 14px",fontSize:11,fontWeight:800,fontFamily:"'Cinzel',serif",cursor:busy?"default":"pointer",opacity:busy?.6:1,whiteSpace:"nowrap"}}>{busy?"Sending…":"Resend email"}</button>
  </div>;
}

// Early-development / beta notice on the job board (dismissible, remembers via localStorage).
function BetaDisclaimer(){
  const [show,setShow]=useState(false);
  const [full,setFull]=useState(true); // mq_beta_full: phones start collapsed
  useEffect(()=>{ try{ if(window.matchMedia&&window.matchMedia("(max-width: 640px)").matches) setFull(false); }catch(e){} },[]);
  useEffect(()=>{ try{ setShow(localStorage.getItem("mq_beta_dismissed")!=="1"); }catch(e){ setShow(true); } },[]);
  if(!show) return null;
  return <div data-wave="" style={{position:"relative",background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.22)",borderRadius:12,padding:"13px 40px 13px 15px",marginBottom:16}}>
    <div style={{display:"flex",gap:10,alignItems:"flex-start"}}>
      <span data-sk="t" style={{fontSize:15,lineHeight:1,marginTop:1,flexShrink:0}}>⚔️</span>
      <div data-sk="lines" style={{fontSize:12,color:"rgba(244,237,216,.62)",lineHeight:1.6}}>
        <strong style={{color:"#f0d080",fontFamily:"'Cinzel',serif",fontWeight:700}}>Main Quest is in early development.</strong>{full?<> We’re actively adding studios and openings, so the board will keep growing — if a company or role is missing, it’s likely coming soon. Some data may be incomplete or occasionally inaccurate, so always confirm details on the employer’s official page before applying. Features are still being built and refined. Questions, bugs, or a studio you’d like added? Reach us anytime from the <a href="/support" style={{color:"#c9a84c",textDecoration:"none",fontWeight:600}}>Support</a> page. Thanks for questing with us early!</>:<> <button onClick={()=>setFull(true)} style={{background:"none",border:"none",padding:0,color:"#c9a84c",cursor:"pointer",fontSize:12,textDecoration:"underline"}}>Read more</button></>}
      </div>
    </div>
    <button data-sk="t" onClick={()=>{try{localStorage.setItem("mq_beta_dismissed","1");}catch(e){} setShow(false);}} title="Dismiss" style={{position:"absolute",top:8,right:10,background:"transparent",border:"none",color:"rgba(244,237,216,.4)",cursor:"pointer",fontSize:17,lineHeight:1,padding:4}}>×</button>
  </div>;
}

// AI usage bar in the top bar: remaining/40 with a progress bar + reset countdown.
// Plan tiers: basic(0) < plus(1) < premium(2). Admins are treated as premium.
const PLAN_RANK={basic:0,plus:1,premium:2};
function planRank(p){ return PLAN_RANK[p]!=null?PLAN_RANK[p]:0; }
function AnalyticsToggle(){
  const [on,setOn]=useState(false);
  useEffect(()=>{ try{ setOn(getConsent()==="accepted"); }catch(e){} },[]);
  const flip=()=>{ const v=on?"declined":"accepted"; try{ setMqConsent(v); }catch(e){} setOn(!on); };
  return <div style={{marginTop:14,borderTop:"1px solid rgba(201,168,76,.1)",paddingTop:14}}>
    <div style={{fontSize:10,color:"rgba(201,168,76,.6)",textTransform:"uppercase",letterSpacing:.8,fontFamily:"'Cinzel',serif",marginBottom:8}}>Privacy</div>
    <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,padding:"8px 0"}}>
      <div><div style={{fontSize:12.5,fontWeight:500,color:"#f4edd8"}}>Product analytics</div><div style={{fontSize:10.5,color:"rgba(244,237,216,.4)",marginTop:2,lineHeight:1.35}}>Optional, privacy-friendly usage analytics that help us improve Main Quest. Off by default — core features work either way.</div></div>
      <button onClick={flip} style={{width:42,height:24,background:on?"#c9a84c":"rgba(244,237,216,.08)",border:"none",borderRadius:12,cursor:"pointer",position:"relative",flexShrink:0}}><div style={{position:"absolute",width:18,height:18,background:"#f4edd8",borderRadius:"50%",top:3,left:3,transition:"transform .2s",transform:on?"translateX(18px)":"none"}}/></button>
    </div>
    <div style={{fontSize:10,color:"rgba(244,237,216,.3)",marginTop:2}}>Details in our <a href="/privacy" style={{color:"rgba(201,168,76,.6)"}}>Privacy Policy</a>.</div>
  </div>;
}
async function _fetchAiUsage(){ try{ const {data:s}=await supabase.auth.getSession(); const tk=s&&s.session&&s.session.access_token; if(!tk)return null; const r=await fetch("/api/ai/usage",{headers:{Authorization:`Bearer ${tk}`}}); const j=await r.json().catch(()=>null); return r.ok?j:null; }catch(e){ return null; } }
let _aiUse={uid:null,req:null,data:null}; // started before the bar is on screen, so it can appear complete
function _askAiUsage(uid){ if(_aiUse.uid===uid&&_aiUse.req)return; const me={uid,req:null,data:null}; _aiUse=me; me.req=_fetchAiUsage().then(j=>{ me.data=j; return j; }); }
// Same size as the AI uses button, pulsing like the rest of the skeleton.
function PillWait(){ return <span aria-hidden="true" style={{display:"inline-block",flexShrink:0,width:140,height:30,borderRadius:20,background:"rgba(201,168,76,.12)",border:"1px solid rgba(201,168,76,.16)",animation:"mqskel 1.3s ease-in-out infinite"}}/>; }
function AiUsageBar({uid}){
  const [data,setData]=useState(()=>_aiUse.uid===uid?_aiUse.data:null);
  const [failed,setFailed]=useState(false);
  const [open,setOpen]=useState(false);
  const [,setNow]=useState(0);
  const load=async()=>{ const j=await _fetchAiUsage(); if(j)setData(j); return j; };
  useEffect(()=>{ (async()=>{ const early=_aiUse.uid===uid&&_aiUse.req; _aiUse={uid:null,req:null,data:null}; const j=early?await early:null; if(j)setData(j); else if(!(await load()))setFailed(true); })(); const onVis=()=>{ if(!document.hidden) load(); }; document.addEventListener("visibilitychange",onVis); return ()=>document.removeEventListener("visibilitychange",onVis); },[]);
  useEffect(()=>{ if(!open)return; load(); const t=setInterval(()=>setNow(n=>n+1),1000); return ()=>clearInterval(t); },[open]);
  if(!data) return failed?null:<PillWait/>;
  const unlimited=!!(data.unlimited||data.isAdmin);
  const limit=data.limit||40;
  const remaining=unlimited?limit:Math.max(0,limit-(data.used||0));
  const pct=unlimited?100:Math.round((remaining/limit)*100);
  const barColor=unlimited?"linear-gradient(90deg,#7ecfb3,#c9a84c)":pct>50?"linear-gradient(90deg,#c9a84c,#f0d080)":pct>20?"#e8a070":"#c0703a";
  const cd=()=>{ const d=new Date(); const next=new Date(d.getFullYear(),d.getMonth()+1,1,0,0,0,0); let ms=next-d; const days=Math.floor(ms/86400000); ms-=days*86400000; const hrs=Math.floor(ms/3600000); ms-=hrs*3600000; const mins=Math.floor(ms/60000); ms-=mins*60000; const secs=Math.floor(ms/1000); return `${days}d ${hrs}h ${mins}m ${secs}s`; };
  const cdTrial=()=>{ let ms=Number(data.premiumUntil||0)-Date.now(); if(ms<=0)return "0d 0h 0m"; const days=Math.floor(ms/86400000); ms-=days*86400000; const hrs=Math.floor(ms/3600000); ms-=hrs*3600000; const mins=Math.floor(ms/60000); return `${days}d ${hrs}h ${mins}m`; };
  return <div style={{position:"relative",flexShrink:0}} onMouseEnter={()=>setOpen(true)} onMouseLeave={()=>setOpen(false)}>
    <button onClick={()=>setOpen(o=>!o)} title="AI uses this month" style={{display:"flex",alignItems:"center",gap:8,background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.18)",borderRadius:20,padding:"6px 12px",cursor:"pointer"}}>
      <I.Lightning s={13} c="#c9a84c"/>
      <div style={{width:60,height:6,background:"rgba(201,168,76,.14)",borderRadius:4,overflow:"hidden"}}><div style={{height:"100%",width:pct+"%",background:barColor,borderRadius:4,transition:"width .45s ease"}}/></div>
      <span style={{fontSize:11,fontWeight:700,color:"#f0d080",fontFamily:"'Cinzel',serif",whiteSpace:"nowrap"}}>{unlimited?"\u221e":`${remaining}/${limit}`}</span>
    </button>
    {open&&<div style={{position:"absolute",top:44,right:0,width:216,background:"#100a16",border:"1px solid rgba(201,168,76,.25)",borderRadius:10,padding:12,zIndex:300,boxShadow:"0 8px 30px rgba(0,0,0,.5)"}}>
      <div style={{fontFamily:"'Cinzel',serif",fontSize:11,fontWeight:800,color:"#f0d080",marginBottom:6,letterSpacing:.5}}>AI Uses</div>
      <div style={{fontSize:12,color:"rgba(244,237,216,.72)",marginBottom:7}}>{unlimited?(data.isStudent?"Unlimited (student plan)":"Unlimited"):`${remaining} of ${limit} left this month`}</div>
      <div style={{fontSize:11,color:"rgba(244,237,216,.5)"}}>{data.isStudent&&data.premiumUntil?<>Trial ends in <span style={{color:"#c9a84c",fontWeight:700,fontFamily:"'Cinzel',serif"}}>{cdTrial()}</span></>:<>Resets in <span style={{color:"#c9a84c",fontWeight:700,fontFamily:"'Cinzel',serif"}}>{cd()}</span></>}</div>
      <div style={{fontSize:10,color:"rgba(244,237,216,.35)",marginTop:6,lineHeight:1.4}}>Shared across resume tailoring, company info, interview prep &amp; templates.</div>
    </div>}
  </div>;
}
function GeneratedResumes({ user, onPanel }){
  const mobile=useIsMobile();
  const [list,setList]=useState(null);
  const [sel,setSel]=useState(null);
  const [edit,setEdit]=useState("");
  const [saving,setSaving]=useState(false);
  const [savedMsg,setSavedMsg]=useState("");
  const tokenOf=async()=>{ const {data}=await supabase.auth.getSession(); return data&&data.session&&data.session.access_token; };
  useEffect(()=>{ (async()=>{ try{ const tk=await tokenOf(); const r=await fetch("/api/resumes",{headers:{Authorization:`Bearer ${tk}`}}); const j=await r.json().catch(()=>({})); setList(j.resumes||[]); }catch(e){ setList([]); } })(); },[]);
  const open=(rz)=>{ setSel(rz); setEdit(rz.resume_text||""); setSavedMsg(""); if(onPanel)onPanel(true); };
  const saveEdit=async()=>{ if(!sel)return; setSaving(true); try{ const tk=await tokenOf(); await fetch("/api/resumes",{method:"PATCH",headers:{"Content-Type":"application/json",Authorization:`Bearer ${tk}`},body:JSON.stringify({id:sel.id,resumeText:edit})}); setList(l=>(l||[]).map(x=>x.id===sel.id?{...x,resume_text:edit}:x)); setSavedMsg("Saved to your account."); }catch(e){ setSavedMsg("Could not save."); } setSaving(false); };
  const del=async(id,e)=>{ if(e)e.stopPropagation(); try{ const tk=await tokenOf(); await fetch("/api/resumes?id="+encodeURIComponent(id),{method:"DELETE",headers:{Authorization:`Bearer ${tk}`}}); }catch(e2){} setList(l=>(l||[]).filter(x=>x.id!==id)); if(sel&&sel.id===id){ setSel(null); if(onPanel)onPanel(false); } };
  const dl=()=>{ if(!sel)return; const safe=(s)=>String(s||"").replace(/[^a-z0-9]+/gi,"_").replace(/^_|_$/g,""); downloadResumeDocx(edit,`${safe(sel.company)}_${safe(sel.title)}_resume.docx`.slice(0,90)); };
  const fmt=(d)=>{ try{ return new Date(d).toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric"}); }catch(e){ return ""; } };
  if(list===null) return <div style={{padding:"40px 0",textAlign:"center",color:"rgba(244,237,216,.5)",fontFamily:"'Cinzel',serif"}}>Loading…</div>;
  return <div style={{textAlign:"left"}}>
    {list.length===0?<div style={{padding:"48px 0",textAlign:"center",display:"flex",flexDirection:"column",alignItems:"center",gap:12}}>
      <span style={{fontSize:34,color:"rgba(201,168,76,.5)"}}>✦</span>
      <p style={{color:"rgba(244,237,216,.55)",fontSize:14,fontFamily:"'Cinzel',serif"}}>No tailored resumes yet.</p>
      <p style={{color:"rgba(244,237,216,.4)",fontSize:12}}>Tailor a resume from any job and it will be saved here.</p>
    </div>:<div style={{display:"flex",flexDirection:"column",gap:10}}>
      {list.map(rz=>(
        <div key={rz.id} onClick={()=>open(rz)} style={{cursor:"pointer",display:"flex",justifyContent:"space-between",alignItems:"center",gap:12,padding:sel?"9px 14px":"13px 15px",background:(sel&&sel.id===rz.id)?"rgba(201,168,76,.1)":"rgba(16,10,22,.5)",border:`1px solid ${(sel&&sel.id===rz.id)?"rgba(201,168,76,.4)":"rgba(201,168,76,.12)"}`,borderRadius:10}}>
          <div style={{minWidth:0}}>
            <div style={{fontFamily:"'Cinzel',serif",fontSize:11,color:"#c9a84c",fontWeight:700,textTransform:"uppercase",letterSpacing:.3,marginBottom:2}}>{rz.company}</div>
            <div style={{fontSize:14,color:"#f4edd8",fontWeight:600,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{rz.title}</div>
            {!sel&&<div style={{fontSize:11,color:"rgba(244,237,216,.4)",marginTop:2}}>{rz.location||"—"} · Tailored {fmt(rz.created_at)}</div>}
          </div>
          <button onClick={e=>del(rz.id,e)} title="Delete" style={{flexShrink:0,background:"transparent",border:"1px solid rgba(192,50,26,.3)",color:"#c0703a",borderRadius:7,padding:"5px 9px",fontSize:11,cursor:"pointer"}}>✕</button>
        </div>
      ))}
    </div>}
    {sel&&typeof document!=="undefined"&&createPortal(<div style={mobile?{position:"fixed",inset:0,zIndex:500,background:"rgba(10,7,10,.98)",padding:"calc(env(safe-area-inset-top, 0px) + 16px) 16px calc(env(safe-area-inset-bottom, 0px) + 90px)",overflowY:"auto",WebkitOverflowScrolling:"touch"}:{position:"fixed",top:96,right:16,width:"50vw",maxHeight:"calc(100vh - 112px)",overflowY:"auto",zIndex:60,background:"rgba(16,10,22,.97)",backdropFilter:"blur(24px)",border:"1px solid rgba(201,168,76,.3)",borderRadius:14,padding:18,boxShadow:"0 24px 70px rgba(0,0,0,.7)"}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:10,marginBottom:12,position:mobile?"sticky":"static",top:0,zIndex:5,background:mobile?"rgba(10,7,10,.98)":"transparent",marginLeft:mobile?-16:0,marginRight:mobile?-16:0,paddingLeft:mobile?16:0,paddingRight:mobile?16:0}}>
        <div><div style={{fontFamily:"'Cinzel',serif",fontSize:11,color:"#c9a84c",fontWeight:700,textTransform:"uppercase"}}>{sel.company}</div><div style={{fontSize:15,color:"#f0d080",fontWeight:700}}>{sel.title}</div></div>
        <button onClick={()=>{setSel(null);if(onPanel)onPanel(false);}} title="Close" style={{flexShrink:0,width:30,height:30,borderRadius:"50%",background:"rgba(201,168,76,.12)",border:"1px solid rgba(201,168,76,.3)",color:"#c9a84c",cursor:"pointer",fontSize:14}}>✕</button>
      </div>
      {sel.source_hash?<TailoredFile key={sel.id} hash={sel.source_hash} edits={sel.edits} wide={!mobile} tall getToken={tokenOf} name={_resumeFileName(sel)} onSave={async(e,t)=>{ const ok=await _saveResumeEdits(sel.id,e,t); if(ok)setList(l=>(l||[]).map(x=>x.id===sel.id?{...x,edits:e,resume_text:t}:x)); return ok; }}/>:<><div style={{fontSize:11,color:"rgba(244,237,216,.45)",marginBottom:8,lineHeight:1.5}}>Edit your saved resume below, then download. Edits save to your account.</div>
      <textarea value={edit} onChange={e=>setEdit(e.target.value)} style={{width:"100%",minHeight:mobile?"52vh":420,background:"rgba(8,6,10,.6)",border:"1px solid rgba(201,168,76,.2)",borderRadius:8,color:"#f4edd8",fontSize:12.5,lineHeight:1.55,padding:12,fontFamily:"monospace",boxSizing:"border-box",resize:"vertical"}}/>
      <div style={{display:"flex",gap:8,marginTop:10,flexWrap:"wrap"}}>
        <button onClick={dl} style={{flex:1,minWidth:150,background:"linear-gradient(135deg,#c9a84c,#e8613a)",border:"none",color:"#0a0608",borderRadius:9,padding:"10px",fontSize:12,fontWeight:800,cursor:"pointer",fontFamily:"'Cinzel',serif"}}>⤓ Download (.docx)</button>
        <button onClick={saveEdit} disabled={saving} style={{background:"rgba(201,168,76,.1)",border:"1px solid rgba(201,168,76,.4)",color:"#c9a84c",borderRadius:9,padding:"10px 14px",fontSize:12,fontWeight:700,cursor:"pointer",fontFamily:"'Cinzel',serif",opacity:saving?.6:1}}>{saving?"Saving…":"Save edits"}</button>
      </div>
      {savedMsg&&<div style={{fontSize:11,color:"#7ecfb3",marginTop:8}}>{savedMsg}</div>}</>}
    </div>, document.body)}
  </div>;
}

// ── Interview Prep (Premium) ──
function _inlineBold(s){ const parts=String(s).split(/(\*\*[^*]+\*\*)/g); return parts.map((x,i)=> (x.startsWith("**")&&x.endsWith("**"))?<strong key={i} style={{color:"#f4edd8"}}>{x.slice(2,-2)}</strong>:x); }
function PrepMarkdown({ text }){
  const lines=String(text||"").split(/\r?\n/); const out=[]; let buf=[];
  const flush=()=>{ if(buf.length){ out.push(<ul key={"u"+out.length} style={{margin:"4px 0 12px",paddingLeft:20}}>{buf.map((it,i)=><li key={i} style={{marginBottom:5,fontSize:13,color:"rgba(244,237,216,.75)",lineHeight:1.55}}>{_inlineBold(it)}</li>)}</ul>); buf=[]; } };
  lines.forEach((ln,i)=>{
    const li=ln.match(/^\s*[-*]\s+(.*)/); if(li){ buf.push(li[1]); return; } flush();
    const h1=ln.match(/^#\s+(.*)/), h2=ln.match(/^##\s+(.*)/), h3=ln.match(/^###\s+(.*)/);
    if(h3){ out.push(<h4 key={i} style={{fontFamily:"'Cinzel',serif",fontSize:12.5,color:"#c9a84c",fontWeight:700,margin:"12px 0 5px",letterSpacing:.3}}>{_inlineBold(h3[1])}</h4>); return; }
    if(h1||h2){ out.push(<h3 key={i} style={{fontFamily:"'Cinzel',serif",fontSize:15,color:"#f0d080",fontWeight:700,margin:"16px 0 7px"}}>{_inlineBold((h1||h2)[1])}</h3>); return; }
    if(!ln.trim()) return;
    out.push(<p key={i} style={{fontSize:13,color:"rgba(244,237,216,.7)",lineHeight:1.6,margin:"0 0 9px"}}>{_inlineBold(ln)}</p>);
  });
  flush(); return <div>{out}</div>;
}
function InterviewPrepPanel({ job, onClose, onGenerated }){
  const mobile=useIsMobile();
  const [st,setSt]=useState("loading"); const [text,setText]=useState(""); const [shown,setShown]=useState(""); const [err,setErr]=useState("");
  const jobKey=`${job.company}|${job.title}|${job.location||""}`;
  const markHasPrep=()=>{ try{ onGenerated&&onGenerated(jobKey); }catch(e){} };
  const tokenOf=async()=>{ const {data}=await supabase.auth.getSession(); return data&&data.session&&data.session.access_token; };
  const abortRef=useRef(null); const doneRef=useRef(false);
  useEffect(()=>()=>{ if(abortRef.current)try{abortRef.current.abort();}catch(e){} },[]);
  // Typewriter reveal: the DISPLAYED text catches up to the RECEIVED text over time, so the
  // guide "writes itself" on screen even when the proxy delivers it in one buffered burst.
  // When the display has caught up AND generation is finished, flip to the ready state.
  useEffect(()=>{
    if(st!=="writing") return;
    const id=setInterval(()=>{
      setShown(prev=>{
        if(prev.length>=text.length){ if(doneRef.current){ clearInterval(id); setSt("ready"); } return prev; }
        const step=Math.max(2,Math.round((text.length-prev.length)/22)); // reveal faster when further behind
        return text.slice(0,prev.length+step);
      });
    },28);
    return ()=>clearInterval(id);
  },[st,text]);
  // On open: load the cached prep if one already exists (shown instantly, no reveal).
  useEffect(()=>{ let alive=true; (async()=>{ try{ const tk=await tokenOf(); const r=await fetch("/api/ai/interview-prep?jobKey="+encodeURIComponent(jobKey),{headers:{Authorization:`Bearer ${tk}`}}); const j=await r.json().catch(()=>({})); if(!alive)return; if(j.prep){ doneRef.current=true; setText(j.prep); setShown(j.prep); setSt("ready"); markHasPrep(); } else setSt("empty"); }catch(e){ if(alive)setSt("empty"); } })(); return ()=>{alive=false;}; },[]);
  // Generate by STREAMING the result over SSE, rendering tokens as they arrive. The
  // checks (access/limit/cached) still return normal JSON, so we branch on content-type.
  const gen=async()=>{
    setErr(""); setText(""); setShown(""); doneRef.current=false; setSt("generating");
    const ctrl=new AbortController(); abortRef.current=ctrl;
    const tk=await tokenOf();
    let acc="", gotError="", gotDone=false;
    try{
      const r=await fetch("/api/ai/interview-prep-stream",{method:"POST",headers:{"Content-Type":"application/json",Accept:"text/event-stream",Authorization:`Bearer ${tk}`},body:JSON.stringify({jobKey,company:job.company,title:job.title,location:job.location||"",url:job.url||job.applyUrl||"",requirements:job.requirements||[]}),signal:ctrl.signal});
      const ct=r.headers.get("content-type")||"";
      // Non-stream responses (cached result, or an access/limit error) come back as JSON.
      if(!r.ok||ct.includes("application/json")){ const j=await r.json().catch(()=>({})); if(r.ok&&j.prep){ doneRef.current=true; setText(j.prep); setSt("writing"); markHasPrep(); } else { setErr(j.error||"Could not generate. Please try again."); setSt("empty"); } return; }
      // SSE stream: render tokens live as they arrive.
      const reader=r.body.getReader(); const dec=new TextDecoder(); let buf="";
      for(;;){
        const {value,done}=await reader.read(); if(done)break;
        buf=(buf+dec.decode(value,{stream:true})).replace(/\r\n/g,"\n");  // normalize line endings
        let sep;
        while((sep=buf.indexOf("\n\n"))>=0){
          const block=buf.slice(0,sep); buf=buf.slice(sep+2);
          let ev="message", dat="";
          for(const ln of block.split("\n")){ if(ln.startsWith("event:"))ev=ln.slice(6).trim(); else if(ln.startsWith("data:"))dat+=ln.slice(5).trim(); }
          if(!dat)continue; let obj={}; try{obj=JSON.parse(dat);}catch(e){continue;}
          if(ev==="delta"){ acc+=obj.t||""; setText(acc); setSt("writing"); }
          else if(ev==="reset"){ acc=""; setText(""); }
          else if(ev==="done"){ gotDone=true; }
          else if(ev==="error"){ gotError=obj.error||"Could not generate. Please try again."; }
        }
      }
    }catch(e){ if(e&&e.name==="AbortError")return; gotError=gotError||""; }
    finally{ abortRef.current=null; }
    // Finalize. A clean "done" with text means the full guide came through — reveal it.
    if(gotDone && acc){ doneRef.current=true; setText(acc); setSt("writing"); markHasPrep(); return; }
    // Otherwise the stream was cut short (proxy hiccup / connection drop) or nothing rendered.
    // The server saves the COMPLETE prep when generation finishes regardless of the client
    // connection, so poll the saved copy briefly and reveal that authoritative full version.
    for(let i=0;i<40;i++){
      try{ const pr=await fetch("/api/ai/interview-prep?jobKey="+encodeURIComponent(jobKey),{headers:{Authorization:`Bearer ${tk}`}}); const pj=await pr.json().catch(()=>({})); if(pj.prep){ doneRef.current=true; setText(pj.prep); setSt("writing"); markHasPrep(); return; } }catch(e){}
      setSt(acc?"writing":"generating");     // keep revealing partial text (or the skeleton) while the server finishes
      await new Promise(r=>setTimeout(r,2000));
    }
    if(acc){ doneRef.current=true; setText(acc); setSt("writing"); }  // gave up waiting — reveal whatever streamed
    else { setErr(gotError||"Could not generate. Please try again."); setSt("empty"); }
  };
  const dl=()=>{ const clean=String(text||"").replace(/^#{1,6}\s+/gm,"").replace(/\*\*(.+?)\*\*/g,"$1"); const safe=(s)=>String(s||"").replace(/[^a-z0-9]+/gi,"_").replace(/^_|_$/g,""); downloadResumeDocx(clean,`${safe(job.company)}_${safe(job.title)}_interview_prep.docx`.slice(0,90)); };
  return <div style={mobile?{position:"fixed",inset:0,zIndex:400,background:"rgba(10,7,10,.98)",padding:"calc(env(safe-area-inset-top, 0px) + 16px) 16px calc(env(safe-area-inset-bottom, 0px) + 90px)",overflowY:"auto",overscrollBehavior:"contain",WebkitOverflowScrolling:"touch"}:{position:"fixed",top:96,right:16,width:"50vw",maxHeight:"calc(100vh - 112px)",overflowY:"auto",overscrollBehavior:"contain",zIndex:60,background:"rgba(16,10,22,.97)",backdropFilter:"blur(24px)",border:"1px solid rgba(201,168,76,.3)",borderRadius:14,padding:18,boxShadow:"0 24px 70px rgba(0,0,0,.7)"}}>
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:10,marginBottom:12,borderBottom:"1px solid rgba(201,168,76,.15)",paddingBottom:10,position:mobile?"sticky":"static",top:0,zIndex:5,background:mobile?"rgba(10,7,10,.98)":"transparent",marginLeft:mobile?-16:0,marginRight:mobile?-16:0,paddingLeft:mobile?16:0,paddingRight:mobile?16:0}}>
      <div><div style={{fontFamily:"'Cinzel',serif",fontSize:11,color:"#c9a84c",fontWeight:700,textTransform:"uppercase",letterSpacing:.3}}>{job.company} · Interview Prep</div><div style={{fontSize:15,color:"#f0d080",fontWeight:700}}>{job.title}</div></div>
      <button onClick={onClose} title="Close" style={{flexShrink:0,width:30,height:30,borderRadius:"50%",background:"rgba(201,168,76,.12)",border:"1px solid rgba(201,168,76,.3)",color:"#c9a84c",cursor:"pointer",fontSize:14}}>✕</button>
    </div>
    {st==="loading"&&<div style={{padding:"30px 0",textAlign:"center",color:"rgba(244,237,216,.5)",fontFamily:"'Cinzel',serif"}}>Checking…</div>}
    {st==="empty"&&<div style={{padding:"6px 0"}}>
      <div style={{display:"flex",justifyContent:"flex-end",marginBottom:4}}><TourAnchor id="interview-prep"/></div><TourButton id="interview-prep" block/>
      <p style={{fontSize:13,color:"rgba(244,237,216,.65)",lineHeight:1.6,marginBottom:14}}>Generate a tailored interview prep guide for this role — likely questions with suggested angles, company notes, topics to review, and questions to ask them. Uses one of your monthly AI interview preps and is saved here permanently.</p>
      {err&&<div style={{fontSize:12,color:"#e07060",marginBottom:10}}>{err}</div>}
      <button data-tour="ip-gen" onClick={gen} style={{width:"100%",background:"linear-gradient(135deg,#c9a84c,#e8613a)",border:"none",color:"#0a0608",borderRadius:10,padding:"12px",fontSize:13,fontWeight:800,cursor:"pointer",fontFamily:"'Cinzel',serif",letterSpacing:.3}}>✦ Generate Interview Prep</button>
    </div>}
    {st==="generating"&&<div style={{padding:"8px 0"}}>
      <div style={{fontFamily:"'Cinzel',serif",color:"#f0d080",fontSize:13.5,marginBottom:3,display:"flex",alignItems:"center",gap:8}}><span style={{width:8,height:8,borderRadius:"50%",background:"#c9a84c",animation:"pnew 1.1s ease-in-out infinite"}}/>Preparing your interview prep…</div>
      <div style={{fontSize:11.5,color:"rgba(244,237,216,.45)",marginBottom:16}}>Reviewing the company and tailoring questions to this role.</div>
      {/* Skeleton pulse: a couple of section headers + lines, so it reads as "loading content". */}
      {[0,1,2].map(s=><div key={s} style={{marginBottom:18}}>
        <div style={{height:13,width:s%2?"45%":"58%",borderRadius:6,background:"rgba(201,168,76,.16)",animation:"mqskel 1.3s ease-in-out infinite",marginBottom:10}}/>
        {[0,1,2,3].map(l=><div key={l} style={{height:9,width:["96%","90%","93%","70%"][l],borderRadius:5,background:"rgba(244,237,216,.07)",animation:"mqskel 1.3s ease-in-out infinite",animationDelay:`${(l+1)*0.12}s`,marginBottom:7}}/>)}
      </div>)}
    </div>}
    {/* Reveal the progressively-shown text; never gate the content on an exact state. */}
    {!!shown&&(st==="writing"||st==="ready")&&<>
      <PrepMarkdown text={shown}/>
      {st==="writing"&&<div style={{fontSize:11,color:"rgba(201,168,76,.7)",fontFamily:"'Cinzel',serif",letterSpacing:.4,marginTop:6,display:"flex",alignItems:"center",gap:7}}><span style={{width:7,height:7,borderRadius:"50%",background:"#c9a84c",animation:"pnew 1.2s ease-in-out infinite"}}/>Writing…</div>}
      {st==="ready"&&<button onClick={dl} style={{width:"100%",marginTop:14,background:"linear-gradient(135deg,#c9a84c,#e8613a)",border:"none",color:"#0a0608",borderRadius:10,padding:"11px",fontSize:12.5,fontWeight:800,cursor:"pointer",fontFamily:"'Cinzel',serif"}}>⤓ Download (.docx)</button>}
    </>}
  </div>;
}
function InterviewPrepButton({ job, onOpen, prepKeys, markPrep }){
  const jk=`${job.company}|${job.title}|${job.location||""}`;
  // "has a prep" is derived from App-level shared state, so when the panel generates one
  // the button flips to "View" immediately (the old local-only state never saw the update).
  const has=!!(prepKeys&&prepKeys[jk]);
  // Seed the shared state on mount: if a prep already exists for this job, record it.
  useEffect(()=>{ let alive=true; (async()=>{ try{ const {data}=await supabase.auth.getSession(); const tk=data&&data.session&&data.session.access_token; if(!tk)return; const r=await fetch("/api/ai/interview-prep?jobKey="+encodeURIComponent(jk),{headers:{Authorization:`Bearer ${tk}`}}); const j=await r.json().catch(()=>({})); if(alive&&j.prep&&markPrep) markPrep(jk); }catch(e){} })(); return ()=>{alive=false;}; },[jk]);
  return <button onClick={()=>onOpen(job)} style={{display:"inline-flex",alignItems:"center",gap:5,background:"rgba(201,168,76,.07)",border:"1px solid rgba(201,168,76,.3)",color:"#c9a84c",borderRadius:8,padding:"6px 14px",fontSize:11,fontFamily:"'Cinzel',serif",fontWeight:700,letterSpacing:.3,cursor:"pointer"}}>{has?"✦ View Interview Prep":"✦ Generate Interview Prep"}</button>;
}

// ── FEATURE WALKTHROUGHS ─────────────────────────────────────────────────────
// A spotlight tour for each Plus / Premium feature: the screen dims except the part
// being explained, with a text bubble and Back / Next / Skip.
//   • Features the user HAS: the tour plays once, automatically, the first time they open
//     the feature (<TourAnchor/>), with a small "?" to replay it later.
//   • Features ABOVE the user's tier: a "See how it works" button (<TourButton/>) starts it
//     on request only, and the last step offers an (optional) upgrade.
// Steps point at elements marked data-tour="…"; a step whose element isn't on screen shows
// as a centered card instead, so a tour never breaks.
const TOURS={
  "email-template":{need:1,name:"Email templates",steps:[
    {t:'[data-tour="tpl-provider"]',h:"Pick your email app",b:"When you use Apply by Email, Main Quest opens a ready-to-send draft in Gmail, Outlook, Yahoo, iCloud or your default mail app."},
    {t:'[data-tour="tpl-editor"]',h:"Write it once",b:"Write your application email one time. Type [x] anywhere a detail should change from job to job — the studio's name, the role, your portfolio link."},
    {t:'[data-tour="tpl-map"]',h:"Tell each [x] what to fill",b:"Every [x] gets a dropdown: Company, Position, your LinkedIn / portfolio links — or AI company info (Premium), a sentence about what that studio is known for."},
    {t:'[data-tour="tpl-preview"]',h:"Check the preview",b:"See exactly how your email reads with sample details before anything is sent."},
    {t:'[data-tour="tpl-ai"]',h:"Or let AI draft it (Premium)",b:"One click writes a professional template with the placeholders already in place. You're only charged when it works."},
    {h:"Apply in seconds",b:"On any job that takes email applications, Apply by Email opens your filled-in draft — right studio, right role, right links, every time."},
  ]},
  "job-alerts":{need:1,name:"Targeted job alerts",steps:[
    {t:'[data-tour="ja-content"]',h:"Alerts for exactly what you want",b:"Set alerts by role, seniority, location and studio — like “Senior Gameplay Programmer, remote or Montreal”."},
    {t:'[data-tour="ja-add"]',h:"Add an alert",b:"Create an alert with any mix of criteria. Tick “Must match all criteria” when you only want postings that hit every one."},
    {h:"Straight to your inbox",b:"New postings that match land in your Main Quest inbox as soon as they're found — so you can apply while the role is fresh."},
  ]},
  "match-breakdown":{need:1,name:"Match score breakdown",steps:[
    {t:'[data-tour="mb-factors"]',h:"What drives your score",b:"Your match score split into its factors — skills, experience level, role fit and more — and how much each one counts."},
    {t:'[data-tour="mb-skills"]',h:"Matching vs. missing",b:"Which of the job's skills your profile already shows, and which ones it's missing."},
    {t:'[data-tour="mb-improve"]',h:"How to improve",b:"Concrete suggestions for this role: what to add to your profile or resume to raise your score."},
    {h:"Use it before you apply",b:"Open the breakdown on any job to see where you stand and what to highlight in your application."},
  ]},
  "resume-tailor":{need:2,name:"AI resume tailoring",steps:[
    {t:'[data-tour="tr-open"]',h:"Tailor your resume to this job",b:"From any job's match breakdown, start a version of your resume tuned to that posting."},
    {t:'[data-tour="tr-keywords"]',h:"Pick the keywords",b:"Choose which missing keywords to work in. The AI only uses ones your real experience supports — it never invents skills, titles or dates."},
    {t:'[data-tour="tr-run"]',h:"Get your tailored copy",b:"It rewrites inside your own PDF or Word file, keeping your design. Review the highlighted changes, edit anything, then download. You're only charged when it works."},
    {h:"One resume per role, in seconds",b:"Send a version that speaks to each studio's requirements instead of one generic resume."},
  ]},
  "interview-prep":{need:2,name:"AI interview prep",steps:[
    {t:'[data-tour="ip-gen"]',h:"A prep guide for this exact role",b:"Generate a guide built from the posting and the studio's own site — tuned to this company and this job."},
    {h:"What's inside",b:"Likely interview questions with suggested angles, notes on the company, topics to brush up on, and smart questions to ask them. It's saved here permanently and you can download it."},
  ]},
};
const TIER_NAMES=["Basic","Plus","Premium"];
// App-level tier, shared with the tour pieces (set once the user's plan has loaded).
const _mqTier={ready:false,rank:-1,uid:null,subs:new Set()};
function _mqSetTier(t){ Object.assign(_mqTier,t); _mqTier.subs.forEach(f=>{try{f({..._mqTier});}catch(e){}}); }
function useMqTier(){ const [t,setT]=useState({..._mqTier}); useEffect(()=>{ const f=(x)=>setT(x); _mqTier.subs.add(f); setT({..._mqTier}); return ()=>{_mqTier.subs.delete(f);}; },[]); return t; }
// "Already seen" — kept in this browser AND on the account (best-effort), so it doesn't
// replay on another device.
const _tourSeenLocal=()=>{ try{ return JSON.parse(localStorage.getItem("mq_tours_seen")||"{}")||{}; }catch(e){ return {}; } };
let _tourSeenServer=null;
async function tourSeen(id){
  if(_tourSeenLocal()[id])return true;
  if(!_tourSeenServer&&_mqTier.uid){ try{ const {data}=await supabase.from("profiles").select("data").eq("id",_mqTier.uid).single(); _tourSeenServer=(data&&data.data&&data.data.toursSeen)||{}; }catch(e){ _tourSeenServer={}; } }
  return !!(_tourSeenServer&&_tourSeenServer[id]);
}
async function markTourSeen(id){
  try{ const m=_tourSeenLocal(); m[id]=Date.now(); localStorage.setItem("mq_tours_seen",JSON.stringify(m)); }catch(e){}
  _tourSeenServer={...(_tourSeenServer||{}),[id]:Date.now()};
  const uid=_mqTier.uid; if(!uid)return;
  try{ const {data}=await supabase.from("profiles").select("data").eq("id",uid).single(); const d=(data&&data.data)||{}; await supabase.from("profiles").update({data:{...d,toursSeen:{...(d.toursSeen||{}),[id]:Date.now()}}}).eq("id",uid); }catch(e){}
}
const startTour=(id,locked)=>{ try{ window.dispatchEvent(new CustomEvent("mq-tour",{detail:{id,locked:!!locked}})); }catch(e){} };

// Plays the tour once, automatically, for a feature the user has; shows a small "?" to replay.
function TourAnchor({id}){
  const tier=useMqTier(); const tour=TOURS[id];
  const owned=!!tour&&tier.ready&&tier.rank>=tour.need;
  useEffect(()=>{ if(!owned)return; let alive=true; const tm=setTimeout(async()=>{ if(alive&&!(await tourSeen(id))&&alive) startTour(id,false); },700); return ()=>{alive=false;clearTimeout(tm);}; },[owned,id]);
  if(!owned)return null;
  return <button onClick={(e)=>{e.stopPropagation();startTour(id,false);}} title={`How ${tour.name.toLowerCase()} works`} style={{display:"inline-flex",alignItems:"center",justifyContent:"center",width:18,height:18,borderRadius:"50%",border:"1px solid rgba(201,168,76,.45)",background:"rgba(201,168,76,.08)",color:"#f0d080",fontSize:10.5,fontWeight:800,cursor:"pointer",verticalAlign:"middle",marginLeft:6,padding:0,lineHeight:1,flexShrink:0}}>?</button>;
}
// "See how it works" for a feature above the user's tier (never starts on its own).
function TourButton({id,block}){
  const tier=useMqTier(); const tour=TOURS[id];
  if(!tour||!tier.ready||tier.rank>=tour.need)return null;
  return <button onClick={(e)=>{e.stopPropagation();e.preventDefault();startTour(id,true);}} style={{display:block?"flex":"inline-flex",alignItems:"center",justifyContent:"center",gap:6,margin:block?"0 0 12px":"6px auto 0",width:block?"100%":"auto",background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.35)",color:"#f0d080",borderRadius:20,padding:"6px 14px",fontSize:11,fontFamily:"'Cinzel',serif",fontWeight:700,cursor:"pointer",pointerEvents:"auto"}}>▶ See how it works</button>;
}

function FeatureTourHost(){
  const mobile=useIsMobile();
  const [run,setRun]=useState(null); // {id, locked, i}
  const [box,setBox]=useState(null);
  useEffect(()=>{ const on=(e)=>{ const d=e.detail||{}; if(TOURS[d.id])setRun({id:d.id,locked:!!d.locked,i:0}); }; window.addEventListener("mq-tour",on); return ()=>window.removeEventListener("mq-tour",on); },[]);
  const tour=run&&TOURS[run.id];
  const steps=tour?[...tour.steps,...(run.locked?[{upgrade:true,h:`Unlock ${tour.name}`,b:`${tour.name} ${tour.name.endsWith("s")?"are":"is"} part of ${TIER_NAMES[tour.need]}${tour.need===1?" (and Premium)":""}. Upgrade any time — or keep exploring for now.`}]:[])]:[];
  const step=run&&steps[run.i];
  // While a tour runs, lift the "locked" dimming so the real UI can be shown.
  useEffect(()=>{ if(!run)return; document.body.setAttribute("data-mq-tour","1"); return ()=>document.body.removeAttribute("data-mq-tour"); },[!!run]);
  // Follow the target element (it may scroll or animate into place).
  useEffect(()=>{
    if(!step){setBox(null);return;}
    let first=true;
    const find=()=>{ const el=step.t?document.querySelector(step.t):null; if(!el){setBox(null);return;} const r=el.getBoundingClientRect(); if(r.width<2||r.height<2){setBox(null);return;}
      if(first){ first=false; if(r.top<70||r.bottom>window.innerHeight-40){ try{el.scrollIntoView({block:"center",behavior:"smooth"});}catch(e){} } }
      setBox({x:r.left,y:r.top,w:r.width,h:r.height}); };
    find(); const id=setInterval(find,250); window.addEventListener("resize",find); window.addEventListener("scroll",find,true);
    return ()=>{clearInterval(id);window.removeEventListener("resize",find);window.removeEventListener("scroll",find,true);};
  },[run&&run.id,run&&run.i]);
  const finish=()=>{ if(run&&!run.locked)markTourSeen(run.id); setRun(null); };
  useEffect(()=>{ if(!run)return; const k=(e)=>{ if(e.key==="Escape")finish(); else if(e.key==="ArrowRight"&&run.i<steps.length-1)setRun(r=>({...r,i:r.i+1})); else if(e.key==="ArrowLeft"&&run.i>0)setRun(r=>({...r,i:r.i-1})); }; window.addEventListener("keydown",k); return ()=>window.removeEventListener("keydown",k); });
  if(!run||!step)return null;
  const last=run.i===steps.length-1, pad=8;
  const W=mobile?Math.min(window.innerWidth-24,340):320;
  let bx,by;
  if(box){ const below=box.y+box.h+pad+14, roomBelow=window.innerHeight-below;
    by=roomBelow>190?below:Math.max(12,box.y-pad-14-190);
    bx=Math.min(Math.max(12,box.x+box.w/2-W/2),window.innerWidth-W-12); }
  const btn=(primary)=>({background:primary?"linear-gradient(135deg,#c9a84c,#e8613a)":"rgba(201,168,76,.08)",border:primary?"none":"1px solid rgba(201,168,76,.3)",color:primary?"#0a0608":"rgba(244,237,216,.75)",borderRadius:9,padding:"8px 14px",fontSize:12,fontWeight:800,fontFamily:"'Cinzel',serif",cursor:"pointer"});
  return <div style={{position:"fixed",inset:0,zIndex:100000}} onClick={e=>e.stopPropagation()}>
    <style>{`body[data-mq-tour] .mq-locked-preview{opacity:1!important;filter:none!important}body[data-mq-tour] .mq-lock-card{visibility:hidden}`}</style>
    {box?<div style={{position:"fixed",left:box.x-pad,top:box.y-pad,width:box.w+pad*2,height:box.h+pad*2,borderRadius:12,boxShadow:"0 0 0 9999px rgba(4,3,6,.76), 0 0 0 2px #c9a84c, 0 0 30px rgba(201,168,76,.45)",transition:"all .28s cubic-bezier(.2,.8,.2,1)",pointerEvents:"none"}}/>
      :<div style={{position:"fixed",inset:0,background:"rgba(4,3,6,.8)",backdropFilter:"blur(2px)"}}/>}
    <div key={run.i} style={{position:"fixed",...(box?{left:bx,top:by}:{left:"50%",top:"50%",transform:"translate(-50%,-50%)"}),width:W,boxSizing:"border-box",background:"linear-gradient(160deg,#1c130c,#0c0709)",border:"1px solid rgba(201,168,76,.45)",borderRadius:14,padding:"16px 17px 14px",boxShadow:"0 24px 70px rgba(0,0,0,.7)",animation:"mqopen .22s ease-out"}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:6}}>
        <span style={{fontSize:9.5,color:"rgba(201,168,76,.75)",textTransform:"uppercase",letterSpacing:1,fontFamily:"'Cinzel',serif"}}>{tour.name} · {run.i+1}/{steps.length}</span>
        {!last&&<button onClick={finish} style={{background:"none",border:"none",color:"rgba(244,237,216,.45)",fontSize:11,cursor:"pointer",padding:0}}>Skip tour</button>}
      </div>
      <div style={{fontFamily:"'Cinzel',serif",fontSize:15,fontWeight:800,color:"#f0d080",marginBottom:6}}>{step.h}</div>
      <div style={{fontSize:12.5,color:"rgba(244,237,216,.75)",lineHeight:1.55}}>{step.b}</div>
      <div style={{display:"flex",gap:5,margin:"12px 0 10px"}}>{steps.map((_,k)=><span key={k} style={{height:4,flex:1,borderRadius:2,background:k<=run.i?"#c9a84c":"rgba(244,237,216,.12)"}}/>)}</div>
      <div style={{display:"flex",justifyContent:"space-between",gap:8}}>
        {run.i>0?<button onClick={()=>setRun(r=>({...r,i:r.i-1}))} style={btn(false)}>Back</button>:<span/>}
        {step.upgrade?<div style={{display:"flex",gap:8}}><button onClick={finish} style={btn(false)}>Maybe later</button><button onClick={()=>{finish();try{openUpgrade();}catch(e){}}} style={btn(true)}>Upgrade to {TIER_NAMES[tour.need]}</button></div>
          :<button onClick={()=>last?finish():setRun(r=>({...r,i:r.i+1}))} style={btn(true)}>{last?"Got it":"Next"}</button>}
      </div>
    </div>
  </div>;
}

export default function App() {
  const mobile = useIsMobile();
  const desktop = !useIsMobile(1024); // large background globe only on true desktop widths
  const filterInline = useIsMobile(1780); // below this the floating filter would overlap the board, so dock it inline
  const compactBar = useIsMobile(1000); // landscape phones / small screens: condense the top bar
  const [savedTab,setSavedTab]=useState("jobs");
  const [resumePanel,setResumePanel]=useState(false);
  const [prepJob,setPrepJob]=useState(null);
  // jobKey -> true for every applied job that has a saved interview prep. Shared so the
  // "Generate/View" buttons and card highlighting stay in sync when a prep is created.
  const [prepKeys,setPrepKeys]=useState({});
  const markPrep=useCallback((jk)=>{ if(!jk)return; setPrepKeys(p=>p[jk]?p:{...p,[jk]:true}); },[]);
  const [user,setUser]=useState(()=>(__mqAuthCache&&__mqAuthCache.user)||null);
  const [tab,setTab]=useState("jobs");
  const [showTop,setShowTop]=useState(false);
  useEffect(()=>{
    const onScroll=()=>setShowTop(window.scrollY>600);
    window.addEventListener("scroll",onScroll,{passive:true});
    return ()=>window.removeEventListener("scroll",onScroll);
  },[]);
  const [expanded,setExpanded]=useState(()=>{
    try{ const s=sessionStorage.getItem("mq_expanded"); return s?JSON.parse(s):{}; }catch{ return {}; }
  });
  useEffect(()=>{ try{ sessionStorage.setItem("mq_expanded",JSON.stringify(expanded)); }catch{} },[expanded]);
  const [lastRefresh,setLastRefresh]=useState(new Date());
  const [showAcct,setShowAcct]=useState(false);
  const [acctInitTab,setAcctInitTab]=useState(null);
  const openAccount=(tb)=>{ setAcctInitTab(tb||"profile"); setShowAcct(true); };
  const followHint=()=>{ setTab("jobs"); setToast("Tap the 🔔 on any studio card to follow it and hear about new roles."); };
  const [pricingDismissed,setPricingDismissed]=useState(false);
  const [guest,setGuest]=useState(()=>!!(__mqAuthCache&&__mqAuthCache.guest));
  // "Reduced mode" flag: true when the server is in egress safe mode (Supabase-independent
  // check). Drives a "continue as guest" prompt on the sign-in screen when the site is capped.
  const [outage,setOutage]=useState(false);
  useEffect(()=>{
    if(typeof window==="undefined")return;
    try{ const p=new URLSearchParams(window.location.search);
      if(p.get("guest")==="1"){ setGuest(true); try{ p.delete("guest"); const q=p.toString(); window.history.replaceState({},"",window.location.pathname+(q?`?${q}`:"")); }catch(e){} }
    }catch(e){}
    (async()=>{ try{ const r=await fetch("/api/status",{cache:"no-store"}); if(r.ok){ const j=await r.json().catch(()=>({})); if(j&&j.safeMode) setOutage(true); } }catch(e){} })();
  },[]);
  const [showLoginPopup,setShowLoginPopup]=useState(false);
  const requestLogin=useCallback(()=>setShowLoginPopup(true),[]);
  const [jobSort,setJobSort]=useState("default");
  const [sortRev,setSortRev]=useState(false); // false = natural order, true = inverted (newest & experience only)
  const [hideLocationTabs,setHideLocationTabs]=useState(false); // flat job list, no region/state tabs
  const [flatLimit,setFlatLimit]=useState(200);                 // how many flat rows are rendered
  const [liveJobs,setLiveJobs]=useState(()=>__mqFreshBoard()?__mqBoardCache.jobs:{});
  const [liveStatus,setLiveStatus]=useState("idle");
  const [loadProgress,setLoadProgress]=useState(0);      // 0..100 for the intro loader
  const [introDone,setIntroDone]=useState(()=>__mqFreshBoard()); // fresh in-memory board skips the loader on soft nav
  // True for about 2 s after the first load finishes: the skeleton fades out while the rows wave in.
  // Coming back to a board that's already loaded skips it.
  const [reveal,setReveal]=useState(false);
  const wasLoadingRef=useRef(!introDone);
  useLayoutEffect(()=>{
    if(!introDone||!wasLoadingRef.current) return;
    wasLoadingRef.current=false; setReveal(true);
  },[introDone]);
  useLayoutEffect(()=>{ if(!reveal) return; const end=_runWave(); const t=setTimeout(()=>setReveal(false),2100); return ()=>{clearTimeout(t);end();}; },[reveal]);
  // Cosmetic randomized loader numbers — the real load still ends the instant it's ready.
  const [displayPct,setDisplayPct]=useState(()=>Math.floor(Math.random()*8)+2);
  useEffect(()=>{
    if(introDone) return;
    let alive=true;
    const tick=()=>{
      if(!alive) return;
      setDisplayPct(p=>p>=96?p:Math.min(96,p+Math.floor(Math.random()*10)+2));
      const pause=Math.random()<0.35; // sometimes hold for ~a second, then keep inching up
      setTimeout(tick,pause?(650+Math.random()*750):(110+Math.random()*180));
    };
    const id=setTimeout(tick,180+Math.random()*300);
    return ()=>{alive=false;clearTimeout(id);};
  },[introDone]);
  const abortRef=useRef(null);
  const introCollectedRef=useRef({}); // intro results accumulate here; revealed once loading completes
  const introStartRef=useRef(0);      // when the intro fetch began, for adaptive reveal timing
  // Persist the loaded board at module scope so returning from another page
  // (support / privacy / terms) skips the loader instead of re-running the intro.
  useEffect(()=>{
    if(introDone && liveJobs && Object.keys(liveJobs).length>0){
      __mqBoardCache={jobs:liveJobs,ts:Date.now()};
    }
  },[liveJobs,introDone]);

  const fetchLiveJobs=async(isIntro=false)=>{
    if(abortRef.current)abortRef.current.abort();
    abortRef.current=new AbortController();
    const {signal}=abortRef.current;
    setLiveStatus("fetching");
    if(isIntro)setLoadProgress(0); else setLiveJobs({});
    const entries=Object.entries(ATS_STUDIOS);
    // Precompute company/state lookup once (was an O(n) scan per studio).
    const coLookup={};
    for(const[,states] of Object.entries(COMPANIES_DATA))
      for(const[state,companies] of Object.entries(states))
        for(const c of companies){ if(!coLookup[c.name])coLookup[c.name]={company:c,stateKey:state}; }

    // Group studios sharing the same platform+slug so a shared job board is fetched
    // once and its postings are divided among the studios — a single posting never
    // shows under two different studios at the same time.
    const groups={};
    for(const e of entries){ const [,{platform,slug}]=e; const key=platform+"\u241f"+String(slug); (groups[key]=groups[key]||[]).push(e); }
    const groupList=Object.values(groups);

    // Assign a raw posting to exactly one studio in a shared group: prefer a studio
    // whose brand name appears in the posting, then one whose home state matches the
    // posting's location, else the first-listed studio in the group.
    const nameTokens=nm=>String(nm||"").toLowerCase()
      .replace(/\b(studios?|games?|entertainment|interactive|inc|llc|ltd|the|group|co|corp)\b/g," ")
      .split(/[^a-z0-9]+/).filter(t=>t.length>=3);
    const rawText=raw=>{
      const L=raw.location;
      const locStr=typeof L==="string"?L:(L&&(L.name||L.location_str||[L.city,L.state].filter(Boolean).join(" "))||"");
      return [raw.title,raw.text,raw.name,raw.brand,raw.team,raw.office,raw.locationsText,raw.department,
        raw.departments&&JSON.stringify(raw.departments), raw.offices&&JSON.stringify(raw.offices),
        raw.categories&&(raw.categories.team||raw.categories.department), locStr]
        .filter(Boolean).join(" ").toLowerCase();
    };
    const pickStudio=(raw,members)=>{
      const text=rawText(raw);
      let best=members[0][0], bestScore=0;
      for(const [nm] of members){
        let sc=0; for(const t of nameTokens(nm)){ if(text.includes(t)) sc+=2; }
        if(sc>bestScore){ bestScore=sc; best=nm; }
      }
      if(bestScore>0) return best;
      for(const [nm] of members){ const st=((coLookup[nm]&&coLookup[nm].stateKey)||"").toLowerCase(); if(st&&st!=="remote"&&text.includes(st)) return nm; }
      return members[0][0];
    };
    const normFor=(companyName,platform,rawJobs,slug)=>{
      const found=coLookup[companyName];
      const company=found?found.company:{name:companyName,url:"",email:null};
      const stateKey=found?found.stateKey:"Remote";
      const jobs=rawJobs.map(j=>normalizeATSJob(j,platform,company,stateKey,slug)).filter(j=>j&&!_isBlockedJob(j));
      return [companyName, jobs.length>0?jobs:null];
    };
    const fetchGroup=async(members)=>{
      const [,{platform,slug}]=members[0];
      // Per-request timeout so a single slow/hung ATS endpoint can't stall the
      // whole load. Still respects the global abort (navigation/unmount).
      const ctrl=new AbortController();
      const onAbort=()=>ctrl.abort();
      signal.addEventListener("abort",onAbort);
      const timer=setTimeout(()=>ctrl.abort(),28000);
      try{
        const res=await fetch(`/api/jobs/ats?platform=${platform}&slug=${encodeURIComponent(slug)}`,{signal:ctrl.signal});
        if(!res.ok)return members.map(([nm])=>[nm,null]);
        const data=await res.json();
        const rawJobs=data.jobs||[];
        if(members.length===1) return [normFor(members[0][0],platform,rawJobs,slug)];
        // Shared board: bucket each posting under exactly one studio.
        const buckets={}; for(const [nm] of members) buckets[nm]=[];
        for(const rj of rawJobs){ buckets[pickStudio(rj,members)].push(rj); }
        return members.map(([nm])=>normFor(nm,platform,buckets[nm],slug));
      }catch{return members.map(([nm])=>[nm,null]);}
      finally{ clearTimeout(timer); signal.removeEventListener("abort",onAbort); }
    };

    if(isIntro){
      // Shared 15-min cache: if a recent snapshot exists, show the board instantly and skip the loader.
      try{
        const pre=__mqCachePrefetch; __mqCachePrefetch=null;
        const jobs=(pre&&await pre)||await _mqFetchBoard(signal);
        {
          if(jobs&&Object.keys(jobs).length>0){
            setLiveJobs(jobs);
            setLiveStatus("done");
            setLoadProgress(100);
            setIntroDone(true);
            return;
          }
        }
      }catch(e){}
      // Behind the loading screen: fetch with high concurrency and accumulate into a
      // ref. We reveal the board only once everything is in, so it is fully populated
      // the moment the loader disappears (the safety cap can flush partial results).
      introCollectedRef.current={};
      const CONC=16;
      let done=0;
      for(let i=0;i<groupList.length;i+=CONC){
        if(signal.aborted)return;
        const slice=groupList.slice(i,i+CONC);
        const results=await Promise.all(slice.map(fetchGroup));
        if(signal.aborted)return;
        for(const pairs of results)for(const[nm,jobs] of pairs)introCollectedRef.current[nm]=jobs;
        done+=slice.reduce((a,g)=>a+g.length,0);
        setLoadProgress(Math.min(99,Math.round((done/entries.length)*100)));
      }
      if(signal.aborted)return;
      setLiveJobs({...introCollectedRef.current});
      setLiveStatus("done");
      setLoadProgress(100);
      // Save this full snapshot (compressed) so the next visitors (within 15 min) skip the loader.
      try{ (async()=>{ const map=introCollectedRef.current; if(map&&Object.keys(map).length>=40){ const gz=await _gzB64(map); if(gz) fetch("/api/jobs/cache",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({gz})}).catch(()=>{}); } })(); }catch(e){}
      // Adaptive reveal. With the edge cache warm the whole load can finish in a
      // few hundred ms, so we don't sit on a fixed delay — we reveal as soon as the
      // data is in. The only floor is a short minimum display time so the loader
      // doesn't flash on-and-off in a single frame, which reads as a glitch.
      const MIN_SHOW=550;                                   // ms the loader is visible at minimum
      const elapsed=Date.now()-(introStartRef.current||Date.now());
      const wait=Math.max(120,MIN_SHOW-elapsed);            // >=120ms so React paints the full tree first
      setTimeout(()=>{ if(!signal.aborted) setIntroDone(true); },wait);
      return;
    }

    // Manual refresh (board already visible): gentle batched updates so the UI
    // stays responsive while new listings stream in.
    setLiveJobs({});
    const BATCH=5;
    for(let i=0;i<groupList.length;i+=BATCH){
      if(signal.aborted)break;
      const batch=groupList.slice(i,i+BATCH);
      const batchResults=await Promise.all(batch.map(fetchGroup));
      if(!signal.aborted){
        setLiveJobs(prev=>{const next={...prev};for(const pairs of batchResults)for(const[nm,jobs] of pairs)next[nm]=jobs;return next;});
      }
      if(!signal.aborted)await new Promise(r=>setTimeout(r,250));
    }
    if(!signal.aborted)setLiveStatus("done");
  };

  // Kick off the initial load as soon as the user is in (login or guest). The
  // intro loader below stays up until this first full pass completes.
  const introStartedRef=useRef(false);
  useEffect(()=>{
    if((user||guest)&&!introStartedRef.current){
      introStartedRef.current=true;
      if(__mqFreshBoard()){ return; } // already have a fresh in-memory board — no loader, no refetch
      introStartRef.current=Date.now();
      fetchLiveJobs(true);
      // Safety net of last resort. The normal path above waits for EVERY listing
      // to finish (each request is time-boxed to 9s), so the board only reveals
      // once fully populated. This cap only fires in a pathological case (a very
      // cold cache with many slow endpoints) so the user is never trapped forever.
      const cap=setTimeout(()=>{
        setLiveJobs(prev=>Object.keys(prev).length?prev:{...introCollectedRef.current});
        setIntroDone(true);
      },40000);
      return()=>{ clearTimeout(cap); abortRef.current?.abort(); };
    }
    return()=>{ abortRef.current?.abort(); };
  // Key on the user's id (login/logout), NOT the whole user object — otherwise a
  // profile update (e.g. onboarding personalization) would abort the in-flight load.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[user&&user.id,guest]);

  const getDisplayJobs=(name,gen,stateName)=>{
    const live=liveJobs[name];
    let all;
    // Live ATS jobs take priority. gen only ever contains real volunteer-override jobs now.
    if(Array.isArray(live)&&live.length>0) all=[...live,...(gen||[])];
    else all=gen||[]; // volunteer overrides (if any), else empty — never fake jobs
    // Register-interest companies get a synthetic "Open Application" card so it behaves
    // like a real listing: shows on the board, obeys filters, groups by home region.
    const _oaMeta=COMPANY_META[name];
    if(_oaMeta&&(_oaMeta.registerInterest||_oaMeta.emailApply||_oaMeta.contact)&&!all.some(j=>j&&j.isOpenApp)) all=[...all,_makeOpenAppJob(name,_oaMeta)];
    // CD Projekt Red's "spontaneous application" is an open/register-interest posting,
    // not a real role — it's surfaced via their Register Interest button instead.
    if(/cd projekt/i.test(name)) all=all.filter(j=>!/spontaneous/i.test(j.title||""));
    if(!stateName) return all;
    // Only show jobs actually located in this sub-region. `stateName` is a US state
    // or CA province for the domestic tabs, and a country for the continent tabs.
    // Jobs belonging elsewhere appear under THAT region instead; remote/unpinnable
    // jobs fall back to the company's home region so they're not lost.
    const homeState=companyHomeState[name];
    return all.filter(j=>{
      if(j.isOpenApp) return true;       // open-application card shows in the company’s home listing (foreign tabs group by country, not city)
      const js=jobStateName(j);
      if(js==="REMOTE") return stateName==="Remote";        // remote jobs live in the Remote tab only
      if(js==="UNKNOWN") return stateName===homeState;       // unpinnable domestic → home region
      return js===stateName;                                 // a tracked region → that one only
    });
  };
  const [appliedSort,setAppliedSort]=useState("date-desc");
  const [appStage,setAppStage]=useState("applied");
  const [filters,setFilters]=useState({countries:[],states:[],titles:[],experience:[],tiers:[],remote:[],types:[],search:"",newOnly:false,activeOnly:true,emailApplyOnly:false,openAppOnly:false,minMatch:0,dateFrom:"",juniorOnly:false,noShipped:false,maxYears:0});
  // Search updates go through the isolated SearchBox (which debounces locally),
  // so typing never re-renders the whole board — only the committed value lands here.
  const onSearch=useCallback((v)=>{ setFilters(f=>f.search===v?f:{...f,search:v}); },[]);
  // Filter changes made OUTSIDE the search box that reset the search go through here, so the
  // box knows to show the new term (it otherwise keeps its own text — see SearchBox).
  const [searchResetKey,setSearchResetKey]=useState(0);
  const setFiltersExt=useCallback((f)=>{ setFilters(f); setSearchResetKey(k=>k+1); },[]);
  const [filterOpen,setFilterOpen]=useState(() => typeof window !== "undefined" ? window.innerWidth > 1780 : false);
  // When the user types a search query, auto-expand every country/state that
  // contains a matching company (by name) or matching job, so results are
  // immediately visible instead of hidden inside collapsed accordions.
  useEffect(()=>{
    const q=(filters.search||"").trim().toLowerCase();
    if(q.length<2) return; // one letter matches nearly every region — opening them all is what lagged
    const toOpen={};
    for(const [country,states] of Object.entries(ALL_JOBS_DATA)){
      let countryHasMatch=false;
      for(const [state,companies] of Object.entries(states)){
        let stateHasMatch=false;
        for(const [name,co] of Object.entries(companies)){
          const nameMatch=name.toLowerCase().includes(q);
          const jobMatch=(co.jobs||[]).some(j=>(j.title||"").toLowerCase().includes(q));
          const liveMatch=Array.isArray(liveJobs[name])&&liveJobs[name].some(j=>(j.title||"").toLowerCase().includes(q));
          if(nameMatch||jobMatch||liveMatch){ stateHasMatch=true; countryHasMatch=true; }
        }
        if(stateHasMatch) toOpen[`s-${country}-${state}`]=true;
      }
      if(countryHasMatch) toOpen[`c-${country}`]=true;
    }
    startTransition(()=>setExpanded(prev=>{ const add=Object.keys(toOpen).filter(k=>!prev[k]); if(!add.length) return prev; const n={...prev}; for(const k of add) n[k]=true; return n; }));
  },[filters.search,liveJobs]);
  const refreshTimer=useRef(null);

  useEffect(()=>{refreshTimer.current=setInterval(()=>setLastRefresh(new Date()),300000);return()=>clearInterval(refreshTimer.current);},[]);

  const login=async u=>{ _mqStartBoardDownload(); if(await banGate())return; setUser(u); };
  useEffect(()=>{ if(!user||!user.id||guest)return; notifyEmail("device-check"); },[user&&user.id,guest]);
  useEffect(()=>{ const on=!!(user&&user.id&&!guest); setAuthed(on); setUid(on?user.id:null); },[user&&user.id,guest]);
  const pageFiredRef=useRef(new Set());
  useEffect(()=>{
    if(user||guest){ if(!pageFiredRef.current.has("board")){ pageFiredRef.current.add("board"); track("pageview",{meta:{page:"board"}}); } return; }
    // landing shown; wait a beat so a returning user’s loading flash isn’t counted as a landing view
    const id=setTimeout(()=>{ if(!pageFiredRef.current.has("landing")){ pageFiredRef.current.add("landing"); track("pageview",{meta:{page:"landing"}}); } }, 1200);
    return ()=>clearTimeout(id);
  },[!!user,guest]);
  const guestLogin=u=>{setUser(u);setGuest(false);setShowLoginPopup(false);};
  // Lock page scroll while Journey Mode (full-screen globe) is active.
  useEffect(()=>{
    if(tab==="journey"){document.body.style.overflow="hidden";}
    else{document.body.style.overflow="";}
    return ()=>{document.body.style.overflow="";};
  },[tab]);
  const logout = async () => { await supabase.auth.signOut(); setUser(null); setShowAcct(false); };
  const updateUser=u=>setUser(u);
  // Inbox / job-alert notifications (in-website only for now).
  const [showInbox,setShowInbox]=useState(false);
  const inbox=(user&&user.profile&&user.profile.inbox)||[];
  const inboxUnread=inbox.filter(n=>!n.read).length;
  // Merge a patch into the user's profile in state AND persist to Supabase.
  const patchProfile=async(patch,opts={})=>{
    // Optimistic local update.
    setUser(u=>u?{...u,...(opts.name!=null?{name:opts.name}:{}),profile:{...(u.profile||{}),...patch}}:u);
    const uid=user&&user.id; if(!uid) return {ok:false,error:"no-user"};
    const uname=opts.name!=null?opts.name:((user&&user.name)||null);
    try{
      // Merge over the LATEST server data so we never clobber cron-managed fields.
      const { data:cur }=await supabase.from("profiles").select("data").eq("id",uid).single();
      const server=(cur&&cur.data)||{};
      const merged={...server,...patch};
      // seenInboxKeys only GROWS: union server + patch + every current inbox key,
      // so a surfaced/read/cleared job is never re-added as new.
      const inboxKeys=((merged.inbox)||[]).map(n=>n&&n.jobKey).filter(Boolean);
      merged.seenInboxKeys=[...new Set([...(server.seenInboxKeys||[]),...(patch.seenInboxKeys||[]),...inboxKeys].map(_inboxKeyFrom))].slice(-1500);
      // Use UPDATE (not upsert): the row always exists after signup, and upsert's INSERT
      // path needs an INSERT RLS policy that typically isn't granted to authenticated —
      // which made these client writes silently fail. UPDATE needs only the UPDATE policy.
      const _upd={data:merged}; if(uname!=null)_upd.name=uname;
      const { error }=await supabase.from("profiles").update(_upd).eq("id",uid);
      if(error) return {ok:false,error};
      return {ok:true};
    }catch(e){ return {ok:false,error:e}; }
  };
  // Inbox mutations run through the service-role server endpoint so they ALWAYS persist.
  // The client cannot reliably write `profiles` from the browser (authenticated upsert
  // needs an INSERT RLS policy that typically isn't granted), which is why clearing the
  // inbox never stuck. We update the UI optimistically, then reconcile with the server's
  // authoritative inbox.
  const inboxMutate=async(body)=>{
    try{
      const { data }=await supabase.auth.getSession();
      const tk=data&&data.session&&data.session.access_token;
      if(!tk) return;
      const r=await fetch("/api/inbox/mutate",{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${tk}`},body:JSON.stringify(body)});
      const j=await r.json().catch(()=>({}));
      if(r.ok&&j.ok&&Array.isArray(j.inbox)) setUser(u=>u?{...u,profile:{...(u.profile||{}),inbox:j.inbox}}:u);
    }catch(e){}
  };
  const markInboxRead=(id)=>{ setUser(u=>u?{...u,profile:{...(u.profile||{}),inbox:((u.profile&&u.profile.inbox)||[]).map(n=>n.id===id?{...n,read:true}:n)}}:u); inboxMutate({action:"read",id}); };
  const markAllInboxRead=()=>{ setUser(u=>u?{...u,profile:{...(u.profile||{}),inbox:((u.profile&&u.profile.inbox)||[]).map(n=>({...n,read:true}))}}:u); inboxMutate({action:"readAll"}); };
  const clearInbox=()=>{ setUser(u=>u?{...u,profile:{...(u.profile||{}),inbox:[]}}:u); inboxMutate({action:"clear"}); };
  const dismissInboxItem=(id)=>{ setUser(u=>u?{...u,profile:{...(u.profile||{}),inbox:((u.profile&&u.profile.inbox)||[]).filter(n=>n.id!==id)}}:u); inboxMutate({action:"dismiss",id}); };
  // Premium status at the app level (the inbox needs it to gate job alerts, and the
  // scan below only runs for premium users). AccountPanel fetches its own copy too.
  const [appPremium,setAppPremium]=useState(false);
  const [appPlan,setAppPlan]=useState("basic");
  const [appAdmin,setAppAdmin]=useState(false);
  const [appPlanFor,setAppPlanFor]=useState(null); // id of the user whose plan has loaded — the onboarding card waits for it
  const appIsPlus = appAdmin || appPremium || planRank(appPlan) >= 1; // Plus tier or above
  // ── Year Wrapped: the first visit of the new year shows last year's recap, once. ──
  // (?wrapped=2026 in the address bar opens it any time — handy for checking it.)
  const [wrapped,setWrapped]=useState(null); // {year,data}
  useEffect(()=>{
    const uid=user&&user.id; if(!uid||appPlanFor!==uid)return;
    let force=null; try{ const q=new URLSearchParams(window.location.search).get("wrapped"); if(q) force=Number(q)||wrappedYear(); }catch(e){}
    const y=force||wrappedYear();
    if(y<2026)return; // Wrapped starts with 2026
    if(!force){ try{ if(localStorage.getItem(`mq_wrapped_seen_${y}`))return; }catch(e){} if(user.profile&&user.profile.wrappedSeen&&user.profile.wrappedSeen[y])return; }
    let alive=true;
    const t=setTimeout(async()=>{ const d=await fetchWrapped(y); if(!alive||!d||!d.stats)return; if(!force&&(d.seen||!d.eligible))return; setWrapped({year:y,data:d}); },1500);
    return ()=>{alive=false;clearTimeout(t);};
  },[user&&user.id,appPlanFor]);
  // Re-open from the Account panel.
  useEffect(()=>{ const on=async(e)=>{ const y=(e.detail&&e.detail.year)||wrappedYear(); const d=await fetchWrapped(y); if(d&&d.stats)setWrapped({year:y,data:d}); }; window.addEventListener("mq-wrapped",on); return ()=>window.removeEventListener("mq-wrapped",on); },[]);
  const closeWrapped=()=>{ if(wrapped){ const y=wrapped.year; markWrappedSeen(y); setUser(u=>u?{...u,profile:{...(u.profile||{}),wrappedSeen:{...((u.profile&&u.profile.wrappedSeen)||{}),[y]:Date.now()}}}:u); } setWrapped(null); };
  // Share the loaded tier with the feature walkthroughs (they auto-play only for features you have).
  useEffect(()=>{ const uid=user&&user.id; _mqSetTier({uid:uid||null,ready:!uid||appPlanFor===uid,rank:!uid?-1:(appAdmin||appPremium)?2:planRank(appPlan)}); },[user&&user.id,appPlanFor,appAdmin,appPremium,appPlan]);
  const appFreeCredits = (user && user.profile && Number(user.profile.freeAiCredits)) || 0;
  const onbStatus = onboardingComplete((user && user.profile) || {}, appIsPlus);
  // Members who had the AI uses bar last time get its numbers requested right away, alongside the plan check.
  useEffect(()=>{
    const uid=user&&user.id; if(!uid) return; let had=false; try{ had=localStorage.getItem("mq_ai_bar")===uid; }catch(e){}
    if(appPlanFor!==uid){ if(had)_askAiUsage(uid); return; }
    const has=appPremium||appAdmin; if(has)_askAiUsage(uid);
    try{ if(has)localStorage.setItem("mq_ai_bar",uid); else if(had)localStorage.removeItem("mq_ai_bar"); }catch(e){}
  },[user&&user.id,appPlanFor,appPremium,appAdmin]);
  const planReady=!!(user&&appPlanFor===user.id); // until then everyone looks like Basic, so plan-based header items wait
  useEffect(() => {
    if (!user || !user.id) return;
    if (!onbStatus.complete || (user.profile && user.profile.onboardingRewarded)) return;
    (async () => {
      try {
        const { data: sx } = await supabase.auth.getSession();
        const tk = sx && sx.session && sx.session.access_token; if (!tk) return;
        const r = await fetch("/api/onboarding/claim-reward", { method: "POST", headers: { Authorization: `Bearer ${tk}` } });
        const j = await r.json().catch(() => ({}));
        if (j && j.granted) setUser(u => u ? { ...u, profile: { ...u.profile, onboardingRewarded: true, freeAiCredits: j.freeCredits } } : u);
        else if (j && j.alreadyClaimed) setUser(u => u ? { ...u, profile: { ...u.profile, onboardingRewarded: true } } : u);
      } catch (e) {}
    })();
  }, [onbStatus.complete, user && user.id]);
  const [toast,setToast]=useState("");
  useEffect(()=>{ if(!toast)return; const t=setTimeout(()=>setToast(""),3500); return ()=>clearTimeout(t); },[toast]);
  // ── AI background jobs: pulse the Applications/Saved tab when a backgrounded
  //    interview prep or tailored resume finishes while the user browses elsewhere. ──
  const [aiPulse,setAiPulse]=useState({resume:false,interview:false});
  const aiPollRef=useRef(null);
  useEffect(()=>{
    if(!user||!user.id){ if(aiPollRef.current){clearTimeout(aiPollRef.current);aiPollRef.current=null;} setAiPulse({resume:false,interview:false}); return; }
    let alive=true;
    // Adaptive, visibility-gated poll. The server now returns only UNSEEN jobs, so when the
    // user has nothing cooking (the usual case) this comes back empty and we back off hard.
    // We poll fast ONLY while a job is actually pending, never while the tab is hidden, and
    // kick an immediate check when a background job starts or the tab regains focus. This
    // replaces the old fixed 7s interval that hit /auth/v1/user + /rest/v1/ai_jobs forever
    // for every signed-in user — the single biggest remaining Supabase egress source.
    const ACTIVE_MS=8000, IDLE_MS=60000;
    const schedule=(ms)=>{ if(!alive)return; if(aiPollRef.current)clearTimeout(aiPollRef.current); aiPollRef.current=setTimeout(tick,ms); };
    const check=async()=>{
      try{
        const {data}=await supabase.auth.getSession();
        const tk=data&&data.session&&data.session.access_token; if(!tk)return false;
        const r=await fetch("/api/ai/jobs",{headers:{Authorization:`Bearer ${tk}`}});
        const j=await r.json().catch(()=>({})); if(!alive||!Array.isArray(j.jobs))return false;
        const done=j.jobs.filter(x=>x.status==="done"&&!x.seen);
        const next={resume:done.some(x=>x.kind==="resume"),interview:done.some(x=>x.kind==="interview")};
        setAiPulse(p=>(p.resume===next.resume&&p.interview===next.interview)?p:next);
        return j.jobs.some(x=>x.status==="pending"); // stay in fast cadence while waiting on a job
      }catch(e){ return false; }
    };
    const tick=async()=>{
      if(typeof document!=="undefined"&&document.hidden){ schedule(IDLE_MS); return; } // paused in background tabs
      const pending=await check();
      schedule(pending?ACTIVE_MS:IDLE_MS);
    };
    const onVis=()=>{ if(typeof document!=="undefined"&&!document.hidden){ if(aiPollRef.current)clearTimeout(aiPollRef.current); tick(); } };
    const onStart=()=>{ if(aiPollRef.current)clearTimeout(aiPollRef.current); tick(); }; // a background job just started → check now
    if(typeof document!=="undefined") document.addEventListener("visibilitychange",onVis);
    if(typeof window!=="undefined") window.addEventListener("mq-ai-job-started",onStart);
    tick();
    return ()=>{ alive=false; if(aiPollRef.current){clearTimeout(aiPollRef.current);aiPollRef.current=null;} if(typeof document!=="undefined")document.removeEventListener("visibilitychange",onVis); if(typeof window!=="undefined")window.removeEventListener("mq-ai-job-started",onStart); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[user&&user.id]);
  const markAiSeen=async(kind)=>{
    setAiPulse(p=>({...p,[kind]:false}));
    try{ const {data}=await supabase.auth.getSession(); const tk=data&&data.session&&data.session.access_token; if(!tk)return; await fetch("/api/ai/jobs",{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${tk}`},body:JSON.stringify({seenKind:kind})}); }catch(e){}
  };
  // React to the ?verify=... flag the verification link redirects back with.
  useEffect(()=>{
    if(typeof window==="undefined")return;
    const sp=new URLSearchParams(window.location.search);
    const v=sp.get("verify");
    if(!v)return;
    const msgs={success:"Email verified — all features unlocked!",already:"Your email is already verified.",expired:"That link expired. Sign in and resend a new one.",invalid:"That verification link is invalid.",error:"Something went wrong verifying. Please try again."};
    if(msgs[v]) setToast(msgs[v]);
    sp.delete("verify"); const qs=sp.toString();
    window.history.replaceState({}, "", window.location.pathname+(qs?`?${qs}`:""));
    if(v==="success"){ (async()=>{ try{ await supabase.auth.refreshSession(); }catch(e){} setUser(u=>u&&u.id?{...u,profile:{...(u.profile||{}),email_verified:true}}:u); })(); }
  },[]);
  const [breakdownJob,setBreakdownJob]=useState(null);
  const [applyCounts,setApplyCounts]=useState({});
  useEffect(()=>{ let on=true; fetch("/api/jobs/apply-counts").then(r=>r.json()).then(j=>{ if(on&&j&&j.counts)setApplyCounts(j.counts); }).catch(()=>{}); return ()=>{on=false;}; },[]);
  const [showUpgrade,setShowUpgrade]=useState(false);
  useEffect(()=>{ const h=()=>setShowUpgrade(true); window.addEventListener("mq-open-upgrade",h); return ()=>window.removeEventListener("mq-open-upgrade",h); },[]);
  // Reset the board to its default look whenever the signed-in user changes (sign out / sign in),
  // so one user never inherits how another left the tabs, filters, or breakdown — even on a shared computer.
  const prevUidRef=useRef();
  // Layout effect: runs before the browser draws, so the filter panel never shows for a moment and closes.
  useLayoutEffect(()=>{
    const uid=(user&&user.id)?user.id:null;
    if(prevUidRef.current!==undefined && prevUidRef.current!==uid){
      setTab("jobs"); setBreakdownJob(null); setFiltersExt(CLEAR); setAppStage("applied");
      setAppliedSort("date-desc"); setHideLocationTabs(false); setExpanded({});
      setFilterOpen(false); setShowInbox(false); setShowAcct(false); setShowUpgrade(false);
    }
    prevUidRef.current=uid;
  },[user&&user.id]);
  useEffect(()=>{ setBreakdownJob(null); },[tab]); // switching tabs closes the breakdown; board returns to normal
  const showBreakdown=useCallback((job)=>setBreakdownJob(cur=>{const same=cur&&(cur.id||cur.title)===(job.id||job.title);if(!same)track("match_view",{jobKey:`${job.company}|${job.title}|${job.location||""}`,company:job.company});return same?null:job;}),[]);
  useEffect(()=>{
    if(!user||!user.id){setAppPremium(false);setAppAdmin(false);return;}
    let alive=true;
    fetch(`/api/stripe/status?userId=${encodeURIComponent(user.id)}`).then(r=>r.json()).then(d=>{if(alive){setAppPremium(!!(d&&d.isPremium));setAppAdmin(!!(d&&d.isAdmin));setAppPlan((d&&d.plan)||"basic");setAppPlanFor(user.id);}}).catch(()=>{if(alive){setAppPremium(false);setAppAdmin(false);setAppPlanFor(user.id);}});
    return()=>{alive=false;};
  },[user&&user.id]);

  // Restore session on mount so refreshing the page doesn't log the user out.
  const [authChecked,setAuthChecked]=useState(()=>__mqAuthKnown());
  // Remember auth across client-side nav so returning to the board doesn't re-block on the auth check.
  useEffect(()=>{ if(authChecked){ __mqAuthCache={user,guest}; } },[user,guest,authChecked]);
  useEffect(()=>{
    let active=true;
    (async()=>{
      try{
        const { data:{ session } }=await supabase.auth.getSession();
        // Respect "stay signed in": if they opted out and the browser was fully closed
        // (sessionStorage cleared) then end the session instead of restoring it.
        let stay=true;
        try{ stay=localStorage.getItem("mq_stay")==="1"||sessionStorage.getItem("mq_session")==="1"; }catch{}
        if(session?.user&&!stay){ try{await supabase.auth.signOut();}catch{} if(active)setAuthChecked(true); return; }
        if(session?.user&&active){
          const uid=session.user.id, em=session.user.email;
          // Ban check, profile, applications and saved jobs are loaded together instead of one after
          // another (that chain held up the whole page by ~2s). A banned user is still signed out
          // before anything is shown.
          const _q=(p)=>Promise.resolve(p).then(r=>r||{},()=>({}));
          const [_banned,_prof,_apps,_sv]=await Promise.all([
            banGate(),
            _q(supabase.from("profiles").select("*").eq("id",uid).single()),
            _q(supabase.from("applications").select("*").eq("user_id",uid)),
            _q(supabase.from("saved_jobs").select("job_id,saved_at").eq("user_id",uid)),
          ]);
          if(_banned){ if(active)setAuthChecked(true); return; }
          let profile=_prof.data||null, applied={}, saved={};
          const apps=_apps.data, sv=_sv.data;
            (apps||[]).forEach(a=>{ applied[a.job_id]={ date:a.applied_at, status:a.status||"applied", title:a.job_title, company:a.company, url:a.job_url, salary:a.salary }; });
            (sv||[]).forEach(s=>{ saved[s.job_id]={ date:s.saved_at }; });
          const profData={...((profile&&profile.data)?profile.data:(profile||{})),email_verified:!!(profile&&profile.email_verified),plan:(profile&&profile.plan)||"basic"};
          if(active)setUser({ id:uid, email:em, name:profile?.name||profData.name||em, applied, saved, profile:profData });
        }
      }catch{}
      if(active)setAuthChecked(true);
    })();
    return ()=>{active=false;};
  },[]);

  const markApplied = useCallback(async (jobArg) => {
    if(user&&user.profile&&user.profile.email_verified===false){setToast("Verify your email from the Account tab to unlock this.");return;}
    const jobObj = (jobArg && typeof jobArg === "object") ? jobArg : null;
    const jobId = jobObj ? jobObj.id : jobArg;
    setUser(prev => ({ ...prev, applied: { ...prev.applied, [jobId]: { date: new Date().toISOString(), status: prev.applied?.[jobId]?.status || "applied", title: jobObj?.title, company: jobObj?.company, url: jobObj?.url || jobObj?.applyUrl, location: jobObj?.location, salary: jobObj?.salary } } }));
    if (!user?.id) return;
    const j = jobObj || Object.values(ALL_JOBS_DATA).flatMap(s => Object.values(s).flatMap(c => Object.values(c).flatMap(co => co.jobs))).find(x => x.id === jobId);
    if (!j) return;
    const row = { user_id: user.id, job_id: jobId, job_title: j.title, company: j.company, job_url: j.url || j.applyUrl, salary: j.salary || null, applied_at: new Date().toISOString() };
    const { error } = await supabase.from("applications").upsert(row, { onConflict: "user_id,job_id" });
    if (error) {
      // Constraint for onConflict may be missing — fall back to delete + insert so it always persists.
      await supabase.from("applications").delete().eq("user_id", user.id).eq("job_id", jobId);
      await supabase.from("applications").insert(row);
    }
    track("job_apply_confirmed", { jobKey: `${j.company}|${j.title}`, company: j.company });
  }, [user?.id]);

  // Toggle per-company job-post notifications (stored in profile.notifyCompanies)
  const toggleNotify = useCallback(async (companyName) => {
    if(user&&user.profile&&user.profile.email_verified===false){setToast("Verify your email from the Account tab to unlock this.");return;}
    const cur = user?.profile?.notifyCompanies || [];
    if(!cur.includes(companyName)){
      const limit = (appAdmin||appPremium) ? Infinity : (appIsPlus ? 15 : 5);
      if(cur.length >= limit){
        setToast(appIsPlus ? `Plus follows up to 15 companies — upgrade to Premium for unlimited.` : `Basic follows up to 5 companies — upgrade for more.`);
        return;
      }
    }
    const next = cur.includes(companyName) ? cur.filter(c => c !== companyName) : [...cur, companyName];
    patchProfile({ notifyCompanies: next });
  },[user,appAdmin,appPremium,appIsPlus]);
  const removeApplied = async (jobId) => {
    const _prevApp = user?.applied?.[jobId];
    setUser(prev => { const na = { ...prev.applied }; delete na[jobId]; return { ...prev, applied: na }; });
    if (!user?.id) return;
    const { error } = await supabase.from("applications").delete().eq("user_id", user.id).eq("job_id", jobId).then(r=>r,()=>({error:true}));
    if (error && _prevApp) { setUser(prev => ({ ...prev, applied: { ...prev.applied, [jobId]: _prevApp } })); setToast("Couldn't remove that application — check your connection and try again."); }
  };
  // Update an application's status (Applied → Response → Interview → Offer / Rejected).
  const setAppStatus = async (jobId, status) => {
    const _prevStatus = user?.applied?.[jobId]?.status;
    setUser(prev => ({ ...prev, applied: { ...prev.applied, [jobId]: { ...(prev.applied?.[jobId] || {}), status } } }));
    if (!user?.id) return;
    const { error } = await supabase.from("applications").update({ status, status_updated_at: new Date().toISOString() }).eq("user_id", user.id).eq("job_id", jobId).then(r=>r,()=>({error:true}));
    if (error) { setUser(prev => ({ ...prev, applied: { ...prev.applied, [jobId]: { ...(prev.applied?.[jobId] || {}), status: _prevStatus } } })); setToast("Couldn't update that application — check your connection and try again."); return; }
    track("application_status", { company: (user.applied?.[jobId]?.company) || null, meta: { status } });
  };

  // Save / unsave a job (bookmark). Mirrors applications; stored in the saved_jobs table.
  const toggleSaved = useCallback(async (job) => {
    if(user&&user.profile&&user.profile.email_verified===false){setToast("Verify your email from the Account tab to unlock this.");return;}
    const jobId = job.id;
    const isSaved = !!user?.saved?.[jobId];
    setUser(prev => { const ns = { ...(prev.saved || {}) }; if (isSaved) delete ns[jobId]; else ns[jobId] = { date: new Date().toISOString() }; return { ...prev, saved: ns }; });
    if (!user?.id) return;
    const _undoSave=()=>{ setUser(prev => { const ns = { ...(prev.saved || {}) }; if (isSaved) ns[jobId] = user.saved[jobId]; else delete ns[jobId]; return { ...prev, saved: ns }; }); setToast("Couldn't update your saved jobs — check your connection and try again."); };
    if (isSaved) {
      const { error } = await supabase.from("saved_jobs").delete().eq("user_id", user.id).eq("job_id", jobId).then(r=>r,()=>({error:true}));
      if (error) _undoSave();
    } else {
      const { error } = await supabase.from("saved_jobs").upsert({ user_id: user.id, job_id: jobId, job_title: job.title, company: job.company, job_url: job.url, location: job.location || null, salary: job.salary || null, saved_at: new Date().toISOString() }, { onConflict: "user_id,job_id" }).then(r=>r,()=>({error:true}));
      if (error) { _undoSave(); return; }
      track("job_save", { jobKey: `${job.company}|${job.title}|${job.location || ""}`, company: job.company });
    }
  }, [user?.id, user?.saved]);

  const toggle=k=>setExpanded(e=>({...e,[k]:!e[k]}));

  const compiledTitleFilters=useMemo(()=>(filters.titles||[]).map(_compileTitleFilter),[filters.titles]);
  const matches=job=>{
    const f=filters;
    if(_isEvergreen(job)&&!_OPENAPP_RE.test(job.title||""))return false; // talent-community / general-application signups aren't real roles
    if(_isOpenAppJob(job)&&(hideLocationTabs||jobSort!=="default")&&!f.openAppOnly)return false; // open-app cards show in the grouped location-tab view; hidden in the flat/sorted list
    if(compiledTitleFilters.length>0){const jt=_mqStrip(_mqNorm(job.title||""));if(!compiledTitleFilters.some(alts=>_titleMatchesCompiled(jt,alts)))return false;}
    if(f.experience?.length>0&&!f.experience.includes(job.experience))return false;
    if(f.juniorOnly&&!job.juniorFriendly)return false;
    if(f.noShipped&&job.needsShipped)return false;
    if(f.maxYears>0&&!(job.yearsMin!=null&&job.yearsMin<=f.maxYears))return false;
    if(f.remote.length>0){ // OR across work-type categories: match jobs fitting ANY selected option
      const okR=f.remote.includes("Remote OK")&&job.isRemote;
      const okH=f.remote.includes("Hybrid")&&job.isHybrid;
      const okO=f.remote.includes("On-site Only")&&!job.isRemote&&!job.isHybrid;
      if(!(okR||okH||okO))return false;
    }
    if(f.types.length>0&&!f.types.includes(job.type))return false;
    if(f.dateFrom&&new Date(job.posted)<new Date(f.dateFrom))return false;
    if(f.newOnly&&!job.isNew)return false;
    if(f.emailApplyOnly&&!job.isEmailApply)return false;
    if(f.openAppOnly&&!_isOpenAppJob(job))return false;
    if(f.minMatch>0){const ms=computeMatchScore(job,user?.profile)?.score??-1;if(ms<f.minMatch)return false;}
    if(f.search){const q=f.search.toLowerCase();const t=_mqSearchText(job);if(!t.title.includes(q)&&!t.company.includes(q))return false;}
    return true;
  };
  // Same as matches() but ignores the search term (used when a company name already
  // matched the search, so we show all its jobs that pass the other filters).
  const matchesExceptSearch=job=>{
    const f=filters;
    if(_isEvergreen(job)&&!_OPENAPP_RE.test(job.title||""))return false;
    if(_isOpenAppJob(job)&&(hideLocationTabs||jobSort!=="default")&&!f.openAppOnly)return false; // open-app cards show in the grouped location-tab view; hidden in the flat/sorted list
    if(compiledTitleFilters.length>0){const jt=_mqStrip(_mqNorm(job.title||""));if(!compiledTitleFilters.some(alts=>_titleMatchesCompiled(jt,alts)))return false;}
    if(f.experience?.length>0&&!f.experience.includes(job.experience))return false;
    if(f.juniorOnly&&!job.juniorFriendly)return false;
    if(f.noShipped&&job.needsShipped)return false;
    if(f.maxYears>0&&!(job.yearsMin!=null&&job.yearsMin<=f.maxYears))return false;
    if(f.remote.length>0){ // OR across work-type categories: match jobs fitting ANY selected option
      const okR=f.remote.includes("Remote OK")&&job.isRemote;
      const okH=f.remote.includes("Hybrid")&&job.isHybrid;
      const okO=f.remote.includes("On-site Only")&&!job.isRemote&&!job.isHybrid;
      if(!(okR||okH||okO))return false;
    }
    if(f.types.length>0&&!f.types.includes(job.type))return false;
    if(f.dateFrom&&new Date(job.posted)<new Date(f.dateFrom))return false;
    if(f.newOnly&&!job.isNew)return false;
    if(f.emailApplyOnly&&!job.isEmailApply)return false;
    if(f.openAppOnly&&!_isOpenAppJob(job))return false;
    if(f.minMatch>0){const ms=computeMatchScore(job,user?.profile)?.score??-1;if(ms<f.minMatch)return false;}
    return true;
  };

  const sortJobs=jobs=>{
    const arr=jobs.slice();
    if(jobSort==="match"){
      // Precompute each job's score ONCE so the comparator is a pure lookup. Calling
      // computeMatchScore inside the comparator made it inconsistent mid-sort, which
      // left a block of jobs stuck at the top regardless of their score.
      const sc=new Map();
      for(const j of arr){ const s=computeMatchScore(j,user?.profile)?.score; sc.set(j,Number.isFinite(s)?s:-1); }
      return arr.sort((a,b)=>sc.get(b)-sc.get(a));
    }
    if(jobSort==="newest"){
      // Newest = real dated postings only. The evergreen "Open Application" / register-
      // interest cards have no post date and aren't actual openings, so they're excluded
      // from the recency view instead of filling the top of it.
      const real=arr.filter(j=>!_isOpenAppJob(j));
      const tm=new Map();
      for(const j of real){ const t=j.posted?new Date(j.posted).getTime():NaN; tm.set(j,Number.isFinite(t)?t:null); }
      return real.sort((a,b)=>{
        const va=tm.get(a),vb=tm.get(b);
        if(va===null&&vb===null)return 0;
        if(va===null)return 1;  // undated jobs always sort to the end
        if(vb===null)return -1;
        const d=vb-va; return sortRev?-d:d;
      });
    }
    if(jobSort==="experience"){
      const order={"Entry Level":0,"Mid Level":1,"Senior":2,"Lead":3,"Principal":4,"Director":5};
      return arr.sort((a,b)=>{const ra=order[a&&a.experience],rb=order[b&&b.experience];const ua=ra===undefined,ub=rb===undefined;if(ua&&ub)return 0;if(ua)return 1;if(ub)return -1;const d=ra-rb;return sortRev?-d:d;});
    }
    return arr; // default: natural (board) order
  };

  const allTitles=JOB_CATS.slice().sort();
  const hasAnyFilter=filters.titles.length>0||(filters.experience?.length||0)>0||filters.juniorOnly||filters.noShipped||filters.maxYears>0||(filters.tiers?.length||0)>0||filters.remote.length>0||filters.types.length>0||filters.dateFrom||filters.newOnly||filters.activeOnly||filters.emailApplyOnly||filters.openAppOnly||filters.minMatch>0||!!filters.search;
  const activeCount=filters.countries.length+filters.states.length+filters.titles.length+(filters.experience?.length||0)+(filters.juniorOnly?1:0)+(filters.noShipped?1:0)+(filters.maxYears>0?1:0)+(filters.tiers?.length||0)+filters.remote.length+filters.types.length+(filters.dateFrom?1:0)+(filters.newOnly?1:0)+(filters.activeOnly?1:0)+(filters.emailApplyOnly?1:0)+(filters.openAppOnly?1:0)+(filters.minMatch>0?1:0);
  const CLEAR={countries:[],states:[],titles:[],experience:[],tiers:[],remote:[],types:[],search:"",newOnly:false,activeOnly:true,emailApplyOnly:false,openAppOnly:false,minMatch:0,dateFrom:"",juniorOnly:false,noShipped:false,maxYears:0};

  // One-time onboarding: apply a new user's personalization (from /personalize) to
  // their profile AND seed a starter board filter for their very first visit only.
  useEffect(()=>{
    if(!user||!user.id) return;
    let pers=null;
    try{ pers=JSON.parse(sessionStorage.getItem("mq_personalization")||"null"); }catch(e){}
    if(!pers) return;
    sessionStorage.removeItem("mq_personalization"); // apply once, then revert to normal
    const patch={};
    if(Array.isArray(pers.roles)&&pers.roles.length) patch.role=pers.roles.join(", ");
    if(Array.isArray(pers.openTo)&&pers.openTo.length) patch.openTo=pers.openTo;
    if(pers.country) patch.country=pers.country;
    if(Object.keys(patch).length) patchProfile(patch);
    // Build the starter filter from their picks.
    const sf={countries:[],states:[],titles:[],experience:[],tiers:[],remote:[],types:[],search:"",newOnly:false,activeOnly:true,emailApplyOnly:false,openAppOnly:false,minMatch:0,dateFrom:"",juniorOnly:false,noShipped:false,maxYears:0};
    if(pers.country){
      if(pers.country==="United States"||pers.country==="Canada") sf.countries=[pers.country];
      else { const cont=COUNTRY_CONTINENT[pers.country]; if(cont) sf.countries=[cont]; }
    }
    if(Array.isArray(pers.roles)&&pers.roles.length) sf.titles=[...pers.roles];
    if(Array.isArray(pers.openTo)&&pers.openTo.length){
      const remote=[], types=[];
      if(pers.openTo.includes("Remote")) remote.push("Remote OK");
      if(pers.openTo.includes("Hybrid")) remote.push("Hybrid");
      if(pers.openTo.includes("On-site")) remote.push("On-site Only");
      if(pers.openTo.includes("Full-time")) types.push("Full-time");
      if(pers.openTo.includes("Contract")) types.push("Contract");
      sf.remote=remote; sf.types=types;
    }
    if(sf.countries.length||sf.titles.length||sf.remote.length||sf.types.length) setFiltersExt(sf);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[user&&user.id]);

  // All jobs flat list for stats — memoized so it doesn't rebuild on every render
  // (e.g. each keystroke). Rebuilds only when live jobs change.
  // Every open position on the site, counted once per company. Companies listed in
  // more than one state used to have their jobs counted once per listing, which
  // inflated this number. Passing no region means no location filtering, so jobs in
  // every region (including "Other Locations") are included.
  const allJobs=useMemo(()=>{
    const seen=new Set();
    const out=[];
    for(const states of Object.values(ALL_JOBS_DATA))
      for(const companies of Object.values(states))
        for(const [nm,co] of Object.entries(companies)){
          if(seen.has(nm)) continue;
          seen.add(nm);
          out.push(...getDisplayJobs(nm,co.jobs));
        }
    return out;
  },[liveJobs]);
  // Live heatmap intensity: current job count per region, recomputed whenever
  // the live feed adds or removes jobs (drives the globe's brightness).
  const heatPlaces=useMemo(()=>{ const out=[]; for(const j of allJobs){ const pl=jobPlace(j); if(pl&&typeof pl==="object"&&pl.sub) out.push({region:pl.sub,location:j.location,company:j.company}); } return out; },[allJobs]);
  const heatStudios=useMemo(()=>{ const out=[]; for(const [country,states] of Object.entries(COMPANIES_DATA)) for(const [region,list] of Object.entries(states)) for(const c of list) out.push({country,region,name:c.name}); return out; },[]);
  const totalJobs=useMemo(()=>allJobs.filter(matches).length,[allJobs,filters,user]);
  // NOTE: the inbox is populated ENTIRELY server-side now, by the alert crons
  // (scan-instant-alerts every ~15 min for Plus alerts, scan-alerts daily for company
  // follows). They re-read each user's FRESH seen-set before writing, so a cleared job
  // never reappears. The old client-side scan that used to live here wrote the inbox
  // from the browser's in-memory seen-set, which went stale the moment the user cleared
  // the inbox (clearing only refreshed `inbox` in state, not `seenInboxKeys`) — so it
  // kept re-adding cleared jobs. Removed; the client only READS the inbox and mutates it
  // through /api/inbox/mutate.
  const newJobs=useMemo(()=>allJobs.filter(j=>j.isNew&&matches(j)).length,[allJobs,filters,user]);
  const totalCos=useMemo(()=>{const seen=new Set();for(const s of Object.values(ALL_JOBS_DATA))for(const c of Object.values(s))for(const nm of Object.keys(c))seen.add(nm);return seen.size;},[]);
  // Company dots for Journey Mode: one dot per company, scattered deterministically
  // within its US state, tagged with how many live jobs it has. Computed once from
  // the static company tree (cheap, memoized).
  const journeyDots=useMemo(()=>{
    const dots=[];
    for(const [country,states] of Object.entries(ALL_JOBS_DATA)){
      const geoSet=country==="Canada"?CA_PROVINCES_GEO:US_STATES_GEO;
      for(const [stateName,companies] of Object.entries(states)){
        const pc=STATE_NAME_TO_POSTAL[(stateName||"").toLowerCase()];
        const geo=pc&&geoSet[pc];
        if(!geo) continue; // skip states/provinces we have no polygon for
        const names=Object.keys(companies);
        // Scatter one point per company inside the state polygon.
        const pts=scatterPins(pc,geo,names.length);
        names.forEach((name,i)=>{
          const co=companies[name];
          const djobs=getDisplayJobs(name,co.jobs,stateName);
          const jobCount=djobs.length;
          const [lng,lat]=pts[i]||geo.c;
          dots.push({ name, state:stateName, country, postal:pc, lat, lng, jobCount,
            applied: djobs.some(j=>user?.applied?.[j.id]) });
        });
      }
    }
    return dots;
  },[user,liveJobs]);
  // For Journey Mode's company panel: return the real display jobs for a company
  // (live ATS jobs + any volunteer overrides), matching the job board.
  const getCompanyJobs=(companyName)=>{
    if(!companyName) return [];
    // Find the company's stored jobs in the tree (company names are unique).
    let gen=[], found=false;
    for(const states of Object.values(ALL_JOBS_DATA)){
      for(const companies of Object.values(states)){
        if(companies[companyName]){ gen=companies[companyName].jobs||[]; found=true; break; }
      }
      if(found) break;
    }
    return getDisplayJobs(companyName,gen);
  };
  // Corrected display tree: place each company under the state(s) its jobs are
  // actually located in. Foreign/remote jobs stay under the company's home state.
  // Recomputes when live jobs change.
  const displayTreeData=useMemo(()=>{
    const newRegs=[];
    // Map state name -> country (from the static data + known regions).
    const stateCountry={};
    for(const [country,states] of Object.entries(COMPANIES_DATA))
      for(const state of Object.keys(states)) stateCountry[state]=country;
    // US states & CA provinces we know about (for new placements).
    for(const pc in US_STATES_GEO) stateCountry[US_STATES_GEO[pc].name]=stateCountry[US_STATES_GEO[pc].name]||"United States";
    for(const pc in CA_PROVINCES_GEO) stateCountry[CA_PROVINCES_GEO[pc].name]=stateCountry[CA_PROVINCES_GEO[pc].name]||"Canada";

    // Start from the static tree (clone company objects by reference is fine; we
    // only read .jobs/.url/etc and never mutate them).
    const tree={};
    const ensure=(country,state)=>{
      if(!country) return null;
      tree[country]=tree[country]||{};
      tree[country][state]=tree[country][state]||{};
      return tree[country][state];
    };
    // Seed with existing companies in their home states. World countries (Australia,
    // New Zealand, …) nest under their continent (Oceania → Australia → companies),
    // matching where live foreign jobs land; US/Canada/Remote stay top-level.
    for(const [country,states] of Object.entries(ALL_JOBS_DATA))
      for(const [state,companies] of Object.entries(states))
        for(const [name,co] of Object.entries(companies)){
          const cont=COUNTRY_CONTINENT[country];
          const node = cont ? ensure(cont,country) : ensure(country,state);
          if(node) node[name]=co;
        }
    // For each company with live jobs, add it to any region those jobs are in —
    // US states, CA provinces, and now foreign countries under their continent.
    for(const [name,live] of Object.entries(liveJobs)){
      if(!Array.isArray(live)||!live.length) continue;
      const baseCo=(()=>{
        for(const states of Object.values(ALL_JOBS_DATA))
          for(const companies of Object.values(states))
            if(companies[name]) return companies[name];
        return {name,url:(live[0]&&live[0].url)||"",jobs:[]};
      })();
      // Collect every (top,sub) placement this company's live jobs resolve to.
      const placements=new Map(); // "top\u241fsub" -> {top,sub}
      for(const j of live){
        const p=jobPlace(j);
        if(p==="REMOTE"){ placements.set("Remote\u241fRemote",{top:"Remote",sub:"Remote"}); continue; }
        if(typeof p==="string") continue;           // UNKNOWN / (legacy) FOREIGN
        placements.set(p.top+"\u241f"+p.sub,p);
      }
      for(const {top,sub} of placements.values()){
        // Domestic subs must be a state/province we track; foreign subs are countries.
        if(!isContinent(top) && stateCountry[sub]!==top) continue;
        const node=ensure(top,sub);
        if(node && !node[name]){
          node[name]=baseCo;
          // Track as a NEW registration when the company wasn't already listed there.
          const exists=ALL_JOBS_DATA[top]&&ALL_JOBS_DATA[top][sub]&&ALL_JOBS_DATA[top][sub][name];
          const origState=companyHomeState[name];
          if(!exists && origState!==sub){
            newRegs.push({company:name,state:sub,country:top,
              jobCount:live.filter(j=>{const p=jobPlace(j);return typeof p!=="string"&&p.top===top&&p.sub===sub;}).length});
          }
        }
      }
    }
    return {tree,newRegs};
  },[liveJobs]);
  const displayTree=displayTreeData.tree;
  // Flat job list for "hide location tabs" mode: flatten the tree, honoring the
  // region/state filters + search + all other filters + the active sort.
  const flatJobs=useMemo(()=>{
    // Compute the flat global list when the flat toggle is on OR any global sort is
    // active — a ranked sort (newest/match/experience) only makes sense as one list,
    // not re-ranked inside each location-grouped company tab.
    if(!hideLocationTabs && jobSort==="default") return [];
    const out=[]; const seen=new Set();
    for(const [country,states] of Object.entries(displayTree)){
      if(filters.countries.length>0 && !filters.countries.includes(country)) continue;
      for(const [state,companies] of Object.entries(states)){
        if(filters.states.length>0 && !filters.states.includes(state)) continue;
        for(const [name,co] of Object.entries(companies)){
          const nameHit=filters.search && name.toLowerCase().includes(filters.search.toLowerCase());
          for(const j of getDisplayJobs(name,co.jobs,state)){
            if(nameHit?matchesExceptSearch(j):matches(j)){
              const k=`${j.company}|${j.title}|${j.location||""}`; // dedup identical postings across regions
              if(seen.has(k)) continue; seen.add(k);
              out.push(j);
            }
          }
        }
      }
    }
    return sortJobs(out);
  },[hideLocationTabs,displayTree,filters,jobSort,sortRev,user]);
  // Filter options come from the LIVE tree so continents and their countries show
  // up as soon as jobs are found there (not just the static US/CA seed data).
  const allCountries=useMemo(()=>{
    const keys=Object.keys(displayTree);
    return keys.sort((a,b)=>{
      const ia=REGION_ORDER.indexOf(a), ib=REGION_ORDER.indexOf(b);
      const ra=ia===-1?REGION_ORDER.length:ia, rb=ib===-1?REGION_ORDER.length:ib;
      return ra!==rb?ra-rb:a.localeCompare(b);
    });
  },[displayTree]);
  const allStates=useMemo(()=>[...new Set(Object.values(displayTree).flatMap(s=>Object.keys(s)))].sort(),[displayTree]);
  // Autocomplete option lists for the job-alert wizard.
  const companyOptions=useMemo(()=>[...new Set(allJobs.map(j=>j.company).filter(Boolean))].sort(),[allJobs]);
  const locationOptions=useMemo(()=>{
    const s=new Set(["Remote"]);
    for(const c of allCountries) s.add(c);
    for(const st of allStates) s.add(st);
    for(const k of Object.keys(CITY_COUNTRY)) s.add(titleCasePlace(k));
    for(const k of Object.keys(DOMESTIC_CITY_STATE)) s.add(titleCasePlace(k));
    return [...s].sort();
  },[allCountries,allStates]);
  // Click a job notification → jump to it on the board: expand its region/state/company and scroll to it.
  const openJobFromInbox=(n)=>{
    markInboxRead(n.id);
    let found=null, exact=false;
    for(const [country,states] of Object.entries(displayTree)){
      for(const [state,companies] of Object.entries(states)){
        const co=companies[n.company];
        if(!co) continue;
        const dj=getDisplayJobs(n.company,co.jobs,state);
        if(dj.some(j=>j.title===n.title)){ found={country,state}; exact=true; break; }
        if(!found) found={country,state};
      }
      if(exact) break;
    }
    setShowInbox(false);
    setTab("jobs");
    if(!found){ setFiltersExt({...CLEAR,search:n.company}); return; } // company not currently on the board → surface via search
    const {country,state}=found;
    setFiltersExt(hideLocationTabs?{...CLEAR,search:n.company}:CLEAR); // flat view has a 200-item cap → focus the company so the job is on screen
    setExpanded(prev=>({...prev,[`c-${country}`]:true,[`s-${country}-${state}`]:true,[`co-${country}-${state}-${n.company}`]:true}));
    const findAndScroll=(attempt=0)=>{
      let el=document.getElementById(`mqjob-${n.company}|${n.title}|${n.location||""}`);
      if(!el){ // location may differ (esp. in flat view) — match by company|title
        const prefix=`mqjob-${n.company}|${n.title}|`;
        for(const e of document.querySelectorAll('[id^="mqjob-"]')){ if(e.id.indexOf(prefix)===0){ el=e; break; } }
      }
      if(!el) el=document.getElementById(`mqco-${country}-${state}-${n.company}`);
      if(el){
        el.scrollIntoView({behavior:"smooth",block:"center"});
        el.classList.add("mq-pulse");
        setTimeout(()=>el.classList.remove("mq-pulse"),2400);
      } else if(attempt<4){ setTimeout(()=>findAndScroll(attempt+1),300); } // list may still be rendering
    };
    setTimeout(()=>findAndScroll(0),350);
  };
  // Precompute country/state totals once per data change (not per expand toggle).
  const treeCounts=useMemo(()=>{
    const cc={},sc={};
    for(const [country,states] of Object.entries(displayTree)){
      let cMatched=[];
      for(const [state,companies] of Object.entries(states)){
        const sAll=Object.entries(companies).flatMap(([nm,co])=>getDisplayJobs(nm,co.jobs,state));
        const sMatched=sAll.filter(matches);   // run matches() ONCE per job, reuse for both counts
        sc[`${country}|${state}`]={total:sMatched.length,hasNew:sMatched.some(j=>j.isNew)};
        cMatched=cMatched.concat(sMatched);    // accumulate already-matched jobs (no re-matching)
      }
      cc[country]={total:cMatched.length,hasNew:cMatched.some(j=>j.isNew)};
    }
    return {country:cc,state:sc};
  },[displayTree,liveJobs,filters,user]);
  const companyJobsCache=useMemo(()=>{
    const cache={};
    const searchQ=(filters.search||"").toLowerCase();
    for(const [country,states] of Object.entries(displayTree)){
      for(const [state,companies] of Object.entries(states)){
        for(const [name,company] of Object.entries(companies)){
          const displayJobs=getDisplayJobs(name,company.jobs,state);
          const nameMatchesSearch=searchQ&&name.toLowerCase().includes(searchQ);
          const fJobs=sortJobs(displayJobs.filter(j=>nameMatchesSearch?matchesExceptSearch(j):matches(j)));
          cache[`${country}|${state}|${name}`]={fJobs,displayJobs,nameMatchesSearch};
        }
      }
    }
    return cache;
  },[displayTree,liveJobs,filters,user,jobSort,sortRev]);
  // Which studios pass the active filters, per state — worked out once when the data or
  // filters change. (It used to be recomputed for every state on every render, so opening
  // or closing any tab redid the whole board's filtering.)
  const companyFilterData=useMemo(()=>{
    const shown=new Set(), perState={};
    const jlf=filters.titles.length>0||(filters.experience?.length||0)>0||filters.juniorOnly||filters.noShipped||filters.maxYears>0||filters.remote.length>0||filters.types.length>0||filters.dateFrom||filters.newOnly||filters.minMatch>0||filters.openAppOnly;
    const volOnly=filters.types.length===1&&filters.types[0]==="Volunteer";
    const q=(filters.search||"").toLowerCase();
    const passes=(country,state,name,company)=>{
      if(!hasAnyFilter)return true;
      if((filters.tiers?.length||0)>0&&!filters.tiers.includes(companyTier(name)))return false;
      const c=companyJobsCache[`${country}|${state}|${name}`];
      const dj=c?c.displayJobs:getDisplayJobs(name,company.jobs,state);
      let any=null; const anyMatch=()=>any===null?(any=dj.some(j=>matches(j))):any;
      if(filters.activeOnly&&dj.length===0&&!(company.emailApply||company.registerInterest==="email"||(filters.openAppOnly&&company.registerInterest)))return false;
      if(filters.emailApplyOnly&&!company.emailApply&&!dj.some(j=>j.isEmailApply))return false;
      if(volOnly&&(company.volunteer||dj.some(j=>j.isVolunteer||j.type==="Volunteer")))return true;
      if(q&&!name.toLowerCase().includes(q)&&!anyMatch())return false;
      if(jlf&&!anyMatch())return false;
      return true;
    };
    for(const [country,states] of Object.entries(displayTree)) for(const [state,companies] of Object.entries(states)){
      let n=0;
      for(const [name,company] of Object.entries(companies)) if(passes(country,state,name,company)){ shown.add(`${country}|${state}|${name}`); n++; }
      perState[`${country}|${state}`]=n;
    }
    return {shown,perState};
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[companyJobsCache,displayTree,filters,hasAnyFilter]);
  const appliedJobs=useMemo(()=>{
    const out=[];
    for(const [jid,entry] of Object.entries(user?.applied||{})){
      const live=allJobs.find(j=>j.id===jid);
      if(live) out.push(live);
      else out.push({id:jid,title:entry?.title||"Application",company:entry?.company||"",url:entry?.url||"",applyUrl:entry?.url||"",location:entry?.location||"",salary:entry?.salary||"",isRemote:false,isHybrid:false,isEmailApply:false,experience:"",type:"",responsibilities:[],requirements:[]});
    }
    return out;
  },[allJobs,user]);
  const savedJobs=useMemo(()=>allJobs.filter(j=>user?.saved?.[j.id]),[allJobs,user]);

  // Track each committed search with how many jobs matched — powers "top searches"
  // and, critically, "searches that returned nothing" (what jobs to go add).
  // With search-as-you-type, only a term that sits for 1.5 s is logged, so partial words
  // ("g", "ga", "gam") don't pollute Top searches / no-result searches.
  useEffect(()=>{
    const q=(filters.search||"").trim();
    if(q.length<2) return;
    const t=setTimeout(()=>{
      const ql=q.toLowerCase();
      const results=allJobs.filter(j=>{const x=_mqSearchText(j);return x.title.includes(ql)||x.company.includes(ql);}).length;
      track("search",{meta:{q:q.slice(0,80),results}});
    },1500);
    return ()=>clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[filters.search]);

  if(!user&&!guest){
    if(!authChecked)return <div style={{minHeight:"100vh",background:"#080608",display:"flex",alignItems:"center",justifyContent:"center"}}><div style={{color:"#c9a84c",fontFamily:"'Cinzel',serif",fontSize:14,letterSpacing:1,display:"flex",alignItems:"center",gap:8,justifyContent:"center"}}><I.Sword s={16} c="#c9a84c"/>Loading…</div></div>;
    return <Auth onLogin={login} onGuest={()=>setGuest(true)} outage={outage}/>;
  }

  // (The full-screen "Gathering jobs" loader was replaced by the real page with skeleton rows in
  // the job list while the board loads — see BoardSkeleton.)

  const G="linear-gradient(135deg,#c9a84c,#e8613a)";
  const gBg="linear-gradient(135deg,rgba(201,168,76,.2),rgba(232,97,58,.15))";
  const sortChip=(val,lbl,dir)=><button data-sk="" onClick={()=>{if(jobSort===val){if(dir)setSortRev(r=>!r);}else{setJobSort(val);setSortRev(false);}}} style={{background:jobSort===val?"rgba(201,168,76,.15)":"rgba(201,168,76,.05)",border:`1px solid ${jobSort===val?"rgba(201,168,76,.4)":"rgba(201,168,76,.12)"}`,color:jobSort===val?"#f0d080":"rgba(244,237,216,.45)",cursor:"pointer",borderRadius:20,fontSize:mobile?9.5:10,padding:mobile?"4px 9px":"3px 12px",fontFamily:"'Cinzel',serif",letterSpacing:.3,transition:"all .15s",display:"inline-flex",alignItems:"center",gap:4}}>{lbl}{dir&&jobSort===val&&<span style={{fontSize:9}}>{sortRev?"▼":"▲"}</span>}</button>;

  return <>
    <Head>
      <title>Main Quest Jobs - Game Industry Job Hub</title>
      <meta name="description" content={`Find your next game industry job. ${MQ_STUDIOS_LABEL} studios and ${MQ_ROLES_LABEL} open roles, with AI-powered applications.`}/>
      <meta name="viewport" content="width=device-width, initial-scale=1"/>
      <link rel="preconnect" href="https://fonts.googleapis.com"/>
      <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous"/>
      <link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=Cinzel:wght@400;700;900&family=Cinzel+Decorative:wght@700&display=swap" rel="stylesheet"/>
    </Head>
    <div className={!introDone&&tab==="jobs"?"mq-load":reveal?"mq-in":undefined} style={{minHeight:"100vh",background:"#080608",color:"#f4edd8",fontFamily:"'Space Grotesk',sans-serif",position:"relative",overflowX:"hidden",display:"flex",flexDirection:"column"}}>
    {/* Desktop background globe — large, bottom-left, behind everything */}
    {!filterInline&&tab==="jobs"&&<div style={{position:"fixed",left:-190,bottom:-190,zIndex:0,pointerEvents:"none"}}><GlobeHeatmap size={720} places={heatPlaces} studios={heatStudios}/></div>}
    {/* Styles */}
    <style>{`@keyframes mqRise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}@keyframes mqFade{from{opacity:0}to{opacity:1}}@keyframes mqGone{from{opacity:1}to{opacity:0}}@keyframes mqOut{to{opacity:0}}@keyframes mqBand{from{transform:translateY(-280px)}to{transform:translateY(100vh)}}.mq-load [data-sk],.mq-load [data-skbox]>*{color:transparent!important;-webkit-text-fill-color:transparent!important;background:rgba(201,168,76,.13)!important;border-color:transparent!important;box-shadow:none!important;text-shadow:none!important;text-decoration:none!important;pointer-events:none!important;user-select:none;animation:mqskel 1.3s ease-in-out infinite!important}.mq-load [data-sk] *,.mq-load [data-skbox]>* *{visibility:hidden!important;animation:none!important}.mq-load [data-sk=t]{border-radius:6px}.mq-load [data-sk=num],.mq-ghost[data-k=num]{clip-path:inset(24% 0 round 7px)}.mq-load [data-sk=lines]{background:repeating-linear-gradient(180deg,transparent 0 .2lh,rgba(201,168,76,.13) .2lh .8lh,transparent .8lh 1lh)!important}.mq-in [data-sk],.mq-in [data-skbox]>*{animation:mqFade .6s ease var(--d,0ms) backwards}.mq-ghost{position:absolute;background:rgba(201,168,76,.13);animation:mqskel 1.3s ease-in-out var(--ph,0ms) infinite,mqOut .5s ease var(--d,0ms) forwards}.mq-ghost[data-k=lines]{background:repeating-linear-gradient(180deg,transparent 0 .2lh,rgba(201,168,76,.13) .2lh .8lh,transparent .8lh 1lh)}.mq-fade{animation:mqFade .6s ease var(--d,0ms) backwards}.mq-reveal>*{animation:mqRise .65s cubic-bezier(.22,.8,.3,1) var(--d,0ms) backwards}.mq-leave{position:absolute;top:0;left:0;right:0;pointer-events:none}.mq-leave>*>*{animation:mqGone .45s ease var(--d,0ms) forwards}.mq-clip{position:absolute;overflow:hidden}.mq-band{position:absolute;left:0;right:0;height:280px;background:linear-gradient(180deg,transparent,rgba(201,168,76,.07) 30%,rgba(240,208,128,.26) 66%,rgba(232,97,58,.17) 82%,transparent);animation:mqBand 1.4s linear both}@media (prefers-reduced-motion:reduce){.mq-reveal>*{animation:mqFade .3s ease backwards}.mq-clip{display:none}}@keyframes mqglow{0%,100%{text-shadow:0 0 7px rgba(240,208,128,.45)}50%{text-shadow:0 0 15px rgba(240,208,128,.9)}}@keyframes mqspin{to{transform:rotate(360deg)}}@keyframes journeyGlow{0%,100%{box-shadow:0 0 10px rgba(240,208,128,.25);}50%{box-shadow:0 0 18px rgba(240,208,128,.5);}}*{box-sizing:border-box;margin:0;padding:0;}:root{color-scheme:dark;}html{color-scheme:dark;}body{background:#080608!important;color-scheme:dark;-webkit-text-size-adjust:100%;}@keyframes ob1{0%,100%{transform:translate(0,0)}50%{transform:translate(50px,-30px)}}@keyframes ob2{0%,100%{transform:translate(0,0)}50%{transform:translate(-60px,30px)}}@keyframes ob3{0%,100%{transform:translate(0,0)}50%{transform:translate(30px,-50px)}}@keyframes pnew{0%,100%{box-shadow:0 0 0 0 rgba(192,50,26,.5)}50%{box-shadow:0 0 0 5px rgba(192,50,26,0)}}@keyframes mqskel{0%,100%{opacity:.45}50%{opacity:.95}}@keyframes mqpulse{0%{box-shadow:0 0 0 2px rgba(240,208,128,.9),0 0 20px rgba(240,208,128,.55)}100%{box-shadow:0 0 0 2px rgba(240,208,128,0),0 0 6px rgba(240,208,128,0)}}.mq-pulse{animation:mqpulse 1.2s ease-out 2;border-radius:10px;}input,select,textarea{font-size:16px!important;}select{color-scheme:dark;}select option,select optgroup{background-color:#140e0a!important;background:#140e0a!important;color:#f4edd8!important;}select option:hover,select option:checked,select option:focus,select option:active{background-color:#2a1d12!important;background:#2a1d12!important;color:#f0d080!important;}*{-webkit-tap-highlight-color:transparent;}button,a,[role="button"],input,select,textarea,label,summary{touch-action:manipulation;}button,a{-webkit-user-select:none;user-select:none;}input:focus,select:focus,textarea:focus{outline:none;border-color:#c9a84c!important;box-shadow:0 0 0 2px rgba(201,168,76,.15);}::-webkit-scrollbar{width:5px;height:5px;}::-webkit-scrollbar-track{background:transparent;}::-webkit-scrollbar-thumb{background:rgba(201,168,76,.2);border-radius:3px;}button{-webkit-tap-highlight-color:transparent;}button,a{transition:filter .15s ease,transform .15s ease,box-shadow .18s ease;}button:not(:disabled):hover{filter:brightness(1.15);transform:translateY(-1px);}a:hover{filter:brightness(1.15);}button:active{transform:translateY(0);}@media(max-width:640px){.hide-mobile{display:none!important;}}`}</style>
    {/* BG orbs */}
    <div style={{position:"fixed",inset:0,pointerEvents:"none",zIndex:0}}>
      <div style={{position:"absolute",width:600,height:600,borderRadius:"50%",filter:"blur(120px)",opacity:.16,background:"radial-gradient(circle,#c9a84c,transparent)",top:-200,left:-100,animation:"ob1 20s ease-in-out infinite"}}/>
      <div style={{position:"absolute",width:500,height:500,borderRadius:"50%",filter:"blur(120px)",opacity:.13,background:"radial-gradient(circle,#8b2020,transparent)",bottom:-180,right:-100,animation:"ob2 25s ease-in-out infinite"}}/>
      <div style={{position:"absolute",width:450,height:450,borderRadius:"50%",filter:"blur(100px)",opacity:.1,background:"radial-gradient(circle,#4a2d6e,transparent)",top:"35%",left:"45%",animation:"ob3 17s ease-in-out infinite"}}/>
      <div style={{position:"absolute",inset:0,backgroundImage:"linear-gradient(rgba(201,168,76,.025) 1px,transparent 1px),linear-gradient(90deg,rgba(201,168,76,.025) 1px,transparent 1px)",backgroundSize:"56px 56px"}}/>
    </div>
    {/* Header */}
    <header style={{position:"sticky",top:0,zIndex:100,background:"rgba(8,6,8,.88)",backdropFilter:"blur(30px)",borderBottom:"1px solid rgba(201,168,76,.14)",display:"flex",flexDirection:"row",alignItems:"center",justifyContent:"space-between",padding:compactBar?"8px 14px":"0 24px",height:compactBar?"auto":66,gap:10,flexWrap:compactBar?"wrap":"nowrap"}}>
      {/* LEFT: Logo + sync/refresh */}
      <div style={{display:"flex",alignItems:"center",gap:10,flex:mobile?1:"1 1 0",minWidth:0}}>
        <div style={{display:"flex",alignItems:"center",gap:8,flexShrink:0}}>
          <span style={{fontSize:20,filter:"drop-shadow(0 0 8px rgba(201,168,76,.5))",display:"inline-flex",alignItems:"center"}}><I.SwordShield s={20} c="#c9a84c"/></span>
          <div><div style={{fontFamily:"'Cinzel',serif",fontSize:7,color:"rgba(201,168,76,.5)",letterSpacing:4,lineHeight:1}}>YOUR CAREER</div><div style={{fontFamily:"'Cinzel Decorative',serif",fontSize:mobile?13:16,fontWeight:700,background:G,WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent",lineHeight:1.1}}>Main Quest</div></div>
        </div>
        {!compactBar&&<><span data-sk="t" style={{fontSize:10,color:"rgba(244,237,216,.3)",fontFamily:"'Cinzel',serif",whiteSpace:"nowrap"}}>Synced {lastRefresh.toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})}</span>
        <button data-sk="t" inert={!introDone&&tab==="jobs"} onClick={()=>{setLastRefresh(new Date());fetchLiveJobs();}} title="Refresh" style={{background:"none",border:"none",cursor:"pointer",color:"#c9a84c",padding:2,transition:"transform .4s"}} onMouseEnter={e=>e.currentTarget.style.transform="rotate(180deg)"} onMouseLeave={e=>e.currentTarget.style.transform=""}><I.Refresh s={13} c="currentColor"/></button>
        {(liveStatus==="fetching"||!introDone)&&<span data-sk="t" style={{fontSize:9,color:"rgba(126,207,179,.6)",fontFamily:"'Cinzel',serif"}}>fetching…</span>}
        {introDone&&liveStatus==="done"&&<span data-sk="t" style={{fontSize:9,color:"rgba(126,207,179,.6)",fontFamily:"'Cinzel',serif",whiteSpace:"nowrap"}}>● {Object.values(liveJobs).filter(v=>Array.isArray(v)&&v.length>0).length} live</span>}</>
        }
      </div>

      {/* CENTER: nav tabs */}
      <div style={{display:"flex",justifyContent:"center",flex:mobile?"0 0 100%":"0 0 auto",order:mobile?3:0,minWidth:0}}>
        <nav data-wave="" style={{display:"flex",gap:3,background:"rgba(201,168,76,.05)",border:"1px solid rgba(201,168,76,.12)",borderRadius:10,padding:3}}>
          {[["jobs",<><I.Map s={12} c="currentColor"/><span style={{whiteSpace:"nowrap"}}>{compactBar?"Jobs":"Job Board"}</span>{(!introDone||totalJobs>0)&&<span style={{background:"#c9a84c",color:"#0a0608",borderRadius:20,fontSize:9,padding:"1px 5px",fontWeight:800}}>{introDone?totalJobs:"0000"}</span>}</>],["applied",<><I.Scroll s={12} c="currentColor"/><span style={{whiteSpace:"nowrap"}}>{compactBar?"Applied":"Applications"}</span>{(()=>{const activeApps=appliedJobs.filter(j=>STAGE_OF(user.applied[j.id]&&user.applied[j.id].status)!=="denied").length;return activeApps>0&&<span style={{background:"#7ecfb3",color:"#080608",borderRadius:20,fontSize:9,padding:"1px 5px",fontWeight:800}}>{activeApps}</span>;})()}</>],["saved",<><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg><span style={{whiteSpace:"nowrap"}}>Saved</span>{savedJobs.length>0&&<span style={{background:"#c9a84c",color:"#0a0608",borderRadius:20,fontSize:9,padding:"1px 5px",fontWeight:800}}>{savedJobs.length}</span>}</>]].map(([id,cnt])=>
            <button key={id} data-sk="" inert={!introDone&&tab==="jobs"} onClick={()=>{if((id==="applied"||id==="saved")&&guest){setShowLoginPopup(true);return;}if(id==="applied"&&aiPulse.interview)markAiSeen("interview");setTab(id);}} style={{background:tab===id?gBg:"none",border:tab===id?"1px solid rgba(201,168,76,.25)":"1px solid transparent",cursor:"pointer",color:tab===id?"#f0d080":"rgba(244,237,216,.45)",fontSize:11,fontWeight:600,padding:mobile?"7px 8px":"6px 14px",borderRadius:8,display:"flex",alignItems:"center",gap:5,fontFamily:"'Cinzel',serif",letterSpacing:.3,transition:"all .2s",position:"relative"}}>{cnt}{(id==="applied"||id==="saved")&&guest&&<I.Lock s={10} c="rgba(244,237,216,.35)"/>}{((id==="saved"&&aiPulse.resume&&tab!=="saved")||(id==="applied"&&aiPulse.interview))&&<span title="Ready" style={{position:"absolute",top:-2,right:-2,width:10,height:10,borderRadius:"50%",background:"#c0321a",border:"2px solid #080608",animation:"pnew 1.5s ease-in-out infinite"}}/>}</button>)}
            {/* Journey Mode — special glowing tab (hidden while SHOW_JOURNEY_MODE is false) */}
            {SHOW_JOURNEY_MODE&&<button onClick={()=>{if(guest){setShowLoginPopup(true);return;}setTab("journey");}} style={{background:tab==="journey"?"linear-gradient(135deg,rgba(240,208,128,.25),rgba(232,97,58,.2))":"rgba(232,97,58,.06)",border:tab==="journey"?"1px solid rgba(240,208,128,.7)":"1px solid rgba(240,208,128,.4)",cursor:"pointer",color:tab==="journey"?"#ffe1a6":"#f0d080",fontSize:11,fontWeight:700,padding:mobile?"7px 9px":"6px 14px",borderRadius:8,display:"flex",alignItems:"center",gap:5,fontFamily:"'Cinzel',serif",letterSpacing:.3,transition:"all .2s",position:"relative",boxShadow:tab==="journey"?"0 0 14px rgba(240,208,128,.45)":"0 0 10px rgba(240,208,128,.25)",animation:"journeyGlow 2.6s ease-in-out infinite"}}><I.Compass s={12} c="currentColor"/><span style={{whiteSpace:"nowrap"}}>{compactBar?"Journey":"Journey Mode"}</span>{guest&&<I.Lock s={10} c="rgba(244,237,216,.4)"/>}</button>}
        </nav>
      </div>
      {/* RIGHT: Inbox + Profile */}
      <div style={{display:"flex",alignItems:"center",gap:8,flex:mobile?"0 0 auto":"1 1 0",justifyContent:"flex-end"}}>
      {planReady&&introDone&&user.profile&&user.profile.onbDismissed&&!onbStatus.complete&&<span className="mq-fade" style={{display:"inline-flex"}}><OnboardingReopenButton onClick={()=>patchProfile({onbDismissed:false})}/></span>}
      {user&&!(planReady&&introDone)&&<PillWait/>}
      {planReady&&introDone&&<div data-sk="" className="mq-fade" style={{display:"flex",alignItems:"center",borderRadius:20}}>{(appPremium||appAdmin)?<AiUsageBar uid={user.id}/>:appIsPlus?<UpgradeLink label="Plus"/>:appFreeCredits>0?<FreeCreditPill credits={appFreeCredits}/>:<UpgradeLink label="Upgrade now"/>}</div>}
      {user&&<button data-sk="" inert={!introDone&&tab==="jobs"} onClick={()=>setShowInbox(true)} title="Inbox" style={{position:"relative",display:"flex",alignItems:"center",justifyContent:"center",width:36,height:36,background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.18)",cursor:"pointer",borderRadius:"50%",flexShrink:0}} onMouseEnter={e=>e.currentTarget.style.background="rgba(201,168,76,.1)"} onMouseLeave={e=>e.currentTarget.style.background="rgba(201,168,76,.06)"}>
        <I.Bell s={16} c="#c9a84c"/>
        {inboxUnread>0&&<span style={{position:"absolute",top:-3,right:-3,background:"#e8613a",color:"#fff",borderRadius:20,fontSize:9,minWidth:16,height:16,display:"flex",alignItems:"center",justifyContent:"center",fontWeight:800,padding:"0 4px",border:"2px solid #080608",boxSizing:"border-box"}}>{inboxUnread>9?"9+":inboxUnread}</span>}
      </button>}
      <button data-sk="" inert={!introDone&&tab==="jobs"} onClick={()=>setShowAcct(true)} style={{display:"flex",alignItems:"center",gap:6,background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.18)",cursor:"pointer",borderRadius:22,padding:"4px 12px 4px 4px",flexShrink:0}} onMouseEnter={e=>e.currentTarget.style.background="rgba(201,168,76,.1)"} onMouseLeave={e=>e.currentTarget.style.background="rgba(201,168,76,.06)"}>
        <div style={{width:28,height:28,borderRadius:"50%",background:user?G:"rgba(201,168,76,.15)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:10,fontWeight:800,color:user?"#0a0608":"rgba(244,237,216,.5)",fontFamily:"'Cinzel',serif"}}>{user?(user.name.split(" ").map(w=>w[0]).join("").slice(0,2).toUpperCase()||"?"):<I.Person s={15} c="rgba(244,237,216,.5)"/>}</div>
        {!compactBar&&<span style={{fontSize:12,color:"rgba(244,237,216,.6)",fontWeight:500}}>{user?user.name:"Guest"}</span>}
      </button>
      </div>
    </header>
    {showAcct&&user&&<AccountPanel key={acctInitTab||"profile"} initialTab={acctInitTab} user={user} onClose={()=>{setShowAcct(false);setAcctInitTab(null);}} onUpdate={updateUser} onPatch={patchProfile} onLogout={logout} onUpgrade={()=>{setShowAcct(false);setShowUpgrade(true);}}/>}
    {showInbox&&<InboxPanel items={inbox} onClose={()=>setShowInbox(false)} onMarkRead={markInboxRead} onMarkAllRead={markAllInboxRead} onClear={clearInbox} onDismiss={dismissInboxItem} onOpenJob={openJobFromInbox} profile={user&&user.profile} onPatch={patchProfile} isPremium={appIsPlus} isAdmin={appAdmin} companyOptions={companyOptions} locationOptions={locationOptions}/>}
    <FeatureTourHost/>
    {wrapped&&<YearWrapped year={wrapped.year} data={wrapped.data} name={user&&(user.name||(user.profile&&user.profile.name))} onClose={closeWrapped}/>}
    {breakdownJob&&!mobile&&(tab==="jobs"||tab==="saved")&&<ScoreBreakdownPanel job={breakdownJob} profile={user&&user.profile} isPlus={appIsPlus} isPremium={appPremium} onClose={()=>setBreakdownJob(null)}/>}
    {showUpgrade&&<UpgradeModal user={user} plan={appPlan} onClose={()=>setShowUpgrade(false)}/>}
    {toast&&<div style={{position:"fixed",bottom:80,left:"50%",transform:"translateX(-50%)",zIndex:400,background:"rgba(18,10,12,.97)",border:"1px solid rgba(201,168,76,.4)",borderRadius:10,padding:"11px 18px",fontSize:12.5,color:"#f0d080",fontFamily:"'Cinzel',serif",boxShadow:"0 12px 40px rgba(0,0,0,.6)",maxWidth:"calc(100vw - 32px)",textAlign:"center"}}>{toast}</div>}
    {showTop&&<button onClick={()=>window.scrollTo({top:0,behavior:"smooth"})} title="Back to top" style={{position:"fixed",bottom:24,right:24,zIndex:200,width:46,height:46,borderRadius:"50%",background:"rgba(201,168,76,.5)",border:"1px solid rgba(201,168,76,.6)",color:"#0a0608",cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",boxShadow:"0 4px 16px rgba(0,0,0,.4)",backdropFilter:"blur(4px)"}}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0a0608" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M18 15l-6-6-6 6"/></svg></button>}
    {showAcct&&!user&&<GuestPanel onClose={()=>setShowAcct(false)} onSignIn={()=>{setShowAcct(false);setShowLoginPopup(true);}}/>}
    {showLoginPopup&&<LoginPopup onClose={()=>setShowLoginPopup(false)} onLogin={guestLogin}/>}

    <main style={{position:"relative",zIndex:1,maxWidth:1100,width:"100%",margin:(breakdownJob&&!mobile&&(tab==="jobs"||tab==="saved"))?"0 calc(min(46vw,720px) + 40px) 0 24px":(resumePanel&&!mobile&&tab==="saved")?"0 calc(50vw + 24px) 0 24px":(prepJob&&!mobile&&tab==="applied")?"0 calc(50vw + 24px) 0 24px":"0 auto",transition:"margin .35s ease",padding:mobile?"14px 12px":"24px 18px",flex:1}}>
      {tab==="jobs"&&<>
        {user&&!user.profile?.onbDismissed&&appPlanFor===user.id&&<div data-skbox="" inert={!introDone&&tab==="jobs"}><OnboardingCard user={user} isPlus={appIsPlus} onOpenAccount={openAccount} onOpenInbox={()=>setShowInbox(true)} onFollowHint={followHint} onDismiss={()=>patchProfile({onbDismissed:true})}/></div>}
        <BetaDisclaimer/>
        {/* Pricing banner for guests (dismissible) */}
        {/* Stats */}
        <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:mobile?6:8,marginBottom:mobile?12:16}}>
          {[[totalJobs,"Open Positions",false],[newJobs,"New (48h)",true],[totalCos,"Companies",false],[allCountries.length,"Regions",false]].map(([n,lbl,hi])=>
            <div key={lbl} data-wave="" style={{position:"relative",background:hi&&introDone?"rgba(232,97,58,.07)":"rgba(201,168,76,.05)",border:`1px solid ${hi&&introDone?"rgba(232,97,58,.3)":"rgba(201,168,76,.15)"}`,transition:"background .6s ease,border-color .6s ease",borderRadius:10,padding:mobile?"7px 3px":"10px 18px",display:"flex",flexDirection:"column",alignItems:"center",gap:2}}>
              {introDone&&hi&&n>0&&<span className={reveal?"mq-fade":undefined} title={`${n} new in the last 48 hours`}><NewBadge float/></span>}
              <span data-sk="num" style={{fontFamily:"'Cinzel',serif",fontSize:mobile?16:20,fontWeight:700,background:G,WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent"}}>{introDone?n:"0000"}</span>
              <span data-sk="t" style={{fontSize:mobile?7:9,color:"rgba(244,237,216,.4)",textTransform:"uppercase",letterSpacing:mobile?.4:.8,fontFamily:"'Cinzel',serif",textAlign:"center"}}>{lbl}</span>
            </div>)}
        </div>
        <a href="/trends" data-sk="t" inert={!introDone&&tab==="jobs"} style={{display:"inline-flex",alignSelf:"flex-start",alignItems:"center",gap:6,margin:"-6px 0 14px",fontSize:11.5,color:"#f0d080",fontFamily:"'Cinzel',serif",letterSpacing:.3,textDecoration:"none"}}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 17l6-6 4 4 8-8"/><path d="M14 7h7v7"/></svg>
          Hiring Trends — which studios are hiring the most
        </a>
        {/* Filter bar */}
        <div style={{marginBottom:16}}>
          <div style={{display:"flex",flexDirection:mobile?"column":"row",alignItems:mobile?"stretch":"center",gap:8,flexWrap:mobile?"nowrap":"wrap"}}>
            <button data-sk="" disabled={!introDone} onClick={()=>setFilterOpen(o=>!o)} style={{order:mobile?2:0,display:"flex",justifyContent:mobile?"center":"flex-start",alignItems:"center",gap:7,background:"rgba(201,168,76,.07)",border:"1px solid rgba(201,168,76,.2)",color:"#f4edd8",cursor:"pointer",fontSize:11,padding:mobile?"11px 14px":"8px 14px",borderRadius:10,fontFamily:"'Cinzel',serif",fontWeight:600,letterSpacing:.5,flexShrink:0,width:mobile?"100%":"auto"}}>
              <I.Cog s={13} c="currentColor"/>Filters{activeCount>0&&<span style={{background:"#c9a84c",color:"#0a0608",borderRadius:20,fontSize:9,padding:"1px 7px",fontWeight:800}}>{activeCount}</span>}<I.Chevron s={11} c="currentColor" dir={introDone&&filterOpen?"up":"down"}/>
            </button>
            <div inert={!introDone&&tab==="jobs"} style={{order:1,display:"flex",gap:8,alignItems:"stretch",flex:mobile?"none":1,minWidth:0,width:mobile?"100%":"auto"}}>
              <SearchBox value={filters.search} onSearch={onSearch} resetKey={searchResetKey}/>
              {activeCount>0&&<button data-sk="" onClick={()=>setFiltersExt(CLEAR)} style={{background:"rgba(232,97,58,.1)",border:"1px solid rgba(232,97,58,.3)",color:"#e8a070",cursor:"pointer",fontSize:11,padding:"7px 12px",borderRadius:8,fontFamily:"inherit",flexShrink:0}}>✕ Clear</button>}
            </div>
          </div>
        </div>
        {/* Main area: the job list keeps its full width at all times. On desktop the
            filter panel floats as a fixed drawer to the RIGHT (beside the list on wide
            screens, pinned to the right edge on narrower ones) so opening it never
            resizes or pushes the job posts. On mobile it stacks in-flow above jobs. */}
        <div style={{display:"flex",flexDirection:(filterInline||(breakdownJob&&tab==="jobs"))?"column":"row",gap:16,alignItems:"flex-start"}}>
          {introDone&&filterOpen&&<div data-wave="" className={reveal?"mq-fade":undefined} style={(filterInline||(breakdownJob&&tab==="jobs"))?{order:0,position:"relative",width:"100%",flexShrink:0,background:"rgba(16,10,22,.9)",backdropFilter:"blur(20px)",border:"1px solid rgba(201,168,76,.18)",borderRadius:14,padding:"34px 12px 12px",display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(215px,1fr))",gap:"6px 14px",alignItems:"start",marginBottom:4}:{position:"fixed",top:96,left:"max(calc(50% - 878px), 12px)",width:312,maxHeight:"calc(100vh - 112px)",overflowY:"auto",overscrollBehavior:"contain",zIndex:60,background:"rgba(16,10,22,.97)",backdropFilter:"blur(24px)",border:"1px solid rgba(201,168,76,.3)",borderRadius:14,padding:"36px 16px 16px",display:"flex",flexDirection:"column",gap:4,boxShadow:"0 24px 70px rgba(0,0,0,.7)"}}><button onClick={()=>setFilterOpen(false)} title="Close filters" style={{position:"absolute",top:8,right:10,zIndex:3,width:26,height:26,borderRadius:8,background:"rgba(201,168,76,.1)",border:"1px solid rgba(201,168,76,.25)",color:"#c9a84c",cursor:"pointer",fontSize:13,lineHeight:1,display:"flex",alignItems:"center",justifyContent:"center"}}>✕</button>
            <FSection title="Region" count={filters.countries.length} onClear={()=>setFilters(f=>({...f,countries:[]}))}><CheckGroup opts={allCountries} sel={filters.countries} onChange={v=>setFilters(f=>({...f,countries:v}))}/></FSection>
            <FSection title="State / Province / Country" count={filters.states.length} onClear={()=>setFilters(f=>({...f,states:[]}))}>{filters.countries.length===0?<div style={{fontSize:11,color:"rgba(244,237,216,.35)",fontStyle:"italic",padding:"4px 2px",lineHeight:1.45}}>Select a region above to choose specific states, provinces, or countries.</div>:<CheckGroup opts={allStates.filter(s=>filters.countries.some(c=>Object.keys(displayTree[c]||{}).includes(s)))} sel={filters.states} onChange={v=>setFilters(f=>({...f,states:v}))}/>}</FSection>
            <FSection title="Position Title" count={filters.titles.length} onClear={()=>setFilters(f=>({...f,titles:[]}))}><TitleCategoryGroup sel={filters.titles} onChange={v=>setFilters(f=>({...f,titles:v}))}/></FSection>
            <FSection title="Experience Level" count={filters.experience?.length||0} onClear={()=>setFilters(f=>({...f,experience:[]}))}><CheckGroup opts={["Entry Level","Mid Level","Senior","Lead","Principal","Director"]} sel={filters.experience||[]} onChange={v=>setFilters(f=>({...f,experience:v}))}/></FSection>
            <FSection title="Early Career" count={(filters.juniorOnly?1:0)+(filters.noShipped?1:0)+(filters.maxYears>0?1:0)} onClear={()=>setFilters(f=>({...f,juniorOnly:false,noShipped:false,maxYears:0}))}>
              {[["juniorOnly","Junior-friendly only","Entry-level titles, internships, \"new grads welcome\" postings, or 2 years or less asked for"],["noShipped","No shipped title required","Hides postings that require having shipped a game"]].map(([k,lbl,tip])=>
                <label key={k} title={tip} onClick={()=>setFilters(f=>({...f,[k]:!f[k]}))} style={{display:"flex",alignItems:"center",gap:7,cursor:"pointer",userSelect:"none",marginBottom:7}}>
                  <div style={{width:15,height:15,borderRadius:4,border:`1.5px solid ${filters[k]?"#c9a84c":"rgba(201,168,76,.25)"}`,background:filters[k]?"#c9a84c":"rgba(201,168,76,.04)",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>{filters[k]&&<I.Check s={9} c="#0a0608"/>}</div>
                  <span style={{fontSize:11,color:"rgba(244,237,216,.65)"}}>{lbl}</span>
                </label>)}
              <div style={{fontSize:9,color:"rgba(201,168,76,.6)",textTransform:"uppercase",letterSpacing:.8,fontFamily:"'Cinzel',serif",margin:"4px 0 5px"}}>Years of experience asked for</div>
              <div style={{display:"flex",gap:5,flexWrap:"wrap"}}>
                {[["Any",0],["≤ 1",1],["≤ 2",2],["≤ 3",3],["≤ 5",5]].map(([lbl,val])=><button key={lbl} onClick={()=>setFilters(f=>({...f,maxYears:val}))} style={{background:(filters.maxYears||0)===val?"rgba(201,168,76,.2)":"rgba(201,168,76,.05)",border:`1px solid ${(filters.maxYears||0)===val?"rgba(201,168,76,.5)":"rgba(201,168,76,.15)"}`,color:(filters.maxYears||0)===val?"#f0d080":"rgba(244,237,216,.55)",cursor:"pointer",borderRadius:7,padding:"4px 9px",fontSize:11,fontWeight:600}}>{lbl}</button>)}
              </div>
              {(filters.maxYears||0)>0&&<p style={{fontSize:10,color:"rgba(244,237,216,.4)",margin:"6px 0 0",lineHeight:1.4,fontStyle:"italic"}}>Jobs that don't say how many years they want are hidden while this is on.</p>}
            </FSection>
            <FSection title="Industry Tier" count={filters.tiers?.length||0} onClear={()=>setFilters(f=>({...f,tiers:[]}))}><CheckGroup opts={["AAA","AA","Indie","Publishers","Outsourcing"]} sel={filters.tiers||[]} onChange={v=>setFilters(f=>({...f,tiers:v}))}/></FSection>
            <FSection title="Work Type" count={filters.types.length+filters.remote.length} onClear={()=>setFilters(f=>({...f,types:[],remote:[]}))}>
              <div style={{fontSize:9,color:"rgba(201,168,76,.6)",textTransform:"uppercase",letterSpacing:.8,fontFamily:"'Cinzel',serif",marginBottom:5}}>Job Type</div>
              <CheckGroup opts={["Full-time","Part-time","Contract","Internship","Volunteer"]} sel={filters.types} onChange={v=>setFilters(f=>({...f,types:v}))}/>
              <div style={{fontSize:9,color:"rgba(201,168,76,.6)",textTransform:"uppercase",letterSpacing:.8,fontFamily:"'Cinzel',serif",marginBottom:5,marginTop:8}}>Location</div>
              <CheckGroup opts={["Remote OK","Hybrid","On-site Only"]} sel={filters.remote} onChange={v=>setFilters(f=>({...f,remote:v}))}/>
            </FSection>
            <FSection title="Date & Other" count={(filters.dateFrom?1:0)+(filters.newOnly?1:0)+(filters.activeOnly?1:0)+(filters.emailApplyOnly?1:0)+(filters.openAppOnly?1:0)} onClear={()=>setFilters(f=>({...f,dateFrom:"",newOnly:false,activeOnly:false,emailApplyOnly:false,openAppOnly:false}))}>
              <div style={{fontSize:9,color:"rgba(201,168,76,.6)",textTransform:"uppercase",letterSpacing:.8,fontFamily:"'Cinzel',serif",marginBottom:4}}>Posted After</div>
              <input type="date" value={filters.dateFrom} onChange={e=>setFilters(f=>({...f,dateFrom:e.target.value}))} style={{width:"100%",background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.18)",color:"#f4edd8",borderRadius:8,padding:"7px 10px",fontSize:11,fontFamily:"inherit",marginBottom:10}}/>
              <label onClick={()=>setFilters(f=>({...f,newOnly:!f.newOnly}))} style={{display:"flex",alignItems:"center",gap:7,cursor:"pointer",userSelect:"none"}}>
                <div style={{width:15,height:15,borderRadius:4,border:`1.5px solid ${filters.newOnly?"#c9a84c":"rgba(201,168,76,.25)"}`,background:filters.newOnly?"#c9a84c":"rgba(201,168,76,.04)",display:"flex",alignItems:"center",justifyContent:"center"}}>{filters.newOnly&&<I.Check s={9} c="#0a0608"/>}</div>
                <span style={{fontSize:11,color:"rgba(244,237,216,.65)"}}>New Postings Only (≤48h)</span>
              </label>
              <label onClick={()=>setFilters(f=>({...f,activeOnly:!f.activeOnly}))} style={{display:"flex",alignItems:"center",gap:7,cursor:"pointer",userSelect:"none",marginTop:8}}>
                <div style={{width:15,height:15,borderRadius:4,border:`1.5px solid ${filters.activeOnly?"#c9a84c":"rgba(201,168,76,.25)"}`,background:filters.activeOnly?"#c9a84c":"rgba(201,168,76,.04)",display:"flex",alignItems:"center",justifyContent:"center"}}>{filters.activeOnly&&<I.Check s={9} c="#0a0608"/>}</div>
                <span style={{fontSize:11,color:"rgba(244,237,216,.65)"}}>Active Listings Only</span>
              </label>
              <label onClick={()=>setFilters(f=>({...f,emailApplyOnly:!f.emailApplyOnly}))} style={{display:"flex",alignItems:"center",gap:7,cursor:"pointer",userSelect:"none",marginTop:8}}>
                <div style={{width:15,height:15,borderRadius:4,border:`1.5px solid ${filters.emailApplyOnly?"#c9a84c":"rgba(201,168,76,.25)"}`,background:filters.emailApplyOnly?"#c9a84c":"rgba(201,168,76,.04)",display:"flex",alignItems:"center",justifyContent:"center"}}>{filters.emailApplyOnly&&<I.Check s={9} c="#0a0608"/>}</div>
                <span style={{fontSize:11,color:"rgba(244,237,216,.65)"}}>Email Apply Only</span>
              </label>
              <label onClick={()=>setFilters(f=>({...f,openAppOnly:!f.openAppOnly}))} style={{display:"flex",alignItems:"center",gap:7,cursor:"pointer",userSelect:"none",marginTop:8}}>
                <div style={{width:15,height:15,borderRadius:4,border:`1.5px solid ${filters.openAppOnly?"#c9a84c":"rgba(201,168,76,.25)"}`,background:filters.openAppOnly?"#c9a84c":"rgba(201,168,76,.04)",display:"flex",alignItems:"center",justifyContent:"center"}}>{filters.openAppOnly&&<I.Check s={9} c="#0a0608"/>}</div>
                <span style={{fontSize:11,color:"rgba(244,237,216,.65)"}}>Open Application Only</span>
              </label>
            </FSection>
            <FSection title="Minimum Match Score" count={filters.minMatch>0?1:0}>
              <p style={{fontSize:10.5,color:"rgba(244,237,216,.4)",marginBottom:8,lineHeight:1.4,fontStyle:"italic"}}>Show only jobs at or above this match score. Requires skills/resume in your profile.</p>
              <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:8}}>
                <input type="range" min={0} max={9} step={0.5} value={filters.minMatch} onChange={e=>setFilters(f=>({...f,minMatch:parseFloat(e.target.value)}))} style={{flex:1,accentColor:"#c9a84c",cursor:"pointer"}}/>
                <span style={{fontSize:13,fontWeight:800,color:filters.minMatch>0?"#c9a84c":"rgba(244,237,216,.4)",fontFamily:"'Cinzel',serif",minWidth:46,textAlign:"right"}}>{filters.minMatch>0?`${filters.minMatch.toFixed(1)}+`:"Any"}</span>
              </div>
              <div style={{display:"flex",gap:5,flexWrap:"wrap"}}>
                {[["Any",0],["5+",5],["7+",7],["8+",8]].map(([lbl,val])=><button key={lbl} onClick={()=>setFilters(f=>({...f,minMatch:val}))} style={{background:filters.minMatch===val?"rgba(201,168,76,.2)":"rgba(201,168,76,.05)",border:`1px solid ${filters.minMatch===val?"rgba(201,168,76,.4)":"rgba(201,168,76,.12)"}`,color:filters.minMatch===val?"#f0d080":"rgba(244,237,216,.45)",cursor:"pointer",borderRadius:6,fontSize:10,padding:"4px 11px",fontFamily:"'Cinzel',serif",fontWeight:700}}>{lbl}</button>)}
              </div>
            </FSection>
          </div>}
          <div style={{order:1,flex:1,minWidth:0,width:(filterInline||(breakdownJob&&tab==="jobs"))?"100%":"auto",display:"flex",flexDirection:"column"}}>
        {/* Sort bar */}
        <div data-wave="" inert={!introDone&&tab==="jobs"} style={{display:"flex",flexDirection:mobile?"column":"row",alignItems:mobile?"stretch":"center",gap:mobile?8:6,flexWrap:mobile?"nowrap":"wrap",padding:mobile?"8px 10px":"8px 12px",background:"rgba(201,168,76,.03)",border:"1px solid rgba(201,168,76,.08)",borderRadius:10,marginBottom:12}}>
          <div style={{display:"flex",alignItems:"center",gap:mobile?4:6,flexWrap:"nowrap",overflowX:mobile?"auto":"visible",maxWidth:"100%"}}><span data-sk="t" style={{fontSize:9,color:"rgba(201,168,76,.6)",fontFamily:"'Cinzel',serif",textTransform:"uppercase",letterSpacing:.8,marginRight:2,flexShrink:0}}>Sort:</span>
          {sortChip("default","Default")}{sortChip("match","Best Match")}{sortChip("newest","Newest",true)}{sortChip("experience",mobile?"Exp Level":"Experience Level",true)}</div>{!mobile&&<div style={{flex:1}}/>}<div style={{display:"flex",alignItems:"center",gap:6,justifyContent:mobile?"space-between":"flex-end",width:mobile?"100%":"auto"}}><button data-sk="" onClick={()=>{setHideLocationTabs(v=>!v);setFlatLimit(200);}} title="Toggle a flat job list with no region/state tabs" style={{background:hideLocationTabs?"rgba(201,168,76,.16)":"rgba(201,168,76,.05)",border:`1px solid ${hideLocationTabs?"rgba(201,168,76,.45)":"rgba(201,168,76,.18)"}`,color:hideLocationTabs?"#f0d080":"rgba(244,237,216,.55)",cursor:"pointer",borderRadius:8,fontSize:10,padding:"4px 11px",fontFamily:"'Cinzel',serif",letterSpacing:.3,display:"flex",alignItems:"center",gap:6,transition:"all .15s"}}><span style={{width:22,height:12,borderRadius:8,background:hideLocationTabs?"#c9a84c":"rgba(244,237,216,.15)",position:"relative",flexShrink:0,transition:"background .15s"}}><span style={{position:"absolute",top:2,left:hideLocationTabs?12:2,width:8,height:8,borderRadius:"50%",background:hideLocationTabs?"#0a0608":"rgba(244,237,216,.6)",transition:"left .15s"}}/></span>Hide location tabs</button>
          {!hideLocationTabs&&<button data-sk="" onClick={()=>setExpanded({})} title="Collapse all companies, states and countries" style={{background:"rgba(201,168,76,.05)",border:"1px solid rgba(201,168,76,.18)",color:"rgba(244,237,216,.55)",cursor:"pointer",borderRadius:8,fontSize:10,padding:"4px 11px",fontFamily:"'Cinzel',serif",letterSpacing:.3,display:"flex",alignItems:"center",gap:5}}><I.Chevron s={10} c="currentColor" dir="up"/>Close all tabs</button>}</div>
        </div>
        {/* Job tree */}
        <div style={{position:"relative"}}>
        {(!introDone||reveal)&&<div className={introDone?"mq-leave":undefined} aria-hidden={introDone||undefined}><BoardSkeleton mobile={mobile} pct={introDone?100:Math.max(4,Math.max(displayPct,loadProgress))}/></div>}
        <div className={reveal?"mq-reveal":undefined} style={{display:introDone?"flex":"none",flexDirection:"column",gap:8}}>
          {(hideLocationTabs||jobSort!=="default")?(
            flatJobs.length===0?
              <div style={{textAlign:"center",padding:"48px 20px",color:"rgba(244,237,216,.4)",fontSize:13}}>No jobs match your current filters.</div>
            :<>
              <div style={{fontSize:10.5,color:"rgba(201,168,76,.6)",fontFamily:"'Cinzel',serif",letterSpacing:.4,marginBottom:2}}>Showing {Math.min(flatLimit,flatJobs.length)} of {flatJobs.length} jobs</div>
              {flatJobs.slice(0,flatLimit).map(j=>
                <div key={`${j.company}|${j.title}|${j.location||""}`} id={`mqjob-${j.company}|${j.title}|${j.location||""}`} style={{borderRadius:10}}><JobCard job={j} user={user} guest={guest} onRequestLogin={requestLogin} onApplied={markApplied} onShowBreakdown={showBreakdown} isPlus={appIsPlus} isPremium={appPremium} onToggleSave={toggleSaved} activeBreakdown={breakdownJob&&(breakdownJob.id||breakdownJob.title)===(j.id||j.title)} flatView={true} notifyOn={((user&&user.profile&&user.profile.notifyCompanies)||[]).includes(j.company)} onToggleNotify={toggleNotify} applyCounts={applyCounts}/></div>)}
              {flatLimit<flatJobs.length&&<button onClick={()=>setFlatLimit(l=>l+200)} style={{marginTop:6,alignSelf:"center",background:"rgba(201,168,76,.08)",border:"1px solid rgba(201,168,76,.3)",color:"#f0d080",cursor:"pointer",borderRadius:10,padding:"10px 22px",fontSize:12,fontFamily:"'Cinzel',serif",fontWeight:700,letterSpacing:.5}}>Show more ({flatJobs.length-flatLimit} left)</button>}
            </>
          ):Object.entries(displayTree)
            .sort((a,b)=>{
              // United States and Canada first, then continents in REGION_ORDER;
              // anything unlisted falls to the end, alphabetically.
              const ia=REGION_ORDER.indexOf(a[0]), ib=REGION_ORDER.indexOf(b[0]);
              const ra=ia===-1?REGION_ORDER.length:ia, rb=ib===-1?REGION_ORDER.length:ib;
              return ra!==rb?ra-rb:a[0].localeCompare(b[0]);
            })
            .filter(([country])=>filters.countries.length===0||filters.countries.includes(country))
            .map(([country,states])=>{
              const cKey=`c-${country}`;
              const cCounts=treeCounts.country[country]||{total:0,hasNew:false};
              const cNewJobs=cCounts.hasNew;
              const cTotal=cCounts.total;
              // Hide country if a filter is active and nothing inside matches
              if(hasAnyFilter){
                const anyCoName=filters.search&&Object.values(states).some(cos=>Object.keys(cos).some(n=>n.toLowerCase().includes(filters.search.toLowerCase())));
                const anyEmail=filters.emailApplyOnly&&Object.values(states).some(cos=>Object.values(cos).some(co=>co.emailApply));
                const anyOpenApp=filters.openAppOnly&&Object.values(states).some(cos=>Object.values(cos).some(co=>co.registerInterest));
                const volOnly=filters.types.length===1&&filters.types[0]==="Volunteer";
                const anyVol=volOnly&&Object.values(states).some(cos=>Object.values(cos).some(co=>co.volunteer));
                if(cTotal===0&&!anyCoName&&!anyEmail&&!anyOpenApp&&!anyVol)return null;
              }
              return <div key={country} style={{background:"rgba(201,168,76,.04)",border:"1px solid rgba(201,168,76,.14)",borderRadius:14,overflow:"hidden"}}>
                <button onClick={()=>toggle(cKey)} style={{width:"100%",textAlign:"left",background:"none",border:"none",cursor:"pointer",display:"flex",alignItems:"center",gap:10,padding:mobile?"11px 12px":"14px 16px",fontFamily:"'Cinzel',serif",fontSize:mobile?12:13,fontWeight:700,color:"#f4edd8",letterSpacing:.5,transition:"background .15s"}} onMouseEnter={e=>e.currentTarget.style.background="rgba(201,168,76,.04)"} onMouseLeave={e=>e.currentTarget.style.background=""}>
                  <span style={{display:"inline-flex",color:"rgba(201,168,76,.45)"}}><I.Chevron s={11} c="currentColor" dir={expanded[cKey]?"down":"right"}/></span>
                  <span style={{fontSize:11,fontWeight:800,fontFamily:"'Cinzel',serif",color:"rgba(201,168,76,.7)",letterSpacing:.5,minWidth:18}}>{REGION_BADGE[country]||country.slice(0,2).toUpperCase()}</span>
                  <span style={{flex:1}}>{country}</span>
                  {cNewJobs&&<span style={{width:16,height:16,borderRadius:"50%",background:"linear-gradient(135deg,#4ade80,#16a34a)",boxShadow:"0 0 8px rgba(74,222,128,.5)",display:"flex",alignItems:"center",justifyContent:"center",animation:"pnew 1.5s ease-in-out infinite"}}><I.Alert s={14} c="#065f46"/></span>}
                  <span style={{fontSize:9,color:"rgba(244,237,216,.4)",background:"rgba(201,168,76,.07)",border:"1px solid rgba(201,168,76,.12)",padding:"2px 8px",borderRadius:20,fontFamily:"'Cinzel',serif"}}>{cTotal} jobs</span>
                </button>
                {expanded[cKey]&&<div className="mq-open" style={{padding:"4px 10px 10px",display:"flex",flexDirection:"column",gap:5}}>
                  {Object.entries(states)
                    .filter(([state])=>filters.states.length===0||filters.states.includes(state))
                    .map(([state,companies])=>{
                      const sKey=`s-${country}-${state}`;
                      const sCounts=treeCounts.state[`${country}|${state}`]||{total:0,hasNew:false};
                      const sTotal=sCounts.total;
                      const sNewJobs=sCounts.hasNew;
                      // Count companies that survive the active filters
                      const sCompaniesShown=companyFilterData.perState[`${country}|${state}`]||0;
                      // Hide this state entirely if a filter is active and nothing in it matches
                      if(hasAnyFilter&&sCompaniesShown===0)return null;
                      return <div key={state} style={{background:"rgba(201,168,76,.03)",border:"1px solid rgba(201,168,76,.08)",borderRadius:10,overflow:"hidden"}}>
                        <button onClick={()=>toggle(sKey)} style={{width:"100%",textAlign:"left",background:"none",border:"none",cursor:"pointer",display:"flex",alignItems:"center",gap:8,padding:mobile?"8px 10px":"10px 12px",fontFamily:"'Cinzel',serif",fontSize:mobile?10:11,fontWeight:600,color:"#c9a84c",letterSpacing:.3,transition:"background .15s"}} onMouseEnter={e=>e.currentTarget.style.background="rgba(201,168,76,.06)"} onMouseLeave={e=>e.currentTarget.style.background=""}>
                          <span style={{display:"inline-flex",color:"rgba(201,168,76,.4)"}}><I.Chevron s={10} c="currentColor" dir={expanded[sKey]?"down":"right"}/></span>
                          <span style={{flex:1}}>{state}</span>
                          {sNewJobs&&<span style={{width:14,height:14,borderRadius:"50%",background:"linear-gradient(135deg,#4ade80,#16a34a)",boxShadow:"0 0 8px rgba(74,222,128,.5)",display:"flex",alignItems:"center",justifyContent:"center",animation:"pnew 1.5s ease-in-out infinite"}}><I.Alert s={12} c="#065f46"/></span>}
                          <span style={{fontSize:9,color:"rgba(244,237,216,.35)",background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.1)",padding:"1px 7px",borderRadius:20}}>{sTotal} jobs · {Object.keys(companies).length} co.</span>
                        </button>
                        {expanded[sKey]&&<div className="mq-open" style={{padding:"4px 8px 8px",display:"flex",flexDirection:"column",gap:4}}>
                          {Object.entries(companies)
                            .sort((a,b)=>a[0].localeCompare(b[0]))
                            .filter(([name])=>companyFilterData.shown.has(`${country}|${state}|${name}`))
                            .map(([name,company])=>{
                              const coKey=`co-${country}-${state}-${name}`;
                              const cached=companyJobsCache[`${country}|${state}|${name}`]||{};
                              const displayJobs=cached.displayJobs||getDisplayJobs(name,company.jobs,state);
                              const isLive=Array.isArray(liveJobs[name])&&liveJobs[name].length>0;
                              const fJobs=cached.fJobs||[];
                              const hasNew=fJobs.some(j=>j.isNew);
                              const noJobs=fJobs.length===0;
                              return <div key={name} id={`mqco-${country}-${state}-${name}`} style={{background:"rgba(201,168,76,.02)",border:"1px solid rgba(201,168,76,.06)",borderRadius:8,overflow:"hidden",opacity:noJobs?.7:1,transition:"opacity .2s"}} onMouseEnter={e=>{if(noJobs)e.currentTarget.style.opacity="1";}} onMouseLeave={e=>{if(noJobs)e.currentTarget.style.opacity=".7";}}>
                                <button onClick={()=>toggle(coKey)} style={{width:"100%",textAlign:"left",background:"none",border:"none",cursor:"pointer",display:"flex",alignItems:"center",gap:8,padding:mobile?"8px 10px":"9px 11px",fontSize:mobile?11:12,color:"#f4edd8",transition:"background .15s"}} onMouseEnter={e=>e.currentTarget.style.background="rgba(201,168,76,.04)"} onMouseLeave={e=>e.currentTarget.style.background=""}>
                                  <span style={{display:"inline-flex",color:"rgba(201,168,76,.35)"}}><I.Chevron s={9} c="currentColor" dir={expanded[coKey]?"down":"right"}/></span>
                                  <span style={{width:6,height:6,borderRadius:"50%",background:noJobs?"rgba(244,237,216,.2)":"#c9a84c",flexShrink:0}}/>
                                  <span style={{fontWeight:500}}>{name}</span>
                                  {(()=>{const tier=companyTier(name);if(!tier)return null;const tc={AAA:{c:"#f0d080",b:"rgba(201,168,76,.5)",bg:"rgba(201,168,76,.14)"},AA:{c:"#cfd4dc",b:"rgba(180,190,205,.45)",bg:"rgba(180,190,205,.12)"},Indie:{c:"#7ecfb3",b:"rgba(126,207,179,.4)",bg:"rgba(126,207,179,.12)"},Publishers:{c:"#b89ce0",b:"rgba(160,130,215,.45)",bg:"rgba(160,130,215,.13)"},Outsourcing:{c:"#e0a878",b:"rgba(210,150,100,.45)",bg:"rgba(210,150,100,.12)"}}[tier];return <span title={`${tier} studio`} style={{fontSize:8.5,color:tc.c,background:tc.bg,border:`1px solid ${tc.b}`,padding:"1px 6px",borderRadius:20,fontFamily:"'Cinzel',serif",fontWeight:700,letterSpacing:.3,marginLeft:6,flexShrink:0}}>{tier}</span>;})()}
                                  {user&&(()=>{const isOn=(user.profile?.notifyCompanies||[]).includes(name);const tipText=isOn?"Notifications on for this company":"Turn on job post notifications for this company";
                                    const showTip=(e)=>{const r=e.currentTarget.getBoundingClientRect();let tip=document.getElementById("mq-bell-tooltip");if(!tip){tip=document.createElement("div");tip.id="mq-bell-tooltip";tip.style.cssText="position:fixed;background:rgba(20,14,10,.98);border:1px solid rgba(201,168,76,.35);color:rgba(244,237,216,.9);font-size:11px;line-height:1.35;padding:6px 10px;border-radius:7px;max-width:180px;text-align:center;z-index:9999;pointer-events:none;font-family:system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.5);transition:opacity .12s;";document.body.appendChild(tip);}tip.textContent=tipText;tip.style.opacity="1";const tx=r.left+r.width/2;tip.style.left="0px";tip.style.top="0px";const tw=Math.min(180,tipText.length*6.5+20);tip.style.left=Math.max(8,Math.min(tx-tw/2,window.innerWidth-tw-8))+"px";tip.style.top=(r.top-tip.offsetHeight-8)+"px";};
                                    const hideTip=()=>{const tip=document.getElementById("mq-bell-tooltip");if(tip)tip.style.opacity="0";};
                                    return <span onClick={e=>{e.stopPropagation();hideTip();toggleNotify(name);}} onMouseEnter={showTip} onMouseLeave={hideTip} style={{display:"inline-flex",alignItems:"center",cursor:"pointer",marginLeft:6,opacity:isOn?1:.5,transition:"opacity .15s"}}><I.Bell s={13} c={isOn?"#c9a84c":"rgba(244,237,216,.6)"} fill={isOn?"#c9a84c":"none"}/></span>;})()}
                                  <span style={{flex:1}}/>
                                  {hasNew&&<span style={{width:14,height:14,borderRadius:"50%",background:"linear-gradient(135deg,#4ade80,#16a34a)",boxShadow:"0 0 8px rgba(74,222,128,.5)",display:"flex",alignItems:"center",justifyContent:"center",animation:"pnew 1.5s ease-in-out infinite"}}><I.Alert s={12} c="#065f46"/></span>}
                                  {(company.volunteer||fJobs.some(j=>j.isVolunteer||j.type==="Volunteer"))&&<span style={{fontSize:9,color:"#7ecfb3",background:"rgba(126,207,179,.12)",border:"1px solid rgba(126,207,179,.3)",padding:"1px 7px",borderRadius:20,fontFamily:"'Cinzel',serif",fontWeight:700,marginRight:5}}>Volunteer</span>}
                                  {isLive&&<span style={{background:"rgba(126,207,179,.12)",border:"1px solid rgba(126,207,179,.3)",color:"#7ecfb3",borderRadius:20,fontSize:8,padding:"1px 6px",fontWeight:700,marginRight:3}}>● Live</span>}<span style={{fontSize:9,color:"rgba(244,237,216,.35)",background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.1)",padding:"1px 7px",borderRadius:20,fontStyle:noJobs?"italic":"normal"}}>{(()=>{const hasSource=!!ATS_STUDIOS[name];const isLoading=liveJobs[name]===undefined&&hasSource;return isLoading?"Checking…":noJobs?"No openings":`${fJobs.length} opening${fJobs.length!==1?"s":""}`;})()}</span>
                                </button>
                                {expanded[coKey]&&<div className="mq-open" style={{padding:"6px 8px 8px",display:"flex",flexDirection:"column",gap:5}}>
                                  {noJobs
                                    ?(company.email
                                      ?<JobCard key={`${name}-emailapply`} job={{id:`${name}-emailapply`,title:"General Application",company:name,url:company.url,applyUrl:company.url,email:company.email,applyEmail:company.email,isEmailApply:true,experience:"",type:"Full-time",salary:"",isRemote:false,isHybrid:false,posted:null,postedStr:"",daysAgo:0,isNew:false,isVolunteer:!!company.volunteer,emailSpecifics:EMAIL_SPECIFICS[name]||null,summary:EMAIL_SPECIFICS[name]?`${name} accepts applications by email. They ask that you include: ${EMAIL_SPECIFICS[name]}${/[.!?]$/.test(EMAIL_SPECIFICS[name])?"":"."} Send to ${company.email}.`:`${name} accepts applications by email. Send your resume to ${company.email} to be considered — they'll reach out if there's a fit.`,responsibilities:[],requirements:[]}} user={user} guest={guest} onRequestLogin={requestLogin} onApplied={markApplied}/>
                                      :<NoOpenCard company={company} companyName={name} user={user} onApplied={markApplied}/>)
                                    :(()=>{
                                      // Group this studio's jobs by their real location WITHIN this
                                      // state. Multi-location postings are placed under each of their
                                      // cities in this state; foreign/other-state parts are dropped.
                                      const groups={};
                                      for(const j of fJobs){
                                        let labels=cityLabelsForState(j.location,state);
                                        if(!labels.length){ // remote/unknown/no-city → fall back
                                          const fb=j.locationLabel&&j.locationLabel!=="Other"?j.locationLabel:(j.isRemote?"Remote":"Other");
                                          labels=[fb];
                                        }
                                        for(const k of labels){ (groups[k]=groups[k]||[]).push(j); }
                                      }
                                      const keys=Object.keys(groups).sort((a,b)=>{
                                        if(a==="Remote")return 1; if(b==="Remote")return -1;
                                        if(a==="Other")return 1; if(b==="Other")return -1;
                                        return groups[b].length-groups[a].length;
                                      });
                                      const multi=keys.length>1;
                                      const renderJob=j=><div key={`${name}|${j.title}|${j.location||""}|${j.id}`} id={`mqjob-${name}|${j.title}|${j.location||""}`} style={{borderRadius:10}}><JobCard job={j} user={user} guest={guest} onRequestLogin={requestLogin} onApplied={markApplied} onShowBreakdown={showBreakdown} isPlus={appIsPlus} isPremium={appPremium} onToggleSave={toggleSaved} activeBreakdown={breakdownJob&&(breakdownJob.id||breakdownJob.title)===(j.id||j.title)} applyCounts={applyCounts}/></div>;
                                      if(!multi) return fJobs.map(renderJob);
                                      return keys.map(k=>{
                                        const locKey=`loc-${country}-${state}-${name}-${k}`;
                                        const locOpen=expanded[locKey]!==false; // default open
                                        return <div key={k} style={{display:"flex",flexDirection:"column",gap:5}}>
                                          <div onClick={()=>toggle(locKey)} style={{display:"flex",alignItems:"center",gap:6,padding:"4px 4px 3px",marginTop:2,cursor:"pointer",borderRadius:6}} onMouseEnter={e=>e.currentTarget.style.background="rgba(201,168,76,.05)"} onMouseLeave={e=>e.currentTarget.style.background=""}>
                                            <span style={{display:"inline-flex",color:"rgba(201,168,76,.5)"}}><I.Chevron s={10} c="currentColor" dir={locOpen?"down":"right"}/></span>
                                            <I.Map s={11} c="rgba(201,168,76,.55)"/>
                                            <span style={{fontSize:10,fontWeight:700,color:"rgba(201,168,76,.7)",fontFamily:"'Cinzel',serif",letterSpacing:.4}}>{k}</span>
                                            <span style={{fontSize:8.5,color:"rgba(244,237,216,.3)"}}>{groups[k].length} {groups[k].length===1?"job":"jobs"}</span>
                                            <span style={{flex:1,height:1,background:"rgba(201,168,76,.08)"}}/>
                                          </div>
                                          {locOpen&&groups[k].map(renderJob)}
                                        </div>;
                                      });
                                    })()}
                                </div>}
                              </div>;
                            })}
                        </div>}
                      </div>;
                    })}
                </div>}
              </div>;
            })}
        </div>
        </div>
          </div>
        </div>
      </>}

      {tab==="saved"&&<div>
        <div style={{display:"flex",alignItems:"center",justifyContent:"center",gap:14,marginBottom:18,flexWrap:"wrap"}}>
          <h2 style={{fontFamily:"'Cinzel',serif",fontSize:20,fontWeight:700,background:G,WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent",letterSpacing:1,display:"flex",alignItems:"center",gap:8}}><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="#c9a84c" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>{savedTab==="resumes"?"Generated Resumes":"Saved Jobs"}</h2>{user&&<div style={{display:"flex",gap:8}}>{[["jobs","Saved Jobs"],["resumes","Generated Resumes"]].map(([sid,lbl])=>(<button key={sid} onClick={()=>{if(sid==="resumes"&&aiPulse.resume)markAiSeen("resume");setSavedTab(sid);}} style={{position:"relative",background:savedTab===sid?"rgba(201,168,76,.16)":"transparent",border:`1px solid ${savedTab===sid?"rgba(201,168,76,.5)":"rgba(201,168,76,.18)"}`,color:savedTab===sid?"#f0d080":"rgba(244,237,216,.6)",borderRadius:8,padding:"6px 12px",fontSize:11,fontFamily:"'Cinzel',serif",fontWeight:700,cursor:"pointer",letterSpacing:.3,whiteSpace:"nowrap"}}>{lbl}{sid==="resumes"&&aiPulse.resume&&savedTab!=="resumes"&&<span title="New resume ready" style={{position:"absolute",top:-3,right:-3,width:10,height:10,borderRadius:"50%",background:"#c0321a",border:"2px solid #080608",animation:"pnew 1.5s ease-in-out infinite"}}/>}</button>))}</div>}
        </div>
        {savedTab==="resumes"?<GeneratedResumes user={user} onPanel={setResumePanel}/>:savedJobs.length===0?<div style={{padding:"48px 0",textAlign:"center",display:"flex",flexDirection:"column",alignItems:"center",gap:12}}>
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="rgba(201,168,76,.5)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>
          <p style={{color:"rgba(244,237,216,.55)",fontSize:14,fontFamily:"'Cinzel',serif"}}>No saved jobs yet.</p><p style={{color:"rgba(244,237,216,.4)",fontSize:12}}>Tap the bookmark icon on any posting to save it here.</p>
        </div>:<div style={{display:"flex",flexDirection:"column",gap:14}}>
          {savedJobs.map(j=><JobCard key={`${j.company}|${j.title}|${j.location||""}|${j.id}`} job={j} user={user} guest={guest} onRequestLogin={requestLogin} onApplied={markApplied} onShowBreakdown={showBreakdown} isPlus={appIsPlus} isPremium={appPremium} onToggleSave={toggleSaved} activeBreakdown={breakdownJob&&(breakdownJob.id||breakdownJob.title)===(j.id||j.title)} applyCounts={applyCounts}/>)}
        </div>}
      </div>}

      {tab==="applied"&&<div>
        <h2 style={{fontFamily:"'Cinzel',serif",fontSize:20,fontWeight:700,background:G,WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent",letterSpacing:1,display:"flex",alignItems:"center",gap:8,marginBottom:14}}><I.Scroll s={20} c="#c9a84c"/>Job Applications</h2>
        {appliedJobs.length>0&&<>
          <div style={{display:"flex",gap:6,flexWrap:"wrap",marginBottom:12}}>
            {APP_STAGES.map(([v,l])=>{const n=appliedJobs.filter(j=>STAGE_OF(user.applied[j.id]&&user.applied[j.id].status)===v).length;const on=appStage===v;const c=APP_STATUS_MAP[v]?APP_STATUS_MAP[v].color:"#c9a84c";return <button key={v} onClick={()=>setAppStage(v)} style={{background:on?`${c}1f`:"rgba(201,168,76,.05)",border:`1px solid ${on?c+"88":"rgba(201,168,76,.14)"}`,color:on?c:"rgba(244,237,216,.5)",cursor:"pointer",borderRadius:9,fontSize:12,padding:"6px 14px",fontFamily:"'Cinzel',serif",fontWeight:on?700:600,letterSpacing:.3}}>{l} <span style={{opacity:.7,fontSize:10}}>({n})</span></button>;})}
          </div>
          <div style={{display:"flex",alignItems:"center",gap:5,flexWrap:"wrap",marginBottom:16}}>
            <span style={{fontSize:9,color:"rgba(201,168,76,.6)",fontFamily:"'Cinzel',serif",textTransform:"uppercase",letterSpacing:.8}}>Sort:</span>
            {[["date-desc","Date ↓"],["date-asc","Date ↑"],["company","Company"],["title","Role"]].map(([v,l])=><button key={v} onClick={()=>setAppliedSort(v)} style={{background:appliedSort===v?"rgba(201,168,76,.15)":"rgba(201,168,76,.05)",border:`1px solid ${appliedSort===v?"rgba(201,168,76,.4)":"rgba(201,168,76,.12)"}`,color:appliedSort===v?"#f0d080":"rgba(244,237,216,.45)",cursor:"pointer",borderRadius:20,fontSize:10,padding:"3px 12px",fontFamily:"'Cinzel',serif",letterSpacing:.3}}>{l}</button>)}
          </div>
        </>}
        {appliedJobs.length===0?<div style={{padding:"48px 0",textAlign:"center",display:"flex",flexDirection:"column",alignItems:"center",gap:12}}>
          <span style={{display:"flex"}}><I.Clipboard s={40} c="rgba(201,168,76,.5)"/></span><p style={{color:"rgba(244,237,216,.55)",fontSize:14,fontFamily:"'Cinzel',serif"}}>No applications tracked yet.</p><p style={{color:"rgba(244,237,216,.4)",fontSize:12}}>When you apply and confirm, it'll appear here.</p>
        </div>:appliedJobs.filter(j=>STAGE_OF(user.applied[j.id]&&user.applied[j.id].status)===appStage).length===0?<div style={{padding:"40px 0",textAlign:"center",color:"rgba(244,237,216,.4)",fontSize:13,fontFamily:"'Cinzel',serif"}}>No applications in this stage yet.</div>:<div style={{display:"flex",flexDirection:"column",gap:10,maxWidth:(prepJob&&!mobile)?"calc(50vw - 96px)":"none"}}>
          {[...appliedJobs].filter(j=>STAGE_OF(user.applied[j.id]&&user.applied[j.id].status)===appStage).sort((a,b)=>{
            const ad=user.applied[a.id]?.date?new Date(user.applied[a.id].date):new Date(0);
            const bd=user.applied[b.id]?.date?new Date(user.applied[b.id].date):new Date(0);
            if(appliedSort==="date-desc")return bd-ad;
            if(appliedSort==="date-asc")return ad-bd;
            if(appliedSort==="company")return a.company.localeCompare(b.company);
            if(appliedSort==="title")return a.title.localeCompare(b.title);
            return 0;
          }).map(job=>{
            const entry=user.applied[job.id];
            const appliedDate=entry?.date?new Date(entry.date).toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"}):"Unknown";
            const st=entry?.status||"applied"; const si=APP_STATUS_MAP[st]||{label:"Applied",color:"#c9a84c"};
            const isPrep=prepJob&&prepJob.id===job.id;
            return <div key={job.id} style={{background:isPrep?"rgba(201,168,76,.10)":"rgba(16,10,22,.6)",border:isPrep?"1px solid rgba(201,168,76,.55)":"1px solid rgba(201,168,76,.14)",boxShadow:isPrep?"0 0 0 1px rgba(201,168,76,.35), 0 10px 34px rgba(201,168,76,.14)":"none",borderRadius:12,padding:"14px 16px",display:"flex",flexDirection:"column",gap:12,position:"relative",transition:"border-color .2s ease, box-shadow .2s ease, background .2s ease"}}><button onClick={()=>removeApplied(job.id)} title="Remove" style={{position:"absolute",top:12,right:12,zIndex:2,background:"rgba(192,50,26,.08)",border:"1px solid rgba(192,50,26,.2)",color:"rgba(232,120,90,.7)",cursor:"pointer",width:26,height:26,borderRadius:8,fontSize:11,display:"flex",alignItems:"center",justifyContent:"center",transition:"all .15s"}} onMouseEnter={e=>{e.currentTarget.style.background="rgba(192,50,26,.2)";e.currentTarget.style.color="#e87060";}} onMouseLeave={e=>{e.currentTarget.style.background="rgba(192,50,26,.08)";e.currentTarget.style.color="rgba(232,120,90,.7)";}}><I.X s={11} c="currentColor"/></button><div style={{paddingRight:34}}><div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap",marginBottom:6}}><span style={{background:`${si.color}22`,border:`1px solid ${si.color}66`,color:si.color,borderRadius:20,fontSize:10,padding:"2px 10px",fontWeight:700,fontFamily:"'Cinzel',serif"}}>{si.label}</span><span style={{fontSize:12,fontWeight:600,color:"rgba(244,237,216,.6)",fontFamily:"'Cinzel',serif"}}>{job.company}</span><span style={{fontSize:10,color:"rgba(244,237,216,.4)",background:"rgba(201,168,76,.06)",padding:"2px 9px",borderRadius:20}}>{job.state}</span></div><div style={{fontFamily:"'Cinzel',serif",fontSize:16,fontWeight:700,color:"#f4edd8",marginBottom:6,letterSpacing:.5}}>{job.title}</div><div style={{display:"flex",flexWrap:"wrap",gap:5}}>{[job.type,job.isRemote&&"Remote OK",(job.salary&&job.salary!=="Salary not listed")&&job.salary,job.postedStr&&`Posted ${job.postedStr}`].filter(Boolean).map((c,i)=><span key={i} style={{background:"rgba(201,168,76,.07)",border:"1px solid rgba(201,168,76,.15)",borderRadius:20,fontSize:10,padding:"2px 9px",color:"rgba(244,237,216,.6)"}}>{c}</span>)}</div></div><div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-end",gap:12,flexWrap:"wrap"}}><div style={{display:"flex",gap:8,flexWrap:"wrap"}}><a href={job.applyUrl||job.url} target="_blank" rel="noreferrer" style={{textDecoration:"none",display:"inline-flex",alignItems:"center",gap:5,background:"rgba(201,168,76,.12)",border:"1px solid rgba(201,168,76,.25)",color:"#f0d080",borderRadius:8,padding:"6px 14px",fontSize:11,fontFamily:"'Cinzel',serif",fontWeight:700,letterSpacing:.3}}>View Posting <I.Arrow s={11} c="#f0d080"/></a><InterviewPrepButton job={job} onOpen={setPrepJob} prepKeys={prepKeys} markPrep={markPrep}/></div><div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap",justifyContent:"flex-end"}}>{STAGE_ACTIONS[STAGE_OF(st)].length>0?<div style={{display:"flex",gap:6,flexWrap:"wrap"}}>{STAGE_ACTIONS[STAGE_OF(st)].map(([v,l,c])=><button key={v} onClick={()=>setAppStatus(job.id,v)} style={{background:`${c}18`,border:`1px solid ${c}55`,color:c,borderRadius:8,padding:"6px 12px",fontSize:10.5,fontFamily:"'Cinzel',serif",fontWeight:600,cursor:"pointer",whiteSpace:"nowrap"}}>{l}</button>)}</div>:<button onClick={()=>setAppStatus(job.id,"applied")} title="Reset to Applied" style={{background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.2)",color:"rgba(244,237,216,.45)",borderRadius:8,padding:"6px 11px",fontSize:10,fontFamily:"'Cinzel',serif",cursor:"pointer",whiteSpace:"nowrap"}}>↺ Reset</button>}<div style={{background:"rgba(126,207,179,.07)",border:"1px solid rgba(126,207,179,.2)",borderRadius:10,padding:"6px 12px",textAlign:"center"}}><div style={{fontSize:9,color:"#7ecfb3",textTransform:"uppercase",letterSpacing:.8,fontFamily:"'Cinzel',serif",marginBottom:2}}>Applied</div><div style={{fontSize:11,color:"#f4edd8",fontWeight:600,whiteSpace:"nowrap"}}>{appliedDate}</div></div></div></div></div>;
          })}
        </div>}
      </div>}

    </main>
    {prepJob&&<InterviewPrepPanel job={prepJob} onClose={()=>setPrepJob(null)} onGenerated={markPrep}/>}
    {/* Legal footer */}
    <footer className={reveal?"mq-fade":undefined} style={{borderTop:"1px solid rgba(201,168,76,.12)",padding:"20px 24px",marginTop:0,marginRight:(!mobile&&((prepJob&&tab==="applied")||(resumePanel&&tab==="saved")))?"50vw":(breakdownJob&&!mobile&&(tab==="jobs"||tab==="saved"))?"min(46vw,720px)":0,transition:"margin .35s ease",display:"flex",flexWrap:"wrap",alignItems:"center",justifyContent:"space-between",gap:12,background:"rgba(8,6,8,.6)",position:"relative",zIndex:1,flexShrink:0}}>
      <div data-sk="lines" style={{fontSize:11,color:"rgba(244,237,216,.35)",lineHeight:1.5,maxWidth:560}}>
        Main Quest aggregates publicly available job listings and is not affiliated with any studio listed. Job data may be inaccurate — always verify on the employer's official site. Trademarks belong to their respective owners.
      </div>
      <div data-skbox="" style={{display:"flex",gap:"8px 16px",alignItems:"center",flexWrap:"wrap"}}>
        <Link href="/support" style={{fontSize:11,color:"#c9a84c",textDecoration:"none",fontFamily:"'Cinzel',serif"}}>Support</Link>
        <Link href="/privacy" style={{fontSize:11,color:"#c9a84c",textDecoration:"none",fontFamily:"'Cinzel',serif"}}>Privacy Policy</Link>
        <Link href="/terms" style={{fontSize:11,color:"#c9a84c",textDecoration:"none",fontFamily:"'Cinzel',serif"}}>Terms of Service</Link>
        <span style={{fontSize:11,color:"rgba(244,237,216,.25)"}}>© 2026 Main Quest. All rights reserved.</span>
      </div>
    </footer>
    {/* Terms update notice — shows if the user agreed to an older version */}
    {user&&user.profile&&user.profile.tosVersion&&user.profile.tosVersion!==TOS_VERSION&&<div style={{position:"sticky",bottom:0,zIndex:50,background:"rgba(20,14,10,.98)",borderTop:"2px solid rgba(201,168,76,.4)",padding:"14px 24px",display:"flex",flexWrap:"wrap",alignItems:"center",justifyContent:"center",gap:14,boxShadow:"0 -8px 30px rgba(0,0,0,.5)"}}>
      <span style={{fontSize:13,color:"#f4edd8",lineHeight:1.5,textAlign:"center",display:"flex",alignItems:"center",justifyContent:"center",gap:6,flexWrap:"wrap"}}><I.Scroll s={13} c="#c9a84c"/>Our <a href="/terms" target="_blank" style={{color:"#c9a84c"}}>Terms of Service</a> and <a href="/privacy" target="_blank" style={{color:"#c9a84c"}}>Privacy Policy</a> have been updated. Please review and agree to continue.</span>
      <button onClick={()=>{patchProfile({tosVersion:TOS_VERSION});}} style={{background:G,border:"none",color:"#0a0608",cursor:"pointer",borderRadius:8,padding:"8px 22px",fontSize:12,fontWeight:800,fontFamily:"'Cinzel',serif",letterSpacing:.5,flexShrink:0}}>I Agree</button>
    </div>}

    {/* Journey Mode — full-screen 3D globe overlay (scroll-locked) */}
    {tab==="journey"&&user&&<JourneyGlobe user={user} dots={journeyDots} statesGeo={US_STATES_GEO} provincesGeo={CA_PROVINCES_GEO} getCompanyJobs={getCompanyJobs} onApplied={markApplied} onRemoveApplied={removeApplied} onExit={()=>setTab("jobs")}/>}
  </div>
  </>;
}