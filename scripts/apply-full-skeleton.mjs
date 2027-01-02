// apply-full-skeleton.mjs — while the board loads, the whole page (except the logo) is a skeleton.
// Then everything fades in together, with the wave back inside the job board.
// Run from the repo folder:
//   node "%USERPROFILE%\Downloads\apply-full-skeleton.mjs"          → preview
//   node "%USERPROFILE%\Downloads\apply-full-skeleton.mjs" --apply  → write pages/index.js
// Safe to run twice (SKIP). FAIL = something wasn't found exactly once; nothing is written.
import fs from "fs";
import path from "path";
const file = path.join(process.cwd(), "pages", "index.js");
if (!fs.existsSync(file)) { console.log("FAIL  run this from your main-quest folder (pages\\index.js not found)"); process.exit(1); }
const apply = process.argv.includes("--apply");
const raw = fs.readFileSync(file, "utf8"), eol = raw.includes("\r\n") ? "\r\n" : "\n";
let s = raw.replace(/\r\n/g, "\n");
const fail = (m) => { console.log("FAIL  " + m + " — nothing written"); process.exit(1); };
if (s.includes("mq-load")) { console.log("SKIP  already applied"); process.exit(0); }
if (!s.includes("_startWave")) fail("apply-screen-wave.mjs (the previous round) has to be applied first");

const BAR = "rgba(201,168,76,.13)", LINES = `repeating-linear-gradient(180deg,transparent 0 .2lh,${BAR} .2lh .8lh,transparent .8lh 1lh)`;
const delays = (sel, step, n) => Array.from({ length: n }, (_, i) => `${sel}:nth-child(${i + 1}){animation-delay:${i * step}ms}`).join("") + `${sel}:nth-child(n+${n + 1}){animation-delay:${n * step}ms}`;
const css = "@keyframes mqRise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}@keyframes mqFade{from{opacity:0}to{opacity:1}}@keyframes mqGone{from{opacity:1}to{opacity:0}}"
  + "@keyframes mqSweep{0%{opacity:0;transform:translateY(-160px)}18%{opacity:1}75%{opacity:.7}100%{opacity:0;transform:translateY(620px)}}"
  // loading: marked pieces keep their exact size but show as a pulsing bar
  + `.mq-load [data-sk],.mq-load [data-skbox]>*{color:transparent!important;-webkit-text-fill-color:transparent!important;background:${BAR}!important;border-color:transparent!important;box-shadow:none!important;text-shadow:none!important;text-decoration:none!important;pointer-events:none!important;user-select:none;animation:mqskel 1.3s ease-in-out infinite!important}`
  + `.mq-load [data-sk] *,.mq-load [data-skbox]>* *{visibility:hidden!important;animation:none!important}.mq-load [data-sk=t]{border-radius:6px}.mq-load [data-sk=num],.mq-ghost[data-k=num]{clip-path:inset(24% 0 round 7px)}.mq-load [data-sk=lines]{background:${LINES}!important}`
  // loaded: the real thing fades in while a copy of its bar fades out on top
  + `.mq-in [data-sk],.mq-in [data-skbox]>*{animation:mqFade .65s ease backwards}.mq-ghost{position:absolute;background:${BAR};animation:mqGone .55s ease forwards}.mq-ghost[data-k=lines]{background:${LINES}}`
  + ".mq-fade{animation:mqFade .6s ease backwards}.mq-reveal>*{animation:mqRise .65s cubic-bezier(.22,.8,.3,1) backwards}" + delays(".mq-reveal>*", 75, 9)
  + ".mq-leave{position:absolute;top:0;left:0;right:0;pointer-events:none}.mq-leave>*>*{animation:mqGone .4s ease forwards}" + delays(".mq-leave>*>*", 150, 4)
  + ".mq-sweep{position:absolute;top:0;left:0;right:0;height:160px;pointer-events:none;z-index:2;background:linear-gradient(180deg,transparent,rgba(240,208,128,.10) 55%,rgba(232,97,58,.07) 75%,transparent);animation:mqSweep 1.15s cubic-bezier(.4,.1,.5,1) both}"
  + "@media (prefers-reduced-motion:reduce){.mq-reveal>*{animation:mqFade .3s ease backwards;animation-delay:0ms!important}.mq-sweep{display:none}}";
const cut = (from, to, rep, name) => { const a = s.indexOf(from), b = s.indexOf(to, a); if (a < 0 || b < 0 || s.split(from).length !== 2) fail(name); s = s.slice(0, a) + rep + s.slice(b); };
cut("@keyframes mqRise{", "@keyframes mqglow{", css, "the wave styles");
cut("// Gives everything on screen its moment", "function BoardSkeleton({mobile,pct}){", `// When loading ends, leaves a copy of every skeleton bar on top of the page and fades it out, while
// the real buttons and text fade in underneath. Returns a clean-up.
function _fadeBars(){
  const box=document.createElement("div"), vh=window.innerHeight; box.setAttribute("aria-hidden","true"); box.style.cssText="position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:120";
  document.querySelectorAll("[data-sk],[data-skbox]>*").forEach(el=>{
    if(el.closest("footer"))return; // it was below the fold until now
    const cs=getComputedStyle(el), kind=el.getAttribute("data-sk");
    for(const r of el.getClientRects()){ if(r.bottom<0||r.top>vh||!r.width)continue; const g=document.createElement("div"); g.className="mq-ghost"; if(kind==="lines"){ g.dataset.k="lines"; g.style.fontSize=cs.fontSize; g.style.lineHeight=cs.lineHeight; } else if(kind==="num")g.dataset.k="num"; g.style.left=r.left+"px"; g.style.top=r.top+"px"; g.style.width=r.width+"px"; g.style.height=r.height+"px"; g.style.borderRadius=kind==="t"?"6px":cs.borderRadius; box.appendChild(g); }
  });
  document.body.appendChild(box); return ()=>box.remove();
}
`, "the full-screen wave code");

const LOADING = `!introDone&&tab==="jobs"`;
const edits = [
  ["start and end", `const end=_startWave(); const t=setTimeout(()=>setReveal(false),2000);`, `const end=_fadeBars(); const t=setTimeout(()=>setReveal(false),1500);`],
  ["comment", `  // True for about 2 s after`, `  // True for about 1.5 s after`],
  ["remove the full-screen band", `    {reveal&&<div className="mq-sweep" aria-hidden="true"/>}\n`, ``],
  ["wave inside the job board", `        <div className={reveal?"mq-reveal":undefined} style={{display:introDone?"flex":"none"`, `        {reveal&&<div style={{position:"absolute",inset:0,overflow:"hidden",pointerEvents:"none",borderRadius:12,zIndex:2}}><div className="mq-sweep"/></div>}\n        <div className={reveal?"mq-reveal":undefined} style={{display:introDone?"flex":"none"`],
  ["page state", `    <div style={{minHeight:"100vh",background:"#080608",color:"#f4edd8",fontFamily:"'Space Grotesk',sans-serif",position:"relative",overflowX:"hidden",display:"flex",flexDirection:"column"}}>`, `    <div className={${LOADING}?"mq-load":reveal?"mq-in":undefined} style={{minHeight:"100vh",background:"#080608",color:"#f4edd8",fontFamily:"'Space Grotesk',sans-serif",position:"relative",overflowX:"hidden",display:"flex",flexDirection:"column"}}>`],
  ["header: synced time", `{!compactBar&&<><span style={{fontSize:10,color:"rgba(244,237,216,.3)",fontFamily:"'Cinzel',serif",whiteSpace:"nowrap"}}>Synced`, `{!compactBar&&<><span data-sk="t" style={{fontSize:10,color:"rgba(244,237,216,.3)",fontFamily:"'Cinzel',serif",whiteSpace:"nowrap"}}>Synced`],
  ["header: refresh", `<button onClick={()=>{setLastRefresh(new Date());fetchLiveJobs();}} title="Refresh"`, `<button data-sk="t" inert={${LOADING}} onClick={()=>{setLastRefresh(new Date());fetchLiveJobs();}} title="Refresh"`],
  ["header: fetching", `{liveStatus==="fetching"&&<span style={{`, `{(liveStatus==="fetching"||!introDone)&&<span data-sk="t" style={{`],
  ["header: live count", `{liveStatus==="done"&&<span style={{`, `{introDone&&liveStatus==="done"&&<span data-sk="t" style={{`],
  ["tabs", `            <button key={id} onClick={()=>{if((id==="applied"||id==="saved")&&guest)`, `            <button key={id} data-sk="" inert={${LOADING}} onClick={()=>{if((id==="applied"||id==="saved")&&guest)`],
  ["tabs: job count", `{introDone&&totalJobs>0&&<span className={reveal?"mq-fade":undefined} style={{background:"#c9a84c",color:"#0a0608",borderRadius:20,fontSize:9,padding:"1px 5px",fontWeight:800}}>{totalJobs}</span>}`, `{(!introDone||totalJobs>0)&&<span style={{background:"#c9a84c",color:"#0a0608",borderRadius:20,fontSize:9,padding:"1px 5px",fontWeight:800}}>{introDone?totalJobs:"0000"}</span>}`],
  ["AI uses", `{planReady&&introDone&&<div className="mq-fade" style={{display:"flex",alignItems:"center"}}>`, `{planReady&&introDone&&<div data-sk="" className="mq-fade" style={{display:"flex",alignItems:"center",borderRadius:20}}>`],
  ["bell", `{user&&<button onClick={()=>setShowInbox(true)} title="Inbox"`, `{user&&<button data-sk="" inert={${LOADING}} onClick={()=>setShowInbox(true)} title="Inbox"`],
  ["account", `      <button onClick={()=>setShowAcct(true)} style={{display:"flex",alignItems:"center",gap:6,`, `      <button data-sk="" inert={${LOADING}} onClick={()=>setShowAcct(true)} style={{display:"flex",alignItems:"center",gap:6,`],
  ["setup card start", `&&appPlanFor===user.id&&<OnboardingCard user={user}`, `&&appPlanFor===user.id&&<div data-skbox="" inert={${LOADING}}><OnboardingCard user={user}`],
  ["setup card end", `onDismiss={()=>patchProfile({onbDismissed:true})}/>}\n        <BetaDisclaimer/>`, `onDismiss={()=>patchProfile({onbDismissed:true})}/></div>}\n        <BetaDisclaimer/>`],
  ["early development note", `      <span style={{fontSize:15,lineHeight:1,marginTop:1,flexShrink:0}}>⚔️</span>\n      <div style={{fontSize:12,color:"rgba(244,237,216,.62)",lineHeight:1.6}}>`, `      <span data-sk="t" style={{fontSize:15,lineHeight:1,marginTop:1,flexShrink:0}}>⚔️</span>\n      <div data-sk="lines" style={{fontSize:12,color:"rgba(244,237,216,.62)",lineHeight:1.6}}>`],
  ["early development note: close", `<button onClick={()=>{try{localStorage.setItem("mq_beta_dismissed","1");}catch(e){} setShow(false);}} title="Dismiss"`, `<button data-sk="t" onClick={()=>{try{localStorage.setItem("mq_beta_dismissed","1");}catch(e){} setShow(false);}} title="Dismiss"`],
  ["stat boxes", `<div key={lbl} style={{position:"relative",background:hi?"rgba(232,97,58,.07)":"rgba(201,168,76,.05)",border:\`1px solid \${hi?"rgba(232,97,58,.3)":"rgba(201,168,76,.15)"}\`,`, `<div key={lbl} style={{position:"relative",background:hi&&introDone?"rgba(232,97,58,.07)":"rgba(201,168,76,.05)",border:\`1px solid \${hi&&introDone?"rgba(232,97,58,.3)":"rgba(201,168,76,.15)"}\`,transition:"background .6s ease,border-color .6s ease",`],
  ["stat numbers", `<span key={introDone?"n":"wait"} className={introDone?(reveal?"mq-fade":undefined):undefined} style={{position:"relative",fontFamily`, `<span data-sk="num" style={{fontFamily`],
  ["stat numbers: bar", `{introDone?n:<span aria-hidden="true" style={{display:"inline-block",width:mobile?30:46,height:mobile?11:13,borderRadius:7,background:"rgba(201,168,76,.2)",animation:"mqskel 1.3s ease-in-out infinite"}}/>}</span>`, `{introDone?n:"0000"}</span>`],
  ["stat labels", `<span style={{fontSize:mobile?7:9,color:"rgba(244,237,216,.4)",textTransform:"uppercase",letterSpacing:mobile?.4:.8,`, `<span data-sk="t" style={{fontSize:mobile?7:9,color:"rgba(244,237,216,.4)",textTransform:"uppercase",letterSpacing:mobile?.4:.8,`],
  ["hiring trends", `        <a href="/trends" style={{`, `        <a href="/trends" data-sk="t" inert={${LOADING}} style={{`],
  ["filters button", `<button disabled={!introDone} onClick={()=>setFilterOpen(o=>!o)}`, `<button data-sk="" disabled={!introDone} onClick={()=>setFilterOpen(o=>!o)}`],
  ["search row", `            <div style={{order:1,display:"flex",gap:8,alignItems:"stretch",flex:mobile?"none":1,`, `            <div inert={${LOADING}} style={{order:1,display:"flex",gap:8,alignItems:"stretch",flex:mobile?"none":1,`],
  ["search box", `  return <div style={{flex:1,minWidth:180,display:"flex",gap:6,alignItems:"stretch"}}>\n    <div style={{flex:1,position:"relative"}}>`, `  return <div style={{flex:1,minWidth:180,display:"flex",gap:6,alignItems:"stretch"}}>\n    <div data-sk="" style={{flex:1,position:"relative",borderRadius:8}}>`],
  ["search button", `    <button onClick={run} title="Search" style={{`, `    <button data-sk="" onClick={run} title="Search" style={{`],
  ["clear button", `{activeCount>0&&<button onClick={()=>setFiltersExt(CLEAR)} style={{`, `{activeCount>0&&<button data-sk="" onClick={()=>setFiltersExt(CLEAR)} style={{`],
  ["sort bar", `        <div data-sortbar="" style={{`, `        <div inert={${LOADING}} style={{`],
  ["sort label", `overflowX:mobile?"auto":"visible",maxWidth:"100%"}}><span style={{fontSize:9,color:"rgba(201,168,76,.6)",fontFamily:"'Cinzel',serif",textTransform:"uppercase",letterSpacing:.8,marginRight:2,flexShrink:0}}>Sort:</span>\n          {sortChip("default"`, `overflowX:mobile?"auto":"visible",maxWidth:"100%"}}><span data-sk="t" style={{fontSize:9,color:"rgba(201,168,76,.6)",fontFamily:"'Cinzel',serif",textTransform:"uppercase",letterSpacing:.8,marginRight:2,flexShrink:0}}>Sort:</span>\n          {sortChip("default"`],
  ["sort buttons", `  const sortChip=(val,lbl,dir)=><button onClick`, `  const sortChip=(val,lbl,dir)=><button data-sk="" onClick`],
  ["location tabs button", `<button onClick={()=>{setHideLocationTabs(v=>!v);setFlatLimit(200);}} title=`, `<button data-sk="" onClick={()=>{setHideLocationTabs(v=>!v);setFlatLimit(200);}} title=`],
  ["close tabs button", `<button onClick={()=>setExpanded({})} title="Collapse all`, `<button data-sk="" onClick={()=>setExpanded({})} title="Collapse all`],
  ["board area", `        <div data-board="" style={{`, `        <div style={{`],
];
for (const [name, find, rep] of edits) { const n = s.split(find).length - 1; if (n !== 1) fail(`${name}: found ${n} times (expected 1)`); s = s.replace(find, () => rep); }
// the landing page has the same footer, so only look after the start of the job board's one
const foot = [
  ["footer text", `      <div style={{fontSize:11,color:"rgba(244,237,216,.35)",lineHeight:1.5,maxWidth:560}}>\n        Main Quest aggregates`, `      <div data-sk="lines" style={{fontSize:11,color:"rgba(244,237,216,.35)",lineHeight:1.5,maxWidth:560}}>\n        Main Quest aggregates`],
  ["footer links", `      <div style={{display:"flex",gap:"8px 16px",alignItems:"center",flexWrap:"wrap"}}>\n        <Link href="/support"`, `      <div data-skbox="" style={{display:"flex",gap:"8px 16px",alignItems:"center",flexWrap:"wrap"}}>\n        <Link href="/support"`],
];
if (s.split("<footer className={reveal").length !== 2) fail("the job board footer");
{ const at = s.indexOf("<footer className={reveal"); let head = s.slice(0, at), tail = s.slice(at); for (const [name, find, rep] of foot) { const n = tail.split(find).length - 1; if (n !== 1) fail(`${name}: found ${n} times (expected 1)`); tail = tail.replace(find, () => rep); } s = head + tail; }
edits.push(...foot);
console.log(`${apply ? "OK   " : "WOULD"} styles and fade`); for (const [name] of edits) console.log(`${apply ? "OK   " : "WOULD"} ${name}`);
if (!apply) { console.log("PREVIEW  re-run with --apply"); process.exit(0); }
fs.writeFileSync(file, s.replace(/\n/g, eol)); console.log("Done — pages/index.js written");
