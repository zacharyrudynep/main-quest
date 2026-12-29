// scripts/add-humi-normalize.mjs — adds the Humi (applytojobs.ca) branch to lib/normalize.js.
// Preview: node scripts/add-humi-normalize.mjs      Apply: node scripts/add-humi-normalize.mjs --apply
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const file = path.join(root, "lib", "normalize.js");
if (!fs.existsSync(file)) { console.log("FAIL: can't find lib/normalize.js — put this script in the scripts folder of main-quest."); process.exit(1); }
let s = fs.readFileSync(file, "utf8");
const crlf = s.includes("\r\n"); s = s.replace(/\r\n/g, "\n");
if (s.includes('platform==="humi"')) { console.log("SKIP: Humi branch already there."); process.exit(0); }
const anchor = '  } else if(platform==="pinpoint"){';
const n = s.split(anchor).length - 1;
if (n !== 1) { console.log(`FAIL: expected the pinpoint anchor once, found ${n}. Nothing written.`); process.exit(1); }
const add = `  } else if(platform==="humi"){
    // Humi board ({slug}.applytojobs.ca), parsed from the page: title, link, location,
    // remote/hybrid, department and the posted date shown on the board. No description.
    title=raw.title||""; url=raw.url||company.url; rawHtml=""; body="";
    loc=raw.location||"";
    if(raw.workplace==="remote") loc=loc?\`\${loc} (Remote)\`:"Remote"; else if(raw.workplace==="hybrid") loc=loc?\`\${loc} (Hybrid)\`:"Hybrid";
    updated=pickDate(raw.postedDate);
`;
s = s.replace(anchor, add + anchor);
if (!process.argv.includes("--apply")) { console.log("OK (preview): would add the Humi branch to lib/normalize.js. Run again with --apply."); process.exit(0); }
fs.writeFileSync(file, crlf ? s.replace(/\n/g, "\r\n") : s);
console.log("APPLIED: Humi branch added to lib/normalize.js.");
