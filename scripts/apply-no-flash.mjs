// apply-no-flash.mjs — stops the filter panel and the free-AI-uses pill flashing while the board loads.
// Run from the repo folder:
//   node "%USERPROFILE%\Downloads\apply-no-flash.mjs"          → preview
//   node "%USERPROFILE%\Downloads\apply-no-flash.mjs" --apply  → write pages/index.js
// Safe to run twice (SKIP). FAIL = something wasn't found exactly once; nothing is written.
import fs from "fs";
import path from "path";
const file = path.join(process.cwd(), "pages", "index.js");
if (!fs.existsSync(file)) { console.log("FAIL  run this from your main-quest folder (pages\\index.js not found)"); process.exit(1); }
const apply = process.argv.includes("--apply");
const raw = fs.readFileSync(file, "utf8"), eol = raw.includes("\r\n") ? "\r\n" : "\n";
let s = raw.replace(/\r\n/g, "\n");
if (s.includes("const planReady=")) { console.log("SKIP  already applied"); process.exit(0); }
const fail = (m) => { console.log("FAIL  " + m + " — nothing written"); process.exit(1); };
const edits = [
  ["reset for a new user runs before the page is drawn",
   `  const prevUidRef=useRef();\n  useEffect(()=>{`,
   `  const prevUidRef=useRef();\n  // Layout effect: runs before the browser draws, so the filter panel never shows for a moment and closes.\n  useLayoutEffect(()=>{`],
  ["know when the plan has loaded",
   `  const onbStatus = onboardingComplete((user && user.profile) || {}, appIsPlus);`,
   `  const onbStatus = onboardingComplete((user && user.profile) || {}, appIsPlus);\n  const planReady=!!(user&&appPlanFor===user.id); // until then everyone looks like Basic, so plan-based header items wait`],
  ["'Finish setup' waits for plan and board",
   `{user&&user.profile&&user.profile.onbDismissed&&!onbStatus.complete&&<OnboardingReopenButton`,
   `{planReady&&introDone&&user.profile&&user.profile.onbDismissed&&!onbStatus.complete&&<OnboardingReopenButton`],
  ["AI uses / upgrade waits for plan and board",
   `{user&&(appPremium||appAdmin)?<AiUsageBar/>:user&&appIsPlus?<UpgradeLink label="Plus"/>:user?(appFreeCredits>0?<FreeCreditPill credits={appFreeCredits}/>:<UpgradeLink label="Upgrade now"/>):null}`,
   `{planReady&&<div style={{display:"flex",alignItems:"center",visibility:introDone?"visible":"hidden"}}>{(appPremium||appAdmin)?<AiUsageBar/>:appIsPlus?<UpgradeLink label="Plus"/>:appFreeCredits>0?<FreeCreditPill credits={appFreeCredits}/>:<UpgradeLink label="Upgrade now"/>}</div>}`],
  ["filter panel waits for the board", `          {filterOpen&&<div style={(filterInline||`, `          {introDone&&filterOpen&&<div style={(filterInline||`],
  ["Filters button: arrow matches the panel", `dir={filterOpen?"up":"down"}/>`, `dir={introDone&&filterOpen?"up":"down"}/>`],
  ["Filters button: waits for the board", `<button onClick={()=>setFilterOpen(o=>!o)} style={{order:mobile?2:0`, `<button disabled={!introDone} onClick={()=>setFilterOpen(o=>!o)} style={{order:mobile?2:0`],
];
if (!/import[^;]*\buseLayoutEffect\b[^;]*from "react"/.test(s)) {
  const m = s.match(/import (?:React, )?\{([^}]*)\} from "react";/); if (!m) fail("the React import");
  edits.unshift(["React import", m[0], m[0].replace(/\buseEffect\b/, "useEffect, useLayoutEffect")]);
}
for (const [name, find, rep] of edits) { const n = s.split(find).length - 1; if (n !== 1) fail(`${name}: found ${n} times (expected 1)`); s = s.replace(find, () => rep); console.log(`${apply ? "OK   " : "WOULD"} ${name}`); }
if (!apply) { console.log("PREVIEW  re-run with --apply"); process.exit(0); }
fs.writeFileSync(file, s.replace(/\n/g, eol)); console.log("Done — pages/index.js written");
