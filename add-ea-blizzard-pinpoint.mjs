// scripts/add-ea-blizzard-pinpoint.mjs — wire up the three new platforms (Dec 2026):
//   • EA's careers site (Avature) — one board split across EA's studios
//   • Blizzard's careers site (Phenom)
//   • Pinpoint boards (Pipeworks, AppQuantum, Alta Reality)
//
//   node scripts/add-ea-blizzard-pinpoint.mjs           → preview only
//   node scripts/add-ea-blizzard-pinpoint.mjs --apply   → write lib/companiesData.js + lib/studios.js
//
// Run from the repo root after `git pull`. Safe to run again: existing feeds are never
// changed and finished steps are skipped.
import fs from "fs";
import os from "os";
import path from "path";
import { pathToFileURL } from "url";

const APPLY = process.argv.includes("--apply");
const ROOT = process.cwd();
const C_FILE = path.join(ROOT, "lib", "companiesData.js");
const S_FILE = path.join(ROOT, "lib", "studios.js");
const G_FILE = path.join(ROOT, "lib", "companyFileGen.js");
for (const f of [C_FILE, S_FILE, G_FILE]) if (!fs.existsSync(f)) { console.error(`Can't find ${path.relative(ROOT, f)} — run this from the main-quest folder.`); process.exit(1); }

async function load(file) {
  const tmp = path.join(os.tmpdir(), `mq_eab_${process.pid}_${path.basename(file, ".js")}.mjs`);
  fs.writeFileSync(tmp, fs.readFileSync(file, "utf8"));
  try { return await import(pathToFileURL(tmp).href + `?t=${Date.now()}`); } finally { try { fs.unlinkSync(tmp); } catch (e) {} }
}
const { COMPANIES_DATA } = await load(C_FILE);
const { ATS_STUDIOS } = await load(S_FILE);
const { generateCompaniesData } = await load(G_FILE);

const EA_JOBS = "https://jobs.ea.com/en_US/careers/Home";
const EA_BOARD = "jobs.ea.com/en_US/careers/Home";

// ── directory fixes ──
const ADD_COMPANY = { country: "United States", region: "California",
  entry: { name: "Electronic Arts", url: EA_JOBS, email: null, contact: null, tier: "AAA" } };
const RENAME = { "Firemokeys": "Firemonkeys" };
const URL_FIX = { "Respawn Entertainment": EA_JOBS, "Tracktwenty Studio": EA_JOBS }; // old links 404

// ── feeds ── EA board: "Electronic Arts" FIRST so corporate/unlabelled roles land there.
// Each EA job carries its department ("EA Studios - Respawn", "EA Studios - SPORTS"…),
// which the board uses to file it under the matching studio.
const FEEDS = [
  ["Electronic Arts", "avature", EA_BOARD],
  ["EA Sports", "avature", EA_BOARD],
  ["Respawn Entertainment", "avature", EA_BOARD],
  ["Motive", "avature", EA_BOARD],
  ["DICE", "avature", EA_BOARD],
  ["Playdemic", "avature", EA_BOARD],
  ["Frostbite", "avature", EA_BOARD],
  ["Ripple Effect", "avature", EA_BOARD],
  ["Codemasters", "avature", EA_BOARD],
  ["Maxis Studios", "avature", EA_BOARD],
  ["BioWare", "avature", EA_BOARD],
  ["PopCap", "avature", EA_BOARD],
  ["Firemonkeys", "avature", EA_BOARD],
  ["Capital Games", "avature", EA_BOARD],
  ["Metalhead", "avature", EA_BOARD],
  ["Tracktwenty Studio", "avature", EA_BOARD],
  ["Blizzard Entertainment", "phenom", "careers.blizzard.com/global/en"],
  ["Pipeworks", "pinpoint", "pipeworks"],
  ["AppQuantum", "pinpoint", "appquantum"],
  ["Alta Reality", "pinpoint", "altavr"],
];

const log = [];
const tree = JSON.parse(JSON.stringify(COMPANIES_DATA));
let dirChanged = false;
const allNames = () => { const s = new Set(); for (const r of Object.values(tree)) for (const l of Object.values(r)) for (const c of l) s.add(c.name); return s; };

// 1) add Electronic Arts
if (!allNames().has(ADD_COMPANY.entry.name)) {
  const region = tree[ADD_COMPANY.country] && tree[ADD_COMPANY.country][ADD_COMPANY.region];
  if (Array.isArray(region)) { region.push({ ...ADD_COMPANY.entry }); dirChanged = true; log.push(`ADD      company "${ADD_COMPANY.entry.name}" (${ADD_COMPANY.country} / ${ADD_COMPANY.region})`); }
  else log.push(`skip     couldn't find ${ADD_COMPANY.country} / ${ADD_COMPANY.region} to add "${ADD_COMPANY.entry.name}"`);
}
// 2) renames + URL fixes
const feedRenames = {};
for (const regions of Object.values(tree)) for (const list of Object.values(regions)) for (const c of list) {
  if (RENAME[c.name]) {
    log.push(`RENAME   "${c.name}" → "${RENAME[c.name]}"`);
    if (ATS_STUDIOS[c.name] && !ATS_STUDIOS[RENAME[c.name]]) feedRenames[c.name] = RENAME[c.name];
    c.name = RENAME[c.name]; dirChanged = true;
  }
  if (URL_FIX[c.name] && c.url !== URL_FIX[c.name]) { log.push(`URL      "${c.name}": ${c.url} → ${URL_FIX[c.name]}`); c.url = URL_FIX[c.name]; dirChanged = true; }
}
// 3) feeds
const names = allNames();
const studios = { ...ATS_STUDIOS };
for (const [from, to] of Object.entries(feedRenames)) { studios[to] = studios[from]; delete studios[from]; log.push(`FEED KEY "${from}" → "${to}"`); }
const adds = [];
for (const [name, platform, slug] of FEEDS) {
  if (!names.has(name)) { log.push(`skip     "${name}" — not in the directory`); continue; }
  if (studios[name]) { log.push(`skip     "${name}" — already has a feed (${studios[name].platform}:${studios[name].slug})`); continue; }
  studios[name] = { platform, slug }; adds.push([name, platform, slug]);
  log.push(`ADD FEED "${name}" → ${platform}:${slug}`);
}

console.log(log.join("\n"));
const changes = log.filter((l) => !l.startsWith("skip")).length;
console.log(`\n${changes} change(s).`);
if (!APPLY) { console.log("Preview only. Re-run with --apply to write the files."); process.exit(0); }
if (!changes) process.exit(0);

const eol = (s) => (s.includes("\r\n") ? "\r\n" : "\n");
if (dirChanged) {
  const orig = fs.readFileSync(C_FILE, "utf8");
  fs.writeFileSync(C_FILE, generateCompaniesData(tree).replace(/\r?\n/g, eol(orig)));
  console.log("Wrote lib/companiesData.js.");
}
let s = fs.readFileSync(S_FILE, "utf8");
for (const [from, to] of Object.entries(feedRenames)) {
  const re = new RegExp(`(^\\s*)"${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"(\\s*:)`, "m");
  s = s.replace(re, `$1"${to}"$2`);
}
if (adds.length) {
  const nl = eol(s);
  const end = s.lastIndexOf("};");
  if (end < 0) { console.error("studios.js has an unexpected shape — feeds not written."); process.exit(1); }
  const lines = ["  // ─── EA (Avature), Blizzard (Phenom), Pinpoint — added by scripts/add-ea-blizzard-pinpoint.mjs ───"]
    .concat(adds.map(([n, p, sl]) => `  ${JSON.stringify(n)}: { platform:${JSON.stringify(p)}, slug:${JSON.stringify(sl)} },`));
  s = s.slice(0, end) + lines.join(nl) + nl + s.slice(end);
}
fs.writeFileSync(S_FILE, s);
console.log("Wrote lib/studios.js.");
