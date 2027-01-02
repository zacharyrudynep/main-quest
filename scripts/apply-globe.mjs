// apply-globe.mjs — swaps the job board's old heatmap globe for components/GlobeHeatmap.js.
// Run from the repo folder:
//   node "%USERPROFILE%\Downloads\apply-globe.mjs"          → preview
//   node "%USERPROFILE%\Downloads\apply-globe.mjs" --apply  → write pages/index.js
// Safe to run twice (SKIP). FAIL = something wasn't found exactly once; nothing is written.
import fs from "fs";
import path from "path";
const file = path.join(process.cwd(), "pages", "index.js");
if (!fs.existsSync(file)) { console.log("FAIL  run this from your main-quest folder (pages\\index.js not found)"); process.exit(1); }
for (const f of ["components/GlobeHeatmap.js", "lib/globePlaces.js", "public/globe/earth-lines.webp"]) if (!fs.existsSync(path.join(process.cwd(), f))) { console.log(`FAIL  ${f} is missing — copy it in first`); process.exit(1); }
const apply = process.argv.includes("--apply");
const raw = fs.readFileSync(file, "utf8"), eol = raw.includes("\r\n") ? "\r\n" : "\n";
let s = raw.replace(/\r\n/g, "\n");
if (s.includes('import("../components/GlobeHeatmap")')) { console.log("SKIP  already applied"); process.exit(0); }
const fail = (m) => { console.log("FAIL  " + m + " — nothing written"); process.exit(1); };
const once = (x, name) => { if (s.split(x).length !== 2) fail(`${name} found ${s.split(x).length - 1} times (expected 1)`); };

const A = "// ── ROTATING WIREFRAME GLOBE HEATMAP", B = "// ── JOB ALERTS: model + matching";
once(A, "old globe start"); once(B, "old globe end");
const a = s.indexOf(A), b = s.indexOf(B); if (b < a) fail("old globe markers out of order");
const removed = s.slice(a, b); s = s.slice(0, a) + s.slice(b);
for (const m of removed.matchAll(/^(?:const|let|function) (\w+)/gm)) if (new RegExp(`\\b${m[1]}\\b`).test(s.replace(/<GlobeHeatmap/g, ""))) fail(`${m[1]} from the old globe is still used elsewhere`);

const edits = [
  ["import", `const JourneyGlobe = dynamic(() => import("../components/JourneyGlobe"), { ssr: false });`,
   `const JourneyGlobe = dynamic(() => import("../components/JourneyGlobe"), { ssr: false });\nconst GlobeHeatmap = dynamic(() => import("../components/GlobeHeatmap"), { ssr: false });`],
  ["glow data", `  const heatCounts=useMemo(()=>{ const c={}; for(const j of allJobs){ const pl=jobPlace(j); if(pl&&typeof pl==="object"&&pl.sub) c[pl.sub]=(c[pl.sub]||0)+1; } return c; },[allJobs]);`,
   `  const heatPlaces=useMemo(()=>{ const out=[]; for(const j of allJobs){ const pl=jobPlace(j); if(pl&&typeof pl==="object"&&pl.sub) out.push({region:pl.sub,location:j.location,company:j.company}); } return out; },[allJobs]);
  const heatStudios=useMemo(()=>{ const out=[]; for(const [country,states] of Object.entries(COMPANIES_DATA)) for(const [region,list] of Object.entries(states)) for(const c of list) out.push({country,region,name:c.name}); return out; },[]);`],
  ["placement", `zIndex:0,pointerEvents:"none",opacity:.6}}><GlobeHeatmap size={720} showStates={true} counts={heatCounts}/></div>}`,
   `zIndex:0,pointerEvents:"none"}}><GlobeHeatmap size={720} places={heatPlaces} studios={heatStudios}/></div>}`],
];
for (const [name, find, rep] of edits) { once(find, name); s = s.replace(find, () => rep); }
if (/\bheatCounts\b/.test(s)) fail("heatCounts is still used elsewhere");
console.log(`${apply ? "OK   " : "WOULD"} replace the globe (removes ${Math.round(removed.length / 1024)} KB of old map data and drawing code)`);
if (!apply) { console.log("PREVIEW  re-run with --apply"); process.exit(0); }
fs.writeFileSync(file, s.replace(/\n/g, eol)); console.log("Done — pages/index.js written");
