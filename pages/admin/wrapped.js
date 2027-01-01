// pages/admin/wrapped.js — Admin Wrapped: the site's Year in Review.
// Every finished year is frozen in the database the first time it's opened (and by the
// Jan 1 cron), so years can be compared side by side even after old data is cleaned up.
import Head from "next/head";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabase";
import AdminNav from "../../lib/AdminNav";

const GOLD = "#c9a84c", CREAM = "#f4edd8", EMBER = "#e8613a";
const G = "linear-gradient(135deg,#c9a84c,#e8613a)";
const MONTHS = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
const MONTHS_L = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const get = (o, path) => path.split(".").reduce((x, k) => (x == null ? undefined : x[k]), o);
const fmt = (v, f) => {
  if (v == null || Number.isNaN(v)) return "—";
  if (f === "money") return "$" + Number(v).toLocaleString("en-US", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 });
  if (f === "pct") return `${v}%`;
  if (f === "min") return `${v} min`;
  return Number(v).toLocaleString("en-US");
};
function delta(a, b) {
  if (typeof a !== "number" || typeof b !== "number") return null;
  if (b === 0) return a > 0 ? { txt: "new", up: true } : null;
  const d = Math.round(((a - b) / b) * 1000) / 10;
  return { txt: `${d > 0 ? "+" : ""}${d}%`, up: d >= 0, flat: d === 0 };
}

const HEADLINE = [
  { k: "traffic.visits", label: "Visits" },
  { k: "traffic.uniqueVisitors", label: "Unique visitors" },
  { k: "users.signups", label: "New members" },
  { k: "activity.applications", label: "Applications tracked" },
  { k: "revenue.revenue", label: "Revenue", f: "money" },
  { k: "activity.aiUses", label: "AI tools used" },
];
const SERIES = [
  { id: "visits", label: "Visits", k: "traffic.visitsByMonth" },
  { id: "signups", label: "New members", k: "users.signupsByMonth" },
  { id: "apps", label: "Applications", k: "activity.applicationsByMonth" },
  { id: "rev", label: "Revenue", k: "revenue.revenueByMonth", f: "money" },
];
const GROUPS = [
  { title: "Audience", rows: [
    ["traffic.visits", "Visits"], ["traffic.uniqueVisitors", "Unique visitors"], ["traffic.avgVisitsPerDay", "Avg visits / day"],
    ["traffic.returningVisitorPct", "Came back another day", "pct"], ["traffic.avgVisitMinutes", "Avg visit length", "min"],
    ["traffic.signedInVisitors", "Signed-in visitors"], ["traffic.botEventsFiltered", "Bot events filtered out", undefined, true]] },
  { title: "Members", rows: [
    ["users.signups", "New members"], ["users.totalUsersAtYearEnd", "Total members at year end"], ["users.lifetimeSignups", "Lifetime signups"],
    ["users.paidMembersAtSnapshot", "Paid members (at snapshot)"], ["users.paidConversionOfNew", "New members now paying", "pct"],
    ["users.studentTrials", "Student trials (all-time)"], ["traffic.activeMembers", "Members active this year"]] },
  { title: "Engagement", rows: [
    ["traffic.jobViews", "Job views"], ["traffic.applyClicks", "Apply clicks"], ["traffic.searches", "Searches"],
    ["activity.saves", "Jobs saved"], ["traffic.shares", "Jobs shared"], ["traffic.events", "Tracked actions"]] },
  { title: "Applications", rows: [
    ["activity.applications", "Applications tracked"], ["activity.applicants", "Members who applied"], ["activity.appsPerApplicant", "Apps per applicant"],
    ["activity.responseRate", "Heard back", "pct"], ["activity.interviewRate", "Reached interview", "pct"], ["activity.offers", "Offers"], ["activity.offerRate", "Offer rate", "pct"]] },
  { title: "AI tools", rows: [
    ["activity.aiUses", "Successful AI uses"], ["activity.aiUsers", "Members who used AI"], ["activity.interviewPreps", "Interview preps"],
    ["activity.aiFailedNotCharged", "Failed runs (not charged)", undefined, true]] },
  { title: "Revenue", rows: [
    ["revenue.revenue", "Revenue (net of refunds)", "money"], ["revenue.payments", "Payments"], ["revenue.payingCustomers", "Paying customers"],
    ["revenue.avgPayment", "Avg payment", "money"], ["revenue.newSubscriptions", "New subscriptions"], ["revenue.canceledSubscriptions", "Cancellations"],
    ["revenue.oneTimePurchases", "One-time purchases"], ["revenue.mrrAtSnapshot", "MRR at snapshot", "money"], ["revenue.arrAtSnapshot", "ARR at snapshot", "money"]] },
  { title: "Job board", rows: [
    ["board.openRolesAtSnapshot", "Open roles at snapshot"], ["board.studiosHiringAtSnapshot", "Studios hiring"], ["board.studiosInDirectory", "Studios in directory"],
    ["board.newRolesLast30Days", "New roles, last 30 days"], ["board.closedRolesLast30Days", "Closed roles, last 30 days"]] },
];
const LISTS = [
  ["traffic.topSearches", "Top searches"], ["traffic.zeroResultSearches", "Searches with no results"], ["traffic.topViewedStudios", "Most-viewed studios"],
  ["traffic.topClickedStudios", "Most apply clicks"], ["traffic.topViewedJobs", "Most-viewed jobs"], ["activity.topAppliedStudios", "Most-applied studios"],
  ["traffic.topCountries", "Visitors by country"], ["users.heardAbout", "How new members found us"], ["activity.aiByTool", "AI uses by tool"],
  ["board.topHiringStudios", "Biggest hirers (at snapshot)"], ["board.fastestGrowingStudios", "Fastest growing (30 days)"], ["users.planMix", "Plan mix (at snapshot)"],
];
const TABLE = [...HEADLINE, { k: "activity.saves", label: "Jobs saved" }, { k: "traffic.jobViews", label: "Job views" }, { k: "traffic.searches", label: "Searches" },
  { k: "activity.offers", label: "Offers" }, { k: "users.totalUsersAtYearEnd", label: "Members at year end" }, { k: "revenue.arrAtSnapshot", label: "ARR at snapshot", f: "money" },
  { k: "board.openRolesAtSnapshot", label: "Open roles at snapshot" }];

const card = { background: "linear-gradient(180deg, rgba(24,15,30,.62), rgba(12,8,16,.55))", border: "1px solid rgba(201,168,76,.16)", borderRadius: 16, padding: "18px 20px", minWidth: 0 };
const h3 = { fontFamily: "'Cinzel',serif", fontSize: 13, fontWeight: 800, letterSpacing: 1.2, textTransform: "uppercase", color: "#f0d080", marginBottom: 12 };
const btn = (primary) => ({ background: primary ? G : "rgba(201,168,76,.08)", color: primary ? "#0a0608" : GOLD, border: primary ? "none" : "1px solid rgba(201,168,76,.3)", borderRadius: 10, padding: "8px 14px", fontSize: 12, fontWeight: 800, fontFamily: "'Cinzel',serif", cursor: "pointer", letterSpacing: .3 });

function Delta({ a, b, year }) {
  const d = delta(a, b);
  if (!d) return null;
  const c = d.flat ? "rgba(244,237,216,.5)" : d.up ? "#6fd39a" : "#ff8a7a";
  return <span title={`vs ${year}`} style={{ fontSize: 11, fontWeight: 800, color: c, background: d.flat ? "rgba(244,237,216,.06)" : d.up ? "rgba(111,211,154,.1)" : "rgba(255,138,122,.1)", borderRadius: 6, padding: "2px 6px", marginLeft: 6, whiteSpace: "nowrap" }}>{d.txt}</span>;
}

function MonthChart({ cur, prev, f, liveMonth, year, prevYear }) {
  const W = 720, H = 200, P = 26, bw = (W - P * 2) / 12;
  const max = Math.max(1, ...(cur || []), ...(prev || []));
  const [hover, setHover] = useState(-1);
  return (
    <div style={{ position: "relative" }}>
      <svg viewBox={`0 0 ${W} ${H + 24}`} style={{ width: "100%", height: "auto", display: "block" }}>
        {[0.25, 0.5, 0.75, 1].map((t) => <line key={t} x1={P} x2={W - P} y1={H - (H - 10) * t} y2={H - (H - 10) * t} stroke="rgba(201,168,76,.08)" />)}
        {MONTHS.map((m, i) => {
          const x = P + i * bw, v = (cur || [])[i] || 0, pv = prev ? prev[i] || 0 : null;
          const h = ((H - 10) * v) / max, ph = pv != null ? ((H - 10) * pv) / max : 0;
          const future = liveMonth != null && i > liveMonth;
          return (
            <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(-1)}>
              <rect x={x} y={0} width={bw} height={H} fill="transparent" />
              {pv != null && <rect x={x + bw * 0.14} y={H - ph} width={bw * 0.72} height={ph} rx={4} fill="rgba(244,237,216,.08)" stroke="rgba(244,237,216,.18)" strokeDasharray="3 3" />}
              <rect x={x + bw * 0.24} y={H - h} width={bw * 0.52} height={h} rx={4} fill={future ? "rgba(201,168,76,.12)" : "url(#mqg)"} opacity={hover === -1 || hover === i ? 1 : 0.55} />
              <text x={x + bw / 2} y={H + 17} textAnchor="middle" fontSize="11" fill={hover === i ? "#f0d080" : "rgba(244,237,216,.45)"} fontFamily="Cinzel,serif">{m}</text>
            </g>
          );
        })}
        <defs><linearGradient id="mqg" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor={EMBER} /><stop offset="1" stopColor={GOLD} /></linearGradient></defs>
      </svg>
      {hover >= 0 && (
        <div style={{ position: "absolute", top: 4, left: `${Math.min(78, Math.max(2, ((P + hover * bw) / W) * 100))}%`, background: "rgba(10,6,8,.95)", border: "1px solid rgba(201,168,76,.35)", borderRadius: 8, padding: "6px 10px", fontSize: 12, pointerEvents: "none", whiteSpace: "nowrap" }}>
          <b style={{ color: "#f0d080" }}>{MONTHS_L[hover]} {year}</b>: {fmt((cur || [])[hover] || 0, f)}
          {prev && <span style={{ color: "rgba(244,237,216,.55)" }}> · {prevYear}: {fmt(prev[hover] || 0, f)}</span>}
        </div>
      )}
    </div>
  );
}

function TopList({ items, title }) {
  if (!Array.isArray(items) || !items.length) return null;
  const max = Math.max(...items.map((x) => x.count), 1);
  return (
    <div style={card}>
      <div style={h3}>{title}</div>
      {items.slice(0, 8).map((x, i) => (
        <div key={i} style={{ marginBottom: 7 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 12.5 }}>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: CREAM }}>{x.label}</span>
            <span style={{ color: GOLD, fontWeight: 700, flexShrink: 0 }}>{fmt(x.count, title.includes("Revenue") ? "money" : undefined)}</span>
          </div>
          <div style={{ height: 3, borderRadius: 2, background: "rgba(201,168,76,.08)", marginTop: 3 }}><div style={{ width: `${(x.count / max) * 100}%`, height: "100%", borderRadius: 2, background: G }} /></div>
        </div>
      ))}
    </div>
  );
}

export default function AdminWrappedPage() {
  const [auth, setAuth] = useState("checking");
  const [token, setToken] = useState("");
  const [year, setYear] = useState(null);
  const [resp, setResp] = useState(null);
  const [years, setYears] = useState([]);
  const [cmp, setCmp] = useState("");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [series, setSeries] = useState("visits");
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => { (async () => {
    try {
      const { data } = await supabase.auth.getSession();
      const s = data && data.session;
      if (!s) { setAuth("denied"); return; }
      const r = await fetch(`/api/stripe/status?userId=${encodeURIComponent(s.user.id)}`);
      const d = await r.json().catch(() => ({}));
      if (!d || !d.isAdmin) { setAuth("denied"); return; }
      setToken(s.access_token); setAuth("ok");
      let y = null; try { y = Number(new URLSearchParams(window.location.search).get("year")) || null; } catch (e) {}
      setYear(y || Number(new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" }).slice(0, 4)));
    } catch (e) { setAuth("denied"); }
  })(); }, []);

  const load = async (y, fresh) => {
    setLoading(true); setErr(""); setConfirmReplace(false);
    try {
      const r = await fetch(`/api/admin/wrapped?year=${y}${fresh ? "&fresh=1" : ""}`, { headers: { Authorization: `Bearer ${token}` } });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Couldn't load");
      setResp(d); setYears(d.years || []);
      setCmp((c) => { const others = (d.years || []).filter((s) => s.year !== y).map((s) => s.year); return others.includes(Number(c)) ? c : (others.includes(y - 1) ? String(y - 1) : (others.length ? String(others[others.length - 1]) : "")); });
    } catch (e) { setErr(String(e.message || e)); }
    setLoading(false);
  };
  useEffect(() => { if (auth === "ok" && year) load(year); }, [auth, year]); // eslint-disable-line react-hooks/exhaustive-deps

  const replace = async () => {
    setBusy(true); setErr("");
    try {
      const r = await fetch("/api/admin/wrapped", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ year, action: "replace" }) });
      const d = await r.json(); if (!r.ok) throw new Error(d.error || "Failed");
      setResp((p) => ({ ...p, snapshot: d.snapshot, saved: true })); setYears(d.years || []);
    } catch (e) { setErr(String(e.message || e)); }
    setBusy(false); setConfirmReplace(false);
  };
  const download = () => {
    const blob = new Blob([JSON.stringify(resp.snapshot, null, 2)], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `main-quest-${year}-year-in-review.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  const snap = resp && resp.snapshot;
  const other = useMemo(() => years.find((s) => String(s.year) === String(cmp)) || null, [years, cmp]);
  const yearChoices = useMemo(() => { const set = new Set(years.map((s) => s.year)); if (resp) set.add(resp.currentYear); if (year) set.add(year); return [...set].sort((a, b) => b - a); }, [years, resp, year]);
  const tableYears = useMemo(() => { const arr = years.slice(); if (snap && !arr.some((s) => s.year === snap.year)) arr.push(snap); return arr.sort((a, b) => b.year - a.year); }, [years, snap]);
  const liveMonth = snap && !snap.complete ? new Date().getMonth() : null;
  const sDef = SERIES.find((s) => s.id === series);
  const highlights = snap ? [
    snap.traffic && snap.traffic.bestVisitMonth && ["Busiest month", `${snap.traffic.bestVisitMonth.month}`, `${fmt(snap.traffic.bestVisitMonth.count)} visits`],
    snap.traffic && snap.traffic.bestVisitDay && ["Busiest day", new Date(snap.traffic.bestVisitDay.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }), `${fmt(snap.traffic.bestVisitDay.count)} visits`],
    snap.users && snap.users.bestSignupDay && ["Biggest signup day", new Date(snap.users.bestSignupDay.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }), `${fmt(snap.users.bestSignupDay.count)} new members`],
    snap.revenue && snap.revenue.bestRevenueMonth && ["Best revenue month", snap.revenue.bestRevenueMonth.month, fmt(snap.revenue.bestRevenueMonth.count, "money")],
    snap.traffic && snap.traffic.topSearches && snap.traffic.topSearches[0] && ["Top search", `“${snap.traffic.topSearches[0].label}”`, `${fmt(snap.traffic.topSearches[0].count)} times`],
    snap.activity && snap.activity.topAppliedStudios && snap.activity.topAppliedStudios[0] && ["Most-applied studio", snap.activity.topAppliedStudios[0].label, `${fmt(snap.activity.topAppliedStudios[0].count)} applications`],
  ].filter(Boolean) : [];

  return (
    <>
      <Head><title>Main Quest — Year in Review</title><meta name="robots" content="noindex" /></Head>
      <div style={{ minHeight: "100vh", overflowX: "hidden", background: "radial-gradient(1100px 620px at 50% -12%, rgba(139,32,32,.14), transparent), #080608", color: CREAM, fontFamily: "system-ui,-apple-system,Segoe UI,Roboto,sans-serif", padding: "26px 18px 60px" }}>
        <style>{`.mq-g2{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px}.mq-g3{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:16px}.mq-kpis{display:grid;grid-template-columns:repeat(6,1fr);gap:14px}@media(max-width:1000px){.mq-kpis{grid-template-columns:repeat(3,1fr)}}@media(max-width:560px){.mq-kpis{grid-template-columns:repeat(2,1fr)}}select.mqsel{background:rgba(16,10,22,.9);color:${CREAM};border:1px solid rgba(201,168,76,.3);border-radius:10px;padding:8px 10px;font-size:12.5px}`}</style>
        <div style={{ maxWidth: 1140, margin: "0 auto" }}>
          <AdminNav page="/admin/wrapped" />
          {auth === "checking" && <div style={card}>Checking access…</div>}
          {auth === "denied" && <div style={card}>This page is for the owner only. <a href="/admin" style={{ color: GOLD }}>Sign in on the admin page</a> first.</div>}
          {auth === "ok" && (
            <>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12, marginBottom: 14 }}>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {yearChoices.map((y) => <button key={y} onClick={() => setYear(y)} style={{ ...btn(y === year), padding: "7px 14px" }}>{y}{resp && y === resp.currentYear ? " · live" : ""}</button>)}
                </div>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <span style={{ fontSize: 12, color: "rgba(244,237,216,.55)" }}>Compare to</span>
                  <select className="mqsel" value={cmp} onChange={(e) => setCmp(e.target.value)}>
                    <option value="">— none —</option>
                    {years.filter((s) => s.year !== year).map((s) => <option key={s.year} value={s.year}>{s.year}</option>)}
                  </select>
                  {snap && <button onClick={download} style={btn(false)}>Download JSON</button>}
                  {snap && !snap.complete && <button onClick={() => load(year, true)} style={btn(false)} disabled={loading}>Refresh</button>}
                  {snap && snap.complete && !confirmReplace && <button onClick={() => setConfirmReplace(true)} style={btn(false)}>Recount…</button>}
                  {confirmReplace && <span style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12 }}>Recount {year} from current data? The saved copy is kept as a backup.<button onClick={replace} disabled={busy} style={btn(true)}>{busy ? "Recounting…" : "Yes, recount"}</button><button onClick={() => setConfirmReplace(false)} style={btn(false)}>Cancel</button></span>}
                </div>
              </div>

              {err && <div style={{ ...card, borderColor: "rgba(255,138,122,.4)", color: "#ff8a7a", marginBottom: 14 }}>{err}</div>}
              {loading && !snap && <div style={card}>Crunching the year… the first time a year is opened this can take up to a minute.</div>}

              {snap && (
                <div style={{ opacity: loading ? 0.5 : 1, transition: "opacity .2s" }}>
                  {/* Hero */}
                  <div style={{ ...card, padding: "26px 26px 22px", marginBottom: 16, background: "linear-gradient(140deg, rgba(139,32,32,.35), rgba(24,15,30,.75) 45%, rgba(201,168,76,.14))", borderColor: "rgba(201,168,76,.32)" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 10, marginBottom: 20 }}>
                      <div>
                        <div style={{ fontSize: 11, letterSpacing: 4, textTransform: "uppercase", color: GOLD, fontFamily: "'Cinzel',serif" }}>✦ Main Quest Wrapped ✦</div>
                        <div style={{ fontFamily: "'Cinzel Decorative',serif", fontSize: 44, fontWeight: 700, lineHeight: 1.05, background: G, WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>{snap.year}</div>
                      </div>
                      <div style={{ fontSize: 12, color: "rgba(244,237,216,.6)", textAlign: "right", lineHeight: 1.6 }}>
                        {snap.complete
                          ? <>🔒 Saved {new Date(snap.savedAt || snap.computedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })} · frozen for comparisons</>
                          : <>● In progress — live numbers through today<br />Saved automatically once {snap.year} ends</>}
                        {other && <><br />Changes shown vs {other.year}</>}
                      </div>
                    </div>
                    <div className="mq-kpis">
                      {HEADLINE.map((m) => (
                        <div key={m.k}>
                          <div style={{ fontSize: 11, color: "rgba(244,237,216,.55)", textTransform: "uppercase", letterSpacing: .8, marginBottom: 4 }}>{m.label}</div>
                          <div style={{ fontFamily: "'Cinzel',serif", fontSize: 26, fontWeight: 800, color: CREAM, lineHeight: 1.1 }}>{fmt(get(snap, m.k), m.f)}</div>
                          {other && <Delta a={get(snap, m.k)} b={get(other, m.k)} year={other.year} />}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Highlights */}
                  {highlights.length > 0 && (
                    <div className="mq-g3" style={{ marginBottom: 16 }}>
                      {highlights.map(([k, v, s], i) => (
                        <div key={i} style={{ ...card, padding: "14px 18px" }}>
                          <div style={{ fontSize: 11, color: GOLD, textTransform: "uppercase", letterSpacing: 1, fontFamily: "'Cinzel',serif" }}>{k}</div>
                          <div style={{ fontSize: 18, fontWeight: 800, margin: "4px 0 2px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{v}</div>
                          <div style={{ fontSize: 12, color: "rgba(244,237,216,.55)" }}>{s}</div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Month by month */}
                  <div style={{ ...card, marginBottom: 16 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 8 }}>
                      <div style={{ ...h3, marginBottom: 0 }}>Month by month</div>
                      <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                        {SERIES.map((s) => <button key={s.id} onClick={() => setSeries(s.id)} style={{ ...btn(series === s.id), padding: "6px 11px", fontSize: 11.5 }}>{s.label}</button>)}
                      </div>
                    </div>
                    <MonthChart cur={get(snap, sDef.k)} prev={other ? get(other, sDef.k) : null} f={sDef.f} liveMonth={liveMonth} year={snap.year} prevYear={other && other.year} />
                    {other && <div style={{ fontSize: 11.5, color: "rgba(244,237,216,.5)", marginTop: 4 }}>Solid bars: {snap.year} · dashed outline: {other.year}</div>}
                  </div>

                  {/* Stat groups */}
                  <div className="mq-g3" style={{ marginBottom: 16 }}>
                    {GROUPS.map((g) => {
                      const rows = g.rows.filter(([k]) => get(snap, k) != null);
                      if (!rows.length) return null;
                      return (
                        <div key={g.title} style={card}>
                          <div style={h3}>{g.title}</div>
                          {rows.map(([k, label, f, noDelta]) => (
                            <div key={k} style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, padding: "6px 0", borderBottom: "1px solid rgba(201,168,76,.07)", fontSize: 13 }}>
                              <span style={{ color: "rgba(244,237,216,.7)" }}>{label}</span>
                              <span style={{ fontWeight: 800, whiteSpace: "nowrap" }}>{fmt(get(snap, k), f)}{other && !noDelta && <Delta a={get(snap, k)} b={get(other, k)} year={other.year} />}</span>
                            </div>
                          ))}
                        </div>
                      );
                    })}
                  </div>

                  {/* Top lists */}
                  <div className="mq-g3" style={{ marginBottom: 16 }}>
                    {LISTS.map(([k, t]) => <TopList key={k} items={get(snap, k)} title={t} />)}
                  </div>

                  {/* All years */}
                  {tableYears.length > 0 && (
                    <div style={{ ...card, overflowX: "auto" }}>
                      <div style={h3}>Year over year</div>
                      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, color: CREAM }}>
                        <thead><tr>
                          <th style={{ textAlign: "left", padding: "6px 8px", color: "rgba(244,237,216,.5)", fontWeight: 600 }}>Metric</th>
                          {tableYears.map((s) => <th key={s.year} style={{ textAlign: "right", padding: "6px 8px", color: s.year === snap.year ? "#f0d080" : GOLD, fontFamily: "'Cinzel',serif" }}>{s.year}{!s.complete ? " (live)" : ""}</th>)}
                        </tr></thead>
                        <tbody>
                          {TABLE.map((m) => (
                            <tr key={m.k} style={{ borderTop: "1px solid rgba(201,168,76,.08)" }}>
                              <td style={{ padding: "7px 8px", color: "rgba(244,237,216,.7)" }}>{m.label}</td>
                              {tableYears.map((s, i) => <td key={s.year} style={{ padding: "7px 8px", textAlign: "right", fontWeight: 700, whiteSpace: "nowrap", color: CREAM }}>{fmt(get(s, m.k), m.f)}{tableYears[i + 1] && <Delta a={get(s, m.k)} b={get(tableYears[i + 1], m.k)} year={tableYears[i + 1].year} />}</td>)}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {tableYears.length === 1 && <div style={{ fontSize: 12, color: "rgba(244,237,216,.5)", marginTop: 10 }}>Each finished year is saved here automatically, so next year you'll see {snap.year} side by side with {snap.year + 1}.</div>}
                    </div>
                  )}
                  {snap.board && snap.board.available && <div style={{ fontSize: 11.5, color: "rgba(244,237,216,.45)", marginTop: 12 }}>"At snapshot" figures (paid members, MRR/ARR, open roles) are as of when the year was saved; everything else counts activity within {snap.year}, US Eastern time.</div>}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}