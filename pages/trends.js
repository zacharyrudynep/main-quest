// /trends — game-industry hiring trends: which studios are posting the most new roles, how
// fast, and how the whole industry's hiring is moving week to week. Server-rendered from the
// summary the snapshot build writes (lib/hiringTrends.js) — no database reads — so it's
// crawlable and cheap to serve.
import Head from "next/head";
import { useMemo, useState } from "react";
import { readTrends } from "../lib/hiringTrends";
import { companySlug } from "../lib/snapshot";

const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://mainquestjobs.com";
const GOLD = "#c9a84c", TEXT = "#f4edd8";
const TIERS = ["AAA", "AA", "Indie", "Publishers", "Outsourcing"];

export async function getServerSideProps({ res }) {
  res.setHeader("Cache-Control", "public, max-age=300, s-maxage=600");
  const t = readTrends();
  if (!t) return { props: { t: null } };
  const studios = (t.studios || []).map((s) => ({ ...s, slug: companySlug(s.name) }));
  return { props: { t: { ...t, studios } } };
}

const fmtWeek = (ms) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function Bars({ weeks, values }) {
  const max = Math.max(1, ...values);
  const w = 720, h = 170, pad = 26, bw = (w - pad) / values.length;
  return <svg viewBox={`0 0 ${w} ${h + 24}`} style={{ width: "100%", height: "auto", display: "block" }} role="img" aria-label="New roles per week">
    {[0.5, 1].map((f) => <line key={f} x1={pad} x2={w} y1={h - (h - 14) * f} y2={h - (h - 14) * f} stroke="rgba(244,237,216,.07)" />)}
    <text x={0} y={18} fill="rgba(244,237,216,.4)" fontSize="10">{max}</text>
    {values.map((v, i) => {
      const bh = Math.max(v ? 2 : 0, (v / max) * (h - 14));
      const x = pad + i * bw + 4;
      return <g key={i}>
        <rect x={x} y={h - bh} width={bw - 8} height={bh} rx="3" fill={i === values.length - 1 ? "rgba(201,168,76,.45)" : GOLD}><title>{`Week of ${fmtWeek(weeks[i])}: ${v} new roles${i === values.length - 1 ? " (so far)" : ""}`}</title></rect>
        {v > 0 && <text x={x + (bw - 8) / 2} y={h - bh - 4} fill="rgba(244,237,216,.7)" fontSize="10" textAnchor="middle">{v}</text>}
        {i % 2 === 1 && <text x={x + (bw - 8) / 2} y={h + 16} fill="rgba(244,237,216,.4)" fontSize="10" textAnchor="middle">{fmtWeek(weeks[i])}</text>}
      </g>;
    })}
  </svg>;
}

function Spark({ data }) {
  const max = Math.max(1, ...data), w = 72, h = 20, step = w / (data.length - 1 || 1);
  const d = data.map((v, i) => `${i ? "L" : "M"}${(i * step).toFixed(1)},${(h - 2 - (v / max) * (h - 4)).toFixed(1)}`).join(" ");
  return <svg width={w} height={h} aria-hidden="true" style={{ display: "block" }}><path d={d} fill="none" stroke={GOLD} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" /></svg>;
}

export default function Trends({ t }) {
  const [tier, setTier] = useState("All");
  const [limit, setLimit] = useState(30);
  const list = useMemo(() => (t ? t.studios.filter((s) => tier === "All" || s.tier === tier) : []), [t, tier]);
  const growing = useMemo(() => (t && t.changeReady ? list.filter((s) => s.prev30 >= 3 && s.new30 > s.prev30).map((s) => ({ ...s, pct: Math.round(((s.new30 - s.prev30) / s.prev30) * 100) })).sort((a, b) => b.pct - a.pct).slice(0, 10) : []), [t, list]);

  const title = "Game Industry Hiring Trends — Who's Hiring Now | Main Quest";
  const desc = t ? `${t.totals.new30.toLocaleString()} new game-industry roles in the last 30 days across ${t.studios.filter((s) => s.new30 > 0).length} studios. See which studios are hiring the most, week by week.` : "Which game studios are hiring the most right now, updated through the day.";
  const card = { background: "rgba(201,168,76,.04)", border: "1px solid rgba(201,168,76,.14)", borderRadius: 12, padding: "14px 16px" };
  const chip = (on) => ({ background: on ? "rgba(201,168,76,.16)" : "rgba(244,237,216,.04)", border: `1px solid ${on ? "rgba(201,168,76,.5)" : "rgba(244,237,216,.12)"}`, color: on ? "#f0d080" : TEXT, borderRadius: 20, padding: "6px 12px", fontSize: 12.5, fontWeight: 700, cursor: "pointer" });

  return (
    <>
      <Head>
        <title>{title}</title>
        <meta name="description" content={desc} />
        <link rel="canonical" href={`${SITE}/trends`} />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="Main Quest" />
        <meta property="og:title" content={title} />
        <meta property="og:description" content={desc} />
        <meta property="og:url" content={`${SITE}/trends`} />
        <meta property="og:image" content={`${SITE}/og-default.png`} />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>
      <div style={{ minHeight: "100vh", background: "radial-gradient(1100px 620px at 50% -12%, rgba(139,32,32,.16), transparent), #080608", color: TEXT, fontFamily: "system-ui,-apple-system,Segoe UI,Roboto,sans-serif" }}>
        <header style={{ maxWidth: 900, margin: "0 auto", padding: "18px 20px", display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
          <a href="/" style={{ fontFamily: "Georgia,serif", fontSize: 20, fontWeight: "bold", letterSpacing: 2, color: "#f0d080", textDecoration: "none" }}>MAIN QUEST</a>
          <div style={{ flex: 1 }} />
          <a href="/" style={{ color: GOLD, fontSize: 13, textDecoration: "none" }}>Job board</a>
          <a href="/salaries" style={{ color: GOLD, fontSize: 13, textDecoration: "none" }}>Salaries</a>
        </header>
        <main style={{ maxWidth: 900, margin: "0 auto", padding: "4px 20px 70px", display: "flex", flexDirection: "column", gap: 16 }}>
          <div>
            <h1 style={{ fontFamily: "'Cinzel',serif", fontSize: 28, fontWeight: 800, color: "#f0d080", margin: "6px 0 6px" }}>Game Industry Hiring Trends</h1>
            <p style={{ color: "rgba(244,237,216,.6)", fontSize: 14, lineHeight: 1.6, margin: 0 }}>Which studios are posting the most new roles, and how hiring across the industry is moving week to week. Updated through the day from the live job board.</p>
          </div>

          {!t ? <div style={card}>Trends are being gathered — check back after the board's next refresh.</div> : <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 10 }}>
              {[["Open roles", t.totals.open], ["New this week", t.totals.new7], ["New in 30 days", t.totals.new30], ["Studios hiring", t.studios.filter((s) => s.new30 > 0).length]].map(([l, v]) => (
                <div key={l} style={card}><div style={{ fontSize: 11, color: "rgba(244,237,216,.5)", textTransform: "uppercase", letterSpacing: 0.8 }}>{l}</div><div style={{ fontSize: 26, fontWeight: 800, color: "#f0d080", marginTop: 4 }}>{v.toLocaleString()}</div></div>
              ))}
            </div>

            <div style={card}>
              <div style={{ fontFamily: "'Cinzel',serif", fontWeight: 700, color: GOLD, marginBottom: 8 }}>New roles per week</div>
              <Bars weeks={t.weeks} values={t.totals.weekly} />
              {t.trackedDays < 84 && <p style={{ fontSize: 11.5, color: "rgba(244,237,216,.45)", margin: "8px 0 0", lineHeight: 1.5 }}>Tracking started {new Date(t.trackingSince).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}. Weeks before that only count roles that are still open, so they read lower than they really were.</p>}
            </div>

            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {["All", ...TIERS].map((x) => <button key={x} onClick={() => { setTier(x); setLimit(30); }} style={chip(tier === x)}>{x}</button>)}
            </div>

            {t.changeReady && growing.length > 0 && <div style={card}>
              <div style={{ fontFamily: "'Cinzel',serif", fontWeight: 700, color: GOLD, marginBottom: 8 }}>Fastest growing</div>
              {growing.map((s) => <a key={s.name} href={`/companies/${s.slug}`} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "7px 0", borderTop: "1px solid rgba(244,237,216,.06)", color: TEXT, textDecoration: "none", fontSize: 14 }}>
                <span>{s.name}</span><span style={{ color: "#7ecfb3", fontWeight: 700 }}>+{s.pct}% <span style={{ color: "rgba(244,237,216,.45)", fontWeight: 400 }}>({s.prev30} → {s.new30})</span></span>
              </a>)}
            </div>}

            <div style={card}>
              <div style={{ fontFamily: "'Cinzel',serif", fontWeight: 700, color: GOLD, marginBottom: 4 }}>Most new roles in the last 30 days</div>
              {!t.changeReady && <p style={{ fontSize: 11.5, color: "rgba(244,237,216,.45)", margin: "0 0 8px" }}>Month-over-month growth appears once there are 60 days of tracking.</p>}
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13.5 }}>
                  <thead><tr style={{ color: "rgba(244,237,216,.5)", textAlign: "left", fontSize: 11.5 }}>
                    <th style={{ padding: "6px 6px 6px 0" }}>Studio</th><th style={{ padding: 6, textAlign: "right" }}>New (30d)</th><th style={{ padding: 6, textAlign: "right" }}>Open now</th><th style={{ padding: 6, textAlign: "right" }}>Closed (30d)</th>{t.changeReady && <th style={{ padding: 6, textAlign: "right" }}>vs prior 30d</th>}<th style={{ padding: 6 }}>12 weeks</th>
                  </tr></thead>
                  <tbody>{list.slice(0, limit).map((s) => {
                    const ch = t.changeReady && s.prev30 > 0 ? Math.round(((s.new30 - s.prev30) / s.prev30) * 100) : null;
                    return <tr key={s.name} style={{ borderTop: "1px solid rgba(244,237,216,.06)" }}>
                      <td style={{ padding: "8px 6px 8px 0" }}><a href={`/companies/${s.slug}`} style={{ color: TEXT, textDecoration: "none", fontWeight: 600 }}>{s.name}</a><div style={{ fontSize: 11, color: "rgba(244,237,216,.4)" }}>{[s.tier, (s.countries || []).join(", ")].filter(Boolean).join(" · ")}</div></td>
                      <td style={{ padding: 6, textAlign: "right", fontWeight: 800, color: "#f0d080" }}>{s.new30}</td>
                      <td style={{ padding: 6, textAlign: "right" }}>{s.open}</td>
                      <td style={{ padding: 6, textAlign: "right", color: "rgba(244,237,216,.55)" }}>{s.closed30}</td>
                      {t.changeReady && <td style={{ padding: 6, textAlign: "right", color: ch == null ? "rgba(244,237,216,.4)" : ch >= 0 ? "#7ecfb3" : "#ff8a7a" }}>{ch == null ? "—" : `${ch >= 0 ? "+" : ""}${ch}%`}</td>}
                      <td style={{ padding: 6 }}><Spark data={s.weekly} /></td>
                    </tr>;
                  })}</tbody>
                </table>
              </div>
              {list.length > limit && <button onClick={() => setLimit((l) => l + 50)} style={{ ...chip(false), marginTop: 10 }}>Show more ({list.length - limit} left)</button>}
            </div>

            <p style={{ fontSize: 11.5, color: "rgba(244,237,216,.4)", lineHeight: 1.6, margin: 0 }}>How this works: the board checks every studio's job site through the day and notes when each role first appears and when it's taken down. "New" counts roles that appeared in the period; "closed" counts roles that were taken down. Last updated {new Date(t.builtAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC.</p>
          </>}
        </main>
      </div>
    </>
  );
}