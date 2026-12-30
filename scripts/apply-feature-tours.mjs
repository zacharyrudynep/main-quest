// scripts/apply-feature-tours.mjs — feature walkthroughs for Plus / Premium features
// (email templates, targeted job alerts, match breakdown, AI resume tailoring, AI interview
// prep) in pages/index.js:
//   • a spotlight tour component + host, and the tier hook that feeds it
//   • data-tour markers on the parts each tour points at
//   • "See how it works" on locked features; auto-play once + "?" replay on owned ones
// Preview: node scripts/apply-feature-tours.mjs      Apply: node scripts/apply-feature-tours.mjs --apply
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
  "Walkthrough component",
  "const TOURS={",
  "export default function App() {",
  "before",
  "// ── FEATURE WALKTHROUGHS ─────────────────────────────────────────────────────\n// A spotlight tour for each Plus / Premium feature: the screen dims except the part\n// being explained, with a text bubble and Back / Next / Skip.\n//   • Features the user HAS: the tour plays once, automatically, the first time they open\n//     the feature (<TourAnchor/>), with a small \"?\" to replay it later.\n//   • Features ABOVE the user's tier: a \"See how it works\" button (<TourButton/>) starts it\n//     on request only, and the last step offers an (optional) upgrade.\n// Steps point at elements marked data-tour=\"…\"; a step whose element isn't on screen shows\n// as a centered card instead, so a tour never breaks.\nconst TOURS={\n  \"email-template\":{need:1,name:\"Email templates\",steps:[\n    {t:'[data-tour=\"tpl-provider\"]',h:\"Pick your email app\",b:\"When you use Apply by Email, Main Quest opens a ready-to-send draft in Gmail, Outlook, Yahoo, iCloud or your default mail app.\"},\n    {t:'[data-tour=\"tpl-editor\"]',h:\"Write it once\",b:\"Write your application email one time. Type [x] anywhere a detail should change from job to job — the studio's name, the role, your portfolio link.\"},\n    {t:'[data-tour=\"tpl-map\"]',h:\"Tell each [x] what to fill\",b:\"Every [x] gets a dropdown: Company, Position, your LinkedIn / portfolio links — or AI company info (Premium), a sentence about what that studio is known for.\"},\n    {t:'[data-tour=\"tpl-preview\"]',h:\"Check the preview\",b:\"See exactly how your email reads with sample details before anything is sent.\"},\n    {t:'[data-tour=\"tpl-ai\"]',h:\"Or let AI draft it (Premium)\",b:\"One click writes a professional template with the placeholders already in place. You're only charged when it works.\"},\n    {h:\"Apply in seconds\",b:\"On any job that takes email applications, Apply by Email opens your filled-in draft — right studio, right role, right links, every time.\"},\n  ]},\n  \"job-alerts\":{need:1,name:\"Targeted job alerts\",steps:[\n    {t:'[data-tour=\"ja-content\"]',h:\"Alerts for exactly what you want\",b:\"Set alerts by role, seniority, location and studio — like “Senior Gameplay Programmer, remote or Montreal”.\"},\n    {t:'[data-tour=\"ja-add\"]',h:\"Add an alert\",b:\"Create an alert with any mix of criteria. Tick “Must match all criteria” when you only want postings that hit every one.\"},\n    {h:\"Straight to your inbox\",b:\"New postings that match land in your Main Quest inbox as soon as they're found — so you can apply while the role is fresh.\"},\n  ]},\n  \"match-breakdown\":{need:1,name:\"Match score breakdown\",steps:[\n    {t:'[data-tour=\"mb-factors\"]',h:\"What drives your score\",b:\"Your match score split into its factors — skills, experience level, role fit and more — and how much each one counts.\"},\n    {t:'[data-tour=\"mb-skills\"]',h:\"Matching vs. missing\",b:\"Which of the job's skills your profile already shows, and which ones it's missing.\"},\n    {t:'[data-tour=\"mb-improve\"]',h:\"How to improve\",b:\"Concrete suggestions for this role: what to add to your profile or resume to raise your score.\"},\n    {h:\"Use it before you apply\",b:\"Open the breakdown on any job to see where you stand and what to highlight in your application.\"},\n  ]},\n  \"resume-tailor\":{need:2,name:\"AI resume tailoring\",steps:[\n    {t:'[data-tour=\"tr-open\"]',h:\"Tailor your resume to this job\",b:\"From any job's match breakdown, start a version of your resume tuned to that posting.\"},\n    {t:'[data-tour=\"tr-keywords\"]',h:\"Pick the keywords\",b:\"Choose which missing keywords to work in. The AI only uses ones your real experience supports — it never invents skills, titles or dates.\"},\n    {t:'[data-tour=\"tr-run\"]',h:\"Get your tailored copy\",b:\"It rewrites inside your own .docx, keeping your formatting. Review the highlighted changes, edit anything, then download. You're only charged when it works.\"},\n    {h:\"One resume per role, in seconds\",b:\"Send a version that speaks to each studio's requirements instead of one generic resume.\"},\n  ]},\n  \"interview-prep\":{need:2,name:\"AI interview prep\",steps:[\n    {t:'[data-tour=\"ip-gen\"]',h:\"A prep guide for this exact role\",b:\"Generate a guide built from the posting and the studio's own site — tuned to this company and this job.\"},\n    {h:\"What's inside\",b:\"Likely interview questions with suggested angles, notes on the company, topics to brush up on, and smart questions to ask them. It's saved here permanently and you can download it.\"},\n  ]},\n};\nconst TIER_NAMES=[\"Basic\",\"Plus\",\"Premium\"];\n// App-level tier, shared with the tour pieces (set once the user's plan has loaded).\nconst _mqTier={ready:false,rank:-1,uid:null,subs:new Set()};\nfunction _mqSetTier(t){ Object.assign(_mqTier,t); _mqTier.subs.forEach(f=>{try{f({..._mqTier});}catch(e){}}); }\nfunction useMqTier(){ const [t,setT]=useState({..._mqTier}); useEffect(()=>{ const f=(x)=>setT(x); _mqTier.subs.add(f); setT({..._mqTier}); return ()=>{_mqTier.subs.delete(f);}; },[]); return t; }\n// \"Already seen\" — kept in this browser AND on the account (best-effort), so it doesn't\n// replay on another device.\nconst _tourSeenLocal=()=>{ try{ return JSON.parse(localStorage.getItem(\"mq_tours_seen\")||\"{}\")||{}; }catch(e){ return {}; } };\nlet _tourSeenServer=null;\nasync function tourSeen(id){\n  if(_tourSeenLocal()[id])return true;\n  if(!_tourSeenServer&&_mqTier.uid){ try{ const {data}=await supabase.from(\"profiles\").select(\"data\").eq(\"id\",_mqTier.uid).single(); _tourSeenServer=(data&&data.data&&data.data.toursSeen)||{}; }catch(e){ _tourSeenServer={}; } }\n  return !!(_tourSeenServer&&_tourSeenServer[id]);\n}\nasync function markTourSeen(id){\n  try{ const m=_tourSeenLocal(); m[id]=Date.now(); localStorage.setItem(\"mq_tours_seen\",JSON.stringify(m)); }catch(e){}\n  _tourSeenServer={...(_tourSeenServer||{}),[id]:Date.now()};\n  const uid=_mqTier.uid; if(!uid)return;\n  try{ const {data}=await supabase.from(\"profiles\").select(\"data\").eq(\"id\",uid).single(); const d=(data&&data.data)||{}; await supabase.from(\"profiles\").update({data:{...d,toursSeen:{...(d.toursSeen||{}),[id]:Date.now()}}}).eq(\"id\",uid); }catch(e){}\n}\nconst startTour=(id,locked)=>{ try{ window.dispatchEvent(new CustomEvent(\"mq-tour\",{detail:{id,locked:!!locked}})); }catch(e){} };\n\n// Plays the tour once, automatically, for a feature the user has; shows a small \"?\" to replay.\nfunction TourAnchor({id}){\n  const tier=useMqTier(); const tour=TOURS[id];\n  const owned=!!tour&&tier.ready&&tier.rank>=tour.need;\n  useEffect(()=>{ if(!owned)return; let alive=true; const tm=setTimeout(async()=>{ if(alive&&!(await tourSeen(id))&&alive) startTour(id,false); },700); return ()=>{alive=false;clearTimeout(tm);}; },[owned,id]);\n  if(!owned)return null;\n  return <button onClick={(e)=>{e.stopPropagation();startTour(id,false);}} title={`How ${tour.name.toLowerCase()} works`} style={{display:\"inline-flex\",alignItems:\"center\",justifyContent:\"center\",width:18,height:18,borderRadius:\"50%\",border:\"1px solid rgba(201,168,76,.45)\",background:\"rgba(201,168,76,.08)\",color:\"#f0d080\",fontSize:10.5,fontWeight:800,cursor:\"pointer\",verticalAlign:\"middle\",marginLeft:6,padding:0,lineHeight:1,flexShrink:0}}>?</button>;\n}\n// \"See how it works\" for a feature above the user's tier (never starts on its own).\nfunction TourButton({id,block}){\n  const tier=useMqTier(); const tour=TOURS[id];\n  if(!tour||!tier.ready||tier.rank>=tour.need)return null;\n  return <button onClick={(e)=>{e.stopPropagation();e.preventDefault();startTour(id,true);}} style={{display:block?\"flex\":\"inline-flex\",alignItems:\"center\",justifyContent:\"center\",gap:6,margin:block?\"0 0 12px\":\"6px auto 0\",width:block?\"100%\":\"auto\",background:\"rgba(201,168,76,.06)\",border:\"1px solid rgba(201,168,76,.35)\",color:\"#f0d080\",borderRadius:20,padding:\"6px 14px\",fontSize:11,fontFamily:\"'Cinzel',serif\",fontWeight:700,cursor:\"pointer\",pointerEvents:\"auto\"}}>▶ See how it works</button>;\n}\n\nfunction FeatureTourHost(){\n  const mobile=useIsMobile();\n  const [run,setRun]=useState(null); // {id, locked, i}\n  const [box,setBox]=useState(null);\n  useEffect(()=>{ const on=(e)=>{ const d=e.detail||{}; if(TOURS[d.id])setRun({id:d.id,locked:!!d.locked,i:0}); }; window.addEventListener(\"mq-tour\",on); return ()=>window.removeEventListener(\"mq-tour\",on); },[]);\n  const tour=run&&TOURS[run.id];\n  const steps=tour?[...tour.steps,...(run.locked?[{upgrade:true,h:`Unlock ${tour.name}`,b:`${tour.name} ${tour.name.endsWith(\"s\")?\"are\":\"is\"} part of ${TIER_NAMES[tour.need]}${tour.need===1?\" (and Premium)\":\"\"}. Upgrade any time — or keep exploring for now.`}]:[])]:[];\n  const step=run&&steps[run.i];\n  // While a tour runs, lift the \"locked\" dimming so the real UI can be shown.\n  useEffect(()=>{ if(!run)return; document.body.setAttribute(\"data-mq-tour\",\"1\"); return ()=>document.body.removeAttribute(\"data-mq-tour\"); },[!!run]);\n  // Follow the target element (it may scroll or animate into place).\n  useEffect(()=>{\n    if(!step){setBox(null);return;}\n    let first=true;\n    const find=()=>{ const el=step.t?document.querySelector(step.t):null; if(!el){setBox(null);return;} const r=el.getBoundingClientRect(); if(r.width<2||r.height<2){setBox(null);return;}\n      if(first){ first=false; if(r.top<70||r.bottom>window.innerHeight-40){ try{el.scrollIntoView({block:\"center\",behavior:\"smooth\"});}catch(e){} } }\n      setBox({x:r.left,y:r.top,w:r.width,h:r.height}); };\n    find(); const id=setInterval(find,250); window.addEventListener(\"resize\",find); window.addEventListener(\"scroll\",find,true);\n    return ()=>{clearInterval(id);window.removeEventListener(\"resize\",find);window.removeEventListener(\"scroll\",find,true);};\n  },[run&&run.id,run&&run.i]);\n  const finish=()=>{ if(run&&!run.locked)markTourSeen(run.id); setRun(null); };\n  useEffect(()=>{ if(!run)return; const k=(e)=>{ if(e.key===\"Escape\")finish(); else if(e.key===\"ArrowRight\"&&run.i<steps.length-1)setRun(r=>({...r,i:r.i+1})); else if(e.key===\"ArrowLeft\"&&run.i>0)setRun(r=>({...r,i:r.i-1})); }; window.addEventListener(\"keydown\",k); return ()=>window.removeEventListener(\"keydown\",k); });\n  if(!run||!step)return null;\n  const last=run.i===steps.length-1, pad=8;\n  const W=mobile?Math.min(window.innerWidth-24,340):320;\n  let bx,by;\n  if(box){ const below=box.y+box.h+pad+14, roomBelow=window.innerHeight-below;\n    by=roomBelow>190?below:Math.max(12,box.y-pad-14-190);\n    bx=Math.min(Math.max(12,box.x+box.w/2-W/2),window.innerWidth-W-12); }\n  const btn=(primary)=>({background:primary?\"linear-gradient(135deg,#c9a84c,#e8613a)\":\"rgba(201,168,76,.08)\",border:primary?\"none\":\"1px solid rgba(201,168,76,.3)\",color:primary?\"#0a0608\":\"rgba(244,237,216,.75)\",borderRadius:9,padding:\"8px 14px\",fontSize:12,fontWeight:800,fontFamily:\"'Cinzel',serif\",cursor:\"pointer\"});\n  return <div style={{position:\"fixed\",inset:0,zIndex:100000}} onClick={e=>e.stopPropagation()}>\n    <style>{`body[data-mq-tour] .mq-locked-preview{opacity:1!important;filter:none!important}body[data-mq-tour] .mq-lock-card{visibility:hidden}`}</style>\n    {box?<div style={{position:\"fixed\",left:box.x-pad,top:box.y-pad,width:box.w+pad*2,height:box.h+pad*2,borderRadius:12,boxShadow:\"0 0 0 9999px rgba(4,3,6,.76), 0 0 0 2px #c9a84c, 0 0 30px rgba(201,168,76,.45)\",transition:\"all .28s cubic-bezier(.2,.8,.2,1)\",pointerEvents:\"none\"}}/>\n      :<div style={{position:\"fixed\",inset:0,background:\"rgba(4,3,6,.8)\",backdropFilter:\"blur(2px)\"}}/>}\n    <div key={run.i} style={{position:\"fixed\",...(box?{left:bx,top:by}:{left:\"50%\",top:\"50%\",transform:\"translate(-50%,-50%)\"}),width:W,boxSizing:\"border-box\",background:\"linear-gradient(160deg,#1c130c,#0c0709)\",border:\"1px solid rgba(201,168,76,.45)\",borderRadius:14,padding:\"16px 17px 14px\",boxShadow:\"0 24px 70px rgba(0,0,0,.7)\",animation:\"mqopen .22s ease-out\"}}>\n      <div style={{display:\"flex\",justifyContent:\"space-between\",alignItems:\"center\",marginBottom:6}}>\n        <span style={{fontSize:9.5,color:\"rgba(201,168,76,.75)\",textTransform:\"uppercase\",letterSpacing:1,fontFamily:\"'Cinzel',serif\"}}>{tour.name} · {run.i+1}/{steps.length}</span>\n        {!last&&<button onClick={finish} style={{background:\"none\",border:\"none\",color:\"rgba(244,237,216,.45)\",fontSize:11,cursor:\"pointer\",padding:0}}>Skip tour</button>}\n      </div>\n      <div style={{fontFamily:\"'Cinzel',serif\",fontSize:15,fontWeight:800,color:\"#f0d080\",marginBottom:6}}>{step.h}</div>\n      <div style={{fontSize:12.5,color:\"rgba(244,237,216,.75)\",lineHeight:1.55}}>{step.b}</div>\n      <div style={{display:\"flex\",gap:5,margin:\"12px 0 10px\"}}>{steps.map((_,k)=><span key={k} style={{height:4,flex:1,borderRadius:2,background:k<=run.i?\"#c9a84c\":\"rgba(244,237,216,.12)\"}}/>)}</div>\n      <div style={{display:\"flex\",justifyContent:\"space-between\",gap:8}}>\n        {run.i>0?<button onClick={()=>setRun(r=>({...r,i:r.i-1}))} style={btn(false)}>Back</button>:<span/>}\n        {step.upgrade?<div style={{display:\"flex\",gap:8}}><button onClick={finish} style={btn(false)}>Maybe later</button><button onClick={()=>{finish();try{openUpgrade();}catch(e){}}} style={btn(true)}>Upgrade to {TIER_NAMES[tour.need]}</button></div>\n          :<button onClick={()=>last?finish():setRun(r=>({...r,i:r.i+1}))} style={btn(true)}>{last?\"Got it\":\"Next\"}</button>}\n      </div>\n    </div>\n  </div>;\n}\n\n"
 ],
 [
  "Tier → walkthroughs",
  "_mqSetTier({ready",
  "const appIsPlus = appAdmin || appPremium || planRank(appPlan) >= 1; // Plus tier or above",
  "after",
  "\n  // Share the loaded tier with the feature walkthroughs (they auto-play only for features you have).\n  useEffect(()=>{ const uid=user&&user.id; _mqSetTier({uid:uid||null,ready:!uid||appPlanFor===uid,rank:!uid?-1:(appAdmin||appPremium)?2:planRank(appPlan)}); },[user&&user.id,appPlanFor,appAdmin,appPremium,appPlan]);"
 ],
 [
  "Walkthrough host",
  "<FeatureTourHost/>",
  "{breakdownJob&&!mobile&&(tab===\"jobs\"||tab===\"saved\")&&<ScoreBreakdownPanel",
  "before",
  "<FeatureTourHost/>\n    "
 ],
 [
  "Template: provider target",
  "data-tour=\"tpl-provider\"",
  "{/* Preferred email provider (moved here from Links) */}\n    <div style={{marginBottom:16}}>",
  "replace",
  "{/* Preferred email provider (moved here from Links) */}\n    <div data-tour=\"tpl-provider\" style={{marginBottom:16}}>"
 ],
 [
  "Template: editor target",
  "data-tour=\"tpl-editor\"",
  "<div style={{marginBottom:14}}>\n      <div style={{display:\"flex\",justifyContent:\"space-between\",alignItems:\"center\",gap:8,flexWrap:\"wrap\",marginBottom:6}}><label style={{...lbl,marginBottom:0}}>Email Template</label>",
  "replace",
  "<div data-tour=\"tpl-editor\" style={{marginBottom:14}}>\n      <div style={{display:\"flex\",justifyContent:\"space-between\",alignItems:\"center\",gap:8,flexWrap:\"wrap\",marginBottom:6}}><label style={{...lbl,marginBottom:0}}>Email Template<TourAnchor id=\"email-template\"/></label>"
 ],
 [
  "Template: AI target",
  "data-tour=\"tpl-ai\"",
  "<button onClick={generateTemplate}",
  "replace",
  "<button data-tour=\"tpl-ai\" onClick={generateTemplate}"
 ],
 [
  "Template: mapping target",
  "data-tour=\"tpl-map\"",
  "{placeholderCount>0&&<div style={{marginBottom:14}}>",
  "replace",
  "{placeholderCount>0&&<div data-tour=\"tpl-map\" style={{marginBottom:14}}>"
 ],
 [
  "Template: preview target",
  "data-tour=\"tpl-preview\"",
  "{text&&<div>\n      <label style={lbl}>Preview</label>",
  "replace",
  "{text&&<div data-tour=\"tpl-preview\">\n      <label style={lbl}>Preview</label>"
 ],
 [
  "Template: locked preview",
  "className=\"mq-locked-preview\"><EmailTemplateTab",
  "<div style={{opacity:.28,pointerEvents:\"none\",filter:\"grayscale(.3)\"}}><EmailTemplateTab profile={p} upd={upd}/></div>",
  "replace",
  "<div className=\"mq-locked-preview\" style={{opacity:.28,pointerEvents:\"none\",filter:\"grayscale(.3)\"}}><EmailTemplateTab profile={p} upd={upd}/></div>"
 ],
 [
  "Template: lock card",
  "className=\"mq-lock-card\" style={{position:\"absolute\",inset:0,display:\"flex\",alignItems:\"flex-start\"",
  "<div style={{position:\"absolute\",inset:0,display:\"flex\",alignItems:\"flex-start\",justifyContent:\"center\",paddingTop:70}}>",
  "replace",
  "<div className=\"mq-lock-card\" style={{position:\"absolute\",inset:0,display:\"flex\",alignItems:\"flex-start\",justifyContent:\"center\",paddingTop:70}}>"
 ],
 [
  "Template: See how it works",
  "<TourButton id=\"email-template\"/>",
  "<UpgradeLink label=\"Upgrade now\" mt={4}/>",
  "after",
  "\n              <TourButton id=\"email-template\"/>"
 ],
 [
  "Alerts: content target",
  "data-tour=\"ja-content\"",
  "<div style={{opacity:isPremium?1:.3,pointerEvents:isPremium?\"auto\":\"none\",filter:isPremium?\"none\":\"grayscale(.3)\"}}>{content}</div>",
  "replace",
  "<div data-tour=\"ja-content\" className={isPremium?undefined:\"mq-locked-preview\"} style={{opacity:isPremium?1:.3,pointerEvents:isPremium?\"auto\":\"none\",filter:isPremium?\"none\":\"grayscale(.3)\"}}>{content}</div>"
 ],
 [
  "Alerts: lock card",
  "className=\"mq-lock-card\" style={{position:\"absolute\",inset:0,display:\"flex\",alignItems:\"center\",justifyContent:\"center\",padding:6}}",
  "{!isPremium&&<div style={{position:\"absolute\",inset:0,display:\"flex\",alignItems:\"center\",justifyContent:\"center\",padding:6}}>",
  "replace",
  "{!isPremium&&<div className=\"mq-lock-card\" style={{position:\"absolute\",inset:0,display:\"flex\",alignItems:\"center\",justifyContent:\"center\",padding:6}}>"
 ],
 [
  "Alerts: See how it works",
  "<TourButton id=\"job-alerts\"/>",
  "Upgrade for targeted job alerts by role, company &amp; location.</div><UpgradeLink label=\"Upgrade now\" size={10.5} mt={2}/>",
  "after",
  "<TourButton id=\"job-alerts\"/>"
 ],
 [
  "Alerts: replay / auto",
  "<TourAnchor id=\"job-alerts\"/>",
  ">Specific Job Alerts</span>",
  "after",
  "<TourAnchor id=\"job-alerts\"/>"
 ],
 [
  "Alerts: add target",
  ":<button data-tour=\"ja-add\" onClick={start}",
  ":<button onClick={start} style={{display:\"flex\"",
  "replace",
  ":<button data-tour=\"ja-add\" onClick={start} style={{display:\"flex\""
 ],
 [
  "Breakdown: factors target",
  "<TourAnchor id=\"match-breakdown\"/>",
  ">Factors</div>\n        <div style={{display:\"flex\",flexDirection:\"column\",gap:10,marginBottom:16}}>",
  "replace",
  ">Factors<TourAnchor id=\"match-breakdown\"/></div>\n        <div data-tour=\"mb-factors\" style={{display:\"flex\",flexDirection:\"column\",gap:10,marginBottom:16}}>"
 ],
 [
  "Breakdown: skills target",
  "data-tour=\"mb-skills\"",
  "{(match.matchedSkills.length>0||match.missingSkills.length>0)&&<div style={{display:\"flex\",gap:10,marginBottom:16}}>",
  "replace",
  "{(match.matchedSkills.length>0||match.missingSkills.length>0)&&<div data-tour=\"mb-skills\" style={{display:\"flex\",gap:10,marginBottom:16}}>"
 ],
 [
  "Breakdown: improve target",
  "data-tour=\"mb-improve\"",
  "{match.notes.length>0&&<div style={{marginBottom:14}}>",
  "replace",
  "{match.notes.length>0&&<div data-tour=\"mb-improve\" style={{marginBottom:14}}>"
 ],
 [
  "Breakdown: See how it works (panel)",
  "<TourButton id=\"match-breakdown\"/></div>",
  "how to improve for this role.</div><div style={{marginTop:9}}><UpgradeLink label=\"Upgrade now\"/></div>",
  "replace",
  "how to improve for this role.</div><div style={{marginTop:9}}><UpgradeLink label=\"Upgrade now\"/></div><TourButton id=\"match-breakdown\"/>"
 ],
 [
  "Breakdown: See how it works (card)",
  "<UpgradeLink label=\"Upgrade now\" size={11}/></div><TourButton id=\"match-breakdown\"/>",
  "Upgrade to see your full match breakdown and what to improve.</div><div style={{marginTop:8}}><UpgradeLink label=\"Upgrade now\" size={11}/></div>",
  "after",
  "<TourButton id=\"match-breakdown\"/>"
 ],
 [
  "Tailor: Premium teaser for Plus",
  "<TourButton id=\"resume-tailor\"/>",
  "{isPremium&&<TailorResume job={job} profile={profile} missingSkills={match.missingSkills} wide={true}/>}",
  "replace",
  "{isPremium?<TailorResume job={job} profile={profile} missingSkills={match.missingSkills} wide={true}/>:<div style={{marginTop:14,paddingTop:12,borderTop:\"1px solid rgba(201,168,76,.15)\",textAlign:\"center\"}}><div style={{fontSize:11,color:\"rgba(244,237,216,.55)\",lineHeight:1.5}}><b style={{color:\"#f0d080\"}}>✦ AI resume tailoring</b> (Premium) rewrites your resume around this role's missing keywords.</div><TourButton id=\"resume-tailor\"/></div>}"
 ],
 [
  "Tailor: open target + auto",
  "data-tour=\"tr-open\"",
  "{!open&&!md&&<button onClick={()=>setOpen(true)} style={primaryBtn}>✦ Tailor my resume for this role</button>}",
  "replace",
  "{!open&&!md&&<div style={{display:\"flex\",alignItems:\"center\",gap:6}}><button data-tour=\"tr-open\" onClick={()=>setOpen(true)} style={primaryBtn}>✦ Tailor my resume for this role</button><TourAnchor id=\"resume-tailor\"/></div>}"
 ],
 [
  "Tailor: keywords target",
  "data-tour=\"tr-keywords\"",
  "{kws.length?<div style={{display:\"flex\",flexWrap:\"wrap\",gap:5,marginBottom:12}}>",
  "replace",
  "{kws.length?<div data-tour=\"tr-keywords\" style={{display:\"flex\",flexWrap:\"wrap\",gap:5,marginBottom:12}}>"
 ],
 [
  "Tailor: run target",
  "data-tour=\"tr-run\"",
  "<button onClick={run} disabled={busy||sel.size===0||remaining===0}",
  "replace",
  "<button data-tour=\"tr-run\" onClick={run} disabled={busy||sel.size===0||remaining===0}"
 ],
 [
  "Interview prep: generate target",
  "data-tour=\"ip-gen\"",
  "<button onClick={gen} style={{width:\"100%\",background:\"linear-gradient(135deg,#c9a84c,#e8613a)\"",
  "replace",
  "<button data-tour=\"ip-gen\" onClick={gen} style={{width:\"100%\",background:\"linear-gradient(135deg,#c9a84c,#e8613a)\""
 ],
 [
  "Interview prep: auto + See how it works",
  "<TourButton id=\"interview-prep\" block/>",
  "<p style={{fontSize:13,color:\"rgba(244,237,216,.65)\",lineHeight:1.6,marginBottom:14}}>Generate a tailored interview prep guide",
  "before",
  "<div style={{display:\"flex\",justifyContent:\"flex-end\",marginBottom:4}}><TourAnchor id=\"interview-prep\"/></div><TourButton id=\"interview-prep\" block/>\n      "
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
