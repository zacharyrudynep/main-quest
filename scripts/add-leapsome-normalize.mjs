// scripts/add-leapsome-normalize.mjs — adds the Leapsome branch to lib/normalize.js.
// Preview: node scripts/add-leapsome-normalize.mjs      Apply: node scripts/add-leapsome-normalize.mjs --apply
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const file = path.join(root, "lib", "normalize.js");
if (!fs.existsSync(file)) { console.log("FAIL: can't find lib/normalize.js — put this script in the scripts folder of main-quest."); process.exit(1); }
let s = fs.readFileSync(file, "utf8");
const crlf = s.includes("\r\n"); s = s.replace(/\r\n/g, "\n");
if (s.includes('platform==="leapsome"')) { console.log("SKIP: Leapsome branch already there."); process.exit(0); }
const anchor = '  } else if(platform==="pinpoint"){';
const n = s.split(anchor).length - 1;
if (n !== 1) { console.log(`FAIL: expected the pinpoint anchor once, found ${n}. Nothing written.`); process.exit(1); }
const add = `  } else if(platform==="leapsome"){
    // Leapsome board (jobs.leapsome.com/{slug}), parsed from the page: title, link, department,
    // location, On-site/Hybrid/Remote and the published salary band. No posting date.
    title=raw.title||""; url=raw.url||company.url; rawHtml=""; body="";
    loc=raw.location||"";
    if(raw.workplace==="remote") loc=loc?\`\${loc} (Remote)\`:"Remote"; else if(raw.workplace==="hybrid") loc=loc?\`\${loc} (Hybrid)\`:"Hybrid";
    if(raw.salary) salary=raw.salary;
    updated=null;
`;
s = s.replace(anchor, add + anchor);
if (!process.argv.includes("--apply")) { console.log("OK (preview): would add the Leapsome branch to lib/normalize.js. Run again with --apply."); process.exit(0); }
fs.writeFileSync(file, crlf ? s.replace(/\n/g, "\r\n") : s);
console.log("APPLIED: Leapsome branch added to lib/normalize.js.");
