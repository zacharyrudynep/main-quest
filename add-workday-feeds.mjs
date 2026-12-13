// scripts/add-workday-feeds.mjs — add the Workday studios verified on Dec 12 2026 (after
// Workday started going through the Cloudflare Worker).
//
//   node scripts/add-workday-feeds.mjs           → preview only
//   node scripts/add-workday-feeds.mjs --apply   → append the feeds to lib/studios.js
//
// Run from the repo root after `git pull`. Skips any studio that already has a feed or
// isn't in the directory, so it is safe to run more than once.
import fs from "fs";
import os from "os";
import path from "path";
import { pathToFileURL } from "url";

const APPLY = process.argv.includes("--apply");
const ROOT = process.cwd();
const C_FILE = path.join(ROOT, "lib", "companiesData.js");
const S_FILE = path.join(ROOT, "lib", "studios.js");
for (const f of [C_FILE, S_FILE]) if (!fs.existsSync(f)) { console.error(`Can't find ${path.relative(ROOT, f)} — run this from the main-quest folder.`); process.exit(1); }

async function load(file) {
  const tmp = path.join(os.tmpdir(), `mq_wd_${process.pid}_${path.basename(file, ".js")}.mjs`);
  fs.writeFileSync(tmp, fs.readFileSync(file, "utf8"));
  try { return await import(pathToFileURL(tmp).href + `?t=${Date.now()}`); } finally { try { fs.unlinkSync(tmp); } catch (e) {} }
}
const { COMPANIES_DATA } = await load(C_FILE);
const { ATS_STUDIOS } = await load(S_FILE);

// Activision's main Workday board ("External", ~53 jobs) is shared: job titles name the
// studio ("… - Sledgehammer Games", "… - Raven - Middleton, WI"), and the board splits
// them by name. Activision is listed FIRST so roles that name no studio land there.
const ACTIVISION_BOARD = "xboxgaming:wd1:External";
const FEEDS = [
  ["Activision", ACTIVISION_BOARD],
  ["Sledgehammer Games", ACTIVISION_BOARD],
  ["Raven Software", ACTIVISION_BOARD],
  ["Demonware", ACTIVISION_BOARD],
  ["Beenox", ACTIVISION_BOARD],
  ["Methodical", ACTIVISION_BOARD],
  ["Infinity Ward", ACTIVISION_BOARD],
  ["Treyarch", ACTIVISION_BOARD],
  ["Cloud Imperium Games", "cloudimperiumgames:wd503:CIG_Global_Careers"],
  ["Unity", "unitytech:wd1:Unity"],
  ["Machine Games", "xboxgaming:wd1:Machine_Games_Careers"],
];

const names = new Set();
for (const regions of Object.values(COMPANIES_DATA)) for (const list of Object.values(regions)) for (const c of list) names.add(c.name);
const adds = [];
for (const [name, slug] of FEEDS) {
  if (!names.has(name)) { console.log(`skip     "${name}" — not in the directory`); continue; }
  if (ATS_STUDIOS[name]) { console.log(`skip     "${name}" — already has a feed (${ATS_STUDIOS[name].platform}:${ATS_STUDIOS[name].slug})`); continue; }
  adds.push([name, slug]);
  console.log(`ADD FEED "${name}" → workday:${slug}`);
}
console.log(`\n${adds.length} feed(s) to add.`);
if (!APPLY) { console.log("Preview only. Re-run with --apply to write lib/studios.js."); process.exit(0); }
if (!adds.length) process.exit(0);

const src = fs.readFileSync(S_FILE, "utf8");
const nl = src.includes("\r\n") ? "\r\n" : "\n";
const end = src.lastIndexOf("};");
if (end < 0) { console.error("studios.js has an unexpected shape — nothing written."); process.exit(1); }
const lines = ["  // ─── Workday, added by scripts/add-workday-feeds.mjs ───"]
  .concat(adds.map(([n, s]) => `  ${JSON.stringify(n)}: { platform:"workday", slug:${JSON.stringify(s)} },`));
fs.writeFileSync(S_FILE, src.slice(0, end) + lines.join(nl) + nl + src.slice(end));
console.log("Wrote lib/studios.js.");
