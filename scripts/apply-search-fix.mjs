// scripts/apply-search-fix.mjs — fixes letters vanishing from the job board search box.
//   node scripts/apply-search-fix.mjs          → preview
//   node scripts/apply-search-fix.mjs --apply  → write pages/index.js
// Safe to run twice (SKIP). FAIL = an anchor wasn't found exactly once; nothing written.
// Needs scripts/apply-live-search.mjs to have been applied first.
//
// The bug: the search box copied the board's search term back into itself whenever it
// changed (so "Clear All" empties it). The board updates at low priority, so a term can
// land late or out of order — and copying it in overwrote letters typed since (worst case,
// a pending "" wiped a whole new search).
// The fix: the box owns its text. It only replaces it when something outside deliberately
// resets the search (Clear All, the Job Board tab, a notification jumping to a studio, the
// onboarding starter filter) — those go through setFiltersExt(), which bumps a reset
// counter the box listens to. Results also wait 300 ms after the last keystroke, not 150.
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
    name: "search box owns its text",
    find: `const SearchBox = memo(function SearchBox({value,onSearch}){
  const [local,setLocal]=useState(value||"");
  const timer=useRef(null);
  // Sync down only when the search changed elsewhere (e.g. "Clear All") — not when our own
  // pushed value comes back, or a trailing space you just typed would be eaten.
  useEffect(()=>{ setLocal(l=>l.trim()===(value||"")?l:(value||"")); },[value]);
  useEffect(()=>()=>clearTimeout(timer.current),[]);
  // Results update as you type: a short pause, then a low-priority (interruptible) render.
  const push=(v)=>{ clearTimeout(timer.current); startTransition(()=>onSearch(v.trim())); };
  const onType=(v)=>{ setLocal(v); clearTimeout(timer.current); timer.current=setTimeout(()=>push(v),150); };`,
    replace: `const SearchBox = memo(function SearchBox({value,onSearch,resetKey}){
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
  const onType=(v)=>{ setLocal(v); clearTimeout(timer.current); timer.current=setTimeout(()=>push(v),300); };`,
    done: "const SearchBox = memo(function SearchBox({value,onSearch,resetKey}){",
  },
  {
    name: "setFiltersExt + reset counter",
    find: `  const onSearch=useCallback((v)=>{ setFilters(f=>f.search===v?f:{...f,search:v}); },[]);`,
    replace: `  const onSearch=useCallback((v)=>{ setFilters(f=>f.search===v?f:{...f,search:v}); },[]);
  // Filter changes made OUTSIDE the search box that reset the search go through here, so the
  // box knows to show the new term (it otherwise keeps its own text — see SearchBox).
  const [searchResetKey,setSearchResetKey]=useState(0);
  const setFiltersExt=useCallback((f)=>{ setFilters(f); setSearchResetKey(k=>k+1); },[]);`,
    done: "const setFiltersExt=useCallback((f)=>{ setFilters(f); setSearchResetKey(k=>k+1); },[]);",
  },
  { name: "Job Board tab reset", find: `setTab("jobs"); setBreakdownJob(null); setFilters(CLEAR); setAppStage("applied");`,
    replace: `setTab("jobs"); setBreakdownJob(null); setFiltersExt(CLEAR); setAppStage("applied");`, done: `setBreakdownJob(null); setFiltersExt(CLEAR);` },
  { name: "onboarding starter filter", find: `if(sf.countries.length||sf.titles.length||sf.remote.length||sf.types.length) setFilters(sf);`,
    replace: `if(sf.countries.length||sf.titles.length||sf.remote.length||sf.types.length) setFiltersExt(sf);`, done: `sf.types.length) setFiltersExt(sf);` },
  { name: "notification → studio (not on board)", find: `if(!found){ setFilters({...CLEAR,search:n.company}); return; }`,
    replace: `if(!found){ setFiltersExt({...CLEAR,search:n.company}); return; }`, done: `if(!found){ setFiltersExt({...CLEAR,search:n.company}); return; }` },
  { name: "notification → studio (on board)", find: `setFilters(hideLocationTabs?{...CLEAR,search:n.company}:CLEAR);`,
    replace: `setFiltersExt(hideLocationTabs?{...CLEAR,search:n.company}:CLEAR);`, done: `setFiltersExt(hideLocationTabs?{...CLEAR,search:n.company}:CLEAR);` },
  { name: "Clear All button + box reset key", find: `<SearchBox value={filters.search} onSearch={onSearch}/>
              {activeCount>0&&<button onClick={()=>setFilters(CLEAR)}`,
    replace: `<SearchBox value={filters.search} onSearch={onSearch} resetKey={searchResetKey}/>
              {activeCount>0&&<button onClick={()=>setFiltersExt(CLEAR)}`, done: `resetKey={searchResetKey}/>` },
];

let changes = 0, failed = false;
for (const e of edits) {
  if (s.includes(e.done)) { console.log(`SKIP  ${e.name}`); continue; }
  const n = s.split(e.find).length - 1;
  if (n !== 1) { console.log(`FAIL  ${e.name} — anchor found ${n} times (expected 1)`); failed = true; continue; }
  s = s.replace(e.find, e.replace); changes++;
  console.log(`${apply ? "OK  " : "WOULD"}  ${e.name}`);
}
if (failed) { console.log("Nothing written. (Run scripts/apply-live-search.mjs --apply first if you haven't.)"); process.exit(1); }
if (!changes) { console.log("Already applied."); process.exit(0); }
if (!apply) { console.log(`PREVIEW  ${changes} change(s). Re-run with --apply.`); process.exit(0); }
fs.writeFileSync(file, s.replace(/\n/g, eol));
console.log(`Done — ${changes} change(s) written to pages/index.js`);
