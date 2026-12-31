// scripts/apply-year-wrapped.mjs — "Year Wrapped" in pages/index.js:
//   • the recap pops up once on the first visit of the new year (from January 1st)
//   • closing it marks it seen; it can then be re-opened from the Account panel
//   • ?wrapped=2026 in the address bar opens it any time (for checking)
// Needs components/YearWrapped.js and pages/api/wrapped.js.
// Preview: node scripts/apply-year-wrapped.mjs      Apply: node scripts/apply-year-wrapped.mjs --apply
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const file = path.join(root, "pages", "index.js");
if (!fs.existsSync(file)) { console.log("FAIL: can't find pages/index.js — put this script in the scripts folder of main-quest."); process.exit(1); }
let s = fs.readFileSync(file, "utf8");
const crlf = s.includes("\r\n"); s = s.replace(/\r\n/g, "\n");
const edits = [
 [
  "Import Year Wrapped",
  "",
  "import { getConsent, setConsent as setMqConsent } from \"../lib/consent\";",
  "after",
  "\nimport YearWrapped, { fetchWrapped, markWrappedSeen, wrappedYear } from \"../components/YearWrapped\";"
 ],
 [
  "Year Wrapped: show once in the new year",
  "",
  "const appIsPlus = appAdmin || appPremium || planRank(appPlan) >= 1; // Plus tier or above",
  "after",
  "\n  // ── Year Wrapped: the first visit of the new year shows last year's recap, once. ──\n  // (?wrapped=2026 in the address bar opens it any time — handy for checking it.)\n  const [wrapped,setWrapped]=useState(null); // {year,data}\n  useEffect(()=>{\n    const uid=user&&user.id; if(!uid||appPlanFor!==uid)return;\n    let force=null; try{ const q=new URLSearchParams(window.location.search).get(\"wrapped\"); if(q) force=Number(q)||wrappedYear(); }catch(e){}\n    const y=force||wrappedYear();\n    if(y<2026)return; // Wrapped starts with 2026\n    if(!force){ try{ if(localStorage.getItem(`mq_wrapped_seen_${y}`))return; }catch(e){} if(user.profile&&user.profile.wrappedSeen&&user.profile.wrappedSeen[y])return; }\n    let alive=true;\n    const t=setTimeout(async()=>{ const d=await fetchWrapped(y); if(!alive||!d||!d.stats)return; if(!force&&(d.seen||!d.eligible))return; setWrapped({year:y,data:d}); },1500);\n    return ()=>{alive=false;clearTimeout(t);};\n  },[user&&user.id,appPlanFor]);\n  // Re-open from the Account panel.\n  useEffect(()=>{ const on=async(e)=>{ const y=(e.detail&&e.detail.year)||wrappedYear(); const d=await fetchWrapped(y); if(d&&d.stats)setWrapped({year:y,data:d}); }; window.addEventListener(\"mq-wrapped\",on); return ()=>window.removeEventListener(\"mq-wrapped\",on); },[]);\n  const closeWrapped=()=>{ if(wrapped){ const y=wrapped.year; markWrappedSeen(y); setUser(u=>u?{...u,profile:{...(u.profile||{}),wrappedSeen:{...((u.profile&&u.profile.wrappedSeen)||{}),[y]:Date.now()}}}:u); } setWrapped(null); };"
 ],
 [
  "Year Wrapped: render",
  "",
  "{breakdownJob&&!mobile&&(tab===\"jobs\"||tab===\"saved\")&&<ScoreBreakdownPanel",
  "before",
  "{wrapped&&<YearWrapped year={wrapped.year} data={wrapped.data} name={user&&(user.name||(user.profile&&user.profile.name))} onClose={closeWrapped}/>}\n    "
 ],
 [
  "Account panel: review your Wrapped",
  "",
  "      {/* Tab nav */}",
  "before",
  "      {/* Year Wrapped — re-open last year's recap once it's been seen */}\n      {(()=>{ const y=wrappedYear(); if(y<2026)return null; let seen=false; try{seen=!!localStorage.getItem(`mq_wrapped_seen_${y}`);}catch(e){} seen=seen||!!(user.profile&&user.profile.wrappedSeen&&user.profile.wrappedSeen[y]); if(!seen)return null;\n        return <button onClick={()=>{try{window.dispatchEvent(new CustomEvent(\"mq-wrapped\",{detail:{year:y}}));}catch(e){}}} style={{display:\"flex\",alignItems:\"center\",gap:10,margin:\"10px 14px 4px\",padding:\"11px 14px\",borderRadius:12,border:\"1px solid rgba(201,168,76,.4)\",background:\"radial-gradient(220px 90px at 0% 0%, rgba(139,32,32,.35), transparent), linear-gradient(135deg, rgba(201,168,76,.14), rgba(232,97,58,.10))\",color:\"#f4edd8\",cursor:\"pointer\",textAlign:\"left\",flexShrink:0}}>\n          <span style={{fontSize:18}}>✦</span>\n          <span style={{flex:1}}><span style={{display:\"block\",fontFamily:\"'Cinzel',serif\",fontWeight:800,fontSize:13,color:\"#f0d080\"}}>Your {y} Wrapped</span><span style={{fontSize:11,color:\"rgba(244,237,216,.55)\"}}>Your year on Main Quest — applications, interviews, offers</span></span>\n          <span style={{fontSize:11.5,color:\"#f0d080\",fontFamily:\"'Cinzel',serif\",fontWeight:700}}>Review →</span>\n        </button>; })()}\n"
 ]
];
let changed = 0, fail = false;
for (const [name, , find, mode, text] of edits) {
  const done = mode === "before" ? text + find : mode === "after" ? find + text : text;
  if (s.includes(done)) { console.log(`SKIP  ${name} (already there)`); continue; }
  const n = s.split(find).length - 1;
  if (n !== 1) { console.log(`FAIL  ${name}: anchor found ${n} times`); fail = true; continue; }
  s = s.replace(find, mode === "before" ? text + find : mode === "after" ? find + text : text);
  console.log(`OK    ${name}`); changed++;
}
if (fail) { console.log("Nothing written."); process.exit(1); }
if (!changed) process.exit(0);
if (!process.argv.includes("--apply")) { console.log("Preview only — run again with --apply."); process.exit(0); }
fs.writeFileSync(file, crlf ? s.replace(/\n/g, "\r\n") : s);
console.log(`APPLIED ${changed} change(s) to pages/index.js.`);
