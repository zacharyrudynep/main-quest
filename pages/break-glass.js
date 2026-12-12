// pages/break-glass.js — emergency ops console, reachable at /break-glass.
//
// Authenticates against the ADMIN_BREAK_GLASS_SECRET (no Supabase), then lets you flip the
// egress "safe mode" kill switch and jump to the board / ATS verify tool. This is the one
// control panel designed to keep working even if Supabase is throttled for egress.
import { useState, useEffect, useCallback } from "react";
import Head from "next/head";

const G = "linear-gradient(135deg,#c9a84c,#e8613a)";
const box = { background: "rgba(16,10,22,.6)", border: "1px solid rgba(201,168,76,.2)", borderRadius: 12, padding: 20 };
const inp = { width: "100%", padding: "10px 12px", background: "rgba(201,168,76,.06)", border: "1px solid rgba(201,168,76,.25)", borderRadius: 8, color: "#f4edd8", fontSize: 14, boxSizing: "border-box" };

export default function BreakGlass() {
  const [authed, setAuthed] = useState(false);
  const [checking, setChecking] = useState(true);
  const [secret, setSecret] = useState("");
  const [state, setState] = useState(null); // { on, source }
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const loadState = useCallback(async () => {
    try {
      const r = await fetch("/api/admin/safe-mode", { headers: { "Cache-Control": "no-store" } });
      if (r.ok) { setState(await r.json()); setAuthed(true); return true; }
    } catch (e) {}
    setAuthed(false); return false;
  }, []);

  useEffect(() => { (async () => { await loadState(); setChecking(false); })(); }, [loadState]);

  const login = async () => {
    setBusy(true); setMsg("");
    try {
      const r = await fetch("/api/admin/break-glass", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ secret }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) { setSecret(""); await loadState(); } else setMsg(j.error || "Login failed.");
    } catch (e) { setMsg("Network error."); }
    setBusy(false);
  };

  const toggle = async () => {
    if (!state) return;
    setBusy(true); setMsg("");
    try {
      const r = await fetch("/api/admin/safe-mode", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on: !state.on }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) setState(j); else setMsg(j.error || "Could not change safe mode.");
    } catch (e) { setMsg("Network error."); }
    setBusy(false);
  };

  const signOut = async () => { try { await fetch("/api/admin/break-glass", { method: "DELETE" }); } catch (e) {} setAuthed(false); setState(null); };

  return <>
    <Head><title>Break-Glass Console — Main Quest</title><meta name="robots" content="noindex" /></Head>
    <div style={{ minHeight: "100vh", background: "#080608", color: "#f4edd8", fontFamily: "system-ui, sans-serif", padding: "40px 20px" }}>
      <div style={{ maxWidth: 520, margin: "0 auto" }}>
        <h1 style={{ fontSize: 22, marginBottom: 6, background: G, WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>Break-Glass Console</h1>
        <p style={{ color: "rgba(244,237,216,.55)", fontSize: 13, marginBottom: 22, lineHeight: 1.6 }}>Emergency controls that work independently of Supabase sign-in.</p>

        {checking ? <div style={box}>Checking…</div> : !authed ? (
          <div style={box}>
            <label style={{ fontSize: 12, color: "rgba(201,168,76,.8)", display: "block", marginBottom: 6 }}>Break-glass secret</label>
            <input type="password" value={secret} autoFocus onChange={e => setSecret(e.target.value)} onKeyDown={e => e.key === "Enter" && secret && !busy && login()} style={inp} placeholder="••••••••" />
            <button onClick={login} disabled={busy || !secret} style={{ marginTop: 12, width: "100%", background: G, border: "none", color: "#0a0608", padding: "11px", borderRadius: 8, fontSize: 14, fontWeight: 700, cursor: busy || !secret ? "default" : "pointer", opacity: busy || !secret ? .6 : 1 }}>{busy ? "…" : "Unlock"}</button>
            {msg && <div style={{ marginTop: 10, color: "#e07060", fontSize: 13 }}>{msg}</div>}
          </div>
        ) : (
          <>
            <div style={{ ...box, marginBottom: 14 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                <div>
                  <div style={{ fontSize: 13, color: "rgba(244,237,216,.6)" }}>Egress Safe Mode</div>
                  <div style={{ fontSize: 20, fontWeight: 700, color: state?.on ? "#e8613a" : "#7ecfb3" }}>{state?.on ? "ON" : "OFF"}</div>
                </div>
                <button onClick={toggle} disabled={busy || state?.source === "env"} style={{ background: state?.on ? "rgba(126,207,179,.12)" : "rgba(232,97,58,.12)", border: `1px solid ${state?.on ? "rgba(126,207,179,.4)" : "rgba(232,97,58,.4)"}`, color: state?.on ? "#7ecfb3" : "#e8613a", padding: "10px 18px", borderRadius: 8, fontSize: 14, fontWeight: 700, cursor: busy || state?.source === "env" ? "default" : "pointer", opacity: state?.source === "env" ? .5 : 1 }}>
                  {state?.on ? "Turn OFF" : "Turn ON"}
                </button>
              </div>
              {state?.source === "env" && <div style={{ marginTop: 10, fontSize: 12, color: "#f0d080" }}>Forced on by the EGRESS_SAFE_MODE env var — remove that var to control it here.</div>}
              <div style={{ marginTop: 12, fontSize: 12, color: "rgba(244,237,216,.5)", lineHeight: 1.6 }}>
                When ON: the board serves only from cache (no database reads), and background alert jobs skip their run. Turn it on if egress is spiking near the cap; turn it off once you're clear.
              </div>
              {msg && <div style={{ marginTop: 10, color: "#e07060", fontSize: 13 }}>{msg}</div>}
            </div>
            {state?.egress && (() => {
              const e = state.egress;
              const bar = (used, cap) => { const p = Math.min(100, Math.round((used / (cap || 1)) * 100)); return <div style={{ height: 6, background: "rgba(244,237,216,.08)", borderRadius: 4, overflow: "hidden", marginTop: 4 }}><div style={{ width: p + "%", height: "100%", background: p >= 100 ? "#e8613a" : p >= 75 ? "#f0d080" : "#7ecfb3" }} /></div>; };
              return <div style={{ ...box, marginBottom: 14 }}>
                <div style={{ fontSize: 13, color: "rgba(244,237,216,.6)", marginBottom: 8 }}>Server egress budget</div>
                <div style={{ fontSize: 12 }}>Today (UTC {e.day}): <b>{e.dayMB} MB</b> / {e.dailyBudgetMB} MB</div>
                {bar(e.dayMB, e.dailyBudgetMB)}
                <div style={{ fontSize: 12, marginTop: 10 }}>Billing cycle (since {e.cycleStart}): <b>{e.cycleMB} MB</b> / {e.cycleBudgetMB} MB</div>
                {bar(e.cycleMB, e.cycleBudgetMB)}
                {e.trip && <div style={{ marginTop: 10, fontSize: 12, color: "#e8613a" }}>Safe mode was turned on automatically: {e.trip.reason === "daily" ? "daily" : "billing-cycle"} budget exceeded. It turns itself off when the {e.trip.reason === "daily" ? "UTC day" : "cycle"} rolls over.</div>}
                {e.override && <div style={{ marginTop: 10, fontSize: 12, color: "#f0d080" }}>Budget override active until the {e.override.reason === "daily" ? "UTC day" : "cycle"} rolls over.</div>}
                {e.top && e.top.length > 0 && <div style={{ marginTop: 10, fontSize: 11, color: "rgba(244,237,216,.5)", lineHeight: 1.7 }}>
                  Biggest this cycle: {e.top.slice(0, 6).map(x => `${x.kind} ${x.mb} MB`).join(" · ")}
                </div>}
                <div style={{ marginTop: 8, fontSize: 11, color: "rgba(244,237,216,.35)" }}>Counts server-side Supabase traffic only; browser sign-in/profile loads are not included.</div>
              </div>;
            })()}
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <a href="/?guest=1" style={{ textDecoration: "none", color: "#c9a84c", fontSize: 13, border: "1px solid rgba(201,168,76,.25)", borderRadius: 8, padding: "9px 14px" }}>Open board (guest) →</a>
              <a href="/verify" style={{ textDecoration: "none", color: "#c9a84c", fontSize: 13, border: "1px solid rgba(201,168,76,.25)", borderRadius: 8, padding: "9px 14px" }}>ATS verify →</a>
              <a href="/admin" style={{ textDecoration: "none", color: "#c9a84c", fontSize: 13, border: "1px solid rgba(201,168,76,.25)", borderRadius: 8, padding: "9px 14px" }}>Admin →</a>
              <button onClick={signOut} style={{ marginLeft: "auto", background: "none", border: "1px solid rgba(244,237,216,.2)", color: "rgba(244,237,216,.6)", borderRadius: 8, padding: "9px 14px", fontSize: 13, cursor: "pointer" }}>End session</button>
            </div>
          </>
        )}
      </div>
    </div>
  </>;
}