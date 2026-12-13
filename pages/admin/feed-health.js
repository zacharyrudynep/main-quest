// pages/admin/feed-health.js — owner-only "Feed Health": which job feeds look broken.
// Data comes from the snapshot build (lib/feedHealth.js) — every ~25 minutes each feed's job
// count, time and errors are recorded, and problems are listed here (and emailed).
import Head from "next/head";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabase";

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

  const act = async (action, id, days) => {
    setBusy(id);
    try { await fetch("/api/admin/feed-health", { method: "POST", headers: { "Content-Type": "application/json", ...(await authHeaders()) }, body: JSON.stringify({ action, id, days }) }); await load(); }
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
  const verifyHref = (f) => `/verify?platform=${encodeURIComponent(f.platform || "")}&slug=${encodeURIComponent(f.slug || "")}`;

  return (
    <>
      <Head><title>Main Quest — Feed Health</title><meta name="robots" content="noindex" /></Head>
      <div style={{ minHeight: "100vh", background: "radial-gradient(1100px 620px at 50% -12%, rgba(139,32,32,.14), transparent), #080608", color: TEXT, fontFamily: "system-ui,-apple-system,Segoe UI,Roboto,sans-serif", padding: "28px 18px 80px" }}>
        <div style={{ maxWidth: 1080, margin: "0 auto", display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
            <div style={{ fontFamily: "'Cinzel Decorative',serif", fontSize: 22, fontWeight: 700, background: G, WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>Feed Health</div>
            <a href="/admin/companies" style={{ color: GOLD, fontSize: 13 }}>Company Editor</a>
            <a href="/admin/ats-detect" style={{ color: GOLD, fontSize: 13 }}>ATS Detector</a>
            <a href="/verify" style={{ color: GOLD, fontSize: 13 }}>Verify a slug</a>
          </div>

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
                      <a href={verifyHref(f)} target="_blank" rel="noreferrer" style={{ ...small, textDecoration: "none" }}>Check on /verify</a>
                      <button disabled={busy === i.id} onClick={() => act("mute", i.id, 7)} style={small}>Hide 7 days</button>
                      <button disabled={busy === i.id} onClick={() => act("mute", i.id, 90)} style={small}>Hide 90 days</button>
                    </div>
                  </div>;
                })}
              </div>
            </div>)}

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