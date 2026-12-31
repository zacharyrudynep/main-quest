// components/YearWrapped.js — "Your Year on Main Quest": a story-style recap of the user's
// year (applications, interviews, offers, studios, activity, AI tools), shown once on the
// first visit of the new year and re-openable from the Account panel. "Share" draws the
// stats as a 1080×1350 graphic in the site's style and opens the share sheet (or downloads).
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabase";

const GOLD = "#c9a84c", GOLD2 = "#f0d080", EMBER = "#e8613a", TEAL = "#7ecfb3", INK = "#f4edd8";
const G = `linear-gradient(135deg, ${GOLD}, ${EMBER})`;
const fmt = (n) => (Number(n) || 0).toLocaleString();

async function token() { const { data } = await supabase.auth.getSession(); return data && data.session && data.session.access_token; }
export async function fetchWrapped(year) {
  const tk = await token(); if (!tk) return null;
  const r = await fetch(`/api/wrapped?year=${year}`, { headers: { Authorization: `Bearer ${tk}` } });
  if (!r.ok) return null;
  return r.json();
}
export async function markWrappedSeen(year) {
  try { localStorage.setItem(`mq_wrapped_seen_${year}`, "1"); } catch (e) {}
  try { const tk = await token(); if (!tk) return; await fetch("/api/wrapped", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${tk}` }, body: JSON.stringify({ year, seen: true }) }); } catch (e) {}
}
// The year a Wrapped is shown for: last year (it appears from January 1st on).
export const wrappedYear = () => new Date().getFullYear() - 1;

// ── Slides ─────────────────────────────────────────────────────────────────────
function slidesFor(year, s, name) {
  const out = [];
  out.push({ key: "intro", bg: ["#2a0f12", "#0a0608"], render: () => <>
    <Kicker>Main Quest · {year} Wrapped</Kicker>
    <Big style={{ fontSize: 46 }}>{name ? `${name.split(" ")[0]}, ` : ""}your {year} quest</Big>
    <P>Every search, save and application you made this year — rolled into one recap.</P>
  </> });
  if (s.applications > 0) out.push({ key: "apps", bg: ["#2b1608", "#0a0608"], render: () => <>
    <Kicker>You applied to</Kicker>
    <Num>{fmt(s.applications)}</Num>
    <Big>{s.applications === 1 ? "job" : "jobs"}</Big>
    {s.busiestMonth && <P><b style={{ color: GOLD2 }}>{s.busiestMonth.name}</b> was your busiest month, with {s.busiestMonth.n} application{s.busiestMonth.n === 1 ? "" : "s"}.</P>}
    <MonthBars data={s.byMonth} />
  </> });
  if (s.applications > 0) out.push({ key: "pipeline", bg: ["#0f2420", "#0a0608"], render: () => <>
    <Kicker>Your pipeline</Kicker>
    <Funnel rows={[["Applied", s.applications, GOLD], ["Interviews", s.interviews, TEAL], ["Offers", s.offers, GOLD2]]} />
    <P>{s.offers > 0 ? `${s.offers} offer${s.offers === 1 ? "" : "s"}. That's the whole point — well played.` : s.interviews > 0 ? `${s.interviews} interview${s.interviews === 1 ? "" : "s"} — studios wanted to hear from you.` : "Every application is a roll of the dice. Next year, more of them land."}</P>
  </> });
  if (s.topStudios && s.topStudios.length) out.push({ key: "studios", bg: ["#22102a", "#0a0608"], render: () => <>
    <Kicker>The studios you chased</Kicker>
    <div style={{ display: "flex", flexDirection: "column", gap: 12, margin: "18px 0 8px", width: "100%" }}>
      {s.topStudios.map((t, i) => <div key={t.name} style={{ display: "flex", alignItems: "center", gap: 14, background: "rgba(244,237,216,.05)", border: "1px solid rgba(201,168,76,.22)", borderRadius: 14, padding: "12px 16px" }}>
        <span style={{ fontFamily: "'Cinzel',serif", fontSize: 26, fontWeight: 800, color: i === 0 ? GOLD2 : "rgba(240,208,128,.6)", width: 26 }}>{i + 1}</span>
        <span style={{ flex: 1, fontFamily: "'Cinzel',serif", fontSize: 17, fontWeight: 700, textAlign: "left" }}>{t.name}</span>
        <span style={{ fontSize: 13, color: "rgba(244,237,216,.6)" }}>{t.n} app{t.n === 1 ? "" : "s"}</span>
      </div>)}
    </div>
    {s.studiosExplored > 3 && <P>…out of <b style={{ color: GOLD2 }}>{fmt(s.studiosExplored)}</b> studios you explored.</P>}
  </> });
  out.push({ key: "explore", bg: ["#0d1a2a", "#0a0608"], render: () => <>
    <Kicker>You explored</Kicker>
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, width: "100%", margin: "16px 0 6px" }}>
      <Tile n={s.views} l="jobs viewed" />
      <Tile n={s.searches} l="searches" />
      <Tile n={s.saves} l="jobs saved" />
      <Tile n={s.daysActive} l="days on the hunt" />
    </div>
    {s.topSearch && <P>Your most-searched: <b style={{ color: GOLD2 }}>“{s.topSearch}”</b></P>}
  </> });
  if (s.interviewPreps + s.tailoredResumes + s.aiUses > 0) out.push({ key: "ai", bg: ["#2a1a06", "#0a0608"], render: () => <>
    <Kicker>Your AI sidekick</Kicker>
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, width: "100%", margin: "16px 0 6px" }}>
      <Tile n={s.tailoredResumes} l="resumes tailored" />
      <Tile n={s.interviewPreps} l="interview preps" />
    </div>
    <P>You put the tools to work — {fmt(s.aiUses || s.tailoredResumes + s.interviewPreps)} AI assist{(s.aiUses || 0) === 1 ? "" : "s"} this year.</P>
  </> });
  out.push({ key: "title", bg: ["#2a0f12", "#120708"], render: () => <>
    <Kicker>Your {year} title</Kicker>
    <div style={{ fontSize: 54, margin: "10px 0 4px" }}>✦</div>
    <Big style={{ fontSize: 44, background: G, WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>{s.badge.title}</Big>
    <P>{s.badge.line}</P>
  </> });
  out.push({ key: "summary", bg: ["#1d0d10", "#0a0608"], summary: true, render: () => <>
    <Kicker>{year} on Main Quest</Kicker>
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10, width: "100%", margin: "16px 0 10px" }}>
      <Tile n={s.applications} l="applied" small /><Tile n={s.interviews} l="interviews" small /><Tile n={s.offers} l="offers" small />
      <Tile n={s.views} l="jobs viewed" small /><Tile n={s.saves} l="saved" small /><Tile n={s.daysActive} l="days active" small />
    </div>
    <div style={{ fontFamily: "'Cinzel',serif", fontSize: 20, fontWeight: 800, color: GOLD2 }}>{s.badge.title}</div>
    <P style={{ marginTop: 6 }}>Here's to {year + 1}. May your next quest end in an offer.</P>
  </> });
  return out;
}

// ── Little building blocks ─────────────────────────────────────────────────────
const Kicker = ({ children }) => <div style={{ fontSize: 12, letterSpacing: 2.4, textTransform: "uppercase", color: "rgba(240,208,128,.8)", fontFamily: "'Cinzel',serif", marginBottom: 12 }}>{children}</div>;
const Big = ({ children, style }) => <div style={{ fontFamily: "'Cinzel Decorative','Cinzel',serif", fontSize: 34, fontWeight: 700, lineHeight: 1.15, color: INK, ...(style || {}) }}>{children}</div>;
const Num = ({ children }) => <div style={{ fontFamily: "'Cinzel',serif", fontSize: 108, fontWeight: 800, lineHeight: 1, background: G, WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent", margin: "4px 0", animation: "mqwPop .6s cubic-bezier(.2,1.4,.4,1)" }}>{children}</div>;
const P = ({ children, style }) => <p style={{ fontSize: 15, lineHeight: 1.6, color: "rgba(244,237,216,.75)", margin: "14px 0 0", maxWidth: 420, ...(style || {}) }}>{children}</p>;
const Tile = ({ n, l, small }) => <div style={{ background: "rgba(244,237,216,.05)", border: "1px solid rgba(201,168,76,.22)", borderRadius: 14, padding: small ? "12px 6px" : "16px 10px" }}>
  <div style={{ fontFamily: "'Cinzel',serif", fontSize: small ? 26 : 36, fontWeight: 800, color: GOLD2, lineHeight: 1 }}>{fmt(n)}</div>
  <div style={{ fontSize: small ? 10.5 : 12, color: "rgba(244,237,216,.6)", marginTop: 6, textTransform: "uppercase", letterSpacing: .6 }}>{l}</div>
</div>;
function MonthBars({ data }) {
  const max = Math.max(1, ...(data || []));
  return <div style={{ display: "flex", alignItems: "flex-end", gap: 5, height: 70, width: "100%", maxWidth: 380, margin: "18px auto 0" }}>
    {(data || []).map((n, i) => <div key={i} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
      <div style={{ width: "100%", height: `${Math.max(3, (n / max) * 56)}px`, borderRadius: 4, background: n === max ? G : "rgba(201,168,76,.35)", animation: `mqwGrow .7s ${i * 0.04}s both` }} />
      <span style={{ fontSize: 9, color: "rgba(244,237,216,.45)" }}>{"JFMAMJJASOND"[i]}</span>
    </div>)}
  </div>;
}
function Funnel({ rows }) {
  const max = Math.max(1, rows[0][1]);
  return <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: 12, margin: "18px 0 4px" }}>
    {rows.map(([l, n, c], i) => <div key={l} style={{ display: "flex", alignItems: "center", gap: 12 }}>
      <span style={{ width: 86, textAlign: "right", fontSize: 13, color: "rgba(244,237,216,.7)" }}>{l}</span>
      <div style={{ flex: 1, height: 34, borderRadius: 10, background: "rgba(244,237,216,.05)", overflow: "hidden" }}>
        <div style={{ width: `${Math.max(n ? 6 : 0, (n / max) * 100)}%`, height: "100%", borderRadius: 10, background: `linear-gradient(90deg, ${c}, ${c}88)`, animation: `mqwGrow .8s ${i * 0.15}s both`, transformOrigin: "left" }} />
      </div>
      <span style={{ width: 40, fontFamily: "'Cinzel',serif", fontSize: 20, fontWeight: 800, color: c }}>{fmt(n)}</span>
    </div>)}
  </div>;
}

// ── Share graphic (1080 × 1350, drawn on a canvas) ──────────────────────────────
async function drawShareImage(year, s, name) {
  const W = 1080, H = 1350;
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d");
  try { await Promise.all(["800 64px Cinzel", "700 64px 'Cinzel Decorative'"].map((f) => document.fonts.load(f))); } catch (e) {}
  // Background: deep night with an ember glow top-left and gold glow bottom-right.
  x.fillStyle = "#0a0608"; x.fillRect(0, 0, W, H);
  const g1 = x.createRadialGradient(200, 120, 20, 200, 120, 900); g1.addColorStop(0, "rgba(139,32,32,.55)"); g1.addColorStop(1, "rgba(139,32,32,0)");
  x.fillStyle = g1; x.fillRect(0, 0, W, H);
  const g2 = x.createRadialGradient(950, 1250, 20, 950, 1250, 800); g2.addColorStop(0, "rgba(201,168,76,.32)"); g2.addColorStop(1, "rgba(201,168,76,0)");
  x.fillStyle = g2; x.fillRect(0, 0, W, H);
  // Gold frame.
  const fr = x.createLinearGradient(0, 0, W, H); fr.addColorStop(0, GOLD); fr.addColorStop(1, EMBER);
  x.strokeStyle = fr; x.lineWidth = 4; roundRect(x, 36, 36, W - 72, H - 72, 36); x.stroke();
  const goldText = (y0, y1) => { const t = x.createLinearGradient(0, y0, W, y1); t.addColorStop(0, GOLD); t.addColorStop(1, EMBER); return t; };
  x.textAlign = "center"; x.textBaseline = "alphabetic";
  x.fillStyle = "rgba(240,208,128,.85)"; x.font = "700 30px Cinzel, Georgia, serif"; spaced(x, `MAIN QUEST · ${year} WRAPPED`, W / 2, 140, 6);
  x.fillStyle = INK; x.font = "700 64px 'Cinzel Decorative', Cinzel, Georgia, serif";
  x.fillText(name ? `${name.split(" ")[0]}'s ${year}` : `My ${year}`, W / 2, 240);
  // Hero number.
  // Hero: applications — or, for someone who only explored this year, jobs viewed.
  const hero = s.applications > 0 ? [s.applications, s.applications === 1 ? "JOB APPLIED TO" : "JOBS APPLIED TO"] : [s.views, s.views === 1 ? "JOB VIEWED" : "JOBS VIEWED"];
  x.fillStyle = goldText(0, 300); x.font = "800 230px Cinzel, Georgia, serif"; x.fillText(fmt(hero[0]), W / 2, 520);
  x.fillStyle = "rgba(244,237,216,.75)"; x.font = "700 38px Cinzel, Georgia, serif"; x.fillText(hero[1], W / 2, 585);
  // Stat tiles.
  const tiles = s.applications > 0
    ? [[s.interviews, "INTERVIEWS"], [s.offers, "OFFERS"], [s.views, "JOBS VIEWED"], [s.saves, "JOBS SAVED"], [s.studiosExplored, "STUDIOS EXPLORED"], [s.daysActive, "DAYS ACTIVE"]]
    : [[s.searches, "SEARCHES"], [s.saves, "JOBS SAVED"], [s.studiosExplored, "STUDIOS EXPLORED"], [s.daysActive, "DAYS ACTIVE"], [s.interviewPreps, "INTERVIEW PREPS"], [s.tailoredResumes, "RESUMES TAILORED"]];
  const tw = 290, th = 170, gap = 30, ox = (W - (tw * 3 + gap * 2)) / 2, oy = 650;
  tiles.forEach(([n, l], i) => {
    const tx = ox + (i % 3) * (tw + gap), ty = oy + Math.floor(i / 3) * (th + gap);
    x.fillStyle = "rgba(244,237,216,.05)"; roundRect(x, tx, ty, tw, th, 24); x.fill();
    x.strokeStyle = "rgba(201,168,76,.3)"; x.lineWidth = 2; roundRect(x, tx, ty, tw, th, 24); x.stroke();
    x.fillStyle = GOLD2; x.font = "800 72px Cinzel, Georgia, serif"; x.fillText(fmt(n), tx + tw / 2, ty + 95);
    x.fillStyle = "rgba(244,237,216,.6)"; x.font = "600 22px system-ui, sans-serif"; spaced(x, l, tx + tw / 2, ty + 140, 2);
  });
  // Title badge.
  x.fillStyle = "rgba(240,208,128,.8)"; x.font = "700 26px Cinzel, Georgia, serif"; spaced(x, `MY ${year} TITLE`, W / 2, 1105, 5);
  x.fillStyle = goldText(0, 1100); x.font = "700 70px 'Cinzel Decorative', Cinzel, Georgia, serif"; x.fillText(s.badge.title, W / 2, 1190);
  x.fillStyle = "rgba(244,237,216,.45)"; x.font = "600 28px system-ui, sans-serif"; x.fillText("mainquestjobs.com", W / 2, 1265);
  return new Promise((r) => c.toBlob((b) => r(b), "image/png"));
}
function roundRect(x, X, Y, w, h, r) { x.beginPath(); x.moveTo(X + r, Y); x.arcTo(X + w, Y, X + w, Y + h, r); x.arcTo(X + w, Y + h, X, Y + h, r); x.arcTo(X, Y + h, X, Y, r); x.arcTo(X, Y, X + w, Y, r); x.closePath(); }
function spaced(x, text, cx, y, sp) { const chars = [...text]; const w = chars.reduce((a, ch) => a + x.measureText(ch).width + sp, -sp); let px = cx - w / 2; x.save(); x.textAlign = "left"; for (const ch of chars) { x.fillText(ch, px, y); px += x.measureText(ch).width + sp; } x.restore(); }

// ── The modal ──────────────────────────────────────────────────────────────────
export default function YearWrapped({ year, data, name, onClose }) {
  const s = data && data.stats;
  const slides = useMemo(() => (s ? slidesFor(year, s, name) : []), [year, s, name]);
  const [i, setI] = useState(0);
  const [sharing, setSharing] = useState("");
  const [preview, setPreview] = useState(null);
  const touch = useRef(null);
  const go = (d) => setI((k) => Math.min(slides.length - 1, Math.max(0, k + d)));
  useEffect(() => { const k = (e) => { if (e.key === "ArrowRight") go(1); else if (e.key === "ArrowLeft") go(-1); else if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); });
  useEffect(() => { const prev = document.body.style.overflow; document.body.style.overflow = "hidden"; return () => { document.body.style.overflow = prev; }; }, []);
  if (!s || !slides.length) return null;
  const sl = slides[i];

  const share = async () => {
    setSharing("…");
    try {
      const blob = await drawShareImage(year, s, name);
      const file = new File([blob], `main-quest-${year}-wrapped.png`, { type: "image/png" });
      const text = `My ${year} on Main Quest: ${s.applications} applications, ${s.interviews} interviews, ${s.offers} offers. ✦ ${s.badge.title}`;
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: `My ${year} Wrapped`, text }); setSharing(""); return; } catch (e) { if (e && e.name === "AbortError") { setSharing(""); return; } }
      }
      setPreview(URL.createObjectURL(blob)); setSharing("");
    } catch (e) { setSharing("Couldn't make the image — try again."); }
  };

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 99990, background: "rgba(3,2,4,.88)", backdropFilter: "blur(8px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 14 }} onClick={onClose}>
      <style>{`@keyframes mqwPop{from{opacity:0;transform:scale(.6)}to{opacity:1;transform:none}}@keyframes mqwGrow{from{transform:scaleY(0);opacity:0}to{transform:none;opacity:1}}@keyframes mqwIn{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}`}</style>
      <div onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => { touch.current = e.touches[0].clientX; }}
        onTouchEnd={(e) => { if (touch.current == null) return; const dx = e.changedTouches[0].clientX - touch.current; if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1); touch.current = null; }}
        style={{ position: "relative", width: "100%", maxWidth: 440, height: "min(780px, calc(100vh - 28px))", borderRadius: 26, overflow: "hidden", border: "1px solid rgba(201,168,76,.35)", boxShadow: "0 40px 120px rgba(0,0,0,.7)", background: `radial-gradient(520px 420px at 20% 0%, ${sl.bg[0]}, transparent), radial-gradient(500px 400px at 100% 100%, rgba(201,168,76,.18), transparent), ${sl.bg[1]}`, transition: "background .5s ease", color: INK, fontFamily: "system-ui,-apple-system,Segoe UI,Roboto,sans-serif" }}>
        {/* progress */}
        <div style={{ position: "absolute", top: 14, left: 16, right: 16, display: "flex", gap: 5, zIndex: 3 }}>
          {slides.map((_, k) => <div key={k} onClick={() => setI(k)} style={{ flex: 1, height: 4, borderRadius: 3, cursor: "pointer", background: k <= i ? G : "rgba(244,237,216,.18)" }} />)}
        </div>
        <button onClick={onClose} aria-label="Close" style={{ position: "absolute", top: 26, right: 14, zIndex: 4, width: 32, height: 32, borderRadius: "50%", border: "1px solid rgba(244,237,216,.2)", background: "rgba(0,0,0,.35)", color: INK, fontSize: 15, cursor: "pointer" }}>✕</button>
        {/* tap zones */}
        <div onClick={() => go(-1)} style={{ position: "absolute", left: 0, top: 60, bottom: 90, width: "32%", zIndex: 1, cursor: i > 0 ? "w-resize" : "default" }} />
        <div onClick={() => go(1)} style={{ position: "absolute", right: 0, top: 60, bottom: 90, width: "68%", zIndex: 1, cursor: i < slides.length - 1 ? "e-resize" : "default" }} />
        <div key={sl.key} style={{ position: "absolute", inset: "64px 26px 96px", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", textAlign: "center", animation: "mqwIn .45s ease-out", pointerEvents: "none" }}>
          <div style={{ width: "100%", display: "flex", flexDirection: "column", alignItems: "center", pointerEvents: sl.summary ? "auto" : "none" }}>{sl.render()}</div>
        </div>
        {/* footer */}
        <div style={{ position: "absolute", left: 18, right: 18, bottom: 18, display: "flex", gap: 10, zIndex: 2 }}>
          {i < slides.length - 1
            ? <><button onClick={share} style={btn(false)}>{sharing || "Share"}</button><button onClick={() => go(1)} style={btn(true)}>Next</button></>
            : <><button onClick={share} style={btn(true)}>{sharing || "Share my year ✦"}</button><button onClick={onClose} style={btn(false)}>Done</button></>}
        </div>
        {preview && <div onClick={() => { URL.revokeObjectURL(preview); setPreview(null); }} style={{ position: "absolute", inset: 0, zIndex: 6, background: "rgba(3,2,4,.92)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 12, padding: 18 }}>
          <img src={preview} alt={`My ${year} Wrapped`} onClick={(e) => e.stopPropagation()} style={{ width: "100%", maxWidth: 340, borderRadius: 14, border: "1px solid rgba(201,168,76,.35)" }} />
          <div style={{ display: "flex", gap: 10 }} onClick={(e) => e.stopPropagation()}>
            <a href={preview} download={`main-quest-${year}-wrapped.png`} style={{ ...btn(true), textDecoration: "none", display: "inline-block" }}>Download image</a>
            <button onClick={() => { URL.revokeObjectURL(preview); setPreview(null); }} style={btn(false)}>Back</button>
          </div>
          <div style={{ fontSize: 11.5, color: "rgba(244,237,216,.5)" }}>Save it, then post it anywhere.</div>
        </div>}
      </div>
    </div>
  );
}
const btn = (primary) => ({ flex: 1, background: primary ? G : "rgba(244,237,216,.07)", border: primary ? "none" : "1px solid rgba(244,237,216,.2)", color: primary ? "#0a0608" : INK, borderRadius: 12, padding: "13px 10px", fontSize: 14, fontWeight: 800, fontFamily: "'Cinzel',serif", cursor: "pointer", letterSpacing: .3 });