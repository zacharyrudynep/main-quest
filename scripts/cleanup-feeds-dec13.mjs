// scripts/cleanup-feeds-dec13.mjs — small directory clean-up:
//   • "Zepto Lab" (Barcelona office) is the same company as "Zepto Labs" (Belgrade office) →
//     the Barcelona office is renamed to "Zepto Labs" (so it keeps both offices) and the
//     duplicate "Zepto Lab" feed is removed.
//   • Spin Master's feed is removed (a toy-company board with no game jobs). The company stays.
//   • Bethesda Game Studios / Machine Games: if still pointed at the MachineGames Workday
//     board, they're moved to ZeniMax's careers site (same as scripts/add-zenimax-feeds.mjs).
//
//   node scripts\cleanup-feeds-dec13.mjs           → preview
//   node scripts\cleanup-feeds-dec13.mjs --apply   → write lib/companiesData.js + lib/studios.js
// Put this file in main-quest\scripts\ and run it after `git pull`. Safe to run again.
import fs from "fs";
import os from "os";
import path from "path";
import { pathToFileURL, fileURLToPath } from "url";

const APPLY = process.argv.includes("--apply");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const C_FILE = path.join(ROOT, "lib", "companiesData.js");
const S_FILE = path.join(ROOT, "lib", "studios.js");
const G_FILE = path.join(ROOT, "lib", "companyFileGen.js");
for (const f of [C_FILE, S_FILE, G_FILE]) if (!fs.existsSync(f)) { console.error(`Can't find ${path.relative(ROOT, f)} — put this script in main-quest\\scripts\\.`); process.exit(1); }

async function load(file) {
  const tmp = path.join(os.tmpdir(), `mq_cl_${process.pid}_${path.basename(file, ".js")}.mjs`);
  fs.writeFileSync(tmp, fs.readFileSync(file, "utf8"));
  try { return await import(pathToFileURL(tmp).href + `?t=${Date.now()}`); } finally { try { fs.unlinkSync(tmp); } catch (e) {} }
}
const { COMPANIES_DATA } = await load(C_FILE);
const { ATS_STUDIOS } = await load(S_FILE);
const { generateCompaniesData } = await load(G_FILE);

const RENAME_COMPANIES = { "Zepto Lab": "Zepto Labs" };
const REMOVE_FEEDS = ["Zepto Lab", "Spin Master"];
const ZENIMAX = { platform: "phenom", slug: "careers.zenimax.com/us/en" };
const REPOINT_IF = { "Bethesda Game Studios": /Machine_Games_Careers/i, "Machine Games": /Machine_Games_Careers/i };

const log = [];
const tree = JSON.parse(JSON.stringify(COMPANIES_DATA));
let dirChanged = false;
for (const [country, regions] of Object.entries(tree)) for (const [region, list] of Object.entries(regions)) {
  for (let i = list.length - 1; i >= 0; i--) {
    const to = RENAME_COMPANIES[list[i].name];
    if (!to) continue;
    if (list.some((o) => o.name === to)) { log.push(`REMOVE   "${list[i].name}" (${country} / ${region}) — "${to}" already has this office`); list.splice(i, 1); }
    else { log.push(`RENAME   "${list[i].name}" → "${to}" (${country} / ${region})`); list[i].name = to; }
    dirChanged = true;
  }
}

let s = fs.readFileSync(S_FILE, "utf8");
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const keyRe = (name) => `("${esc(name)}"${/^[A-Za-z_$][\w$]*$/.test(name) ? `|${esc(name)}` : ""})`;
let feedChanged = false;
for (const name of REMOVE_FEEDS) {
  if (!ATS_STUDIOS[name]) continue;
  const re = new RegExp(`^[ \\t]*${keyRe(name)}\\s*:\\s*\\{[^}\\n]*\\}\\s*,?[ \\t]*(//[^\\n]*)?\\r?\\n`, "gm");
  if (!s.match(re)) { log.push(`CHECK    couldn't find the "${name}" line in studios.js — remove it by hand`); continue; }
  s = s.replace(re, ""); feedChanged = true;
  log.push(`REMOVE   feed "${name}" (${ATS_STUDIOS[name].platform}:${ATS_STUDIOS[name].slug})`);
}
for (const [name, bad] of Object.entries(REPOINT_IF)) {
  const cur = ATS_STUDIOS[name];
  if (!cur || !bad.test(cur.slug)) continue;
  const re = new RegExp(`^([ \\t]*)${keyRe(name)}(\\s*:\\s*)\\{[^}\\n]*\\}`, "gm");
  if (!s.match(re)) { log.push(`CHECK    couldn't find the "${name}" line in studios.js — set it by hand to ${ZENIMAX.platform}:${ZENIMAX.slug}`); continue; }
  s = s.replace(re, `$1$2$3{ platform:"${ZENIMAX.platform}", slug:"${ZENIMAX.slug}" }`); feedChanged = true;
  log.push(`REPOINT  "${name}": ${cur.platform}:${cur.slug} → ${ZENIMAX.platform}:${ZENIMAX.slug}`);
}

console.log(log.join("\n") || "Nothing to change — already clean.");
if (!APPLY) { console.log(`\nPreview only. Re-run with --apply to write the files.`); process.exit(0); }
if (dirChanged) { const orig = fs.readFileSync(C_FILE, "utf8"); fs.writeFileSync(C_FILE, generateCompaniesData(tree).replace(/\r?\n/g, orig.includes("\r\n") ? "\r\n" : "\n")); console.log("Wrote lib/companiesData.js."); }
if (feedChanged) { fs.writeFileSync(S_FILE, s); console.log("Wrote lib/studios.js."); }
