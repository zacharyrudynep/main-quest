// apply-item-wave.mjs — one continuous wave, from the top tabs down through the board,
// that only shows inside the buttons, cards, bars and rows.
// Run from the repo folder:
//   node "%USERPROFILE%\Downloads\apply-item-wave.mjs"          → preview
//   node "%USERPROFILE%\Downloads\apply-item-wave.mjs" --apply  → write pages/index.js
// Safe to run twice (SKIP). FAIL = something wasn't found exactly once; nothing is written.
import fs from "fs";
import path from "path";
const file = path.join(process.cwd(), "pages", "index.js");
if (!fs.existsSync(file)) { console.log("FAIL  run this from your main-quest folder (pages\\index.js not found)"); process.exit(1); }
const apply = process.argv.includes("--apply");
const raw = fs.readFileSync(file, "utf8"), eol = raw.includes("\r\n") ? "\r\n" : "\n";
let s = raw.replace(/\r\n/g, "\n");
const fail = (m) => { console.log("FAIL  " + m + " — nothing written"); process.exit(1); };
if (s.includes("mq-band")) { console.log("SKIP  already applied"); process.exit(0); }
if (!s.includes("_fadeBars")) fail("apply-full-skeleton.mjs (the previous round) has to be applied first");

const cut = (from, to, rep, name) => { const a = s.indexOf(from), b = s.indexOf(to, a); if (a < 0 || b < 0 || s.split(from).length !== 2) fail(name); s = s.slice(0, a) + rep + s.slice(b); };
// Only opacity and transform are animated, so the browser can run it off the main thread.
cut("@keyframes mqSweep{", ".mq-load [data-sk],", "@keyframes mqOut{to{opacity:0}}@keyframes mqBand{from{transform:translateY(-280px)}to{transform:translateY(100vh)}}", "the wave styles (1)");
cut(".mq-in [data-sk],", "@keyframes mqglow{",
  ".mq-in [data-sk],.mq-in [data-skbox]>*{animation:mqFade .6s ease var(--d,0ms) backwards}.mq-ghost{position:absolute;background:rgba(201,168,76,.13);animation:mqskel 1.3s ease-in-out var(--ph,0ms) infinite,mqOut .5s ease var(--d,0ms) forwards}.mq-ghost[data-k=lines]{background:repeating-linear-gradient(180deg,transparent 0 .2lh,rgba(201,168,76,.13) .2lh .8lh,transparent .8lh 1lh)}"
  + ".mq-fade{animation:mqFade .6s ease var(--d,0ms) backwards}.mq-reveal>*{animation:mqRise .65s cubic-bezier(.22,.8,.3,1) var(--d,0ms) backwards}"
  + ".mq-leave{position:absolute;top:0;left:0;right:0;pointer-events:none}.mq-leave>*>*{animation:mqGone .45s ease var(--d,0ms) forwards}"
  + ".mq-clip{position:absolute;overflow:hidden}.mq-band{position:absolute;left:0;right:0;height:280px;background:linear-gradient(180deg,transparent,rgba(201,168,76,.07) 30%,rgba(240,208,128,.26) 66%,rgba(232,97,58,.17) 82%,transparent);animation:mqBand 1.4s linear both}"
  + "@media (prefers-reduced-motion:reduce){.mq-reveal>*{animation:mqFade .3s ease backwards}.mq-clip{display:none}}", "the wave styles (2)");

cut("// When loading ends, leaves a copy of every skeleton bar", "function BoardSkeleton({mobile,pct}){", `// The moment loading ends. One band of light travels down the window, but it's only drawn inside the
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
`, "the fade code");

const edits = [
  ["start and end", `const end=_fadeBars(); const t=setTimeout(()=>setReveal(false),1500);`, `const end=_runWave(); const t=setTimeout(()=>setReveal(false),2100);`],
  ["comment", `  // True for about 1.5 s after`, `  // True for about 2 s after`],
  ["remove the board-only band", `        {reveal&&<div style={{position:"absolute",inset:0,overflow:"hidden",pointerEvents:"none",borderRadius:12,zIndex:2}}><div className="mq-sweep"/></div>}\n`, ``],
  ["top tabs", `        <nav style={{display:"flex",gap:3,`, `        <nav data-wave="" style={{display:"flex",gap:3,`],
  ["early development note", `  return <div style={{position:"relative",background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.22)",borderRadius:12,padding:"13px 40px 13px 15px",marginBottom:16}}>`, `  return <div data-wave="" style={{position:"relative",background:"rgba(201,168,76,.06)",border:"1px solid rgba(201,168,76,.22)",borderRadius:12,padding:"13px 40px 13px 15px",marginBottom:16}}>`],
  ["stat boxes", `<div key={lbl} style={{position:"relative",background:hi&&introDone?`, `<div key={lbl} data-wave="" style={{position:"relative",background:hi&&introDone?`],
  ["sort bar", `        {/* Sort bar */}\n        <div inert=`, `        {/* Sort bar */}\n        <div data-wave="" inert=`],
  ["filter panel", `{introDone&&filterOpen&&<div className={reveal?"mq-fade":undefined} style={`, `{introDone&&filterOpen&&<div data-wave="" className={reveal?"mq-fade":undefined} style={`],
];
for (const [name, find, rep] of edits) { const n = s.split(find).length - 1; if (n !== 1) fail(`${name}: found ${n} times (expected 1)`); s = s.replace(find, () => rep); }
console.log(`${apply ? "OK   " : "WOULD"} wave styles and code`); for (const [name] of edits) console.log(`${apply ? "OK   " : "WOULD"} ${name}`);
if (!apply) { console.log("PREVIEW  re-run with --apply"); process.exit(0); }
fs.writeFileSync(file, s.replace(/\n/g, eol)); console.log("Done — pages/index.js written");
