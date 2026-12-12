// pages/admin/ats-detect.js — owner-only "ATS Detector".
// Scans the careers page of every studio with no job feed, finds which job platform it
// uses (Greenhouse, Lever, Workable, TeamTailor, …), confirms the board through our ATS
// proxy, and lets the owner add the confirmed ones to the studio list in ONE commit via
// the same save endpoint the Company Editor uses. Nothing changes until "Add selected".
import Head from "next/head";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";

const GOLD = "#c9a84c";
const G = "linear-gradient(135deg,#c9a84c,#e8613a)";
const TEXT = "#f4edd8";
const STATUS = {
  confirmed:   { label: "Confirmed",        color: "#7ecfb3", desc: "Board found and verified, has open jobs" },
  empty:       { label: "Valid, no jobs",   color: "#a8c8e0", desc: "Board verified but empty right now (worth adding)" },
  unconfirmed: { label: "Unconfirmed",      color: "#f0d080", desc: "Fingerprint found but the board didn't verify" },
  unsupported: { label: "Other platform",   color: "#c9a0e8", desc: "Uses a platform we don't support yet" },
  none:        { label: "Nothing found",    color: "rgba(244,237,216,.45)", desc: "No ATS fingerprint on the page" },
  error:       { label: "Couldn't check",   color: "#e8a070", desc: "Page blocked, timed out or missing" },
};
const ORDER = ["confirmed", "empty", "unconfirmed", "unsupported", "none", "error"];
const SELECTABLE = new Set(["confirmed", "empty", "unconfirmed"]);

async function authHeaders() {
  try { const { data } = await supabase.auth.getSession(); const tk = data && data.session && data.session.access_token; return tk ? { Authorization: `Bearer ${tk}` } : {}; }
  catch (e) { return {}; }
}
const fmtDur = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`; };

export default function AtsDetect() {
  const [phase, setPhase] = useState("loading"); // loading | denied | ready
  const [state, setState] = useState(null);
  const [running, setRunning] = useState(false);
  const [pending, setPending] = useState(0);
  const [filter, setFilter] = useState("confirmed");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState({});         // name → true
  const [slugEdit, setSlugEdit] = useState({}); // name → edited slug
  const [added, setAdded] = useState({});     // name → true (added this session)
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const pollRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/admin/ats-detect", { headers: await authHeaders() });
      if (r.status === 401 || r.status === 403) { setPhase("denied"); return; }
      const j = await r.json();
      setState(j.state || null); setRunning(!!j.running); setPending(j.pending || 0); setPhase("ready");
    } catch (e) { setPhase((p) => (p === "loading" ? "denied" : p)); }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (pollRef.current) clearInterval(pollRef.current);
    if (!running) return;
    pollRef.current = setInterval(() => { if (!document.hidden) load(); }, 3000);
    return () => clearInterval(pollRef.current);
  }, [running, load]);

  const act = async (action) => {
    if (action === "start" && state && state.results && state.results.length && !confirm("Start a fresh run? This replaces the current results.")) return;
    setBusy(true); setMsg(null);
    try {
      const r = await fetch("/api/admin/ats-detect", { method: "POST", headers: { "Content-Type": "application/json", ...(await authHeaders()) }, body: JSON.stringify({ action }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) setMsg({ tone: "err", text: j.error || "Request failed." });
      if (action !== "stop") { setSel({}); setSlugEdit({}); }
    } catch (e) { setMsg({ tone: "err", text: "Network error." }); }
    setBusy(false);
    setTimeout(load, 600);
  };

  const results = (state && state.results) || [];
  const counts = useMemo(() => { const c = {}; for (const r of results) c[r.status] = (c[r.status] || 0) + 1; return c; }, [results]);
  const tally = useMemo(() => {
    const t = {};
    for (const r of results) for (const p of (r.others || [])) t[p] = (t[p] || 0) + 1;
    return Object.entries(t).sort((a, b) => b[1] - a[1]);
  }, [results]);
  const rows = useMemo(() => {
    const qq = q.trim().toLowerCase();
    return results
      .filter((r) => filter === "all" || r.status === filter)
      .filter((r) => !qq || `${r.name} ${r.platform} ${r.slug} ${r.url}`.toLowerCase().includes(qq))
      .sort((a, b) => (b.jobs || 0) - (a.jobs || 0) || a.name.localeCompare(b.name));
  }, [results, filter, q]);
  const selectedNames = Object.keys(sel).filter((n) => sel[n] && !added[n]);

  const selectAllShown = () => {
    const next = { ...sel };
    for (const r of rows) if (SELECTABLE.has(r.status) && !added[r.name] && r.status !== "unconfirmed") next[r.name] = true;
    setSel(next);
  };

  const addSelected = async () => {
    if (!selectedNames.length) return;
    const picks = results.filter((r) => selectedNames.includes(r.name));
    if (!confirm(`Add ${picks.length} studio feed${picks.length === 1 ? "" : "s"} to the studio list? This commits lib/studios.js to your repo in one commit.`)) return;
    setBusy(true); setMsg(null);
    try {
      const h = await authHeaders();
      if (!h.Authorization) { setMsg({ tone: "err", text: "Adding needs a normal owner sign-in (the board login), not break-glass." }); setBusy(false); return; }
      const g = await fetch("/api/admin/companies/save", { headers: h });
      const gj = await g.json().catch(() => ({}));
      if (!g.ok || !gj.companiesTree || !gj.studiosMap) { setMsg({ tone: "err", text: gj.error || "Couldn't load the current studio list." }); setBusy(false); return; }
      const studiosMap = { ...gj.studiosMap };
      let n = 0, skipped = 0;
      for (const r of picks) {
        const slug = (slugEdit[r.name] != null ? slugEdit[r.name] : r.slug).trim();
        if (!slug || !r.platform) { skipped++; continue; }
        if (studiosMap[r.name]) { skipped++; continue; } // already has a feed — never overwrite
        studiosMap[r.name] = { platform: r.platform, slug };
        n++;
      }
      if (!n) { setMsg({ tone: "err", text: "Nothing new to add (already in the list or missing a slug)." }); setBusy(false); return; }
      const p = await fetch("/api/admin/companies/save", { method: "POST", headers: { "Content-Type": "application/json", ...h }, body: JSON.stringify({ companiesTree: gj.companiesTree, studiosMap }) });
      const pj = await p.json().catch(() => ({}));
      if (!p.ok) { setMsg({ tone: "err", text: pj.error || "Save failed." }); setBusy(false); return; }
      const a = { ...added }; for (const r of picks) a[r.name] = true; setAdded(a); setSel({});
      const dep = pj.deploy === "triggered" ? "A redeploy was triggered." : pj.deploy === "hook_failed" ? "Committed, but the deploy hook failed — deploy manually." : "Committed — deploy to make them live.";
      setMsg({ tone: "ok", text: `Added ${n} feed${n === 1 ? "" : "s"}${skipped ? ` (${skipped} skipped)` : ""}. ${dep} Run "git pull" on your PC before your next push.` });
    } catch (e) { setMsg({ tone: "err", text: "Add failed — try again." }); }
    setBusy(false);
  };

  const exportCsv = () => {
    const esc = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
    const lines = [["company", "status", "platform", "slug", "jobs", "careers_url", "found_on", "other_platforms", "note"].join(",")];
    for (const r of results) lines.push([r.name, r.status, r.platform, r.slug, r.jobs, r.url, r.foundOn, (r.others || []).join(" "), r.note].map(esc).join(","));
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "ats-detection.csv"; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  const st = state && state.status;
  const doneN = results.length, total = (state && state.total) || pending;
  const pct = total ? Math.min(100, Math.round((doneN / total) * 100)) : 0;
  const canResume = !running && st && st !== "done" && doneN < total;
  const elapsed = state ? ((state.finishedAt || state.updatedAt || Date.now()) - state.startedAt) : 0;
  const eta = running && doneN > 5 ? ((Date.now() - state.startedAt) / doneN) * (total - doneN) : null;

  const btn = (primary, disabled) => ({ background: primary ? G : "rgba(201,168,76,.08)", border: primary ? "none" : "1px solid rgba(201,168,76,.3)", color: primary ? "#0a0608" : GOLD, borderRadius: 10, padding: "10px 16px", fontSize: 13, fontWeight: 800, fontFamily: "'Cinzel',serif", cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.5 : 1, whiteSpace: "nowrap" });
  const card = { background: "rgba(16,10,22,.6)", border: "1px solid rgba(201,168,76,.18)", borderRadius: 12, padding: 16 };

  return (
    <>
      <Head><title>Main Quest — ATS Detector</title><meta name="robots" content="noindex" /></Head>
      <div style={{ minHeight: "100vh", background: "radial-gradient(1100px 620px at 50% -12%, rgba(139,32,32,.14), transparent), #080608", color: TEXT, fontFamily: "system-ui,-apple-system,Segoe UI,Roboto,sans-serif", padding: "28px 18px 80px" }}>
        <div style={{ maxWidth: 1100, margin: "0 auto" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12, marginBottom: 6 }}>
            <div style={{ fontFamily: "'Cinzel Decorative',serif", fontSize: 22, fontWeight: 700, background: G, WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>ATS Detector</div>
            <div style={{ display: "flex", gap: 14 }}>
              <a href="/admin/companies" style={{ textDecoration: "none", color: "rgba(244,237,216,.55)", fontSize: 12, fontFamily: "'Cinzel',serif" }}>Company Editor</a>
              <a href="/admin" style={{ textDecoration: "none", color: "rgba(244,237,216,.55)", fontSize: 12, fontFamily: "'Cinzel',serif" }}>← Back to admin</a>
            </div>
          </div>
          <div style={{ fontSize: 12.5, color: "rgba(244,237,216,.5)", marginBottom: 18, lineHeight: 1.6 }}>
            Checks the careers page of every studio with no job feed, finds the job platform it uses, and verifies the board. Nothing changes until you add selected studios.
          </div>

          {phase === "loading" && <div style={card}>Loading…</div>}
          {phase === "denied" && <div style={card}>Sign in as the owner on the <a href="/" style={{ color: GOLD }}>board</a> (or via <a href="/break-glass" style={{ color: GOLD }}>break-glass</a>), then reload.</div>}

          {phase === "ready" && <>
            <div style={{ ...card, marginBottom: 14 }}>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                <button disabled={busy || running} onClick={() => act("start")} style={btn(true, busy || running)}>{results.length ? "Start fresh run" : `Start scan (${pending} studios)`}</button>
                {canResume && <button disabled={busy} onClick={() => act("resume")} style={btn(false, busy)}>Resume ({total - doneN} left)</button>}
                {running && <button disabled={busy} onClick={() => act("stop")} style={btn(false, busy)}>Stop</button>}
                {results.length > 0 && <button onClick={exportCsv} style={btn(false, false)}>Export CSV</button>}
                <span style={{ fontSize: 12.5, color: "rgba(244,237,216,.6)", marginLeft: "auto" }}>
                  {running ? `Scanning… ${doneN} / ${total}${eta ? ` · ~${fmtDur(eta)} left` : ""}`
                    : st === "done" ? `Finished: ${doneN} studios in ${fmtDur(elapsed)}`
                    : st === "stopped" ? `Stopped at ${doneN} / ${total}`
                    : st === "interrupted" ? `Interrupted at ${doneN} / ${total} (server restarted) — resume to continue`
                    : "No scan yet — takes roughly 10–20 minutes. You can close this page while it runs."}
                </span>
              </div>
              {(running || results.length > 0) && <div style={{ height: 6, background: "rgba(244,237,216,.08)", borderRadius: 4, overflow: "hidden", marginTop: 12 }}><div style={{ width: pct + "%", height: "100%", background: G, transition: "width .4s" }} /></div>}
              {msg && <div style={{ marginTop: 12, fontSize: 12.5, color: msg.tone === "err" ? "#e8a070" : "#7ecfb3" }}>{msg.text}</div>}
            </div>

            {results.length > 0 && <>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
                {ORDER.map((k) => (
                  <button key={k} title={STATUS[k].desc} onClick={() => setFilter(k)} style={{ background: filter === k ? "rgba(201,168,76,.16)" : "rgba(244,237,216,.04)", border: `1px solid ${filter === k ? "rgba(201,168,76,.5)" : "rgba(244,237,216,.12)"}`, color: STATUS[k].color, borderRadius: 20, padding: "6px 12px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
                    {STATUS[k].label} · {counts[k] || 0}
                  </button>
                ))}
                <button onClick={() => setFilter("all")} style={{ background: filter === "all" ? "rgba(201,168,76,.16)" : "rgba(244,237,216,.04)", border: "1px solid rgba(244,237,216,.12)", color: TEXT, borderRadius: 20, padding: "6px 12px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>All · {results.length}</button>
              </div>

              {tally.length > 0 && (
                <div style={{ ...card, marginBottom: 12, padding: 12, fontSize: 12, color: "rgba(244,237,216,.7)", lineHeight: 1.8 }}>
                  <b style={{ color: "#c9a0e8" }}>Platforms we don't support yet:</b>{" "}
                  {tally.map(([p, n]) => `${p} (${n})`).join(" · ")}
                  <div style={{ fontSize: 11, color: "rgba(244,237,216,.4)" }}>The bigger the number, the more a new adapter for that platform would add.</div>
                </div>
              )}

              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by company, platform, slug…" style={{ flex: 1, minWidth: 220, background: "rgba(201,168,76,.06)", border: "1px solid rgba(201,168,76,.25)", color: TEXT, borderRadius: 10, padding: "9px 12px", fontSize: 13, outline: "none" }} />
                {(filter === "confirmed" || filter === "empty" || filter === "all") && <button onClick={selectAllShown} style={btn(false, false)}>Select all verified shown</button>}
                <button disabled={busy || !selectedNames.length} onClick={addSelected} style={btn(true, busy || !selectedNames.length)}>Add selected ({selectedNames.length})</button>
              </div>

              <div style={{ ...card, padding: 0, overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
                  <thead>
                    <tr style={{ textAlign: "left", color: "rgba(201,168,76,.8)", fontSize: 11, textTransform: "uppercase", letterSpacing: ".05em" }}>
                      {["", "Company", "Status", "Platform", "Slug", "Jobs", "Found on", "Note"].map((h, i) => <th key={i} style={{ padding: "10px 10px", borderBottom: "1px solid rgba(201,168,76,.15)", whiteSpace: "nowrap" }}>{h}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, 600).map((r) => {
                      const canSel = SELECTABLE.has(r.status) && !added[r.name];
                      return (
                        <tr key={r.name} style={{ borderBottom: "1px solid rgba(244,237,216,.05)", opacity: added[r.name] ? 0.55 : 1 }}>
                          <td style={{ padding: "8px 10px" }}>{added[r.name] ? <span style={{ color: "#7ecfb3" }}>✓</span> : canSel ? <input type="checkbox" checked={!!sel[r.name]} onChange={(e) => setSel((s) => ({ ...s, [r.name]: e.target.checked }))} /> : null}</td>
                          <td style={{ padding: "8px 10px", fontWeight: 600 }}><a href={r.url} target="_blank" rel="noreferrer" style={{ color: TEXT, textDecoration: "none" }}>{r.name}</a></td>
                          <td style={{ padding: "8px 10px", color: STATUS[r.status] ? STATUS[r.status].color : TEXT, whiteSpace: "nowrap" }}>{added[r.name] ? "Added" : (STATUS[r.status] ? STATUS[r.status].label : r.status)}</td>
                          <td style={{ padding: "8px 10px" }}>{r.platform}{r.others && r.others.length && r.status !== "unsupported" ? <span style={{ color: "rgba(244,237,216,.4)" }}> (+{r.others.join(", ")})</span> : null}</td>
                          <td style={{ padding: "8px 10px" }}>
                            {canSel
                              ? <input value={slugEdit[r.name] != null ? slugEdit[r.name] : r.slug} onChange={(e) => setSlugEdit((s) => ({ ...s, [r.name]: e.target.value }))} style={{ width: 170, background: "rgba(244,237,216,.04)", border: "1px solid rgba(244,237,216,.12)", color: TEXT, borderRadius: 6, padding: "4px 6px", fontSize: 12, fontFamily: "monospace" }} />
                              : <span style={{ fontFamily: "monospace" }}>{r.slug}</span>}
                          </td>
                          <td style={{ padding: "8px 10px", textAlign: "right" }}>{r.jobs || (SELECTABLE.has(r.status) ? 0 : "")}</td>
                          <td style={{ padding: "8px 10px", maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.foundOn ? <a href={r.foundOn} target="_blank" rel="noreferrer" style={{ color: GOLD }}>{r.foundOn.replace(/^https?:\/\//, "")}</a> : ""}</td>
                          <td style={{ padding: "8px 10px", color: "rgba(244,237,216,.5)" }}>{r.note}</td>
                        </tr>
                      );
                    })}
                    {rows.length === 0 && <tr><td colSpan={8} style={{ padding: 16, color: "rgba(244,237,216,.5)" }}>Nothing in this view.</td></tr>}
                  </tbody>
                </table>
                {rows.length > 600 && <div style={{ padding: 10, fontSize: 11.5, color: "rgba(244,237,216,.45)" }}>Showing 600 of {rows.length} — use the filter or Export CSV for the rest.</div>}
              </div>
              <div style={{ marginTop: 10, fontSize: 11.5, color: "rgba(244,237,216,.4)", lineHeight: 1.6 }}>
                Unconfirmed rows can still be added (fix the slug first if it looks wrong); test a slug on <a href="/verify" style={{ color: GOLD }}>/verify</a> if unsure. Studios that already have a feed are never overwritten.
              </div>
            </>}
          </>}
        </div>
      </div>
    </>
  );
}