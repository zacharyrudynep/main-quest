// scripts/sync-from-spreadsheet.mjs — bring the site's company directory in line with
// Game_Company_Information.xlsx (Dec 2026). Only fills gaps and fixes things checked live;
// it never overwrites a value you've set on the site, except the malformed emails listed
// under "fixes" (site has text like "resume and portfolio" in the email field).
//
//   node scripts/sync-from-spreadsheet.mjs                 → preview only
//   node scripts/sync-from-spreadsheet.mjs --apply         → write lib/companiesData.js + lib/studios.js
//   node scripts/sync-from-spreadsheet.mjs --offices       → also add the ~690 offices that are
//                                                            in the spreadsheet but not on the site
//
// Put this file and spreadsheet-sync.json in main-quest\scripts\ and run it after `git pull`. Safe to run again: finished steps are skipped.
import fs from "fs";
import os from "os";
import path from "path";
import { pathToFileURL, fileURLToPath } from "url";

const APPLY = process.argv.includes("--apply");
const OFFICES = process.argv.includes("--offices");
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");   // repo root = the folder above scripts\
const C_FILE = path.join(ROOT, "lib", "companiesData.js");
const S_FILE = path.join(ROOT, "lib", "studios.js");
const G_FILE = path.join(ROOT, "lib", "companyFileGen.js");
const D_FILE = path.join(HERE, "spreadsheet-sync.json");   // sits next to this script
for (const f of [C_FILE, S_FILE, G_FILE, D_FILE]) if (!fs.existsSync(f)) { console.error(`Can't find ${path.relative(ROOT, f)} — put this script in main-quest\\scripts\\ (with spreadsheet-sync.json next to it).`); process.exit(1); }

async function load(file) {
  const tmp = path.join(os.tmpdir(), `mq_sync_${process.pid}_${path.basename(file, ".js")}.mjs`);
  fs.writeFileSync(tmp, fs.readFileSync(file, "utf8"));
  try { return await import(pathToFileURL(tmp).href + `?t=${Date.now()}`); } finally { try { fs.unlinkSync(tmp); } catch (e) {} }
}
const { COMPANIES_DATA } = await load(C_FILE);
const { ATS_STUDIOS } = await load(S_FILE);
const { generateCompaniesData } = await load(G_FILE);
const DATA = JSON.parse(fs.readFileSync(D_FILE, "utf8"));

// ── one-off directory fixes ──
// "Electronic Arts" was a duplicate of the existing "EA" company → drop it, keep its feed under "EA".
// "Take 2 Interactive" offices are the same company as "Take-Two Interactive".
const REMOVE = ["Electronic Arts"];
const RENAME = { "Take 2 Interactive": "Take-Two Interactive" };
const FEED_KEY_RENAME = { "Electronic Arts": "EA" };
// feeds whose slug was wrong (checked on /verify, Dec 12)
const FEED_FIX = {
  "Puzzle Cats": { platform: "breezy", slug: "puzzle-cats" },           // was puzzy-cats (invalid)
  "Arcanaut Studios": { platform: "applytojob", slug: "arcanautstudios" }, // was acrcanautstudios (typo)
};
// new feeds from the spreadsheet, each checked live on /verify (Dec 12)
const FEED_ADD = [
  ["Fanatee", "lever", "fanatee"],                          // 7 jobs
  ["Level", "ashby", "level"],                              // 21 jobs
  ["Blind Squirrel Games", "rippling", "blind-squirrel-games"], // 18 jobs
  ["2k Play", "greenhouse", "2k"],                          // shares the 2K board with 2k Games / 2k Sports Lab
  ["DMM Games", "hrmos", "dmm-recruit"],                    // 1 job
  ["Pong Studio", "rippling", "pong-game-studios"],         // valid board, 0 jobs today
  ["Reforged Studios", "bamboohr", "reforgedstudios"],      // valid board, 0 jobs today
];

const tree = JSON.parse(JSON.stringify(COMPANIES_DATA));
const log = [];
const skips = [];
let dirChanged = false;
const rows = () => { const out = []; for (const [country, regions] of Object.entries(tree)) for (const [region, list] of Object.entries(regions)) for (const c of list) out.push({ country, region, list, c }); return out; };
const names = () => new Set(rows().map((r) => r.c.name));
const empty = (v) => v === undefined || v === null || v === "" || v === false;

// 1) removals + renames
for (const [country, regions] of Object.entries(tree)) for (const [region, list] of Object.entries(regions)) {
  for (let i = list.length - 1; i >= 0; i--) if (REMOVE.includes(list[i].name)) { log.push(`REMOVE   "${list[i].name}" (${country} / ${region})`); list.splice(i, 1); dirChanged = true; }
  for (let i = list.length - 1; i >= 0; i--) {
    const to = RENAME[list[i].name];
    if (!to) continue;
    if (list.some((o) => o.name === to)) { log.push(`MERGE    "${list[i].name}" into existing "${to}" (${country} / ${region})`); list.splice(i, 1); }
    else { log.push(`RENAME   "${list[i].name}" → "${to}" (${country} / ${region})`); list[i].name = to; }
    dirChanged = true;
  }
}

// 2) industry tiers — only for companies with no tier on any office
const tiered = new Set(rows().filter((r) => !empty(r.c.tier)).map((r) => r.c.name));
let tierCount = 0;
for (const [name, tier] of Object.entries(DATA.tiers)) {
  if (tiered.has(name)) continue;
  const hit = rows().filter((r) => r.c.name === name);
  if (!hit.length) { skips.push(`tier: "${name}" not in the directory`); continue; }
  for (const r of hit) r.c.tier = tier;
  tierCount++; dirChanged = true;
}
if (tierCount) log.push(`TIER     set an industry tier on ${tierCount} companies that had none`);

// 3) blank fields filled from the spreadsheet; malformed emails fixed; dead careers links replaced
const find = (n, country, region) => ((tree[country] || {})[region] || []).find((c) => c.name === n);
let fillCount = 0;
for (const f of DATA.fills) {
  const c = find(f.name, f.country, f.region);
  if (!c) { skips.push(`fill: "${f.name}" (${f.country} / ${f.region}) not found`); continue; }
  if (!empty(c[f.field])) continue;
  c[f.field] = f.value; fillCount++; dirChanged = true;
}
if (fillCount) log.push(`FILL     ${fillCount} blank fields (email specifics, email-apply, contact, email, volunteer)`);
for (const f of DATA.fixes) {
  const c = find(f.name, f.country, f.region);
  if (!c || c[f.field] !== f.was) continue;
  log.push(`FIX      "${f.name}" ${f.field}: "${String(f.was).slice(0, 40)}" → ${f.value}`);
  c[f.field] = f.value; dirChanged = true;
}
for (const f of DATA.urls) {
  const c = find(f.name, f.country, f.region);
  if (!c || c.url === f.value) continue;
  log.push(`URL      "${f.name}" (${f.country} / ${f.region}): ${c.url} → ${f.value}`);
  c.url = f.value; dirChanged = true;
}

// 4) optional: offices that only exist in the spreadsheet
if (OFFICES) {
  let n = 0;
  for (const o of DATA.offices) {
    if (find(o.entry.name, o.country, o.region)) continue;
    tree[o.country] = tree[o.country] || {};
    tree[o.country][o.region] = tree[o.country][o.region] || [];
    tree[o.country][o.region].push({ ...o.entry });
    n++; dirChanged = true;
  }
  if (n) log.push(`OFFICE   added ${n} offices from the spreadsheet`);
}

// 5) feeds
const have = names();
const studios = { ...ATS_STUDIOS };
const keyRenames = [];
for (const [from, to] of Object.entries(FEED_KEY_RENAME)) {
  if (studios[from] && !studios[to]) { keyRenames.push([from, to]); log.push(`FEED KEY "${from}" → "${to}"`); }
}
const slugFixes = [];
for (const [name, want] of Object.entries(FEED_FIX)) {
  const cur = studios[name];
  if (cur && (cur.platform !== want.platform || cur.slug !== want.slug)) { slugFixes.push([name, cur, want]); log.push(`FEED FIX "${name}": ${cur.platform}:${cur.slug} → ${want.platform}:${want.slug}`); }
}
const adds = [];
for (const [name, platform, slug] of FEED_ADD) {
  if (!have.has(name)) { skips.push(`feed: "${name}" not in the directory`); continue; }
  if (studios[name]) continue;
  adds.push([name, platform, slug]); log.push(`ADD FEED "${name}" → ${platform}:${slug}`);
}

console.log(log.join("\n") || "Nothing to change — already in sync.");
if (skips.length) console.log(`\n(${skips.length} skipped: ${skips.slice(0, 8).join("; ")}${skips.length > 8 ? " …" : ""})`);
if (!OFFICES) console.log(`\n${DATA.offices.length} spreadsheet-only offices NOT added. Re-run with --offices to include them.`);
const changes = log.length;
if (!APPLY) { console.log(`\n${changes} change group(s). Preview only. Re-run with --apply to write the files.`); process.exit(0); }
if (!changes) process.exit(0);

const eol = (s) => (s.includes("\r\n") ? "\r\n" : "\n");
if (dirChanged) {
  const orig = fs.readFileSync(C_FILE, "utf8");
  fs.writeFileSync(C_FILE, generateCompaniesData(tree).replace(/\r?\n/g, eol(orig)));
  console.log("Wrote lib/companiesData.js.");
}
let s = fs.readFileSync(S_FILE, "utf8");
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
for (const [from, to] of keyRenames) s = s.replace(new RegExp(`(^\\s*)"${esc(from)}"(\\s*:)`, "m"), `$1"${to}"$2`);
for (const [name, cur, want] of slugFixes) {
  const re = new RegExp(`(^\\s*"${esc(name)}"\\s*:\\s*\\{[^}\\n]*?)platform:\\s*"${esc(cur.platform)}"([^}\\n]*?)slug:\\s*"${esc(cur.slug)}"`, "m");
  if (re.test(s)) s = s.replace(re, `$1platform:"${want.platform}"$2slug:"${want.slug}"`);
  else console.log(`  couldn't rewrite the "${name}" line in studios.js — fix it by hand: ${want.platform}:${want.slug}`);
}
if (adds.length) {
  const nl = eol(s);
  const end = s.lastIndexOf("};");
  if (end < 0) { console.error("studios.js has an unexpected shape — feeds not written."); process.exit(1); }
  const lines = ["  // ─── from Game_Company_Information.xlsx — added by scripts/sync-from-spreadsheet.mjs ───"]
    .concat(adds.map(([n, p, sl]) => `  ${JSON.stringify(n)}: { platform:${JSON.stringify(p)}, slug:${JSON.stringify(sl)} },`));
  s = s.slice(0, end) + lines.join(nl) + nl + s.slice(end);
}
fs.writeFileSync(S_FILE, s);
console.log("Wrote lib/studios.js.");
