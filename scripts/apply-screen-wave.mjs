// apply-screen-wave.mjs — one wave of light crosses the whole screen when the board finishes loading,
// and the AI uses button holds its place from the start instead of popping in late.
// Run from the repo folder:
//   node "%USERPROFILE%\Downloads\apply-screen-wave.mjs"          → preview
//   node "%USERPROFILE%\Downloads\apply-screen-wave.mjs" --apply  → write pages/index.js
// Safe to run twice (SKIP). FAIL = something wasn't found exactly once; nothing is written.
import fs from "fs";
import path from "path";
const file = path.join(process.cwd(), "pages", "index.js");
if (!fs.existsSync(file)) { console.log("FAIL  run this from your main-quest folder (pages\\index.js not found)"); process.exit(1); }
const apply = process.argv.includes("--apply");
const raw = fs.readFileSync(file, "utf8"), eol = raw.includes("\r\n") ? "\r\n" : "\n";
let s = raw.replace(/\r\n/g, "\n");
const fail = (m) => { console.log("FAIL  " + m + " — nothing written"); process.exit(1); };
if (s.includes("_startWave")) { console.log("SKIP  already applied"); process.exit(0); }
if (!s.includes("mq-reveal")) fail("apply-board-reveal.mjs (the previous round) has to be applied first");

// Only opacity and transform are animated, so the browser can run it off the main thread.
const css = "@keyframes mqRise{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:none}}@keyframes mqFade{from{opacity:0}to{opacity:1}}@keyframes mqGone{from{opacity:1}to{opacity:0}}@keyframes mqDip{0%,100%{opacity:1}42%{opacity:.28}}"
  + "@keyframes mqSweep{0%{opacity:0;transform:translateY(-45vh)}14%{opacity:1}82%{opacity:1}100%{opacity:0;transform:translateY(100vh)}}"
  + ".mq-fade{animation:mqFade .6s ease var(--d,0ms) backwards}.mq-reveal>*{animation:mqRise .65s cubic-bezier(.22,.8,.3,1) var(--d,0ms) backwards}[data-dip]{animation:mqDip .75s ease-in-out var(--d,0ms)}"
  + ".mq-leave{position:absolute;top:0;left:0;right:0;pointer-events:none}.mq-leave>*>*{animation:mqGone .4s ease var(--d,0ms) forwards}"
  + ".mq-sweep{position:fixed;top:0;left:0;right:0;height:45vh;pointer-events:none;z-index:150;background:linear-gradient(180deg,transparent,rgba(201,168,76,.05) 35%,rgba(240,208,128,.15) 68%,rgba(232,97,58,.10) 82%,transparent);animation:mqSweep 1.3s linear both}"
  + "@media (prefers-reduced-motion:reduce){.mq-reveal>*{animation:mqFade .3s ease backwards}.mq-sweep{display:none}[data-dip]{animation:none}}";
{ const a = s.indexOf("@keyframes mqRise{"), b = s.indexOf("@keyframes mqglow{"); if (a < 0 || b < a || s.split("@keyframes mqRise{").length !== 2) fail("the wave styles"); s = s.slice(0, a) + css + s.slice(b); }

const edits = [
  ["wave timing", `function BoardSkeleton({mobile,pct}){`, `// Gives everything on screen its moment: each piece reacts as the band of light reaches its height.
// What was already showing (header, search, sort bar) dips and comes back; new content fades in.
const WAVE_MS=1300; // keep in step with .mq-sweep
function _startWave(){
  const vh=window.innerHeight||1, dips=[];
  const at=(el,lead)=>{ const r=el.getBoundingClientRect(), y=Math.min(1,Math.max(0,(r.top+Math.min(r.height,vh)/2)/vh)); el.style.setProperty("--d",Math.round(Math.max(0,WAVE_MS*(y+.135)/1.45-lead))+"ms"); };
  document.querySelectorAll(".mq-reveal>*").forEach((el,i)=>{ if(i<40)at(el,160); else el.style.setProperty("--d",WAVE_MS+"ms"); });
  document.querySelectorAll(".mq-leave>*>*").forEach(el=>at(el,330));
  document.querySelectorAll(".mq-fade").forEach(el=>at(el,120));
  document.querySelectorAll("header>*, main>*:not([data-board]), [data-sortbar]").forEach(el=>{ at(el,330); el.setAttribute("data-dip",""); dips.push(el); });
  return ()=>dips.forEach(el=>el.removeAttribute("data-dip"));
}
function BoardSkeleton({mobile,pct}){`],
  ["start and end", `  useEffect(()=>{ if(!reveal) return; const t=setTimeout(()=>setReveal(false),1500); return ()=>clearTimeout(t); },[reveal]);`,
   `  useLayoutEffect(()=>{ if(!reveal) return; const end=_startWave(); const t=setTimeout(()=>setReveal(false),2000); return ()=>{clearTimeout(t);end();}; },[reveal]);`],
  ["comment", `  // True for about 1.5 s after`, `  // True for about 2 s after`],
  ["band over the whole screen", `        {reveal&&<div style={{position:"absolute",inset:0,overflow:"hidden",pointerEvents:"none",borderRadius:12,zIndex:2}}><div className="mq-sweep"/></div>}\n`, ``],
  ["band placement", `    {/* Header */}\n    <header style={{position:"sticky"`, `    {reveal&&<div className="mq-sweep" aria-hidden="true"/>}\n    {/* Header */}\n    <header style={{position:"sticky"`],
  ["board area", `        <div style={{display:"flex",flexDirection:(filterInline||(breakdownJob&&tab==="jobs"))?"column":"row",gap:16,alignItems:"flex-start"}}>`, `        <div data-board="" style={{display:"flex",flexDirection:(filterInline||(breakdownJob&&tab==="jobs"))?"column":"row",gap:16,alignItems:"flex-start"}}>`],
  ["sort bar", `        {/* Sort bar */}\n        <div style={{`, `        {/* Sort bar */}\n        <div data-sortbar="" style={{`],
  ["Finish setup fades in", `&&!onbStatus.complete&&<OnboardingReopenButton onClick={()=>patchProfile({onbDismissed:false})}/>}`, `&&!onbStatus.complete&&<span className="mq-fade" style={{display:"inline-flex"}}><OnboardingReopenButton onClick={()=>patchProfile({onbDismissed:false})}/></span>}`],
  ["AI uses holds its place", `      {planReady&&<div style={{display:"flex",alignItems:"center",visibility:introDone?"visible":"hidden",opacity:introDone?1:0,transition:"opacity .6s ease"}}>{(appPremium||appAdmin)?<AiUsageBar/>`, `      {user&&!(planReady&&introDone)&&<PillWait/>}\n      {planReady&&introDone&&<div className="mq-fade" style={{display:"flex",alignItems:"center"}}>{(appPremium||appAdmin)?<AiUsageBar uid={user.id}/>`],
  ["ask for AI uses early", `  const planReady=!!(user&&appPlanFor===user.id);`, `  // Members who had the AI uses bar last time get its numbers requested right away, alongside the plan check.
  useEffect(()=>{
    const uid=user&&user.id; if(!uid) return; let had=false; try{ had=localStorage.getItem("mq_ai_bar")===uid; }catch(e){}
    if(appPlanFor!==uid){ if(had)_askAiUsage(uid); return; }
    const has=appPremium||appAdmin; if(has)_askAiUsage(uid);
    try{ if(has)localStorage.setItem("mq_ai_bar",uid); else if(had)localStorage.removeItem("mq_ai_bar"); }catch(e){}
  },[user&&user.id,appPlanFor,appPremium,appAdmin]);
  const planReady=!!(user&&appPlanFor===user.id);`],
  ["AI uses: shared request", `function AiUsageBar(){\n  const [data,setData]=useState(null);`, `async function _fetchAiUsage(){ try{ const {data:s}=await supabase.auth.getSession(); const tk=s&&s.session&&s.session.access_token; if(!tk)return null; const r=await fetch("/api/ai/usage",{headers:{Authorization:\`Bearer \${tk}\`}}); const j=await r.json().catch(()=>null); return r.ok?j:null; }catch(e){ return null; } }
let _aiUse={uid:null,req:null,data:null}; // started before the bar is on screen, so it can appear complete
function _askAiUsage(uid){ if(_aiUse.uid===uid&&_aiUse.req)return; const me={uid,req:null,data:null}; _aiUse=me; me.req=_fetchAiUsage().then(j=>{ me.data=j; return j; }); }
// Same size as the AI uses button, pulsing like the rest of the skeleton.
function PillWait(){ return <span aria-hidden="true" style={{display:"inline-block",flexShrink:0,width:140,height:30,borderRadius:20,background:"rgba(201,168,76,.12)",border:"1px solid rgba(201,168,76,.16)",animation:"mqskel 1.3s ease-in-out infinite"}}/>; }
function AiUsageBar({uid}){
  const [data,setData]=useState(()=>_aiUse.uid===uid?_aiUse.data:null);
  const [failed,setFailed]=useState(false);`],
  ["AI uses: first load", `  const load=async()=>{ try{ const {data:s}=await supabase.auth.getSession(); const tk=s&&s.session&&s.session.access_token; if(!tk)return; const r=await fetch("/api/ai/usage",{headers:{Authorization:\`Bearer \${tk}\`}}); const j=await r.json().catch(()=>({})); if(r.ok)setData(j); }catch(e){} };\n  useEffect(()=>{ load(); const onVis`, `  const load=async()=>{ const j=await _fetchAiUsage(); if(j)setData(j); return j; };\n  useEffect(()=>{ (async()=>{ const early=_aiUse.uid===uid&&_aiUse.req; _aiUse={uid:null,req:null,data:null}; const j=early?await early:null; if(j)setData(j); else if(!(await load()))setFailed(true); })(); const onVis`],
  ["AI uses: placeholder", `  if(!data) return null;\n  const unlimited=!!(data.unlimited||data.isAdmin);`, `  if(!data) return failed?null:<PillWait/>;\n  const unlimited=!!(data.unlimited||data.isAdmin);`],
];
for (const [name, find, rep] of edits) { const n = s.split(find).length - 1; if (n !== 1) fail(`${name}: found ${n} times (expected 1)`); s = s.replace(find, () => rep); }
console.log(`${apply ? "OK   " : "WOULD"} styles`); for (const [name] of edits) console.log(`${apply ? "OK   " : "WOULD"} ${name}`);
if (!apply) { console.log("PREVIEW  re-run with --apply"); process.exit(0); }
fs.writeFileSync(file, s.replace(/\n/g, eol)); console.log("Done — pages/index.js written");
