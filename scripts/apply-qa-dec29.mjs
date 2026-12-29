// scripts/apply-qa-dec29.mjs — QA fixes (Dec 29). Run AFTER the earlier apply-*.mjs scripts.
//
//   node scripts\apply-qa-dec29.mjs           → preview
//   node scripts\apply-qa-dec29.mjs --apply   → write the files
//
//  1. Tabs/buttons: clicks on the very edge of a tab now always register. (The press effect
//     shrank the button slightly while held, so a click on the edge ended outside it and the
//     browser dropped it.) Press feedback is now a quick dim instead of a shrink.
//     Opening a region/state/studio tab fades its contents in smoothly.
//  5. Snappier board: which studios pass the filters is worked out once when the filters or
//     data change, instead of again for every state on every click — opening/closing a tab
//     no longer recalculates the whole board.
//  2. Landing page: "1,900+ studios" (counted from the directory) and "6,000+ open roles".
//  4. Setup: "How did you hear about us?" can be skipped (button reads "Skip →" until you pick).
//  6. Account panel: Save dims the panel and shows a gold swirl → checkmark → "Saved", then clears.
//  7. Links: custom websites now have a Verify button (and Enter) like the preset sites, and
//     show as a verified link once checked.
//
// Put this file in main-quest\scripts\ and run it after `git pull`. Safe to run again.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const APPLY = process.argv.includes("--apply");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const F = { idx: path.join(ROOT, "pages", "index.js"), pers: path.join(ROOT, "pages", "personalize.js"), css: path.join(ROOT, "styles", "globals.css") };
for (const f of Object.values(F)) if (!fs.existsSync(f)) { console.error(`Can't find ${path.relative(ROOT, f)} — put this script in main-quest\\scripts\\.`); process.exit(1); }
const read = (f) => { const raw = fs.readFileSync(f, "utf8"); return { crlf: raw.includes("\r\n"), text: raw.replace(/\r\n/g, "\n") }; };
const write = (f, o) => fs.writeFileSync(f, o.crlf ? o.text.replace(/\n/g, "\r\n") : o.text);
const report = []; let problems = 0;
function edit(o, label, marker, find, replace, expect = 1) {
  if (o.text.includes(marker)) { report.push(`skip   ${label} — already applied`); return; }
  const n = typeof find === "string" ? o.text.split(find).length - 1 : (o.text.match(new RegExp(find.source, "g")) || []).length;
  if (n !== expect) { report.push(`FAIL   ${label} — expected ${expect} match(es), found ${n}. Not changed; send me this message.`); problems++; return; }
  o.text = typeof find === "string" ? o.text.split(find).join(typeof replace === "function" ? replace() : replace) : o.text.replace(find, replace);
  report.push(`ok     ${label}`);
}

const idx = read(F.idx);
if (!idx.text.includes("__mqCachePrefetch")) { console.error("Run the earlier scripts first (apply-ui-polish.mjs …)."); process.exit(1); }

// ── 1. smooth tab opening ──
edit(idx, "region tab contents fade in", `className="mq-open" style={{padding:"4px 10px 10px"`,
  `{expanded[cKey]&&<div style={{padding:"4px 10px 10px",display:"flex",flexDirection:"column",gap:5}}>`,
  `{expanded[cKey]&&<div className="mq-open" style={{padding:"4px 10px 10px",display:"flex",flexDirection:"column",gap:5}}>`);
edit(idx, "state tab contents fade in", `className="mq-open" style={{padding:"4px 8px 8px"`,
  `{expanded[sKey]&&<div style={{padding:"4px 8px 8px",display:"flex",flexDirection:"column",gap:4}}>`,
  `{expanded[sKey]&&<div className="mq-open" style={{padding:"4px 8px 8px",display:"flex",flexDirection:"column",gap:4}}>`);
edit(idx, "studio tab contents fade in", `className="mq-open" style={{padding:"6px 8px 8px"`,
  `{expanded[coKey]&&<div style={{padding:"6px 8px 8px",display:"flex",flexDirection:"column",gap:5}}>`,
  `{expanded[coKey]&&<div className="mq-open" style={{padding:"6px 8px 8px",display:"flex",flexDirection:"column",gap:5}}>`);

// ── 5. filter results per studio worked out once, not on every render ──
edit(idx, "precompute which studios pass the filters", "const companyFilterData=useMemo(",
  `    return cache;
  },[displayTree,liveJobs,filters,user,jobSort,sortRev]);`,
  `    return cache;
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
      const c=companyJobsCache[\`\${country}|\${state}|\${name}\`];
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
      for(const [name,company] of Object.entries(companies)) if(passes(country,state,name,company)){ shown.add(\`\${country}|\${state}|\${name}\`); n++; }
      perState[\`\${country}|\${state}\`]=n;
    }
    return {shown,perState};
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[companyJobsCache,displayTree,filters,hasAnyFilter]);`);
edit(idx, "state rows use the precomputed counts", "const sCompaniesShown=companyFilterData.perState",
  /const sCompaniesShown=Object\.entries\(companies\)\.filter\(\(\[nm,co\]\)=>\{[\s\S]*?\n\s*\}\)\.length;/,
  "const sCompaniesShown=companyFilterData.perState[`${country}|${state}`]||0;");
edit(idx, "studio rows use the precomputed filter", "companyFilterData.shown.has(",
  /\.filter\(\(\[name,company\]\)=>\{\n\s*if\(!hasAnyFilter\)return true;\n\s*\/\/ Industry Tier: company's tier must be among selected tiers\.[\s\S]*?\n\s*return true;\n\s*\}\)/,
  ".filter(([name])=>companyFilterData.shown.has(`${country}|${state}|${name}`))");

// ── 2. landing numbers ──
edit(idx, "landing: studio / role counts", "const MQ_STUDIOS_LABEL",
  "// Opens the full-page upgrade modal from anywhere",
  `// Landing-page counts: studios counted from the directory (rounded down to the hundred),
// open roles as a fixed headline number (update when the board grows past the next mark).
const MQ_STUDIOS_LABEL=(()=>{ try{ const n=new Set(Object.values(COMPANIES_DATA).flatMap(r=>Object.values(r).flat().map(c=>c.name))).size; return (Math.floor(n/100)*100).toLocaleString("en-US")+"+"; }catch(e){ return "1,900+"; } })();
const MQ_ROLES_LABEL="6,000+";

// Opens the full-page upgrade modal from anywhere`);
edit(idx, "landing: feature card text", "studios across the world with ${MQ_ROLES_LABEL}",
  `"800+ studios across the world with thousands of jobs filtered by state, role, and experience."`,
  "`${MQ_STUDIOS_LABEL} studios across the world with ${MQ_ROLES_LABEL} open roles, filtered by state, role, and experience.`");
edit(idx, "landing: stats row", "[[MQ_STUDIOS_LABEL,\"Studios\"]",
  `[["800+","Studios"],`, `[[MQ_STUDIOS_LABEL,"Studios"],`);
edit(idx, "landing: open roles stat", "[MQ_ROLES_LABEL,\"Open Roles\"]",
  `["1000s of","Open Roles"]`, `[MQ_ROLES_LABEL,"Open Roles"]`);
edit(idx, "page description", "studios and ${MQ_ROLES_LABEL} open roles, with AI",
  `content="Find your next game industry job. 300+ studios, AI-powered applications."`,
  "content={`Find your next game industry job. ${MQ_STUDIOS_LABEL} studios and ${MQ_ROLES_LABEL} open roles, with AI-powered applications.`}");

// ── 6. account save animation ──
edit(idx, "save animation state", "const [saveFx,setSaveFx]",
  `  const [saved,setSaved]=useState(false);\n`,
  `  const [saved,setSaved]=useState(false);
  const [saveFx,setSaveFx]=useState(0); // timestamp of the last successful save → plays the "Saved" overlay
  useEffect(()=>{ if(!saveFx) return; const t=setTimeout(()=>setSaveFx(0),1900); return ()=>clearTimeout(t); },[saveFx]);
`);
edit(idx, "play it after a successful save", "setSaved(true);\n    setSaveFx(Date.now());",
  `    setSaveErr("");\n    setSaved(true);\n  };`,
  `    setSaveErr("");\n    setSaved(true);\n    setSaveFx(Date.now());\n  };`);
edit(idx, "overlay inside the account panel", "<SaveFxOverlay key={saveFx}/>",
  `<div style={{width:"100%",maxWidth:compact?"100%":460,height:"100vh",background:"rgba(10,7,14,.97)",borderLeft:"1px solid rgba(201,168,76,.18)",display:"flex",flexDirection:"column",overflow:"hidden"}}>\n      {/* Header */}`,
  `<div style={{width:"100%",maxWidth:compact?"100%":460,height:"100vh",background:"rgba(10,7,14,.97)",borderLeft:"1px solid rgba(201,168,76,.18)",display:"flex",flexDirection:"column",overflow:"hidden",position:"relative"}}>
      {saveFx>0&&<SaveFxOverlay key={saveFx}/>}
      {/* Header */}`);
edit(idx, "SaveFxOverlay component", "function SaveFxOverlay(",
  "function AccountPanel({",
  `// Dims the account panel and plays a gold swirl that closes into a circle, then a checkmark
// and "Saved". Mounted for ~1.9s by AccountPanel after a successful save.
function SaveFxOverlay(){
  return <div aria-live="polite" style={{position:"absolute",inset:0,zIndex:20,display:"flex",alignItems:"center",justifyContent:"center",background:"rgba(6,4,10,.66)",backdropFilter:"blur(2px)",animation:"mqsvFade 1.9s ease forwards"}}>
    <style>{\`@keyframes mqsvFade{0%{opacity:0}10%{opacity:1}82%{opacity:1}100%{opacity:0}}@keyframes mqsvPop{0%{transform:scale(.82);opacity:0}100%{transform:scale(1);opacity:1}}@keyframes mqsvSwirl{0%{transform:rotate(-90deg);stroke-dashoffset:200}55%{transform:rotate(420deg);stroke-dashoffset:130}100%{transform:rotate(630deg);stroke-dashoffset:0}}@keyframes mqsvDraw{to{stroke-dashoffset:0}}@keyframes mqsvText{0%{opacity:0;transform:translateY(4px)}100%{opacity:1;transform:none}}\`}</style>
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

function AccountPanel({`);

// ── 7. custom websites: Verify like the preset sites ──
edit(idx, "custom website rows use the new Verify field", "<CustomLinkField key={cl.id}",
  /\{\(p\.customLinks\|\|\[\]\)\.map\(\(cl\)=>\n\s*<div key=\{cl\.id\}[\s\S]*?\n\s*<\/div>\)\}\n/,
  `{(p.customLinks||[]).map(cl=><CustomLinkField key={cl.id} link={cl} onSave={v=>upd("customLinks",(p.customLinks||[]).map(c=>c.id===cl.id?{...c,...v}:c))} onRemove={()=>upd("customLinks",(p.customLinks||[]).filter(c=>c.id!==cl.id))}/>)}
`);
edit(idx, "CustomLinkField component", "function CustomLinkField(",
  "// ── ACCOUNT PANEL ─────────",
  `// A user-added website (label + URL): type both, then Verify (or press Enter) — it's checked
// and shown as a verified link like the preset sites. ✕ edits it again; the bin removes it.
function CustomLinkField({link,onSave,onRemove}){
  const [editing,setEditing]=useState(!(link.label&&link.url));
  const [label,setLabel]=useState(link.label||"");
  const [url,setUrl]=useState(link.url||"");
  const [error,setError]=useState("");
  const verify=()=>{
    const l=label.trim(); let u=url.trim();
    if(!l){ setError("Give this link a name (e.g. Twitch, itch.io)."); return; }
    if(u&&!/^https?:\\/\\//i.test(u)) u="https://"+u;
    if(!/^https?:\\/\\/[^\\s/.]+(\\.[^\\s/.]+)+(\\/\\S*)?$/i.test(u)){ setError("Enter a valid website URL (https://...)"); return; }
    setError(""); setUrl(u); onSave({label:l,url:u}); setEditing(false);
  };
  const inp={background:"rgba(201,168,76,.06)",border:\`1px solid \${error?"#c0532a":"rgba(201,168,76,.18)"}\`,color:"#f4edd8",colorScheme:"dark",borderRadius:8,padding:"10px 12px",fontSize:12,fontFamily:"inherit",width:"100%",boxSizing:"border-box",outline:"none"};
  const lbl={fontSize:10,color:"rgba(201,168,76,.7)",textTransform:"uppercase",letterSpacing:.8,fontFamily:"'Cinzel',serif",marginBottom:6,display:"block"};
  if(!editing&&link.url){
    return <div style={{marginBottom:12}}>
      <div style={{display:"flex",alignItems:"center",gap:10,background:"rgba(126,207,179,.06)",border:"1px solid rgba(126,207,179,.3)",borderRadius:8,padding:"10px 12px"}}>
        <span style={{color:"#7ecfb3",display:"flex"}}><I.Globe s={12} c="currentColor"/></span>
        <span style={{fontSize:12,color:"#f4edd8",fontWeight:600,whiteSpace:"nowrap"}}>{link.label}</span>
        <a href={link.url} target="_blank" rel="noreferrer" style={{fontSize:11,color:"rgba(244,237,216,.45)",textDecoration:"none",flex:1,minWidth:0,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>{link.url.replace(/^https?:\\/\\/(www\\.)?/,"")}</a>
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

// ── ACCOUNT PANEL ─────────`);

// ── 4. setup wizard: the "how did you hear" step can be skipped ──
const pers = read(F.pers);
edit(pers, "\"How did you hear about us\" can be skipped", `navBtn(heard ? "Next →" : "Skip →"`,
  `navBtn("Next →", () => setView("roles"), true, !heard || (heard === "other" && !heardOther.trim()))`,
  `navBtn(heard ? "Next →" : "Skip →", () => setView("roles"), true, heard === "other" && !heardOther.trim())`);

// ── 1. press feedback without shrinking + tab fade-in ──
const css = read(F.css);
edit(css, "press feedback: dim instead of shrink (edge clicks register)", "press: dim only",
  `  scale: .96;\n  filter: brightness(.88);\n  transition-duration: .05s;`,
  `  /* press: dim only — shrinking moved the edge out from under the pointer and dropped clicks */\n  filter: brightness(.82);\n  transition-duration: .04s;`);
edit(css, "tab contents fade-in animation", "@keyframes mqopen",
  `@media (prefers-reduced-motion: reduce) {`,
  `/* Tab contents fade/slide in when a region, state or studio opens. */
@keyframes mqopen { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
.mq-open { animation: mqopen .18s cubic-bezier(.2,.8,.2,1); }
@media (prefers-reduced-motion: reduce) {`);

console.log(report.join("\n"));
if (problems) { console.log(`\n${problems} edit(s) couldn't be applied — nothing was written. Send me the FAIL lines above.`); process.exit(1); }
if (!APPLY) { console.log("\nPreview only. Re-run with --apply to write the files."); process.exit(0); }
write(F.idx, idx); write(F.pers, pers); write(F.css, css);
console.log("\nWrote pages/index.js, pages/personalize.js and styles/globals.css.");
