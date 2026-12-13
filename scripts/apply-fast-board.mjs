// scripts/apply-fast-board.mjs — faster job-board download + "check on /verify" links.
// Run AFTER scripts/apply-ui-polish.mjs (it builds on that change).
//
//   node scripts\apply-fast-board.mjs           → preview
//   node scripts\apply-fast-board.mjs --apply   → write the files
//
// What it does
//   pages/api/jobs/cache.js
//     1. /api/jobs/cache?raw=1 sends the board as a normal gzip-compressed JSON response, so
//        the browser unpacks it natively (before: base64 text inside JSON, unpacked by hand
//        in JavaScript — ~0.35s on a fast PC, 1–2s on a phone). The old format still works.
//   pages/index.js
//     2. The board is fetched in the new format (falls back to the old one automatically).
//     3. The download also starts the moment someone signs in, instead of after the
//        sign-in checks finish.
//   pages/verify.js
//     4. /verify?slug=… fills in the slug box (Feed Health links straight to it).
//
// Put this file in main-quest\scripts\ and run it after `git pull`. Safe to run again.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const APPLY = process.argv.includes("--apply");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const F = { cache: path.join(ROOT, "pages", "api", "jobs", "cache.js"), idx: path.join(ROOT, "pages", "index.js"), verify: path.join(ROOT, "pages", "verify.js") };
for (const f of Object.values(F)) if (!fs.existsSync(f)) { console.error(`Can't find ${path.relative(ROOT, f)} — put this script in main-quest\\scripts\\.`); process.exit(1); }

const read = (f) => { const raw = fs.readFileSync(f, "utf8"); return { crlf: raw.includes("\r\n"), text: raw.replace(/\r\n/g, "\n") }; };
const write = (f, o) => fs.writeFileSync(f, o.crlf ? o.text.replace(/\n/g, "\r\n") : o.text);
const report = []; let problems = 0;
function edit(o, label, marker, find, replace) {
  if (o.text.includes(marker)) { report.push(`skip   ${label} — already applied`); return; }
  const n = typeof find === "string" ? o.text.split(find).length - 1 : (o.text.match(new RegExp(find.source, "g")) || []).length;
  if (n !== 1) { report.push(`FAIL   ${label} — expected 1 match, found ${n}. Not changed; send me this message.`); problems++; return; }
  o.text = o.text.replace(find, typeof replace === "function" ? replace : () => replace);
  report.push(`ok     ${label}`);
}

// ── pages/api/jobs/cache.js ──
const cache = read(F.cache);
edit(cache, "serve the board as plain gzip JSON (?raw=1)", "X-MQ-Fresh",
  `      if (snap && snap.gz && snap.updatedAt) {
        const ageMs = Date.now() - snap.updatedAt;`,
  `      if (snap && snap.gz && snap.updatedAt) {
        const ageMs = Date.now() - snap.updatedAt;
        // ?raw=1 → the board itself as a normal gzip-encoded JSON response: the browser
        // unpacks it natively instead of decoding base64 + gunzipping in JavaScript.
        // Freshness travels in headers (X-MQ-Fresh / X-MQ-Age).
        if (req.query && req.query.raw === "1") {
          if (ageMs >= TTL_MS) { res.setHeader("X-MQ-Fresh", "0"); return res.status(200).json({ fresh: false, note: \`stale (\${Math.round(ageMs / 1000)}s)\` }); }
          if (_rawFor !== snap.updatedAt) { _rawBuf = Buffer.from(snap.gz, "base64"); _rawFor = snap.updatedAt; }
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.setHeader("Content-Encoding", "gzip");
          res.setHeader("Vary", "Accept-Encoding");
          res.setHeader("X-MQ-Fresh", "1");
          res.setHeader("X-MQ-Age", String(ageMs));
          res.setHeader("Content-Length", String(_rawBuf.length));
          return res.status(200).end(_rawBuf);
        }`);
edit(cache, "raw buffer cache variables", "let _rawBuf",
  `let _fbCheckedAt = 0;   // last time we attempted the Supabase fallback`,
  `let _fbCheckedAt = 0;   // last time we attempted the Supabase fallback
let _rawBuf = null, _rawFor = 0; // decoded gzip bytes of the current snapshot (for ?raw=1)`);

// ── pages/index.js ──
const idx = read(F.idx);
if (!idx.text.includes("__mqCachePrefetch")) { report.push("FAIL   pages/index.js — run scripts\\apply-ui-polish.mjs --apply first"); problems++; }
else {
  edit(idx, "board download helper (new format, old as fallback)", "async function _mqFetchBoard(",
    `let __mqCachePrefetch=null;`,
    `let __mqCachePrefetch=null;
// Fetch the board snapshot: a company → jobs map, or null if there isn't a fresh one.
// New servers send it as plain gzip JSON (the browser unpacks it natively); older ones send
// base64 inside JSON, which still works.
async function _mqFetchBoard(signal){
  try{
    const r=await fetch("/api/jobs/cache?raw=1",signal?{signal}:undefined);
    if(!r.ok) return null;
    if(r.headers.get("x-mq-fresh")==="1") return await r.json();
    const cj=await r.json().catch(()=>null);
    if(cj&&cj.fresh&&cj.gz) return await _ungzB64(cj.gz);
  }catch(e){}
  return null;
}
function _mqStartBoardDownload(){ if(!__mqCachePrefetch) __mqCachePrefetch=_mqFetchBoard(); }`);
  edit(idx, "early download uses the new format", "__mqCachePrefetch=_mqFetchBoard();\n  }catch",
    `    if(likely) __mqCachePrefetch=fetch("/api/jobs/cache").then(r=>r.ok?r.json():null).catch(()=>null);
  }catch`,
    `    if(likely) __mqCachePrefetch=_mqFetchBoard();
  }catch`);
  edit(idx, "board load uses the new format", "const jobs=(pre&&await pre)||await _mqFetchBoard(signal);",
    /        const pre=__mqCachePrefetch; __mqCachePrefetch=null;\n        const cj=\(pre&&await pre\)\|\|await \(await fetch\("\/api\/jobs\/cache",\{signal\}\)\)\.json\(\);\n        if\(cj&&cj\.fresh&&cj\.gz\)\{\n          const jobs=await _ungzB64\(cj\.gz\);\n          if\(jobs&&Object\.keys\(jobs\)\.length>0\)\{\n([\s\S]*?)\n          \}\n        \}\n/,
    (m, body) => `        const pre=__mqCachePrefetch; __mqCachePrefetch=null;
        const jobs=(pre&&await pre)||await _mqFetchBoard(signal);
        {
          if(jobs&&Object.keys(jobs).length>0){
${body}
          }
        }
`);
  edit(idx, "start the download as soon as someone signs in", "_mqStartBoardDownload(); if(await banGate())",
    `  const login=async u=>{ if(await banGate())return; setUser(u); };`,
    `  const login=async u=>{ _mqStartBoardDownload(); if(await banGate())return; setUser(u); };`);
}

// ── pages/verify.js ──
const ver = read(F.verify);
edit(ver, "/verify?slug=… fills in the slug", "prefill from ?slug=",
  `  const [testing, setTesting] = useState(false);`,
  `  const [testing, setTesting] = useState(false);
  // prefill from ?slug= (Feed Health links here)
  useEffect(() => { try { const s = new URLSearchParams(window.location.search).get("slug"); if (s) setSlug(s); } catch (e) {} }, []);`);

console.log(report.join("\n"));
if (problems) { console.log(`\n${problems} edit(s) couldn't be applied — nothing was written. Send me the FAIL lines above.`); process.exit(1); }
if (!APPLY) { console.log("\nPreview only. Re-run with --apply to write the files."); process.exit(0); }
write(F.cache, cache); write(F.idx, idx); write(F.verify, ver);
console.log("\nWrote pages/api/jobs/cache.js, pages/index.js and pages/verify.js.");
