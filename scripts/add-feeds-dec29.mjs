// scripts/add-feeds-dec29.mjs — lib/normalize.js changes for the new/updated feeds:
//   • HiBob and Gusto branches (new platforms)
//   • Rippling: read locations from the v2 feed's "locations" list (city, workplace type)
// Preview: node scripts/add-feeds-dec29.mjs      Apply: node scripts/add-feeds-dec29.mjs --apply
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const file = path.join(root, "lib", "normalize.js");
if (!fs.existsSync(file)) { console.log("FAIL: can't find lib/normalize.js — put this script in the scripts folder of main-quest."); process.exit(1); }
let s = fs.readFileSync(file, "utf8");
const crlf = s.includes("\r\n"); s = s.replace(/\r\n/g, "\n");
const edits = [
  { name: "HiBob + Gusto branches", done: 'platform==="hibob"', find: '  } else if(platform==="pinpoint"){', add: `  } else if(platform==="hibob"){
    // HiBob careers site ({tenant}.careers.hibob.com/api/job-ad): title, link, full description
    // (assembled from the ad's sections), location, workplace type, publish date.
    title=raw.title||""; url=raw.url||company.url; rawHtml=raw.description||""; body=stripHtml(rawHtml);
    loc=raw.location||"";
    if(/remote/.test(raw.workplace||"")) loc=loc?\`\${loc} (Remote)\`:"Remote"; else if(/hybrid/.test(raw.workplace||"")) loc=loc?\`\${loc} (Hybrid)\`:"Hybrid";
    updated=pickDate(raw.postedDate);
  } else if(platform==="gusto"){
    // Gusto board (jobs.gusto.com/boards/…), parsed from the page: title, link, location,
    // Remote, pay band. No description or posting date on the board.
    title=raw.title||""; url=raw.url||company.url; rawHtml=""; body="";
    loc=raw.location||""; if(raw.workplace==="remote") loc=loc?\`\${loc} (Remote)\`:"Remote";
    if(raw.salary) salary=raw.salary;
    updated=null;
`, before: true },
  { name: "Rippling v2 locations (where)", done: "raw.workLocation||raw.location||(Array.isArray(raw.locations)", find: "    const wl=raw.workLocation||raw.location||{};",
    replace: "    const wl=raw.workLocation||raw.location||(Array.isArray(raw.locations)&&raw.locations[0])||{};" },
  { name: "Rippling v2 locations (remote/hybrid)", done: "const wl=raw.workLocation||(Array.isArray(raw.locations)", find: "    const wl=raw.workLocation||{};\n    const wt=(wl.workplaceType||raw.workplaceType||\"\").toLowerCase();",
    replace: "    const wl=raw.workLocation||(Array.isArray(raw.locations)&&raw.locations[0])||{};\n    const wt=(wl.workplaceType||raw.workplaceType||\"\").toLowerCase();" },
];
let changed = 0, fail = false;
for (const e of edits) {
  if (s.includes(e.done)) { console.log(`SKIP  ${e.name} (already there)`); continue; }
  const n = s.split(e.find).length - 1;
  if (n !== 1) { console.log(`FAIL  ${e.name}: anchor found ${n} times`); fail = true; continue; }
  s = e.before ? s.replace(e.find, e.add + e.find) : s.replace(e.find, e.replace);
  console.log(`OK    ${e.name}`); changed++;
}
if (fail) { console.log("Nothing written."); process.exit(1); }
if (!changed) process.exit(0);
if (!process.argv.includes("--apply")) { console.log("Preview only — run again with --apply."); process.exit(0); }
fs.writeFileSync(file, crlf ? s.replace(/\n/g, "\r\n") : s);
console.log(`APPLIED ${changed} change(s) to lib/normalize.js.`);
