// scripts/fix-onboarding-flash.mjs — stop the onboarding checklist flashing on page load.
//
// Why it flashed: the checklist's last task depends on your plan ("Set a job alert" for Plus
// and up, "Follow a studio" for Basic). The plan loads a moment after the page, so for that
// moment everyone counts as Basic — a Plus/Premium/admin user who has a job alert but follows
// no studio looks unfinished, the card appears, then vanishes when the plan arrives. (The old
// full-screen loader used to hide this.) Now the card waits until the plan has loaded.
//
//   node scripts\fix-onboarding-flash.mjs           → preview
//   node scripts\fix-onboarding-flash.mjs --apply   → write pages/index.js
// Put this file in main-quest\scripts\ and run it after `git pull`. Safe to run again.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const APPLY = process.argv.includes("--apply");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const IDX = path.join(ROOT, "pages", "index.js");
if (!fs.existsSync(IDX)) { console.error("Can't find pages/index.js — put this script in main-quest\\scripts\\."); process.exit(1); }
const raw = fs.readFileSync(IDX, "utf8"); const crlf = raw.includes("\r\n"); let t = raw.replace(/\r\n/g, "\n");
const report = []; let problems = 0;
function edit(label, marker, find, replace) {
  if (t.includes(marker)) { report.push(`skip   ${label} — already applied`); return; }
  const n = t.split(find).length - 1;
  if (n !== 1) { report.push(`FAIL   ${label} — expected 1 match, found ${n}. Not changed; send me this message.`); problems++; return; }
  t = t.replace(find, () => replace); report.push(`ok     ${label}`);
}
edit("remember when the plan has loaded", "const [appPlanFor,setAppPlanFor]",
  `const [appAdmin,setAppAdmin]=useState(false);`,
  `const [appAdmin,setAppAdmin]=useState(false);
  const [appPlanFor,setAppPlanFor]=useState(null); // id of the user whose plan has loaded — the onboarding card waits for it`);
edit("mark the plan loaded (success)", `setAppPlan((d&&d.plan)||"basic");setAppPlanFor(user.id);}`,
  `setAppPlan((d&&d.plan)||"basic");}`, `setAppPlan((d&&d.plan)||"basic");setAppPlanFor(user.id);}`);
edit("mark the plan loaded (failure)", `.catch(()=>{if(alive){setAppPremium(false);setAppAdmin(false);setAppPlanFor(user.id);}`,
  `.catch(()=>{if(alive){setAppPremium(false);setAppAdmin(false);}`, `.catch(()=>{if(alive){setAppPremium(false);setAppAdmin(false);setAppPlanFor(user.id);}`);
edit("onboarding card waits for the plan", `appPlanFor===user.id&&<OnboardingCard`,
  `{user&&!user.profile?.onbDismissed&&<OnboardingCard`, `{user&&!user.profile?.onbDismissed&&appPlanFor===user.id&&<OnboardingCard`);
console.log(report.join("\n"));
if (problems) { console.log(`\n${problems} edit(s) couldn't be applied — nothing was written. Send me the FAIL lines above.`); process.exit(1); }
if (!APPLY) { console.log("\nPreview only. Re-run with --apply to write pages/index.js."); process.exit(0); }
fs.writeFileSync(IDX, crlf ? t.replace(/\n/g, "\r\n") : t);
console.log("\nWrote pages/index.js.");
