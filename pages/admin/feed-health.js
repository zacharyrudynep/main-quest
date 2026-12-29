// pages/admin/feed-health.js — owner-only "Feed Health": which job feeds look broken.
// Data comes from the snapshot build (lib/feedHealth.js) — every ~25 minutes each feed's job
// count, time and errors are recorded, and problems are listed here (and emailed).
import Head from "next/head";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";
import AdminNav from "../../lib/AdminNav";

const GOLD = "#c9a84c";
const G = "linear-gradient(135deg,#c9a84c,#e8613a)";
const TEXT = "#f4edd8";
const SEV = {
  high:   { label: "Needs fixing", color: "#ff8a7a", bg: "rgba(232,97,58,.12)", border: "rgba(232,97,58,.45)" },
  medium: { label: "Worth a look", color: "#f0d080", bg: "rgba(240,208,128,.08)", border: "rgba(240,208,128,.35)" },
  low:    { label: "FYI",          color: "#a8c8e0", bg: "rgba(168,200,224,.06)", border: "rgba(168,200,224,.25)" },
};

async function authHeaders() {
  try { const { data } = await supabase.auth.getSession(); const tk = data && data.session && data.session.access_token; return tk ? { Authorization: `Bearer ${tk}` } : {}; }
  catch (e) { return {}; }
}
const ago = (t) => { if (!t) return "never"; const m = Math.round((Date.now() - t) / 60000); if (m < 60) return `${m}m ago`; const h = Math.round(m / 60); return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`; };

function Spark({ data }) {
  const pts = (data || []).map((v) => (v == null ? null : v));
  const max = Math.max(1, ...pts.filter((v) => v != null));
  const w = 84, h = 22, step = pts.length > 1 ? w / (pts.length - 1) : w;
  let d = "", pen = false;
  pts.forEach((v, i) => { if (v == null) { pen = false; return; } const x = i * step, y = h - 2 - (v / max) * (h - 4); d += `${pen ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)} `; pen = true; });
  return <svg width={w} height={h} style={{ display: "block" }} aria-hidden="true">
    <path d={d} fill="none" stroke={GOLD} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    {pts.map((v, i) => v == null ? <circle key={i} cx={i * step} cy={h / 2} r="2" fill="#e8613a" /> : null)}
  </svg>;
}

export default function FeedHealth() {
  const [phase, setPhase] = useState("loading");
  const [data, setData] = useState(null);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("problems");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/admin/feed-health", { headers: await authHeaders() });
      if (r.status === 401 || r.status === 403) { setPhase("denied"); return; }
      setData(await r.json()); setPhase("ready");
    } catch (e) { setPhase((p) => (p === "loading" ? "denied" : p)); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const act = async (action, id, days, key) => {
    setBusy(id || key);
    try { await fetch("/api/admin/feed-health", { method: "POST", headers: { "Content-Type": "application/json", ...(await authHeaders()) }, body: JSON.stringify({ action, id, days, key }) }); await load(); }
    finally { setBusy(""); }
  };

  const issueKeys = useMemo(() => new Set((data?.issues || []).map((i) => i.key)), [data]);
  const feeds = useMemo(() => {
    const ql = q.trim().toLowerCase();
    let list = (data?.feeds || []).filter((f) => !ql || f.key.toLowerCase().includes(ql) || f.studios.some((s) => s.toLowerCase().includes(ql)));
    const by = {
      problems: (a, b) => (issueKeys.has(b.key) - issueKeys.has(a.key)) || (b.errStreak - a.errStreak) || a.studios[0].localeCompare(b.studios[0]),
      jobs: (a, b) => (b.jobs ?? -1) - (a.jobs ?? -1),
      slowest: (a, b) => b.ms - a.ms,
      name: (a, b) => a.studios[0].localeCompare(b.studios[0]),
    }[sort];
    return [...list].sort(by);
  }, [data, q, sort, issueKeys]);

  const issues = data?.issues || [];
  const grouped = ["high", "medium", "low"].map((s) => [s, issues.filter((i) => i.sev === s)]).filter(([, l]) => l.length);
  const card = { background: "rgba(16,10,22,.6)", border: "1px solid rgba(201,168,76,.18)", borderRadius: 12, padding: 16 };
  const chip = (on) => ({ background: on ? "rgba(201,168,76,.16)" : "rgba(244,237,216,.04)", border: `1px solid ${on ? "rgba(201,168,76,.5)" : "rgba(244,237,216,.12)"}`, color: on ? "#f0d080" : TEXT, borderRadius: 20, padding: "5px 11px", fontSize: 12, fontWeight: 700, cursor: "pointer" });
  const small = { background: "rgba(201,168,76,.08)", border: "1px solid rgba(201,168,76,.3)", color: GOLD, borderRadius: 8, padding: "4px 9px", fontSize: 11.5, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap" };
  const verifyHref = (f) => `/admin/verify?platform=${encodeURIComponent(f.platform || "")}&slug=${encodeURIComponent(f.slug || "")}`;

  return (
    <>
      <Head><title>Main Quest — Feed Health</title><meta name="robots" content="noindex" /></Head>
      <div style={{ minHeight: "100vh", background: "radial-gradient(1100px 620px at 50% -12%, rgba(139,32,32,.14), transparent), #080608", color: TEXT, fontFamily: "system-ui,-apple-system,Segoe UI,Roboto,sans-serif", padding: "28px 18px 80px" }}>
        <div style={{ maxWidth: 1080, margin: "0 auto", display: "flex", flexDirection: "column", gap: 14 }}>
          <AdminNav page="/admin/feed-health" />
          <div style={{ fontFamily: "'Cinzel',serif", fontSize: 18, fontWeight: 800, color: "#f0d080", marginBottom: 10 }}>Feed Health</div>
          <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginBottom: 14, fontSize: 12.5 }}>{[["/trends","Hiring Trends"]].map(([h,l]) => <a key={h} href={h} style={{ color: GOLD, textDecoration: "none" }}>{l} →</a>)}</div>

          {phase === "loading" && <div style={card}>Loading…</div>}
          {phase === "denied" && <div style={card}>Sign in as the owner on the <a href="/" style={{ color: GOLD }}>board</a> (or via <a href="/break-glass" style={{ color: GOLD }}>break-glass</a>), then reload.</div>}

          {phase === "ready" && <>
            <div style={{ ...card, display: "flex", gap: 22, flexWrap: "wrap", fontSize: 13 }}>
              <div><div style={{ color: "rgba(244,237,216,.55)", fontSize: 11 }}>Last build</div><div style={{ fontWeight: 700 }}>{data.lastBuild ? ago(data.lastBuild.at) : "none yet"}</div></div>
              <div><div style={{ color: "rgba(244,237,216,.55)", fontSize: 11 }}>Feeds</div><div style={{ fontWeight: 700 }}>{data.feeds.length}</div></div>
              <div><div style={{ color: "rgba(244,237,216,.55)", fontSize: 11 }}>Problems</div><div style={{ fontWeight: 700, color: issues.some((i) => i.sev === "high") ? "#ff8a7a" : issues.length ? "#f0d080" : "#7ecfb3" }}>{issues.length || "none"}</div></div>
              <div><div style={{ color: "rgba(244,237,216,.55)", fontSize: 11 }}>Last alert email</div><div style={{ fontWeight: 700 }}>{data.lastEmailAt ? ago(data.lastEmailAt) : "never"}</div></div>
              {!data.lastBuild && <div style={{ flexBasis: "100%", color: "rgba(244,237,216,.6)" }}>Nothing recorded yet — the next snapshot build fills this in. Drops and round-number checks need 3–4 builds of history (about 2 hours).</div>}
            </div>

            <AuditPanel card={card} onUpdate={load} />

            {grouped.length === 0 && data.lastBuild && <div style={{ ...card, color: "#7ecfb3" }}>All feeds look healthy.</div>}
            {grouped.map(([sev, list]) => <div key={sev} style={{ ...card, background: SEV[sev].bg, borderColor: SEV[sev].border }}>
              <div style={{ fontFamily: "'Cinzel',serif", fontWeight: 700, color: SEV[sev].color, marginBottom: 10 }}>{SEV[sev].label} · {list.length}</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {list.map((i) => {
                  const f = data.feeds.find((x) => x.key === i.key) || { platform: i.key.split(":")[0], slug: i.key.slice(i.key.indexOf(":") + 1) };
                  return <div key={i.id} style={{ display: "flex", gap: 12, alignItems: "flex-start", flexWrap: "wrap", borderTop: "1px solid rgba(244,237,216,.07)", paddingTop: 10 }}>
                    <div style={{ flex: "1 1 360px", minWidth: 0 }}>
                      <div style={{ fontWeight: 700 }}>{i.studio || i.studios.join(", ")} <span style={{ color: SEV[sev].color, fontWeight: 600, fontSize: 12 }}>— {i.label}</span></div>
                      <div style={{ fontSize: 13, color: "rgba(244,237,216,.75)", marginTop: 2 }}>{i.detail}</div>
                      <div style={{ fontSize: 12, color: "rgba(244,237,216,.45)", marginTop: 2 }}>{i.what}</div>
                      <div style={{ fontSize: 11.5, color: "rgba(244,237,216,.4)", marginTop: 3, fontFamily: "ui-monospace,Menlo,monospace" }}>{i.key}</div>
                    </div>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <a href={verifyHref(f)} target="_blank" rel="noreferrer" style={{ ...small, textDecoration: "none" }}>Check in Verify</a>
                      <button disabled={busy === i.id} onClick={() => act("resolve", i.id)} title="I fixed it — hide this until a newer build or full check still finds it" style={{ ...small, color: "#7ecfb3", borderColor: "rgba(126,207,179,.45)", background: "rgba(126,207,179,.08)" }}>✓ Resolved</button>
                      {["down", "zero", "drop", "empty-long", "check-dead", "check-moved", "check-blocked", "check-timeout"].includes(i.type) && <button disabled={busy === i.key} onClick={() => act("confirm", null, null, i.key)} title="The slug and platform are right — the studio just has no openings. Moves it to Confirmed empty until it has jobs again." style={{ ...small, color: "#a8c8e0", borderColor: "rgba(168,200,224,.4)", background: "rgba(168,200,224,.06)" }}>Correct — just empty</button>}
                      <button disabled={busy === i.id} onClick={() => act("mute", i.id, 7)} style={small}>Hide 7 days</button>
                    </div>
                  </div>;
                })}
              </div>
            </div>)}

            {(data.confirmed || []).length > 0 && <div style={{ ...card, fontSize: 12.5 }}>
              <div style={{ fontWeight: 700, marginBottom: 4, color: "#a8c8e0" }}>Confirmed empty · {data.confirmed.length}</div>
              <div style={{ fontSize: 11.5, color: "rgba(244,237,216,.45)", marginBottom: 8 }}>You confirmed these slugs are right and the studio just has no openings. They're not reported as problems until they have jobs again — after that, a new drop to zero is reported normally.</div>
              {data.confirmed.map((c) => <div key={c.key} style={{ display: "flex", gap: 10, alignItems: "center", padding: "4px 0", borderTop: "1px solid rgba(244,237,216,.05)" }}>
                <span style={{ fontWeight: 700, minWidth: 140 }}>{c.studios.join(", ") || "—"}</span>
                <span style={{ fontFamily: "ui-monospace,Menlo,monospace", color: "rgba(244,237,216,.55)", flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.key}</span>
                <span style={{ color: "rgba(244,237,216,.45)", whiteSpace: "nowrap" }}>since {new Date(c.at).toLocaleDateString()}</span>
                <button disabled={busy === c.key} onClick={() => act("unconfirm", null, null, c.key)} style={small}>Undo</button>
              </div>)}
            </div>}

            {data.muted.length > 0 && <div style={{ ...card, fontSize: 12.5 }}>
              <div style={{ fontWeight: 700, marginBottom: 6, color: "rgba(244,237,216,.7)" }}>Hidden</div>
              {data.muted.map((m) => <div key={m.id} style={{ display: "flex", gap: 10, alignItems: "center", padding: "3px 0" }}>
                <span style={{ fontFamily: "ui-monospace,Menlo,monospace", color: "rgba(244,237,216,.6)", flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{m.id}</span>
                <span style={{ color: "rgba(244,237,216,.45)" }}>until {new Date(m.until).toLocaleDateString()}</span>
                <button onClick={() => act("unmute", m.id)} style={small}>Show</button>
              </div>)}
            </div>}

            <div style={card}>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 10 }}>
                <div style={{ fontFamily: "'Cinzel',serif", fontWeight: 700, color: GOLD, marginRight: 6 }}>All feeds</div>
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search studio or slug" style={{ background: "rgba(201,168,76,.07)", border: "1px solid rgba(201,168,76,.22)", color: TEXT, borderRadius: 8, padding: "6px 10px", fontSize: 13, minWidth: 200 }} />
                {[["problems", "Problems first"], ["jobs", "Most jobs"], ["slowest", "Slowest"], ["name", "A–Z"]].map(([k, l]) => <button key={k} onClick={() => setSort(k)} style={chip(sort === k)}>{l}</button>)}
              </div>
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
                  <thead><tr style={{ color: "rgba(244,237,216,.5)", textAlign: "left" }}>
                    <th style={{ padding: "6px 8px" }}>Studio(s)</th><th style={{ padding: "6px 8px" }}>Feed</th><th style={{ padding: "6px 8px", textAlign: "right" }}>Jobs</th><th style={{ padding: "6px 8px", textAlign: "right" }}>Usual</th><th style={{ padding: "6px 8px" }}>Last 12 builds</th><th style={{ padding: "6px 8px", textAlign: "right" }}>Time</th><th style={{ padding: "6px 8px" }}>Status</th>
                  </tr></thead>
                  <tbody>{feeds.map((f) => <tr key={f.key} style={{ borderTop: "1px solid rgba(244,237,216,.06)", background: issueKeys.has(f.key) ? "rgba(232,97,58,.05)" : "transparent" }}>
                    <td style={{ padding: "6px 8px", maxWidth: 260 }} title={f.perStudio ? Object.entries(f.perStudio).map(([n, c]) => `${n}: ${c}`).join("\n") : ""}>{f.studios.join(", ")}</td>
                    <td style={{ padding: "6px 8px", fontFamily: "ui-monospace,Menlo,monospace", color: "rgba(244,237,216,.6)", maxWidth: 280, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}><a href={verifyHref(f)} target="_blank" rel="noreferrer" style={{ color: "inherit" }}>{f.key}</a></td>
                    <td style={{ padding: "6px 8px", textAlign: "right", fontWeight: 700 }}>{f.jobs == null ? "—" : f.jobs}</td>
                    <td style={{ padding: "6px 8px", textAlign: "right", color: "rgba(244,237,216,.55)" }}>{f.usual == null ? "—" : Math.round(f.usual)}</td>
                    <td style={{ padding: "6px 8px" }}><Spark data={f.trend} /></td>
                    <td style={{ padding: "6px 8px", textAlign: "right", color: f.ms > 60000 ? "#f0d080" : "rgba(244,237,216,.55)" }}>{(f.ms / 1000).toFixed(1)}s</td>
                    <td style={{ padding: "6px 8px", color: f.errStreak ? "#ff8a7a" : "#7ecfb3", whiteSpace: "nowrap" }} title={f.lastError || ""}>{f.errStreak ? `failing ×${f.errStreak}` : "ok"}</td>
                  </tr>)}</tbody>
                </table>
              </div>
            </div>
          </>}
        </div>
      </div>
    </>
  );
}

// "Check every feed now" — runs every configured feed live and sorts out which work.
const AST = {
  ok: ["Working", "#7ecfb3"], empty: ["Valid, 0 jobs", "#a8c8e0"], moved: ["Moved / closed", "#ff8a7a"],
  dead: ["Broken", "#ff8a7a"], blocked: ["Rate-limited", "#e8a070"], timeout: ["Too slow", "#e8a070"],
};
function AuditPanel({ card, onUpdate }) {
  const [st, setSt] = useState(null);
  const [running, setRunning] = useState(false);
  const [total, setTotal] = useState(0);
  const [show, setShow] = useState("problems");
  const [copied, setCopied] = useState(false);
  const load = useCallback(async () => {
    try { const r = await fetch("/api/admin/feed-audit", { headers: await authHeaders() }); if (!r.ok) return; const j = await r.json(); setSt(j.state); setRunning(!!j.running); setTotal(j.total || 0); } catch (e) {}
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (!running) return; const id = setInterval(() => { if (!document.hidden) load(); }, 2500); return () => clearInterval(id); }, [running, load]);
  // Keep the problem lists below in step with the check: refresh them every ~10s while it
  // runs, and once more when it finishes.
  const wasRunning = useRef(false);
  useEffect(() => {
    if (running) { wasRunning.current = true; const id = setInterval(() => { if (!document.hidden && onUpdate) onUpdate(); }, 10000); return () => clearInterval(id); }
    if (wasRunning.current && onUpdate) { wasRunning.current = false; onUpdate(); }
  }, [running, onUpdate]);
  const act = async (action) => { await fetch("/api/admin/feed-audit", { method: "POST", headers: { "Content-Type": "application/json", ...(await authHeaders()) }, body: JSON.stringify({ action }) }); setTimeout(load, 500); if (action === "start") setRunning(true); };
  const res = (st && st.results) || [];
  const byPlat = useMemo(() => {
    const m = {};
    for (const r of res) { const p = (m[r.platform] = m[r.platform] || { feeds: 0, ok: 0, empty: 0, bad: 0, jobs: 0 }); p.feeds++; p.jobs += r.count || 0; if (r.status === "ok") p.ok++; else if (r.status === "empty") p.empty++; else p.bad++; }
    return Object.entries(m).sort((a, b) => b[1].bad - a[1].bad || b[1].feeds - a[1].feeds);
  }, [res]);
  const problems = res.filter((r) => r.status !== "ok" && r.status !== "empty");
  const list = show === "problems" ? problems : show === "empty" ? res.filter((r) => r.status === "empty") : res;
  const done = res.length, tot = (st && st.total) || total;
  const copy = async () => {
    const lines = [`Feed audit ${st ? new Date(st.startedAt).toLocaleString() : ""} — ${done}/${tot} feeds`, ...byPlat.map(([p, v]) => `${p}: ${v.ok} ok, ${v.empty} empty, ${v.bad} broken (${v.jobs} jobs)`), "", "Problems:", ...problems.map((r) => `${r.status}\t${r.platform}\t${r.slug}\t${r.studios.join(", ")}\t${r.detail}`), "", "Empty:", ...res.filter((r) => r.status === "empty").map((r) => `${r.platform}\t${r.slug}\t${r.studios.join(", ")}`)];
    try { await navigator.clipboard.writeText(lines.join("\n")); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch (e) {}
  };
  const vhref = (r) => `/admin/verify?slug=${encodeURIComponent(r.slug)}&platform=${encodeURIComponent(r.platform)}&name=${encodeURIComponent(r.studios[0] || "")}`;
  const btn = (primary) => ({ background: primary ? G : "rgba(201,168,76,.08)", border: primary ? "none" : "1px solid rgba(201,168,76,.3)", color: primary ? "#0a0608" : GOLD, borderRadius: 9, padding: "8px 14px", fontSize: 12, fontWeight: 800, fontFamily: "'Cinzel',serif", cursor: "pointer" });
  return (
    <div style={card}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
        <div style={{ fontFamily: "'Cinzel',serif", fontWeight: 800, color: "#f0d080", fontSize: 14 }}>Full feed check</div>
        <div style={{ fontSize: 12, color: "rgba(244,237,216,.5)", flex: 1, minWidth: 220 }}>Checks every feed live right now (≈{Math.ceil((tot || 450) / 60)}–{Math.ceil((tot || 450) / 25)} min) and sorts out which work, which are empty, and which are broken or moved.</div>
        {running ? <button onClick={() => act("stop")} style={btn(false)}>Stop</button> : <button onClick={() => act("start")} style={btn(true)}>{st ? "Run again" : "Check every feed"}</button>}
        {res.length > 0 && <button onClick={copy} style={btn(false)}>{copied ? "Copied ✓" : "Copy report"}</button>}
      </div>
      {st && <>
        <div style={{ height: 5, borderRadius: 3, background: "rgba(244,237,216,.07)", overflow: "hidden", marginBottom: 8 }}><div style={{ width: `${tot ? Math.min(100, done / tot * 100) : 0}%`, height: "100%", background: G, transition: "width .3s" }} /></div>
        <div style={{ fontSize: 11.5, color: "rgba(244,237,216,.5)", marginBottom: 12 }}>{done}/{tot} checked · {st.status === "running" ? "running…" : st.status}{st.finishedAt ? ` · finished ${ago(st.finishedAt)}` : ""}</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(190px,1fr))", gap: 8, marginBottom: 12 }}>
          {byPlat.map(([p, v]) => <div key={p} style={{ border: `1px solid ${v.bad ? "rgba(255,138,122,.45)" : "rgba(126,207,179,.3)"}`, borderRadius: 10, padding: "8px 11px", background: v.bad ? "rgba(232,97,58,.07)" : "rgba(126,207,179,.04)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, fontWeight: 700 }}><span>{p}</span><span style={{ color: v.bad ? "#ff8a7a" : "#7ecfb3" }}>{v.ok}/{v.feeds}</span></div>
            <div style={{ fontSize: 11, color: "rgba(244,237,216,.5)", marginTop: 3 }}>{v.jobs.toLocaleString()} jobs{v.empty ? ` · ${v.empty} empty` : ""}{v.bad ? ` · ${v.bad} broken` : ""}</div>
          </div>)}
        </div>
        <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
          {[["problems", `Problems (${problems.length})`], ["empty", `Empty (${res.filter((r) => r.status === "empty").length})`], ["all", `All (${res.length})`]].map(([k, l]) => <button key={k} onClick={() => setShow(k)} style={{ ...btn(false), padding: "5px 11px", fontSize: 11, background: show === k ? "rgba(201,168,76,.2)" : "transparent" }}>{l}</button>)}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: 420, overflowY: "auto" }}>
          {list.map((r) => <div key={r.key} style={{ display: "grid", gridTemplateColumns: "110px minmax(120px,1fr) minmax(120px,1.2fr) auto", gap: 10, alignItems: "center", fontSize: 12, padding: "6px 8px", borderRadius: 8, background: "rgba(244,237,216,.025)" }}>
            <span style={{ color: AST[r.status][1], fontWeight: 700 }}>{AST[r.status][0]}</span>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={r.studios.join(", ")}><b>{r.studios[0]}</b>{r.studios.length > 1 ? ` +${r.studios.length - 1}` : ""} <span style={{ color: "rgba(244,237,216,.45)" }}>{r.platform} · {r.slug}</span></span>
            <span style={{ color: "rgba(244,237,216,.55)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={r.detail}>{r.status === "ok" ? `${r.count} jobs${r.detail ? ` · ${r.detail}` : ""}` : r.detail}</span>
            {r.status !== "ok" ? <a href={vhref(r)} style={{ color: GOLD, fontSize: 11.5, textDecoration: "none", whiteSpace: "nowrap" }}>Fix in Verify →</a> : <span />}
          </div>)}
          {list.length === 0 && <div style={{ fontSize: 12.5, color: "#7ecfb3" }}>{show === "problems" ? (st.status === "running" ? "No problems so far…" : "No broken feeds.") : "Nothing here."}</div>}
        </div>
      </>}
    </div>
  );
}