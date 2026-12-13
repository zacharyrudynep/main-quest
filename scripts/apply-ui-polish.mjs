// scripts/apply-ui-polish.mjs — UI polish + faster first load, applied as targeted edits so
// any other changes you've made to these files are kept.
//
//   node scripts\apply-ui-polish.mjs           → preview (says what it will change)
//   node scripts\apply-ui-polish.mjs --apply   → write the files
//
// What it does
//   pages/index.js
//     1. Starts downloading the job board the moment the page loads (in parallel with the
//        login checks) for visitors who will land on the board — ~3s sooner.
//     2. Login: the ban check, profile, applications and saved jobs load in parallel
//        instead of one after another.
//     3. Replaces the full-screen "Gathering jobs" loader with the real page plus skeleton
//        job rows, so the header, tabs and filters are usable straight away.
//     4. Save / unsave, application status and removing an application roll back and show
//        a message if the database write fails (they used to fail silently).
//   styles/globals.css
//     5. Press feedback on every button and link (quick press-in + dim), a visible focus
//        ring for keyboard users, no "stuck" hover effect after tapping on phones, and
//        reduced motion for users who ask for it.
//
// Put this file in main-quest\scripts\ and run it after `git pull`. Safe to run again.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const APPLY = process.argv.includes("--apply");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const IDX = path.join(ROOT, "pages", "index.js");
const CSS = path.join(ROOT, "styles", "globals.css");
for (const f of [IDX, CSS]) if (!fs.existsSync(f)) { console.error(`Can't find ${path.relative(ROOT, f)} — put this script in main-quest\\scripts\\.`); process.exit(1); }

const read = (f) => { const raw = fs.readFileSync(f, "utf8"); return { crlf: raw.includes("\r\n"), text: raw.replace(/\r\n/g, "\n") }; };
const write = (f, o) => fs.writeFileSync(f, o.crlf ? o.text.replace(/\n/g, "\r\n") : o.text);

const report = [];
let problems = 0;
function edit(o, label, marker, find, replace) {
  if (o.text.includes(marker)) { report.push(`skip   ${label} — already applied`); return; }
  const n = typeof find === "string" ? o.text.split(find).length - 1 : (o.text.match(new RegExp(find.source, "g")) || []).length;
  if (n !== 1) { report.push(`FAIL   ${label} — expected 1 match, found ${n}. Not changed; send me this message.`); problems++; return; }
  o.text = o.text.replace(find, typeof replace === "function" ? replace : () => replace);
  report.push(`ok     ${label}`);
}

// ─────────────────────────────── pages/index.js ───────────────────────────────
const idx = read(IDX);

// 1a. prefetch at module load
edit(idx, "start the job download at page load", "__mqCachePrefetch",
  "// Opens the full-page upgrade modal from anywhere",
  `// Start downloading the job board the moment this page's code loads — in parallel with the
// login checks — when the visitor is going to land on the board (a saved login, or a
// ?guest=1 link). First-time visitors on the sign-in screen don't download it.
// fetchLiveJobs uses this once.
let __mqCachePrefetch=null;
if(typeof window!=="undefined"){
  try{
    let likely=/[?&]guest=1(&|$)/.test(window.location.search);
    for(let i=0;!likely&&i<window.localStorage.length;i++){ const k=window.localStorage.key(i)||""; if(k.startsWith("sb-")&&k.endsWith("-auth-token")) likely=true; }
    if(likely) __mqCachePrefetch=fetch("/api/jobs/cache").then(r=>r.ok?r.json():null).catch(()=>null);
  }catch(e){}
}

// Opens the full-page upgrade modal from anywhere`);

// 1b. use the prefetched response
edit(idx, "use the early download", "const pre=__mqCachePrefetch",
  `        const cr=await fetch("/api/jobs/cache",{signal});
        const cj=await cr.json();`,
  `        const pre=__mqCachePrefetch; __mqCachePrefetch=null;
        const cj=(pre&&await pre)||await (await fetch("/api/jobs/cache",{signal})).json();`);

// 2. parallel login loading
edit(idx, "load login data in parallel", "const [_banned,_prof,_apps,_sv]",
  /          if\(await banGate\(\)\)\{ if\(active\)setAuthChecked\(true\); return; \}\n          let profile=null, applied=\{\}, saved=\{\};\n          try\{ const \{ data \}=await supabase\.from\("profiles"\)\.select\("\*"\)\.eq\("id",uid\)\.single\(\); profile=data; \}catch\{\}\n          try\{\n            const \{ data:apps \}=await supabase\.from\("applications"\)\.select\("\*"\)\.eq\("user_id",uid\);\n(            \(apps\|\|\[\]\)\.forEach\([^\n]*\n)          \}catch\{\}\n          try\{\n            const \{ data:sv \}=await supabase\.from\("saved_jobs"\)\.select\("job_id,saved_at"\)\.eq\("user_id",uid\);\n(            \(sv\|\|\[\]\)\.forEach\([^\n]*\n)          \}catch\{\}\n/,
  (m, appsLine, svLine) => `          // Ban check, profile, applications and saved jobs are loaded together instead of one after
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
${appsLine}${svLine}`);

// 3a. no full-screen loader: the page renders straight away
edit(idx, "remove the full-screen loader", "loader was replaced by the real page",
  /  \/\/ Intro loading screen — shown once after login\/guest[\s\S]*?\n  if\(!introDone\)\{\n[\s\S]*?\n    <\/div>;\n  \}\n/,
  `  // (The full-screen "Gathering jobs" loader was replaced by the real page with skeleton rows in
  // the job list while the board loads — see BoardSkeleton.)
`);

// 3b. skeleton rows in place of the job list until the board is in
edit(idx, "skeleton rows in the job list", "<BoardSkeleton",
  `        {/* Job tree */}
        <div style={{display:"flex",flexDirection:"column",gap:8}}>`,
  `        {/* Job tree */}
        {!introDone&&<BoardSkeleton mobile={mobile} pct={Math.max(4,Math.max(displayPct,loadProgress))}/>}
        <div style={{display:introDone?"flex":"none",flexDirection:"column",gap:8}}>`);

// 3c. the skeleton component
edit(idx, "skeleton component", "function BoardSkeleton(",
  "const JobCard = memo(function JobCard(",
  `// Placeholder shown where the job list goes while the board loads: rows shaped like the real
// region → studio rows, gently pulsing, with a thin progress line on top.
function BoardSkeleton({mobile,pct}){
  const bar=(w,h,a)=>({height:h,width:w,borderRadius:h/2,background:\`rgba(201,168,76,\${a})\`,animation:"mqskel 1.3s ease-in-out infinite"});
  const rows=[[["46%","30%"],["58%","22%"],["38%","26%"],["52%","18%"]],[["41%","24%"],["63%","20%"],["49%","28%"]],[["55%","22%"],["36%","30%"]]];
  return <div aria-busy="true" aria-label="Loading jobs" style={{display:"flex",flexDirection:"column",gap:8}}>
    <div style={{display:"flex",alignItems:"center",gap:10,padding:"2px 2px 4px"}}>
      <span style={{fontSize:10.5,color:"rgba(201,168,76,.75)",fontFamily:"'Cinzel',serif",letterSpacing:.4,whiteSpace:"nowrap"}}>Gathering jobs from across the world…</span>
      <div style={{flex:1,height:3,background:"rgba(201,168,76,.1)",borderRadius:3,overflow:"hidden"}}><div style={{height:"100%",width:\`\${pct||4}%\`,background:"linear-gradient(90deg,#c9a84c,#e8613a)",transition:"width .4s ease"}}/></div>
    </div>
    {rows.map((group,g)=><div key={g} style={{border:"1px solid rgba(201,168,76,.14)",borderRadius:12,background:"rgba(201,168,76,.03)",overflow:"hidden"}}>
      <div style={{display:"flex",alignItems:"center",gap:10,padding:mobile?"11px 12px":"12px 14px",borderBottom:"1px solid rgba(201,168,76,.08)"}}>
        <div style={{...bar(18,18,.16),borderRadius:5}}/><div style={bar(g===0?"34%":"26%",12,.2)}/><div style={{flex:1}}/><div style={bar(46,14,.12)}/>
      </div>
      {group.map(([a,b],i)=><div key={i} style={{display:"flex",alignItems:"center",gap:10,padding:mobile?"10px 12px 10px 22px":"10px 14px 10px 30px",animationDelay:\`\${(g*4+i)*80}ms\`}}>
        <span style={{width:6,height:6,borderRadius:"50%",background:"rgba(201,168,76,.25)",flexShrink:0}}/>
        <div style={{flex:1,display:"flex",flexDirection:"column",gap:6}}><div style={bar(a,10,.16)}/><div style={bar(b,7,.08)}/></div>
        <div style={bar(30,12,.1)}/>
      </div>)}
    </div>)}
  </div>;
}

const JobCard = memo(function JobCard(`);

// 4a. save / unsave: roll back on failure
edit(idx, "save/unsave rolls back if it fails", "Couldn't update your saved jobs",
  `    if (isSaved) {
      await supabase.from("saved_jobs").delete().eq("user_id", user.id).eq("job_id", jobId);
    } else {
      await supabase.from("saved_jobs").upsert(`,
  `    const _undoSave=()=>{ setUser(prev => { const ns = { ...(prev.saved || {}) }; if (isSaved) ns[jobId] = user.saved[jobId]; else delete ns[jobId]; return { ...prev, saved: ns }; }); setToast("Couldn't update your saved jobs — check your connection and try again."); };
    if (isSaved) {
      const { error } = await supabase.from("saved_jobs").delete().eq("user_id", user.id).eq("job_id", jobId).then(r=>r,()=>({error:true}));
      if (error) _undoSave();
    } else {
      const { error } = await supabase.from("saved_jobs").upsert(`);
edit(idx, "save/unsave rolls back if it fails (2)", "if (error) { _undoSave(); return; }",
  /(      const \{ error \} = await supabase\.from\("saved_jobs"\)\.upsert\([^\n]*?\{ onConflict: "user_id,job_id" \})\);\n/,
  (m, call) => `${call}).then(r=>r,()=>({error:true}));\n      if (error) { _undoSave(); return; }\n`);

// 4b. application status / remove: roll back on failure
edit(idx, "status change rolls back if it fails", "Couldn't update that application",
  `    setUser(prev => ({ ...prev, applied: { ...prev.applied, [jobId]: { ...(prev.applied?.[jobId] || {}), status } } }));
    if (!user?.id) return;
    await supabase.from("applications").update({ status, status_updated_at: new Date().toISOString() }).eq("user_id", user.id).eq("job_id", jobId);`,
  `    const _prevStatus = user?.applied?.[jobId]?.status;
    setUser(prev => ({ ...prev, applied: { ...prev.applied, [jobId]: { ...(prev.applied?.[jobId] || {}), status } } }));
    if (!user?.id) return;
    const { error } = await supabase.from("applications").update({ status, status_updated_at: new Date().toISOString() }).eq("user_id", user.id).eq("job_id", jobId).then(r=>r,()=>({error:true}));
    if (error) { setUser(prev => ({ ...prev, applied: { ...prev.applied, [jobId]: { ...(prev.applied?.[jobId] || {}), status: _prevStatus } } })); setToast("Couldn't update that application — check your connection and try again."); return; }`);
edit(idx, "removing an application rolls back if it fails", "Couldn't remove that application",
  `    setUser(prev => { const na = { ...prev.applied }; delete na[jobId]; return { ...prev, applied: na }; });
    if (!user?.id) return;
    await supabase.from("applications").delete().eq("user_id", user.id).eq("job_id", jobId);`,
  `    const _prevApp = user?.applied?.[jobId];
    setUser(prev => { const na = { ...prev.applied }; delete na[jobId]; return { ...prev, applied: na }; });
    if (!user?.id) return;
    const { error } = await supabase.from("applications").delete().eq("user_id", user.id).eq("job_id", jobId).then(r=>r,()=>({error:true}));
    if (error && _prevApp) { setUser(prev => ({ ...prev, applied: { ...prev.applied, [jobId]: _prevApp } })); setToast("Couldn't remove that application — check your connection and try again."); }`);

// ─────────────────────────────── styles/globals.css ───────────────────────────────
const css = read(CSS);
const CSS_MARK = "/* ── Main Quest: press feedback";
if (css.text.includes(CSS_MARK)) report.push("skip   button press feedback — already applied");
else {
  css.text = css.text.replace(/\s*$/, "\n") + `
${CSS_MARK} (added by scripts/apply-ui-polish.mjs) ── */
/* Press-in on tap/click. Uses the separate \`scale\` property so it stacks with any inline
   transform a button already has (hover lifts, rotations). */
button, a, [role="button"], summary, label[for] {
  transition: scale .12s ease, filter .15s ease, transform .15s ease, box-shadow .18s ease, opacity .15s ease;
}
html body button:not(:disabled):active,
html body [role="button"]:not([aria-disabled="true"]):active,
html body a:active,
html body summary:active {
  scale: .96;
  filter: brightness(.88);
  transition-duration: .05s;
}
/* Keyboard users get a clear gold ring; mouse/touch users don't see it. */
html body button:focus-visible,
html body a:focus-visible,
html body [role="button"]:focus-visible,
html body summary:focus-visible {
  outline: 2px solid #f0d080;
  outline-offset: 2px;
  border-radius: 8px;
}
/* Phones: no hover state that "sticks" after a tap. */
@media (hover: none) {
  html body button:not(:disabled):hover { transform: none; filter: none; }
  html body a:hover { filter: none; }
}
@media (prefers-reduced-motion: reduce) {
  html body button:active, html body a:active, html body [role="button"]:active { scale: 1; }
  *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; }
}
`;
  report.push("ok     button press feedback, focus ring, no sticky hover on phones");
}

console.log(report.join("\n"));
if (problems) { console.log(`\n${problems} edit(s) couldn't be applied — nothing was written. Send me the FAIL lines above.`); process.exit(1); }
if (!APPLY) { console.log("\nPreview only. Re-run with --apply to write pages/index.js and styles/globals.css."); process.exit(0); }
write(IDX, idx); write(CSS, css);
console.log("\nWrote pages/index.js and styles/globals.css.");
