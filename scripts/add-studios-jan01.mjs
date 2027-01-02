// scripts/add-studios-jan01.mjs — connects the studios the ATS Detector found on the new
// platforms (Jan 2027) by adding them to lib/studios.js (ATS_STUDIOS).
//   node scripts/add-studios-jan01.mjs          → preview
//   node scripts/add-studios-jan01.mjs --apply  → write
// Only adds studios that have no feed yet; never changes an existing entry. Prints SKIP for
// each studio already present, FAIL (and writes nothing) if the registry can't be found.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const file = path.join(root, "lib", "studios.js");
const apply = process.argv.includes("--apply");
const src = fs.readFileSync(file, "utf8");
const eol = src.includes("\r\n") ? "\r\n" : "\n";
const s = src.replace(/\r\n/g, "\n");

const ADD = [
  ["Apog Labs", "manatal", "apog-labs"],
  ["Bandit Island Games", "dover", "615606ab-0f8b-40df-9124-dbf3b44cebe5"],
  ["Black Shamrock", "oraclecloud", "fa-exhj-saasfaprod1.fa.ocs.oraclecloud.com/CX_1?locationId=300000000466354"], // Keywords' board, Ireland (as the studio's own page links it)
  ["VOLMI Games", "oraclecloud", "fa-exhj-saasfaprod1.fa.ocs.oraclecloud.com/CX_1?locationId=300000076195005"],    // Keywords' board, Kyiv
  ["Burny Games", "talentlyft", "careers.burny.games"],
  ["Delta Reality", "talentlyft", "deltareality"],
  ["Mad Head Games", "talentlyft", "careers.madheadgames.com"],
  ["Floor 84 Studio", "zohorecruit", "floor84studio/Careers-at-F84"],
  ["Gameforge", "successfactors", "corporate.gameforge.com"],
  ["IGT", "successfactors", "jobs.igt.com"],
  ["RTL Interactive", "successfactors", "jobsearch.createyourowncareer.com/RTL#game|interactive"], // RTL Group-wide site → games roles only
  ["Liona Interactive", "herp", "liona"],
  ["Netflix", "eightfold", "explore.jobs.netflix.net|netflix.com#game"],                               // Netflix-wide site → games roles only
  ["Steer Studios", "oraclecloud", "evth.fa.ocs.oraclecloud.com/steerstudio-careers"],
  ["Toca Boca", "jobylon", "1909"],
  ["Total Mayhem Games", "homerun", "totalmayhemgames"],
  ["Rebel Wolves", "skillshot", "10232"],
];

const start = s.indexOf("export const ATS_STUDIOS = {");
const end = start < 0 ? -1 : s.indexOf("\n};", start);
if (start < 0 || end < 0) { console.log("FAIL  couldn't find ATS_STUDIOS in lib/studios.js — nothing written"); process.exit(1); }
const body = s.slice(start, end);
const lines = [];
for (const [name, platform, slug] of ADD) {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`\\n\\s*"${esc}"\\s*:`).test(body)) { console.log(`SKIP  ${name} (already has a feed)`); continue; }
  lines.push(`  "${name}": { platform:"${platform}", slug:"${slug}" },`);
  console.log(`${apply ? "ADD " : "WOULD ADD"}  ${name}  →  ${platform} · ${slug}`);
}
if (!lines.length) { console.log("SKIP  nothing to add"); process.exit(0); }
if (!apply) { console.log(`PREVIEW  ${lines.length} studio(s). Re-run with --apply.`); process.exit(0); }
const out = s.slice(0, end) + "\n  // Jan 2027 platforms (lib/atsMore.js)\n" + lines.join("\n") + s.slice(end);
fs.writeFileSync(file, out.replace(/\n/g, eol));
console.log(`OK    lib/studios.js — ${lines.length} studio(s) connected`);
