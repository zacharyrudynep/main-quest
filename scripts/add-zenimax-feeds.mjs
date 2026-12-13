// scripts/add-zenimax-feeds.mjs — point the ZeniMax / Bethesda studios at ZeniMax's
// careers site (careers.zenimax.com, a Phenom site — the old iCIMS and jobs.zenimax.com
// links now redirect there). One board, split per studio by the board code.
//
//   node scripts\add-zenimax-feeds.mjs           → preview only
//   node scripts\add-zenimax-feeds.mjs --apply   → write lib/studios.js
//
// Put this file in main-quest\scripts\ and run it after `git pull`. Safe to run again.
import fs from "fs";
import os from "os";
import path from "path";
import { pathToFileURL, fileURLToPath } from "url";

const APPLY = process.argv.includes("--apply");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const C_FILE = path.join(ROOT, "lib", "companiesData.js");
const S_FILE = path.join(ROOT, "lib", "studios.js");
for (const f of [C_FILE, S_FILE]) if (!fs.existsSync(f)) { console.error(`Can't find ${path.relative(ROOT, f)} — put this script in main-quest\\scripts\\.`); process.exit(1); }

async function load(file) {
  const tmp = path.join(os.tmpdir(), `mq_zmx_${process.pid}_${path.basename(file, ".js")}.mjs`);
  fs.writeFileSync(tmp, fs.readFileSync(file, "utf8"));
  try { return await import(pathToFileURL(tmp).href + `?t=${Date.now()}`); } finally { try { fs.unlinkSync(tmp); } catch (e) {} }
}
const { COMPANIES_DATA } = await load(C_FILE);
const { ATS_STUDIOS } = await load(S_FILE);

const FEED = { platform: "phenom", slug: "careers.zenimax.com/us/en" };
// "ZeniMax" catches corporate/publishing roles that name no studio.
const STUDIOS = ["ZeniMax", "Bethesda Game Studios", "Machine Games", "ZeniMax Online Studios", "Arkane Studios"];

const names = new Set();
for (const regions of Object.values(COMPANIES_DATA)) for (const list of Object.values(regions)) for (const c of list) names.add(c.name);

let s = fs.readFileSync(S_FILE, "utf8");
const nl = s.includes("\r\n") ? "\r\n" : "\n";
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const log = [], adds = [];
for (const name of STUDIOS) {
  if (!names.has(name)) { log.push(`skip     "${name}" — not in the directory`); continue; }
  const cur = ATS_STUDIOS[name];
  if (cur && cur.platform === FEED.platform && cur.slug === FEED.slug) { log.push(`skip     "${name}" — already set`); continue; }
  if (cur) {
    // replace the existing line in place
    const re = new RegExp(`^([ \\t]*)("${esc(name)}"|${/^[A-Za-z_$][\w$]*$/.test(name) ? esc(name) : "(?!)"})(\\s*:\\s*)\\{[^}\\n]*\\}`, "gm");
    if (!s.match(re)) { log.push(`CHECK    "${name}" — couldn't find its line in studios.js; set it by hand to ${FEED.platform}:${FEED.slug}`); continue; }
    s = s.replace(re, `$1$2$3{ platform:"${FEED.platform}", slug:"${FEED.slug}" }`);
    log.push(`REPOINT  "${name}": ${cur.platform}:${cur.slug} → ${FEED.platform}:${FEED.slug}`);
  } else {
    adds.push(name);
    log.push(`ADD FEED "${name}" → ${FEED.platform}:${FEED.slug}`);
  }
}
if (adds.length) {
  const end = s.lastIndexOf("};");
  if (end < 0) { console.error("studios.js has an unexpected shape — nothing written."); process.exit(1); }
  const lines = ["  // ─── ZeniMax careers site (Phenom) — added by scripts/add-zenimax-feeds.mjs ───"]
    .concat(adds.map((n) => `  ${JSON.stringify(n)}: { platform:"${FEED.platform}", slug:"${FEED.slug}" },`));
  s = s.slice(0, end) + lines.join(nl) + nl + s.slice(end);
}
console.log(log.join("\n"));
const changes = log.filter((l) => /^(REPOINT|ADD)/.test(l)).length;
if (!APPLY) { console.log(`\n${changes} change(s). Preview only. Re-run with --apply to write lib/studios.js.`); process.exit(0); }
if (!changes) process.exit(0);
fs.writeFileSync(S_FILE, s);
console.log("Wrote lib/studios.js.");
