// components/TailoredFile.js — review, edit and download a tailored resume that keeps the
// user's own design. Used right after tailoring and in Saved → Generated Resumes.
import { useEffect, useMemo, useRef, useState } from "react";
import { changes } from "../lib/textSpans";

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const marked = (a, b) => (a === b ? esc(b) : changes(a, b).map((c) => (c.added ? `<span style="background:rgba(126,207,179,.22);color:#7ecfb3;border-radius:2px">${esc(c.text)}</span>` : esc(c.text))).join(""));
const TYPES = { pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
const cinzel = "'Cinzel',serif";

// One line of the resume. The text is set once; after that the browser owns it, so typing never jumps.
function Line({ b, text, bad, onText }) {
  const ref = useRef(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (ref.current) ref.current.innerHTML = marked(b.text, text); }, [b]);
  return <div style={{ display: "flex", gap: 6, marginBottom: 5 }}>
    {b.list && <span style={{ color: "rgba(201,168,76,.7)" }}>•</span>}
    <div style={{ flex: 1, minWidth: 0 }}>
      <div ref={ref} contentEditable={b.editable} suppressContentEditableWarning role={b.editable ? "textbox" : undefined} aria-label={b.editable ? "Resume line" : undefined}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } }}
        onPaste={(e) => { e.preventDefault(); document.execCommand("insertText", false, (e.clipboardData.getData("text/plain") || "").replace(/\s+/g, " ")); }}
        onInput={(e) => onText(b.id, e.currentTarget.textContent)}
        style={{ outline: "none", whiteSpace: "pre-wrap", wordBreak: "break-word", borderRadius: 4, padding: "0 2px", color: b.editable ? "rgba(244,237,216,.9)" : "rgba(244,237,216,.5)", boxShadow: bad ? "0 0 0 1px rgba(224,112,90,.8)" : "none" }} />
      {bad && <div style={{ fontSize: 9.5, color: "#e0705a", margin: "3px 2px 0" }}>{bad === "long" ? "Too long for its space on the page. Shorten it a little." : bad === "short" ? "Too short: this would leave an empty line on the page. Add a few words." : bad === "letters" ? "Uses a letter your resume's font file doesn't include. Try another word." : "This line can't be changed without breaking the layout."}</div>}
    </div>
  </div>;
}

// hash: which uploaded file. blocks: its lines (loaded here when not given). edits: { lineId: new text }.
export default function TailoredFile({ hash, kind: kind0, blocks: blocks0, edits: edits0, name, getToken, onSave, wide, tall }) {
  const [blocks, setBlocks] = useState(blocks0 || null), [kind, setKind] = useState(kind0 || "");
  const [err, setErr] = useState(""), [busy, setBusy] = useState(""), [bad, setBad] = useState({}), [note, setNote] = useState(""), [dirty, setDirty] = useState(false);
  const live = useRef({ ...(edits0 || {}) }), started = useMemo(() => ({ ...(edits0 || {}) }), [edits0]);
  const call = async (method, body) => {
    const tk = await getToken(); const r = await fetch("/api/resume-file" + (method === "GET" ? "?hash=" + encodeURIComponent(hash) : ""), { method, headers: { Authorization: `Bearer ${tk}`, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "Something went wrong. Try again."); return j;
  };
  useEffect(() => { if (blocks) return; let on = true; call("GET").then((j) => { if (on) { setBlocks(j.blocks); setKind(j.kind); } }).catch((e) => { if (on) setErr(e.message); }); return () => { on = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!blocks) return <div style={{ padding: "26px 0", textAlign: "center", fontSize: 12, color: err ? "#e0705a" : "rgba(244,237,216,.5)", fontFamily: cinzel }}>{err || "Opening your resume…"}</div>;

  const onText = (id, t) => { const b = blocks.find((x) => x.id === id), v = t.replace(/\u00a0/g, " "); if (v.trim() && v !== b.text) live.current[id] = v; else delete live.current[id]; setDirty(true); setNote(""); if (bad[id]) setBad((m) => { const n = { ...m }; delete n[id]; return n; }); };
  // Each click asks for the finished file, so what you get always matches what's on screen.
  const build = async (act, anyway) => {
    const tab = act === "view" ? window.open("", "_blank") : null; // opened now, or the browser blocks it
    setBusy(act); setErr(""); setNote("");
    try {
      const j = await call("POST", { hash, edits: live.current }), skipped = j.skipped || [];
      if (skipped.length && !anyway) { setBad(Object.fromEntries(skipped.map((s) => [s.id, s.why]))); if (tab) tab.close(); setErr(`${skipped.length === 1 ? "One line doesn't" : skipped.length + " lines don't"} fit. ${skipped.length === 1 ? "It's" : "They're"} outlined in red above.`); setBusy(""); return; }
      const bin = atob(j.b64), arr = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const url = URL.createObjectURL(new Blob([arr], { type: TYPES[j.kind] }));
      if (tab) tab.location.href = url; else { const a = document.createElement("a"); a.href = url; a.download = `${name}.${j.kind}`; document.body.appendChild(a); a.click(); a.remove(); }
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) { if (tab) tab.close(); setErr(e.message); }
    setBusy("");
  };
  const save = async () => { setBusy("save"); setErr(""); try { const ok = await onSave({ ...live.current }, blocks.map((b) => (b.list ? "• " : "") + (live.current[b.id] || b.text).replace(/\t/g, "  ")).join("\n")); if (ok === false) throw new Error("Couldn't save. Try again."); setDirty(false); setNote("Edits saved."); } catch (e) { setErr(e.message); } setBusy(""); };
  const col = { flex: 1, minWidth: 0 }, cap = { fontSize: 9, textTransform: "uppercase", letterSpacing: 0.5, fontFamily: cinzel, marginBottom: 5 };
  const box = (c) => ({ background: "rgba(0,0,0,.26)", border: `1px solid ${c}`, borderRadius: 8, padding: "9px 11px", maxHeight: tall ? "52vh" : wide ? 360 : 230, overflowY: "auto", fontSize: 10.5, lineHeight: 1.5 });
  const btn = { border: "none", borderRadius: 9, padding: "9px 12px", fontSize: 11.5, fontWeight: 800, fontFamily: cinzel, letterSpacing: 0.4, cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1 }, quiet = { ...btn, background: "rgba(201,168,76,.1)", border: "1px solid rgba(201,168,76,.4)", color: "#c9a84c" };
  return <div>
    <div style={{ fontSize: 10, color: "rgba(244,237,216,.5)", marginBottom: 7, lineHeight: 1.5 }}>New wording is <span style={{ color: "#7ecfb3", background: "rgba(126,207,179,.22)", padding: "0 3px", borderRadius: 3 }}>highlighted</span>. Click any line in the tailored version to edit it. Your fonts, colors and layout stay the same.</div>
    <div style={{ display: "flex", flexDirection: wide ? "row" : "column", gap: 10, marginBottom: 10 }}>
      <div style={col}><div style={{ ...cap, color: "rgba(244,237,216,.45)" }}>Original</div><div style={{ ...box("rgba(201,168,76,.14)"), color: "rgba(244,237,216,.6)", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{blocks.map((b) => <div key={b.id} style={{ marginBottom: 5 }}>{b.list ? "• " : ""}{b.text}</div>)}</div></div>
      <div style={col}><div style={{ ...cap, color: "#7ecfb3" }}>Tailored — editable &#9998;</div><div style={box("rgba(126,207,179,.3)")}>{blocks.map((b) => <Line key={b.id} b={b} text={started[b.id] || b.text} bad={bad[b.id]} onText={onText} />)}</div></div>
    </div>
    {err && <div style={{ color: "#e0705a", fontSize: 10.5, marginBottom: 8, lineHeight: 1.5 }}>{err}{Object.keys(bad).length > 0 && <button onClick={() => build("get", true)} style={{ background: "none", border: "none", color: "#f0d080", fontSize: 10.5, textDecoration: "underline", cursor: "pointer", marginLeft: 6, fontFamily: "inherit" }}>Download with the original wording for {Object.keys(bad).length === 1 ? "that line" : "those lines"}</button>}</div>}
    <div style={{ display: "flex", gap: 7, flexWrap: "wrap" }}>
      <button onClick={() => build("get")} disabled={!!busy} style={{ ...btn, flex: 1, minWidth: 170, background: "linear-gradient(135deg,#c9a84c,#e8613a)", color: "#0a0608" }}>{busy === "get" ? "Building your file…" : `⤓ Download ${kind === "pdf" ? "PDF" : "Word file"}, same look as yours`}</button>
      {kind === "pdf" && <button onClick={() => build("view")} disabled={!!busy} style={quiet}>{busy === "view" ? "Opening…" : "Preview"}</button>}
      {onSave && dirty && <button onClick={save} disabled={!!busy} style={quiet}>{busy === "save" ? "Saving…" : "Save edits"}</button>}
    </div>
    {note && <div style={{ fontSize: 10.5, color: "#7ecfb3", marginTop: 7 }}>{note}</div>}
  </div>;
}
