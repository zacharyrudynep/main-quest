// scripts/apply-mobile-pass.mjs — phone layout fixes found by testing the board at iPhone
// size (390×844). Run AFTER the other apply-*.mjs scripts.
//
//   node scripts\apply-mobile-pass.mjs           → preview
//   node scripts\apply-mobile-pass.mjs --apply   → write pages/index.js
//
//   1. The "early development" notice took ~40% of a phone screen → on phones it shows one
//      line with "Read more".
//   2. The four stat boxes (Open Positions / New / Companies / Regions) sit in one row on
//      phones instead of a 2×2 block, so the job list starts higher up.
//   3. Shorter search placeholder ("Search company or title — press Enter" was cut off).
//   4. Footer links wrap instead of running off the right edge.
//   5. Job cards no longer show an empty grey pill when a posting has no experience level
//      (e.g. open-application cards).
//   6. Job cards get a small green "Junior-friendly" tag (for postings flagged by the new
//      Early Career signals that aren't already labelled Entry Level).
//
// Put this file in main-quest\scripts\ and run it after `git pull`. Safe to run again.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const APPLY = process.argv.includes("--apply");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const IDX = path.join(ROOT, "pages", "index.js");
if (!fs.existsSync(IDX)) { console.error("Can't find pages/index.js — put this script in main-quest\\scripts\\."); process.exit(1); }
const raw = fs.readFileSync(IDX, "utf8"); const crlf = raw.includes("\r\n"); const o = { text: raw.replace(/\r\n/g, "\n") };
const report = []; let problems = 0;
function edit(label, marker, find, replace, expect = 1) {
  if (o.text.includes(marker)) { report.push(`skip   ${label} — already applied`); return; }
  const n = typeof find === "string" ? o.text.split(find).length - 1 : (o.text.match(new RegExp(find.source, "g")) || []).length;
  if (n !== expect) { report.push(`FAIL   ${label} — expected ${expect} match(es), found ${n}. Not changed; send me this message.`); problems++; return; }
  o.text = typeof find === "string" ? o.text.split(find).join(replace) : o.text.replace(find, replace);
  report.push(`ok     ${label}`);
}

// 1. compact notice on phones
edit("early-development notice: one line + Read more on phones", "mq_beta_full",
  /(function BetaDisclaimer\(\)\{\n  const \[show,setShow\]=useState\(false\);\n)([\s\S]*?)(<strong style=\{\{color:"#f0d080",fontFamily:"'Cinzel',serif",fontWeight:700\}\}>Main Quest is in early development\.<\/strong>)([\s\S]*?)(\n      <\/div>\n    <\/div>\n    <button onClick=\{\(\)=>\{try\{localStorage\.setItem\("mq_beta_dismissed")/,
  (m, head, mid, strong, rest, tail) => `${head}  const [full,setFull]=useState(true); // mq_beta_full: phones start collapsed
  useEffect(()=>{ try{ if(window.matchMedia&&window.matchMedia("(max-width: 640px)").matches) setFull(false); }catch(e){} },[]);
${mid}${strong}{full?<>${rest}</>:<> <button onClick={()=>setFull(true)} style={{background:"none",border:"none",padding:0,color:"#c9a84c",cursor:"pointer",fontSize:12,textDecoration:"underline"}}>Read more</button></>}${tail}`);

// 2. stats in one row on phones
edit("stat boxes in one row on phones", `gridTemplateColumns:"repeat(4,1fr)",gap:mobile?6:8`,
  `gridTemplateColumns:mobile?"1fr 1fr":"repeat(4,1fr)",gap:8,marginBottom:16`, `gridTemplateColumns:"repeat(4,1fr)",gap:mobile?6:8,marginBottom:mobile?12:16`);
edit("stat box padding on phones", `padding:mobile?"7px 3px":"10px 18px",display:"flex",flexDirection:"column",alignItems:"center",gap:2`,
  `padding:mobile?"8px 10px":"10px 18px",display:"flex",flexDirection:"column",alignItems:"center",gap:2`, `padding:mobile?"7px 3px":"10px 18px",display:"flex",flexDirection:"column",alignItems:"center",gap:2`);
edit("stat number size on phones", `fontSize:mobile?16:20,fontWeight:700,background:G`,
  `fontSize:mobile?18:20,fontWeight:700,background:G`, `fontSize:mobile?16:20,fontWeight:700,background:G`);
edit("stat label size on phones", `fontSize:mobile?7:9,color:"rgba(244,237,216,.4)",textTransform:"uppercase",letterSpacing:mobile?.4:.8`,
  `fontSize:mobile?8:9,color:"rgba(244,237,216,.4)",textTransform:"uppercase",letterSpacing:.8`, `fontSize:mobile?7:9,color:"rgba(244,237,216,.4)",textTransform:"uppercase",letterSpacing:mobile?.4:.8`);

// 3. search placeholder
edit("shorter search placeholder", `placeholder="Search studio or role"`,
  `placeholder="Search company or title — press Enter"`, `placeholder="Search studio or role"`);

// 4. footer links wrap (board footer + landing footer)
edit("footer links wrap on narrow screens", `<div style={{display:"flex",gap:"8px 16px",alignItems:"center",flexWrap:"wrap"}}>`,
  `<div style={{display:"flex",gap:16,alignItems:"center",flexShrink:0}}>`, `<div style={{display:"flex",gap:"8px 16px",alignItems:"center",flexWrap:"wrap"}}>`, 2);

// 5 + 6. job card experience pill / Junior-friendly tag
edit("job card: no empty pill + Junior-friendly tag", "Junior-friendly</span>",
  /:<span style=\{\{background:ec\.bg,border:`1px solid \$\{ec\.br\}`,([^}]*)\}\}>\{job\.experience\}<\/span>\}/,
  (m, rest) => `:job.experience?<span style={{background:ec.bg,border:\`1px solid \${ec.br}\`,${rest}}}>{job.experience}</span>:null}
      {job.juniorFriendly&&job.experience!=="Entry Level"&&<span title="Early-career friendly: junior title, internship, new-grad wording, or 2 years or less asked for" style={{background:"rgba(126,207,179,.1)",border:"1px solid rgba(126,207,179,.35)",color:"#7ecfb3",borderRadius:20,fontSize:10,padding:"2px 9px",fontFamily:"'Cinzel',serif",fontWeight:700,flexShrink:0}}>Junior-friendly</span>}`);

console.log(report.join("\n"));
if (problems) { console.log(`\n${problems} edit(s) couldn't be applied — nothing was written. Send me the FAIL lines above.`); process.exit(1); }
if (!APPLY) { console.log("\nPreview only. Re-run with --apply to write pages/index.js."); process.exit(0); }
fs.writeFileSync(IDX, crlf ? o.text.replace(/\n/g, "\r\n") : o.text);
console.log("\nWrote pages/index.js.");
