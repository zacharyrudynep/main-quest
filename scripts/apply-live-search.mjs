// scripts/apply-live-search.mjs — search-as-you-type on the job board, without lag.
//   node scripts/apply-live-search.mjs          → preview
//   node scripts/apply-live-search.mjs --apply  → write pages/index.js
// Idempotent: each edit prints SKIP when already applied; if any anchor isn't found exactly
// once it prints FAIL and writes nothing.
//
// How it stays smooth:
//  • The box keeps its own text, so every keystroke re-renders only the box.
//  • ~150 ms after you stop typing, the term goes to the board inside startTransition —
//    a low-priority render React can interrupt, so the next keystroke never waits on it.
//  • Title/company text is lower-cased once per job (cached), not on every keystroke.
//  • Each job's region (jobPlace, the biggest cost in a profile) is worked out once, not per update.
//  • Auto-opening matching regions waits for 2+ characters (one letter matches nearly
//    every region, and opening them all is the expensive part) and is low-priority too.
//  • "Top searches" analytics log a term only after typing pauses for 1.5 s, so partial
//    words ("g", "ga", "gam") don't pollute Top searches / no-result searches.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const file = path.join(root, "pages", "index.js");
const apply = process.argv.includes("--apply");
const raw = fs.readFileSync(file, "utf8");
const eol = raw.includes("\r\n") ? "\r\n" : "\n";
let s = raw.replace(/\r\n/g, "\n");

const edits = [
  {
    name: "import startTransition",
    find: 'import { useState, useEffect, useRef, useMemo, memo, useCallback } from "react";',
    replace: 'import { useState, useEffect, useRef, useMemo, memo, useCallback, startTransition } from "react";',
    done: "useCallback, startTransition } from \"react\"",
  },
  {
    name: "SearchBox: search as you type",
    find: `const SearchBox = memo(function SearchBox({value,onSearch}){
  const [local,setLocal]=useState(value||"");
  // Sync down if the search is cleared/changed externally (e.g. "Clear All").
  useEffect(()=>{ setLocal(value||""); },[value]);
  const run=()=>onSearch(local.trim());
  const clear=()=>{ setLocal(""); onSearch(""); };`,
    replace: `const SearchBox = memo(function SearchBox({value,onSearch}){
  const [local,setLocal]=useState(value||"");
  const timer=useRef(null);
  // Sync down only when the search changed elsewhere (e.g. "Clear All") — not when our own
  // pushed value comes back, or a trailing space you just typed would be eaten.
  useEffect(()=>{ setLocal(l=>l.trim()===(value||"")?l:(value||"")); },[value]);
  useEffect(()=>()=>clearTimeout(timer.current),[]);
  // Results update as you type: a short pause, then a low-priority (interruptible) render.
  const push=(v)=>{ clearTimeout(timer.current); startTransition(()=>onSearch(v.trim())); };
  const onType=(v)=>{ setLocal(v); clearTimeout(timer.current); timer.current=setTimeout(()=>push(v),150); };
  const run=()=>push(local);
  const clear=()=>{ clearTimeout(timer.current); setLocal(""); onSearch(""); };`,
    done: "const onType=(v)=>{ setLocal(v);",
  },
  {
    name: "SearchBox input uses onType",
    find: `<input value={local} onChange={e=>setLocal(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();run();}}} placeholder="Search studio or role"`,
    replace: `<input value={local} onChange={e=>onType(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();run();}else if(e.key==="Escape"&&local){e.preventDefault();clear();}}} placeholder="Search studio or role" enterKeyHint="search" autoComplete="off"`,
    done: "onChange={e=>onType(e.target.value)}",
  },
  {
    name: "cached lower-case text per job",
    find: `    if(f.search){const q=f.search.toLowerCase();if(!job.title.toLowerCase().includes(q)&&!job.company.toLowerCase().includes(q))return false;}
    return true;
  };`,
    replace: `    if(f.search){const q=f.search.toLowerCase();const t=_mqSearchText(job);if(!t.title.includes(q)&&!t.company.includes(q))return false;}
    return true;
  };`,
    done: "const t=_mqSearchText(job);",
  },
  {
    name: "_mqSearchText helper",
    find: `// Isolated, debounced search box.`,
    replace: `// Lower-cased title/company per job, computed once and reused on every keystroke.
const _mqSearchCache = typeof WeakMap !== "undefined" ? new WeakMap() : null;
function _mqSearchText(job){
  if(_mqSearchCache){ const c=_mqSearchCache.get(job); if(c) return c; }
  const t={title:String(job.title||"").toLowerCase(),company:String(job.company||"").toLowerCase()};
  if(_mqSearchCache) _mqSearchCache.set(job,t);
  return t;
}

// Isolated, debounced search box.`,
    done: "function _mqSearchText(job){",
  },
  {
    name: "auto-open regions: 2+ chars, low priority",
    find: `    const q=(filters.search||"").trim().toLowerCase();
    if(!q) return;
    const toOpen={};`,
    replace: `    const q=(filters.search||"").trim().toLowerCase();
    if(q.length<2) return; // one letter matches nearly every region — opening them all is what lagged
    const toOpen={};`,
    done: "if(q.length<2) return; // one letter",
  },
  {
    name: "auto-open as a transition",
    find: `    setExpanded(prev=>({...prev,...toOpen}));
  },[filters.search,liveJobs]);`,
    replace: `    startTransition(()=>setExpanded(prev=>{ const add=Object.keys(toOpen).filter(k=>!prev[k]); if(!add.length) return prev; const n={...prev}; for(const k of add) n[k]=true; return n; }));
  },[filters.search,liveJobs]);`,
    done: "startTransition(()=>setExpanded(prev=>{ const add=",
  },
  {
    name: "search analytics: log only after a pause",
    find: `  useEffect(()=>{
    const q=(filters.search||"").trim();
    if(!q) return;
    const ql=q.toLowerCase();
    const results=allJobs.filter(j=>(j.title||"").toLowerCase().includes(ql)||(j.company||"").toLowerCase().includes(ql)).length;
    track("search",{meta:{q:q.slice(0,80),results}});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[filters.search]);`,
    replace: `  // With search-as-you-type, only a term that sits for 1.5 s is logged, so partial words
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
  },[filters.search]);`,
    done: "only a term that sits for 1.5 s is logged",
  },
  {
    name: "cache each job's region (jobPlace)",
    // Profiling a search update showed jobPlace() — location text → region, dozens of regexes
    // — as the single biggest cost (~200 ms), re-run for every job on every update. Its answer
    // only depends on the job's location + company, so remember it per job.
    find: `function jobPlace(job){
  const raw=(job.location||"").trim();`,
    replace: `// Region lookups are pure (location + company → place) but regex-heavy, and the board asks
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
  const raw=(job.location||"").trim();`,
    done: "function _jobPlaceUncached(job){",
  },
];

let changes = 0, failed = false;
for (const e of edits) {
  if (s.includes(e.done)) { console.log(`SKIP  ${e.name}`); continue; }
  const n = s.split(e.find).length - 1;
  if (n !== 1) { console.log(`FAIL  ${e.name} — anchor found ${n} times (expected 1)`); failed = true; continue; }
  s = s.replace(e.find, e.replace); changes++;
  console.log(`${apply ? "OK  " : "WOULD"}  ${e.name}`);
}
if (failed) { console.log("Nothing written."); process.exit(1); }
if (!changes) { console.log("Already applied."); process.exit(0); }
if (!apply) { console.log(`PREVIEW  ${changes} change(s). Re-run with --apply.`); process.exit(0); }
fs.writeFileSync(file, s.replace(/\n/g, eol));
console.log(`Done — ${changes} change(s) written to pages/index.js`);
