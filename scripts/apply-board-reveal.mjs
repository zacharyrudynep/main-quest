// apply-board-reveal.mjs — the board fades in as a top-to-bottom wave when loading finishes.
// Run from the repo folder:
//   node "%USERPROFILE%\Downloads\apply-board-reveal.mjs"          → preview
//   node "%USERPROFILE%\Downloads\apply-board-reveal.mjs" --apply  → write pages/index.js
// Safe to run twice (SKIP). FAIL = something wasn't found exactly once; nothing is written.
import fs from "fs";
import path from "path";
const file = path.join(process.cwd(), "pages", "index.js");
if (!fs.existsSync(file)) { console.log("FAIL  run this from your main-quest folder (pages\\index.js not found)"); process.exit(1); }
const apply = process.argv.includes("--apply");
const raw = fs.readFileSync(file, "utf8"), eol = raw.includes("\r\n") ? "\r\n" : "\n";
let s = raw.replace(/\r\n/g, "\n");
const fail = (m) => { console.log("FAIL  " + m + " — nothing written"); process.exit(1); };
if (s.includes("mq-reveal")) { console.log("SKIP  already applied"); process.exit(0); }
if (!s.includes("const planReady=") || !s.includes("useLayoutEffect")) fail("apply-no-flash.mjs (the previous round) has to be applied first");

// Only opacity and transform are animated, so the browser can run it off the main thread.
const delays = (sel, step, n) => Array.from({ length: n }, (_, i) => `${sel}:nth-child(${i + 1}){animation-delay:${i * step}ms}`).join("") + `${sel}:nth-child(n+${n + 1}){animation-delay:${n * step}ms}`;
const css = "@keyframes mqRise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}@keyframes mqFade{from{opacity:0}to{opacity:1}}@keyframes mqGone{from{opacity:1}to{opacity:0}}"
  + "@keyframes mqSweep{0%{opacity:0;transform:translateY(-160px)}18%{opacity:1}75%{opacity:.7}100%{opacity:0;transform:translateY(620px)}}"
  + ".mq-fade{animation:mqFade .6s ease both}.mq-reveal>*{animation:mqRise .65s cubic-bezier(.22,.8,.3,1) backwards}" + delays(".mq-reveal>*", 75, 9)
  + ".mq-leave{position:absolute;top:0;left:0;right:0;pointer-events:none}.mq-leave>*>*{animation:mqGone .4s ease forwards}" + delays(".mq-leave>*>*", 150, 4)
  + ".mq-sweep{position:absolute;top:0;left:0;right:0;height:160px;pointer-events:none;z-index:2;background:linear-gradient(180deg,transparent,rgba(240,208,128,.10) 55%,rgba(232,97,58,.07) 75%,transparent);animation:mqSweep 1.15s cubic-bezier(.4,.1,.5,1) both}"
  + "@media (prefers-reduced-motion:reduce){.mq-reveal>*{animation:mqFade .3s ease backwards;animation-delay:0ms!important}.mq-sweep{display:none}}";

const edits = [
  ["styles", "<style>{`@keyframes mqglow{", "<style>{`" + css + "@keyframes mqglow{"],
  ["reveal state", "  // Cosmetic randomized loader numbers — the real load still ends the instant it's ready.",
   `  // True for about 1.5 s after the first load finishes: the skeleton fades out while the rows wave in.
  // Coming back to a board that's already loaded skips it.
  const [reveal,setReveal]=useState(false);
  const wasLoadingRef=useRef(!introDone);
  useLayoutEffect(()=>{
    if(!introDone||!wasLoadingRef.current) return;
    wasLoadingRef.current=false; setReveal(true);
  },[introDone]);
  useEffect(()=>{ if(!reveal) return; const t=setTimeout(()=>setReveal(false),1500); return ()=>clearTimeout(t); },[reveal]);
  // Cosmetic randomized loader numbers — the real load still ends the instant it's ready.`],
  ["skeleton and rows overlap",
   `        {!introDone&&<BoardSkeleton mobile={mobile} pct={Math.max(4,Math.max(displayPct,loadProgress))}/>}\n        <div style={{display:introDone?"flex":"none",flexDirection:"column",gap:8}}>`,
   `        <div style={{position:"relative"}}>\n        {(!introDone||reveal)&&<div className={introDone?"mq-leave":undefined} aria-hidden={introDone||undefined}><BoardSkeleton mobile={mobile} pct={introDone?100:Math.max(4,Math.max(displayPct,loadProgress))}/></div>}\n        {reveal&&<div style={{position:"absolute",inset:0,overflow:"hidden",pointerEvents:"none",borderRadius:12,zIndex:2}}><div className="mq-sweep"/></div>}\n        <div className={reveal?"mq-reveal":undefined} style={{display:introDone?"flex":"none",flexDirection:"column",gap:8}}>`],
  ["stats: NEW badge waits", `{hi&&n>0&&<span title={\`\${n} new in the last 48 hours\`}>`, `{introDone&&hi&&n>0&&<span className={reveal?"mq-fade":undefined} title={\`\${n} new in the last 48 hours\`}>`],
  ["stats: numbers pulse, then fade in", `<span style={{fontFamily:"'Cinzel',serif",fontSize:mobile?16:20,fontWeight:700,background:G,WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent"}}>{n}</span>`,
   `<span key={introDone?"n":"wait"} className={introDone?(reveal?"mq-fade":undefined):undefined} style={{position:"relative",fontFamily:"'Cinzel',serif",fontSize:mobile?16:20,fontWeight:700,background:G,WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent"}}>{introDone?n:<span aria-hidden="true" style={{display:"inline-block",width:mobile?30:46,height:mobile?11:13,borderRadius:7,background:"rgba(201,168,76,.2)",animation:"mqskel 1.3s ease-in-out infinite"}}/>}</span>`],
  ["tab count waits", `{totalJobs>0&&<span style={{background:"#c9a84c",color:"#0a0608",borderRadius:20,fontSize:9,padding:"1px 5px",fontWeight:800}}>{totalJobs}</span>}`, `{introDone&&totalJobs>0&&<span className={reveal?"mq-fade":undefined} style={{background:"#c9a84c",color:"#0a0608",borderRadius:20,fontSize:9,padding:"1px 5px",fontWeight:800}}>{totalJobs}</span>}`],
  ["filter panel fades in", `          {introDone&&filterOpen&&<div style={(filterInline||`, `          {introDone&&filterOpen&&<div className={reveal?"mq-fade":undefined} style={(filterInline||`],
  ["footer fades in", `    <footer style={{borderTop:"1px solid rgba(201,168,76,.12)"`, `    <footer className={reveal?"mq-fade":undefined} style={{borderTop:"1px solid rgba(201,168,76,.12)"`],
  ["AI uses fades in", `visibility:introDone?"visible":"hidden"}}>`, `visibility:introDone?"visible":"hidden",opacity:introDone?1:0,transition:"opacity .6s ease"}}>`],
];
for (const [name, find, rep] of edits) { const n = s.split(find).length - 1; if (n !== 1) fail(`${name}: found ${n} times (expected 1)`); s = s.replace(find, () => rep); }
// close the wrapper around the rows: same indentation as the block it wraps
const open = s.indexOf(`<div className={reveal?"mq-reveal":undefined}`), lines = s.slice(open).split("\n"); let k;
for (k = 1; k < lines.length; k++) if (/^ {8}<\/div>\s*$/.test(lines[k])) break;
if (k >= lines.length) fail("end of the job list not found");
lines.splice(k + 1, 0, "        </div>"); s = s.slice(0, open) + lines.join("\n");
for (const [name] of edits) console.log(`${apply ? "OK   " : "WOULD"} ${name}`);
if (!apply) { console.log("PREVIEW  re-run with --apply"); process.exit(0); }
fs.writeFileSync(file, s.replace(/\n/g, eol)); console.log("Done — pages/index.js written");
