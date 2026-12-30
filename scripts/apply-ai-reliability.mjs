// scripts/apply-ai-reliability.mjs — pages/index.js side of "AI works every time, and you
// only pay for results you got":
//   • aiFetch(): every AI request carries a requestId and is retried automatically (same id)
//     after a timeout, a dropped connection or a "busy" answer — the server returns the
//     already-finished result for that id instead of generating and charging again.
//   • AI Apply / AI email, email template, resume tailoring and company info use aiFetch.
//   • Interview prep: when the server has to switch AI models mid-stream it sends "reset",
//     and the partial text is cleared instead of being doubled up.
// Preview: node scripts/apply-ai-reliability.mjs      Apply: node scripts/apply-ai-reliability.mjs --apply
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const file = path.join(root, "pages", "index.js");
if (!fs.existsSync(file)) { console.log("FAIL: can't find pages/index.js — put this script in the scripts folder of main-quest."); process.exit(1); }
let s = fs.readFileSync(file, "utf8");
const crlf = s.includes("\r\n"); s = s.replace(/\r\n/g, "\n");

const HELPER = `// ── AI requests that survive hiccups ──
// Adds a requestId to the JSON body and retries (same id, up to 3 tries) after a timeout,
// a dropped connection, or a "busy"/"try again" answer. The server remembers a finished
// result under that id, so a retry never generates — or charges — twice.
async function aiFetch(url,init={}){
  let body=init.body;
  const rid=(typeof crypto!=="undefined"&&crypto.randomUUID)?crypto.randomUUID():(Date.now().toString(36)+Math.random().toString(36).slice(2));
  try{ const o=JSON.parse(body||"{}"); if(o&&typeof o==="object"&&!Array.isArray(o)){ if(!o.requestId)o.requestId=rid; body=JSON.stringify(o); } }catch(e){}
  let last=null;
  for(let i=0;i<3;i++){
    const ctl=new AbortController(); const t=setTimeout(()=>ctl.abort(),110000);
    try{
      const r=await fetch(url,{...init,body,signal:init.signal||ctl.signal});
      clearTimeout(t);
      if(r.status===429||r.status>=502){
        const j=await r.clone().json().catch(()=>({}));
        const again=r.status===429?!!j.busy:(r.status!==502||!!j.retryable||!j.error||/busy|took too long|try again/i.test(j.error));
        if(again&&i<2){ last=r; await new Promise(z=>setTimeout(z,1500*(i+1))); continue; }
      }
      return r;
    }catch(e){
      clearTimeout(t);
      if(init.signal&&init.signal.aborted)throw e;
      last=e; if(i<2){ await new Promise(z=>setTimeout(z,1500*(i+1))); continue; }
      throw e;
    }
  }
  if(last&&typeof last.status==="number")return last;
  throw last||new Error("AI request failed");
}

`;
const edits = [
  { name: "aiFetch helper", done: "async function aiFetch(url,init={})", find: "// ── GEMINI AI HELPER", before: HELPER },
  { name: "AI Apply / AI email → aiFetch", done: 'await aiFetch("/api/ai/generate"', find: 'await fetch("/api/ai/generate"', replace: 'await aiFetch("/api/ai/generate"' },
  { name: "Email template → aiFetch", done: 'await aiFetch("/api/ai/email-template"', find: 'await fetch("/api/ai/email-template"', replace: 'await aiFetch("/api/ai/email-template"' },
  { name: "Resume tailor → aiFetch", done: 'await aiFetch("/api/ai/tailor-resume",{method', find: 'await fetch("/api/ai/tailor-resume",{method', replace: 'await aiFetch("/api/ai/tailor-resume",{method' },
  { name: "Company info → aiFetch", done: 'await aiFetch("/api/ai/email-company"', find: 'await fetch("/api/ai/email-company"', replace: 'await aiFetch("/api/ai/email-company"' },
  { name: "Interview prep: handle model switch (reset)", done: 'else if(ev==="reset"){', find: 'if(ev==="delta"){ acc+=obj.t||""; setText(acc); setSt("writing"); }',
    replace: 'if(ev==="delta"){ acc+=obj.t||""; setText(acc); setSt("writing"); }\n          else if(ev==="reset"){ acc=""; setText(""); }' },
];
let changed = 0, fail = false;
for (const e of edits) {
  if (s.includes(e.done)) { console.log(`SKIP  ${e.name} (already there)`); continue; }
  const n = s.split(e.find).length - 1;
  if (n !== 1) { console.log(`FAIL  ${e.name}: anchor found ${n} times`); fail = true; continue; }
  s = e.before ? s.replace(e.find, e.before + e.find) : s.replace(e.find, e.replace);
  console.log(`OK    ${e.name}`); changed++;
}
if (fail) { console.log("Nothing written."); process.exit(1); }
if (!changed) process.exit(0);
if (!process.argv.includes("--apply")) { console.log("Preview only — run again with --apply."); process.exit(0); }
fs.writeFileSync(file, crlf ? s.replace(/\n/g, "\r\n") : s);
console.log(`APPLIED ${changed} change(s) to pages/index.js.`);
