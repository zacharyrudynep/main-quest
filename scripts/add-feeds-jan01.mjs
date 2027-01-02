// scripts/add-feeds-jan01.mjs — adds the normalizer branch for the Jan 2027 platforms
// (lib/atsMore.js) to lib/normalize.js.
//   node scripts/add-feeds-jan01.mjs          → preview
//   node scripts/add-feeds-jan01.mjs --apply  → write
// Safe to run twice: prints SKIP when already applied, FAIL (and writes nothing) if the
// anchor isn't found exactly once.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const file = path.join(root, "lib", "normalize.js");
const apply = process.argv.includes("--apply");
let src = fs.readFileSync(file, "utf8");
const eol = src.includes("\r\n") ? "\r\n" : "\n";
const s = src.replace(/\r\n/g, "\n");

const DONE = 'MORE_PLATFORMS_NORMALIZED';
if (s.includes(DONE)) { console.log("SKIP  normalize.js already has the Jan 2027 platforms"); process.exit(0); }

const anchor = '  } else if(platform==="humi"){\n';
const count = s.split(anchor).length - 1;
if (count !== 1) { console.log(`FAIL  anchor found ${count} times (expected 1) — nothing written`); process.exit(1); }

const branch =
`  } else if(["dover","eightfold","erecruiter","herp","homerun","jobylon","manatal","oraclecloud","skillshot","successfactors","talentlyft","zohorecruit"].includes(platform)){
    // ${DONE}: lib/atsMore.js already returns one simple shape for these platforms —
    // {id,title,url,location,workplace,postedDate,department,employmentType,description,salary}.
    title=raw.title||""; url=raw.url||company.url; rawHtml=raw.description||""; body=stripHtml(rawHtml);
    loc=raw.location||"";
    if(raw.workplace==="remote") loc=loc?\`\${loc} (Remote)\`:"Remote"; else if(raw.workplace==="hybrid") loc=loc?\`\${loc} (Hybrid)\`:"Hybrid";
    if(raw.salary) salary=raw.salary;
    updated=pickDate(raw.postedDate);
`;
const out = s.replace(anchor, branch + anchor);
if (!apply) { console.log("PREVIEW  would add the normalizer branch for 12 platforms before the humi branch. Re-run with --apply."); process.exit(0); }
fs.writeFileSync(file, out.replace(/\n/g, eol));
console.log("OK    lib/normalize.js — added dover, eightfold, erecruiter, herp, homerun, jobylon, manatal, oraclecloud, skillshot, successfactors, talentlyft, zohorecruit");
