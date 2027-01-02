// apply-resume-look.mjs — connects "tailored resume keeps the look of your own file" to the site.
// Run from the repo folder, AFTER copying the new files:
//   node "%USERPROFILE%\Downloads\apply-resume-look.mjs"          → preview
//   node "%USERPROFILE%\Downloads\apply-resume-look.mjs" --apply  → write
// Safe to run twice (SKIP). FAIL = something wasn't found exactly once; nothing is written.
import fs from "fs";
import path from "path";
const at = (f) => path.join(process.cwd(), ...f.split("/")), apply = process.argv.includes("--apply");
const fail = (m) => { console.log("FAIL  " + m + " — nothing written"); process.exit(1); };
if (!fs.existsSync(at("pages/index.js"))) fail("run this from your main-quest folder (pages\\index.js not found)");
for (const f of ["components/TailoredFile.js", "lib/resumeLayout.js", "lib/resumeTailor.js", "lib/savedResumes.js", "lib/pdfLayout.js", "lib/pdfText.js", "lib/docxLayout.js", "lib/textSpans.js", "pages/api/resume-file.js", "public/resume-fonts/sans-r.ttf"]) if (!fs.existsSync(at(f))) fail(`${f} is missing — copy the new files first`);

const files = {
  "pages/index.js": { done: "components/TailoredFile", edits: [
    ["import", `import { downloadResumeDocx } from "../lib/resumeDocx";`, `import { downloadResumeDocx } from "../lib/resumeDocx";\nimport TailoredFile from "../components/TailoredFile";`],
    ["upload: keep the PDF too", `      try{ await saveResumeDocx(ext===".docx" ? await toB64(file) : ""); }catch(e){}`,
      `      const keeps=(ext===".docx"||ext===".pdf")&&file.size<=4.4*1024*1024;\n      const stored=await saveResumeDocx(keeps ? await toB64(file) : "");`],
    ["upload: comment", `      // Store the .docx server-side for formatting-preserving tailoring; clear any stale one\n      // when the new upload isn't a .docx.\n`, `      // Store the file itself server-side so a tailored resume can keep its look; clear any older\n      // one when this upload can't be kept (.txt, or too big).\n`],
    ["upload: say when it wasn't kept", `setPs("done");setMsg("Resume text extracted! Review and edit the fields below.");`, `setPs("done");setMsg("Resume text extracted! Review and edit the fields below.");\n      setLookNote(keeps&&stored?"":(ext===".docx"||ext===".pdf")?(keeps?"Your details were filled in, but we couldn't store the file itself. Upload it again so tailored versions keep its look.":"This file is over 4.4 MB, so tailored versions will use a plain layout. Upload a smaller copy to keep its look."):"Tailored versions of this file will use a plain layout. Upload a PDF or Word (.docx) copy to keep its look.");`],
    ["upload: note state", `  const [msg,setMsg]=useState("");\n  const fileRef=useRef(null);\n\n  const toB64=`, `  const [msg,setMsg]=useState("");\n  const [lookNote,setLookNote]=useState("");\n  const fileRef=useRef(null);\n\n  const toB64=`],
    ["upload: report success", `if(!tk)return; await fetch("/api/profile/resume-docx",{method:"POST",headers:{"Content-Type":"application/json",Authorization:\`Bearer \${tk}\`},body:JSON.stringify({docxB64:b64||""})}); }catch(e){} };`, `if(!tk)return false; const r=await fetch("/api/profile/resume-docx",{method:"POST",headers:{"Content-Type":"application/json",Authorization:\`Bearer \${tk}\`},body:JSON.stringify({docxB64:b64||""})}); return r.ok; }catch(e){ return false; } };`],
    ["upload: wording", `Everything is processed in your browser — review and edit below. <span style={{color:"rgba(201,168,76,.75)"}}>Tip: upload a <b>.docx</b> to keep your exact formatting when you tailor it for a job with AI.</span></p>`, `Review and edit below. <span style={{color:"rgba(201,168,76,.75)"}}>PDF and Word (.docx) files are stored privately with your account, so resumes you tailor with AI keep your exact fonts and layout.</span></p>\n    {lookNote&&<p style={{fontSize:11.5,color:"#e8a070",marginBottom:12,lineHeight:1.5}}>{lookNote}</p>}`],
    ["tailor: state", `  const [docxB64,setDocxB64]=useState(null);\n  const [edited,setEdited]=useState("");`, `  const [file,setFile]=useState(null); // {hash,kind,blocks,edits,savedId}: the result keeps the user's own design\n  const [kept,setKept]=useState(false); // saved to Generated Resumes?\n  const [hasFile,setHasFile]=useState(true);\n  const [edited,setEdited]=useState("");`],
    ["tailor: is the file on hand", `if(typeof j.remaining==="number")setRemaining(j.remaining); }catch(e){} })(); },[open]);`, `if(typeof j.remaining==="number")setRemaining(j.remaining); if(j.hasFile===false)setHasFile(false); }catch(e){} })(); },[open]);`],
    ["tailor: background result", `setMd(rez.resume||"");if(rez.docxB64)setDocxB64(rez.docxB64);setBusy(false);`, `if(rez.edits)setFile(rez);setMd(rez.resume||"");setBusy(false);`],
    ["tailor: tracking 1", `formatted:!!rez.docxB64}`, `formatted:!!rez.edits}`],
    ["tailor: reset", `setBusy(true);setErr("");setMd(null);setDocxB64(null);`, `setBusy(true);setErr("");setMd(null);setFile(null);`],
    ["tailor: result", `setMd(j.resume);if(j.docxB64)setDocxB64(j.docxB64);`, `if(j.edits)setFile(j);setKept(!!j.savedId);setMd(j.resume);`],
    ["tailor: tracking 2", `formatted:!!j.docxB64}`, `formatted:!!j.edits}`],
    ["tailor: plain download", `    if(docxB64&&unedited){ // untouched + we have the format-preserving file → download the real one\n      try{const bin=atob(docxB64);const arr=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)arr[i]=bin.charCodeAt(i);const blob=new Blob([arr],{type:"application/vnd.openxmlformats-officedocument.wordprocessingml.document"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=fn;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);return;}catch(e){}\n    }\n    downloadResumeDocx(edited||md,fn); // edited (or fallback) → build a clean docx`, `    downloadResumeDocx(edited||md,fn); // no usable file → build a clean docx`],
    ["tailor: hint before running", `      {remaining===0&&<div style={{fontSize:10,color:"#e0705a",lineHeight:1.4,marginBottom:6}}>`, `      {!hasFile&&!busy&&<div style={{fontSize:10.5,color:"#e8a070",lineHeight:1.5,marginBottom:8}}>Want it back in your own design? Upload your resume again in Account → Resume (PDF or Word) first. Otherwise you'll get a plain layout.</div>}\n      {remaining===0&&<div style={{fontSize:10,color:"#e0705a",lineHeight:1.4,marginBottom:6}}>`],
    ["tailor: editor start", `      <div style={{marginBottom:12}}>\n        <div style={{fontSize:10,color:"rgba(244,237,216,.5)",marginBottom:7}}>Additions are `, `      {file?<TailoredFile key={file.savedId||file.hash} hash={file.hash} kind={file.kind} blocks={file.blocks} edits={file.edits} wide={wide} getToken={_resumeToken} name={_resumeFileName(job)} onSave={file.savedId?((e,t)=>_saveResumeEdits(file.savedId,e,t)):undefined}/>:<><div style={{marginBottom:12}}>\n        <div style={{fontSize:10,color:"rgba(244,237,216,.5)",marginBottom:7}}>Additions are `],
    ["tailor: editor end", `      <button onClick={dl} style={primaryBtn}>⤓ Download {docxB64&&unedited?"— keeps your original formatting":(unedited?"tailored resume (.docx)":"with your edits (.docx)")}</button>`, `      <button onClick={dl} style={primaryBtn}>⤓ Download {unedited?"tailored resume (.docx)":"with your edits (.docx)"}</button></>}`],
    ["tailor: saved note", `Not saved anywhere — download to keep it. Always review`, `{kept?"Also kept in Saved → Generated Resumes. ":"Download it to keep it. "}Always review`],
    ["helpers", `function TailorResume({job,profile,missingSkills,wide}){`, `const _resumeToken=async()=>{ const {data}=await supabase.auth.getSession(); return data&&data.session&&data.session.access_token; };\nconst _resumeFileName=(j)=>{ const safe=(s)=>String(s||"").replace(/[^a-z0-9]+/gi,"_").replace(/^_|_$/g,""); return \`\${safe(j.company)}_\${safe(j.title)}_resume\`.slice(0,84); };\nconst _saveResumeEdits=async(id,edits,resumeText)=>{ const tk=await _resumeToken(); const r=await fetch("/api/resumes",{method:"PATCH",headers:{"Content-Type":"application/json",Authorization:\`Bearer \${tk}\`},body:JSON.stringify({id,edits,resumeText})}); return r.ok; };\nfunction TailorResume({job,profile,missingSkills,wide}){`],
    ["saved: editor start", `      <div style={{fontSize:11,color:"rgba(244,237,216,.45)",marginBottom:8,lineHeight:1.5}}>Edit your saved resume below, then download. Edits save to your account.</div>`, `      {sel.source_hash?<TailoredFile key={sel.id} hash={sel.source_hash} edits={sel.edits} wide={!mobile} tall getToken={tokenOf} name={_resumeFileName(sel)} onSave={async(e,t)=>{ const ok=await _saveResumeEdits(sel.id,e,t); if(ok)setList(l=>(l||[]).map(x=>x.id===sel.id?{...x,edits:e,resume_text:t}:x)); return ok; }}/>:<><div style={{fontSize:11,color:"rgba(244,237,216,.45)",marginBottom:8,lineHeight:1.5}}>Edit your saved resume below, then download. Edits save to your account.</div>`],
    ["saved: editor end", `      {savedMsg&&<div style={{fontSize:11,color:"#7ecfb3",marginTop:8}}>{savedMsg}</div>}\n    </div>, document.body)}`, `      {savedMsg&&<div style={{fontSize:11,color:"#7ecfb3",marginTop:8}}>{savedMsg}</div>}</>}\n    </div>, document.body)}`],
    ["tour wording", `It rewrites inside your own .docx, keeping your formatting.`, `It rewrites inside your own PDF or Word file, keeping your design.`],
  ] },
  "pages/privacy.js": { done: "the file itself is stored", edits: [
    ["resume storage", `The extracted text may be stored in your profile so you can reuse it.</li>`, `The extracted text may be stored in your profile so you can reuse it. If you upload a PDF or Word file, the file itself is stored privately with your account so tailored resumes can keep its design. Removing your resume deletes the stored file, except for a copy kept with any tailored resumes you have saved; deleting those removes it.</li>`],
  ] },
};
const out = [];
for (const [f, { done, edits }] of Object.entries(files)) {
  const raw = fs.readFileSync(at(f), "utf8"), eol = raw.includes("\r\n") ? "\r\n" : "\n"; let s = raw.replace(/\r\n/g, "\n");
  if (s.includes(done)) { console.log(`SKIP  ${f} already done`); continue; }
  for (const [name, find, rep] of edits) { const n = s.split(find).length - 1; if (n !== 1) fail(`${f}, ${name}: found ${n} times (expected 1)`); s = s.replace(find, () => rep); console.log(`${apply ? "OK   " : "WOULD"} ${f}: ${name}`); }
  out.push([f, s.replace(/\n/g, eol)]);
}
if (!out.length) process.exit(0);
if (!apply) { console.log("PREVIEW  re-run with --apply"); process.exit(0); }
for (const [f, s] of out) fs.writeFileSync(at(f), s);
if (fs.existsSync(at("lib/docxTailor.js"))) { fs.unlinkSync(at("lib/docxTailor.js")); console.log("OK    removed lib/docxTailor.js (replaced by lib/docxLayout.js)"); }
console.log("Done");
