// scripts/apply-junior-trends.mjs — Early Career filters on the board + a link to the new
// Hiring Trends page (/trends), and /trends in the sitemap.
// Run AFTER scripts/apply-ui-polish.mjs and scripts/apply-fast-board.mjs.
//
//   node scripts\apply-junior-trends.mjs           → preview
//   node scripts\apply-junior-trends.mjs --apply   → write the files
//
// Board (pages/index.js) — new "Early Career" filter section:
//   • Junior-friendly only — entry-level titles (junior, associate, graduate, intern,
//     "Engineer I"…), internships, "new grads welcome"-type wording, or ≤ 2 years asked for.
//   • Years of experience asked for — Any / up to 1 / 2 / 3 / 5 (jobs that don't say are hidden
//     while this is on).
//   • No shipped title required — hides postings that require having shipped a game.
// The job data for these comes from lib/normalize.js (yearsMin / needsShipped / juniorFriendly);
// it fills in on the board's next refresh after deploying.
//
// Put this file in main-quest\scripts\ and run it after `git pull`. Safe to run again.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const APPLY = process.argv.includes("--apply");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const F = { idx: path.join(ROOT, "pages", "index.js"), sitemap: path.join(ROOT, "pages", "sitemap.xml.js") };
for (const f of Object.values(F)) if (!fs.existsSync(f)) { console.error(`Can't find ${path.relative(ROOT, f)} — put this script in main-quest\\scripts\\.`); process.exit(1); }
const read = (f) => { const raw = fs.readFileSync(f, "utf8"); return { crlf: raw.includes("\r\n"), text: raw.replace(/\r\n/g, "\n") }; };
const write = (f, o) => fs.writeFileSync(f, o.crlf ? o.text.replace(/\n/g, "\r\n") : o.text);
const report = []; let problems = 0;
function edit(o, label, marker, find, replace, expect = 1) {
  if (o.text.includes(marker)) { report.push(`skip   ${label} — already applied`); return; }
  const n = o.text.split(find).length - 1;
  if (n !== expect) { report.push(`FAIL   ${label} — expected ${expect} match(es), found ${n}. Not changed; send me this message.`); problems++; return; }
  o.text = o.text.split(find).join(replace);
  report.push(`ok     ${label}`);
}

const idx = read(F.idx);

// 1. default / cleared filter values (3 places: initial state, "clear all", saved-search reset)
edit(idx, "new filter defaults", "juniorOnly:false,noShipped:false,maxYears:0",
  `minMatch:0,dateFrom:""}`, `minMatch:0,dateFrom:"",juniorOnly:false,noShipped:false,maxYears:0}`, 3);

// 2. the job filter checks (matches + matchesExceptSearch)
edit(idx, "filter checks", "if(f.juniorOnly&&!job.juniorFriendly)return false;",
  `    if(f.experience?.length>0&&!f.experience.includes(job.experience))return false;\n`,
  `    if(f.experience?.length>0&&!f.experience.includes(job.experience))return false;
    if(f.juniorOnly&&!job.juniorFriendly)return false;
    if(f.noShipped&&job.needsShipped)return false;
    if(f.maxYears>0&&!(job.yearsMin!=null&&job.yearsMin<=f.maxYears))return false;
`, 2);

// 3. "is any job-level filter on" checks + the active-filter count
edit(idx, "count the new filters as active", "||filters.juniorOnly||filters.noShipped||filters.maxYears>0",
  `(filters.experience?.length||0)>0||`, `(filters.experience?.length||0)>0||filters.juniorOnly||filters.noShipped||filters.maxYears>0||`, 3);
edit(idx, "active-filter badge count", "+(filters.juniorOnly?1:0)",
  `+(filters.experience?.length||0)+`, `+(filters.experience?.length||0)+(filters.juniorOnly?1:0)+(filters.noShipped?1:0)+(filters.maxYears>0?1:0)+`, 1);

// 4. the Early Career filter section (just above Industry Tier)
edit(idx, "Early Career filter section", `<FSection title="Early Career"`,
  `            <FSection title="Industry Tier"`,
  `            <FSection title="Early Career" count={(filters.juniorOnly?1:0)+(filters.noShipped?1:0)+(filters.maxYears>0?1:0)} onClear={()=>setFilters(f=>({...f,juniorOnly:false,noShipped:false,maxYears:0}))}>
              {[["juniorOnly","Junior-friendly only","Entry-level titles, internships, \\"new grads welcome\\" postings, or 2 years or less asked for"],["noShipped","No shipped title required","Hides postings that require having shipped a game"]].map(([k,lbl,tip])=>
                <label key={k} title={tip} onClick={()=>setFilters(f=>({...f,[k]:!f[k]}))} style={{display:"flex",alignItems:"center",gap:7,cursor:"pointer",userSelect:"none",marginBottom:7}}>
                  <div style={{width:15,height:15,borderRadius:4,border:\`1.5px solid \${filters[k]?"#c9a84c":"rgba(201,168,76,.25)"}\`,background:filters[k]?"#c9a84c":"rgba(201,168,76,.04)",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>{filters[k]&&<I.Check s={9} c="#0a0608"/>}</div>
                  <span style={{fontSize:11,color:"rgba(244,237,216,.65)"}}>{lbl}</span>
                </label>)}
              <div style={{fontSize:9,color:"rgba(201,168,76,.6)",textTransform:"uppercase",letterSpacing:.8,fontFamily:"'Cinzel',serif",margin:"4px 0 5px"}}>Years of experience asked for</div>
              <div style={{display:"flex",gap:5,flexWrap:"wrap"}}>
                {[["Any",0],["≤ 1",1],["≤ 2",2],["≤ 3",3],["≤ 5",5]].map(([lbl,val])=><button key={lbl} onClick={()=>setFilters(f=>({...f,maxYears:val}))} style={{background:(filters.maxYears||0)===val?"rgba(201,168,76,.2)":"rgba(201,168,76,.05)",border:\`1px solid \${(filters.maxYears||0)===val?"rgba(201,168,76,.5)":"rgba(201,168,76,.15)"}\`,color:(filters.maxYears||0)===val?"#f0d080":"rgba(244,237,216,.55)",cursor:"pointer",borderRadius:7,padding:"4px 9px",fontSize:11,fontWeight:600}}>{lbl}</button>)}
              </div>
              {(filters.maxYears||0)>0&&<p style={{fontSize:10,color:"rgba(244,237,216,.4)",margin:"6px 0 0",lineHeight:1.4,fontStyle:"italic"}}>Jobs that don't say how many years they want are hidden while this is on.</p>}
            </FSection>
            <FSection title="Industry Tier"`);

// 5. link to the Hiring Trends page under the stats row
edit(idx, "Hiring Trends link", `href="/trends"`,
  `        {/* Filter bar */}`,
  `        <a href="/trends" style={{display:"inline-flex",alignSelf:"flex-start",alignItems:"center",gap:6,margin:"-6px 0 14px",fontSize:11.5,color:"#f0d080",fontFamily:"'Cinzel',serif",letterSpacing:.3,textDecoration:"none"}}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 17l6-6 4 4 8-8"/><path d="M14 7h7v7"/></svg>
          Hiring Trends — which studios are hiring the most
        </a>
        {/* Filter bar */}`);

// ── sitemap ──
const sm = read(F.sitemap);
edit(sm, "add /trends to the sitemap", "/trends`",
  `      { loc: \`\${SITE}/salaries\`, changefreq: "weekly", priority: "0.8" },`,
  `      { loc: \`\${SITE}/salaries\`, changefreq: "weekly", priority: "0.8" },
      { loc: \`\${SITE}/trends\`, changefreq: "daily", priority: "0.8" },`);

console.log(report.join("\n"));
if (problems) { console.log(`\n${problems} edit(s) couldn't be applied — nothing was written. Send me the FAIL lines above.`); process.exit(1); }
if (!APPLY) { console.log("\nPreview only. Re-run with --apply to write the files."); process.exit(0); }
write(F.idx, idx); write(F.sitemap, sm);
console.log("\nWrote pages/index.js and pages/sitemap.xml.js.");
