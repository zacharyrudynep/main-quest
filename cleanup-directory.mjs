// scripts/cleanup-directory.mjs — one-time clean-up of the studio directory + feed list,
// based on the ATS Detector scan (Dec 2026). Runs on YOUR CURRENT files, so anything you
// added through the Company Editor / ATS Detector is kept.
//
//   node scripts/cleanup-directory.mjs           → preview only (changes nothing)
//   node scripts/cleanup-directory.mjs --apply   → write lib/companiesData.js + lib/studios.js
//
// Run it from the repo root AFTER `git pull`. Every step is skipped safely if it no
// longer applies (already fixed, name not found, feed already present).
import fs from "fs";
import os from "os";
import path from "path";
import { pathToFileURL } from "url";

const APPLY = process.argv.includes("--apply");
const ROOT = process.cwd();
const C_FILE = path.join(ROOT, "lib", "companiesData.js");
const S_FILE = path.join(ROOT, "lib", "studios.js");
const G_FILE = path.join(ROOT, "lib", "companyFileGen.js");
for (const f of [C_FILE, S_FILE, G_FILE]) {
  if (!fs.existsSync(f)) { console.error(`Can't find ${path.relative(ROOT, f)} — run this from the main-quest folder.`); process.exit(1); }
}

// Load the ES-module data files regardless of package.json "type" (copy to .mjs first).
async function load(file) {
  const tmp = path.join(os.tmpdir(), `mq_cleanup_${process.pid}_${path.basename(file, ".js")}.mjs`);
  fs.writeFileSync(tmp, fs.readFileSync(file, "utf8"));
  try { return await import(pathToFileURL(tmp).href + `?t=${Date.now()}`); } finally { try { fs.unlinkSync(tmp); } catch (e) {} }
}
const { COMPANIES_DATA } = await load(C_FILE);
const { ATS_STUDIOS } = await load(S_FILE);
const { generateCompaniesData } = await load(G_FILE);

// ───────────────────────────── the plan ─────────────────────────────
// 1) Broken rows (scraping leftovers, not studios).
const REMOVE = [
  "- https://playrix.com/job/open",
  "Industry tier - indie",
  "- https://www.104.com.tw/company/b864c0o#info06",
  "Register interest",
];
// 2) Typos / spelling variants → one name. Rows in OTHER regions are kept as extra
//    offices of the same studio; an exact duplicate in the SAME region is dropped.
const RENAME = {
  "Cryetk": "Crytek",                         // also matches the existing "Crytek" feed
  "Brainum": "Brainium",
  "Infinityward": "Infinity Ward",
  "Hyper Beard": "HyperBeard",
  "Unfrozen Studios": "Unfrozen Studio",
  "Massive Monsters": "Massive Monster",
  "Hero Craft": "HeroCraft",
  "Retro Style Games": "RetroStyle Games",
  "Venom Studio": "Veom Studio",
  "Fire Fly Studios": "Firefly Studios",
  "Sansoft Games": "Sandsoft Games",
  "Atomic Theory(Rocket Science)": "Atomic Theory",
  "Stillfront": "Stillfront Group",
  "Big Point": "Bigpoint",                    // existing "Bigpoint" feed
  "Pop Cap": "PopCap",
  "Popcap": "PopCap",
};
// 3) Field fixes.
const URL_FIX = { "Brainium": "https://brainium.com/careers/" };
// 4) Feed names that don't match the directory spelling → rename the FEED key.
const FEED_RENAME = { "Com2Us": "Com2us", "Golf Plus": "Golf+" };
// 5) New feeds (only added if the studio exists in the directory and has no feed yet).
const ADD_FEEDS = [
  // verified by the ATS Detector — boards with open jobs
  ["Hyperhug", "ashby", "hyperhug"],
  ["Streamline Studios", "bamboohr", "streamlinestudios"],
  ["ARVORE", "bamboohr", "arvore"],
  ["NEOWIZ", "lever", "neowiz"],
  ["Pearl Abyss", "breezy", "pearl-abyss-america"],
  ["Lucid Dream", "bamboohr", "luciddreamvr"],
  ["Ironhide Game Studio", "bamboohr", "igs"],
  ["DECA Games", "breezy", "deca-games"],
  ["Ares Interactive", "rippling", "ares-interactive-careers"],
  ["Squanch Games", "rippling", "squanchgames"],
  ["Eleventh Hour Games", "greenhouse", "eleventhhourgames"],
  ["Zaibatsu Interactive", "teamtailor", "zaibatsuinteractiveoy"],
  ["Stillfront Group", "teamtailor", "stillfrontgroup"],
  // verified boards, empty today (fill in when they post)
  ["Cold Iron Studios", "breezy", "cold-iron-studios"],
  ["Play Studios", "jobvite", "playstudios-inc"],
  ["Wildflower Games", "breezy", "wildflower-interactive"],
  ["WhiteMoon Dreams", "applytojob", "whitemoondreams"],
  ["Perfect Garbage Studios", "applytojob", "shapeshiftergames"],
  ["Arrow International Inc", "paylocity", "ad64dc7e-43e1-4995-a02e-baae7363f9ea"],
  ["Dark Slope", "bamboohr", "darkslope"],
  ["Weta Workshop", "teamtailor", "wetaworkshop"],
  ["Bongfish", "personio", "bongfish"],
  ["Tera Vision Games", "bamboohr", "teravisiongames"],
  ["Nanobit", "bamboohr", "nanobit"],
  ["Starberry Games", "breezy", "starberry"],
  // HRMOS (Japan) — new adapter
  ["Game Freak", "hrmos", "gamefreak"],
  ["Cygames", "hrmos", "cygames"],
  ["GungHo", "hrmos", "gungho"],
  ["COLOPL", "hrmos", "colopl"],
  ["Spike Chunsoft", "hrmos", "spchun"],
  ["Cave", "hrmos", "cave"],
  ["Silicon Studio", "hrmos", "siliconstudiohr"],
  ["Dimps", "hrmos", "dimps"],
  ["Bandai Namco ACES", "hrmos", "bnaces"],
  ["F4samurai", "hrmos", "f4-recruit"],
  ["Now Production", "hrmos", "nowproduction"],
  ["Happinet", "hrmos", "happinet"],
  ["Wright Flyer Studio", "hrmos", "wfs"],
  // Recruitee on the studio's own careers domain — new adapter
  ["Dovetail Games", "recruitee", "careers.dovetailgames.com"],
  ["CipSoft", "recruitee", "karriere.cipsoft.com"],
  ["Ancient Gaming", "recruitee", "careers.ancient.gg"],
];

// ───────────────────────────── apply to the tree ─────────────────────────────
const log = [];
const tree = JSON.parse(JSON.stringify(COMPANIES_DATA));
const studios = { ...ATS_STUDIOS };
const studioRenames = {}; // feed key renames to apply textually

for (const [country, regions] of Object.entries(tree)) {
  for (const [region, list] of Object.entries(regions)) {
    const out = [];
    for (const co of list) {
      if (REMOVE.includes(co.name)) { log.push(`REMOVE   "${co.name}" (${country} / ${region})`); continue; }
      const to = RENAME[co.name];
      if (to) {
        if (list.some((x) => x !== co && x.name === to) || out.some((x) => x.name === to)) {
          log.push(`MERGE    "${co.name}" → already listed as "${to}" in ${country} / ${region} — duplicate row dropped`);
          continue;
        }
        log.push(`RENAME   "${co.name}" → "${to}" (${country} / ${region})`);
        if (studios[co.name] && !studios[to]) studioRenames[co.name] = to;
        co.name = to;
      }
      if (URL_FIX[co.name] && co.url !== URL_FIX[co.name]) { log.push(`URL      "${co.name}": ${co.url} → ${URL_FIX[co.name]}`); co.url = URL_FIX[co.name]; }
      out.push(co);
    }
    regions[region] = out;
  }
}
const dirNames = new Set();
for (const regions of Object.values(tree)) for (const list of Object.values(regions)) for (const c of list) dirNames.add(c.name);

for (const [from, to] of Object.entries(FEED_RENAME)) {
  if (studios[from] && !studios[to] && dirNames.has(to)) { studioRenames[from] = to; }
}
for (const [from, to] of Object.entries(studioRenames)) {
  log.push(`FEED KEY "${from}" → "${to}" (matches the directory spelling)`);
  studios[to] = studios[from]; delete studios[from];
}
const adds = [];
for (const [name, platform, slug] of ADD_FEEDS) {
  if (!dirNames.has(name)) { log.push(`skip     feed for "${name}" — not in the directory`); continue; }
  if (studios[name]) { continue; } // already has a feed (e.g. added via the ATS Detector)
  studios[name] = { platform, slug };
  adds.push([name, platform, slug]);
  log.push(`ADD FEED "${name}" → ${platform}:${slug}`);
}

// ───────────────────────────── report / write ─────────────────────────────
console.log(log.length ? log.join("\n") : "Nothing to change — already clean.");
console.log(`\n${log.filter((l) => !l.startsWith("skip")).length} change(s).`);
if (!APPLY) { console.log("Preview only. Re-run with --apply to write the files."); process.exit(0); }
if (!log.some((l) => !l.startsWith("skip"))) process.exit(0);

const eol = (s) => (s.includes("\r\n") ? "\r\n" : "\n");
// companiesData.js: regenerate with the same generator the Company Editor uses.
const cOrig = fs.readFileSync(C_FILE, "utf8");
const cNew = generateCompaniesData(tree).replace(/\r?\n/g, eol(cOrig));
const cCheck = cNew.includes("export const COMPANIES_DATA") && dirNames.size > 100;
if (!cCheck) { console.error("Sanity check failed — nothing written."); process.exit(1); }

// studios.js: small text edits (keeps your file's order/layout).
const sOrig = fs.readFileSync(S_FILE, "utf8");
let sNew = sOrig;
for (const [from, to] of Object.entries(studioRenames)) {
  const keyRe = new RegExp(`(^\\s*)"${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"(\\s*:)`, "m");
  if (!keyRe.test(sNew)) { console.error(`Couldn't find feed "${from}" in studios.js — nothing written.`); process.exit(1); }
  sNew = sNew.replace(keyRe, `$1"${to.replace(/"/g, '\\"')}"$2`);
}
if (adds.length) {
  const nl = eol(sOrig);
  const lines = [`  // ─── added by scripts/cleanup-directory.mjs ───`]
    .concat(adds.map(([n, p, s]) => `  ${JSON.stringify(n)}: { platform:${JSON.stringify(p)}, slug:${JSON.stringify(s)} },`));
  const end = sNew.lastIndexOf("};");
  if (end < 0) { console.error("studios.js has an unexpected shape — nothing written."); process.exit(1); }
  sNew = sNew.slice(0, end) + lines.join(nl) + nl + sNew.slice(end);
}
fs.writeFileSync(C_FILE, cNew);
fs.writeFileSync(S_FILE, sNew);
console.log("\nWrote lib/companiesData.js and lib/studios.js.");
