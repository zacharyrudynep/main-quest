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


// ── Social share card (1080×1350 — fits Instagram, LinkedIn and X) ──────────
const INK = "#f4edd8", GOLD2 = "#f0d080";
function rr(x, X, Y, w, h, r) { x.beginPath(); x.moveTo(X + r, Y); x.arcTo(X + w, Y, X + w, Y + h, r); x.arcTo(X + w, Y + h, X, Y + h, r); x.arcTo(X, Y + h, X, Y, r); x.arcTo(X, Y, X + w, Y, r); x.closePath(); }
function spaced(x, text, cx, y, sp) { const ch = [...text]; const w = ch.reduce((a, c) => a + x.measureText(c).width + sp, -sp); let px = cx - w / 2; x.save(); x.textAlign = "left"; for (const c of ch) { x.fillText(c, px, y); px += x.measureText(c).width + sp; } x.restore(); }
const big = (n) => { n = Number(n) || 0; if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, "") + "M"; if (n >= 100000) return Math.round(n / 1000) + "K"; return n.toLocaleString("en-US"); };
function shareStats(snap) {
  const b = snap.board || {};
  return {
    year: snap.year, complete: !!snap.complete,
    visits: get(snap, "traffic.visits") || 0, visitors: get(snap, "traffic.uniqueVisitors") || 0,
    members: get(snap, "users.signups") || 0,
    studios: b.studiosInDirectory || 0, jobs: b.openRolesAtSnapshot || 0,
    visitsByMonth: get(snap, "traffic.visitsByMonth") || new Array(12).fill(0),
    membersByMonth: get(snap, "users.signupsByMonth") || new Array(12).fill(0),
  };
}
async function drawSiteShare(st) {
  const W = 1080, H = 1350;
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d");
  try { await Promise.all(["800 64px Cinzel", "700 64px 'Cinzel Decorative'"].map((f) => document.fonts.load(f))); } catch (e) {}
  x.fillStyle = "#0a0608"; x.fillRect(0, 0, W, H);
  const g1 = x.createRadialGradient(180, 110, 20, 180, 110, 900); g1.addColorStop(0, "rgba(139,32,32,.55)"); g1.addColorStop(1, "rgba(139,32,32,0)"); x.fillStyle = g1; x.fillRect(0, 0, W, H);
  const g2 = x.createRadialGradient(960, 1260, 20, 960, 1260, 820); g2.addColorStop(0, "rgba(201,168,76,.30)"); g2.addColorStop(1, "rgba(201,168,76,0)"); x.fillStyle = g2; x.fillRect(0, 0, W, H);
  const fr = x.createLinearGradient(0, 0, W, H); fr.addColorStop(0, GOLD); fr.addColorStop(1, EMBER);
  x.strokeStyle = fr; x.lineWidth = 4; rr(x, 36, 36, W - 72, H - 72, 36); x.stroke();
  const goldText = (y0, y1) => { const t = x.createLinearGradient(0, y0, W, y1); t.addColorStop(0, GOLD); t.addColorStop(1, EMBER); return t; };
  x.textAlign = "center"; x.textBaseline = "alphabetic";
  // Title
  x.fillStyle = "rgba(240,208,128,.85)"; x.font = "700 28px Cinzel, Georgia, serif"; spaced(x, "MAIN QUEST · YEAR IN REVIEW", W / 2, 122, 7);
  x.fillStyle = goldText(0, 240); x.font = "700 150px 'Cinzel Decorative', Cinzel, Georgia, serif"; x.fillText(String(st.year), W / 2, 270);
  if (!st.complete) { x.fillStyle = "rgba(244,237,216,.5)"; x.font = "600 24px system-ui, sans-serif"; x.fillText("so far", W / 2, 306); }
  // Two hero stats
  const hero = [[st.visits, "TOTAL VISITS"], [st.visitors, "UNIQUE VISITORS"]];
  hero.forEach(([n, l], i) => {
    const bx = 84 + i * 470, by = 340, bw = 442, bh = 200;
    x.fillStyle = "rgba(244,237,216,.05)"; rr(x, bx, by, bw, bh, 28); x.fill();
    x.strokeStyle = "rgba(201,168,76,.32)"; x.lineWidth = 2; rr(x, bx, by, bw, bh, 28); x.stroke();
    x.fillStyle = goldText(by, by + 120); x.font = "800 104px Cinzel, Georgia, serif"; x.fillText(big(n), bx + bw / 2, by + 122);
    x.fillStyle = "rgba(244,237,216,.65)"; x.font = "600 24px system-ui, sans-serif"; spaced(x, l, bx + bw / 2, by + 168, 3);
  });
  // Month-by-month chart: visits = bars, new members = line (each on its own scale)
  const cx0 = 84, cy0 = 572, cw = 912, ch = 420;
  x.fillStyle = "rgba(244,237,216,.04)"; rr(x, cx0, cy0, cw, ch, 28); x.fill();
  x.strokeStyle = "rgba(201,168,76,.22)"; x.lineWidth = 2; rr(x, cx0, cy0, cw, ch, 28); x.stroke();
  x.textAlign = "left"; x.fillStyle = GOLD2; x.font = "700 24px Cinzel, Georgia, serif"; spaced(x, "MONTH BY MONTH", cx0 + 40 + 118, cy0 + 50, 3);
  // legend
  x.textAlign = "left"; x.font = "600 21px system-ui, sans-serif";
  const lg = x.createLinearGradient(0, cy0 + 30, 0, cy0 + 52); lg.addColorStop(0, GOLD); lg.addColorStop(1, EMBER);
  x.fillStyle = lg; rr(x, cx0 + cw - 330, cy0 + 32, 20, 20, 4); x.fill();
  x.fillStyle = "rgba(244,237,216,.75)"; x.fillText("Visits", cx0 + cw - 302, cy0 + 50);
  x.strokeStyle = INK; x.lineWidth = 4; x.beginPath(); x.moveTo(cx0 + cw - 200, cy0 + 42); x.lineTo(cx0 + cw - 170, cy0 + 42); x.stroke();
  x.fillStyle = INK; x.beginPath(); x.arc(cx0 + cw - 185, cy0 + 42, 6, 0, Math.PI * 2); x.fill();
  x.fillStyle = "rgba(244,237,216,.75)"; x.fillText("New members", cx0 + cw - 160, cy0 + 50);
  const px = cx0 + 40, py = cy0 + 86, pw = cw - 80, ph = ch - 150, slot = pw / 12;
  const vMax = Math.max(1, ...st.visitsByMonth), mMax = Math.max(1, ...st.membersByMonth);
  for (let k = 1; k <= 3; k++) { x.strokeStyle = "rgba(201,168,76,.08)"; x.lineWidth = 1; x.beginPath(); x.moveTo(px, py + ph - (ph * k) / 3); x.lineTo(px + pw, py + ph - (ph * k) / 3); x.stroke(); }
  const M = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"];
  st.visitsByMonth.forEach((v, i) => {
    const h = (ph * v) / vMax, bx = px + i * slot + slot * 0.2, bw = slot * 0.6;
    if (h > 0) { const bg = x.createLinearGradient(0, py + ph - h, 0, py + ph); bg.addColorStop(0, GOLD); bg.addColorStop(1, EMBER); x.fillStyle = bg; rr(x, bx, py + ph - h, bw, h, Math.min(10, h / 2)); x.fill(); }
    x.textAlign = "center"; x.fillStyle = "rgba(244,237,216,.5)"; x.font = "700 22px Cinzel, Georgia, serif"; x.fillText(M[i], px + i * slot + slot / 2, py + ph + 40);
  });
  const pts = st.membersByMonth.map((m, i) => [px + i * slot + slot / 2, py + ph - (ph * 0.92 * m) / mMax]);
  x.strokeStyle = "rgba(10,6,8,.7)"; x.lineWidth = 10; x.lineJoin = "round"; x.beginPath(); pts.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.stroke();
  x.strokeStyle = INK; x.lineWidth = 4; x.beginPath(); pts.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.stroke();
  pts.forEach(([a, b]) => { x.fillStyle = "#0a0608"; x.beginPath(); x.arc(a, b, 9, 0, Math.PI * 2); x.fill(); x.fillStyle = INK; x.beginPath(); x.arc(a, b, 6, 0, Math.PI * 2); x.fill(); });
  // Three tiles
  const tiles = [[st.members, "NEW MEMBERS"], [st.studios, "STUDIOS TRACKED"], [st.jobs, "JOBS ON THE BOARD"]];
  const tw = 288, th = 170, gap = 24, ox = (W - (tw * 3 + gap * 2)) / 2, oy = 1022;
  x.textAlign = "center";
  tiles.forEach(([n, l], i) => {
    const tx = ox + i * (tw + gap);
    x.fillStyle = "rgba(244,237,216,.05)"; rr(x, tx, oy, tw, th, 24); x.fill();
    x.strokeStyle = "rgba(201,168,76,.3)"; x.lineWidth = 2; rr(x, tx, oy, tw, th, 24); x.stroke();
    x.fillStyle = GOLD2; x.font = "800 70px Cinzel, Georgia, serif"; x.fillText(big(n), tx + tw / 2, oy + 96);
    x.fillStyle = "rgba(244,237,216,.6)"; x.font = "600 20px system-ui, sans-serif"; spaced(x, l, tx + tw / 2, oy + 138, 2);
  });
  x.fillStyle = "rgba(244,237,216,.5)"; x.font = "600 28px system-ui, sans-serif"; x.fillText("mainquestjobs.com", W / 2, 1266);
  return new Promise((r) => c.toBlob((b) => r(b), "image/png"));
}
function captionFor(st) {
  const n = (v) => Number(v || 0).toLocaleString("en-US");
  return `Main Quest's ${st.year}${st.complete ? "" : " so far"} in numbers 🎮\n\n` +
    `${n(st.visits)} visits from ${n(st.visitors)} people\n${n(st.members)} new members joined the quest\n` +
    `${n(st.studios)} game studios tracked · ${n(st.jobs)} jobs on the board\n\nThank you to everyone who searched, applied and shared. On to ${st.year + 1}!\nmainquestjobs.com`;
}

function ShareModal({ snap, onClose }) {
  const st = useMemo(() => shareStats(snap), [snap]);
  const [url, setUrl] = useState(""); const [blob, setBlob] = useState(null); const [msg, setMsg] = useState("");
  useEffect(() => { let u = ""; drawSiteShare(st).then((b) => { setBlob(b); u = URL.createObjectURL(b); setUrl(u); }); return () => { if (u) URL.revokeObjectURL(u); }; }, [st]);
  useEffect(() => { const k = (e) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const caption = captionFor(st);
  const fileName = `main-quest-${st.year}-year-in-review.png`;
  const canShareFile = typeof navigator !== "undefined" && blob && navigator.canShare && navigator.canShare({ files: [new File([blob], fileName, { type: "image/png" })] });
  const doShare = async () => {
    try { await navigator.share({ files: [new File([blob], fileName, { type: "image/png" })], text: caption }); setMsg("Shared!"); }
    catch (e) { if (e && e.name !== "AbortError") setMsg("Sharing didn't work here — download the image instead."); }
  };
  const download = () => { const a = document.createElement("a"); a.href = url; a.download = fileName; a.click(); setMsg("Image downloaded."); };
  const copy = async () => { try { await navigator.clipboard.writeText(caption); setMsg("Caption copied."); } catch (e) { setMsg("Couldn't copy — select the caption text instead."); } };
  const enc = encodeURIComponent;
  const links = [
    ["LinkedIn", `https://www.linkedin.com/sharing/share-offsite/?url=${enc("https://mainquestjobs.com")}`],
    ["X", `https://twitter.com/intent/tweet?text=${enc(caption)}`],
    ["Reddit", `https://www.reddit.com/submit?url=${enc("https://mainquestjobs.com")}&title=${enc(`Main Quest's ${st.year} in numbers`)}`],
  ];
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(5,3,6,.82)", backdropFilter: "blur(6px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16, overflowY: "auto" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ ...card, maxWidth: 880, width: "100%", display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 22, padding: 22, background: "linear-gradient(180deg, rgba(24,15,30,.97), rgba(12,8,16,.97))" }} className="mq-share">
        <style>{`@media(max-width:720px){.mq-share{grid-template-columns:1fr !important}}`}</style>
        <div style={{ aspectRatio: "1080/1350", borderRadius: 14, overflow: "hidden", border: "1px solid rgba(201,168,76,.25)", background: "#0a0608", display: "flex", alignItems: "center", justifyContent: "center" }}>
          {url ? <img src={url} alt={`Main Quest ${st.year} year in review`} style={{ width: "100%", height: "100%", objectFit: "contain" }} /> : <span style={{ color: "rgba(244,237,216,.5)", fontSize: 13 }}>Drawing…</span>}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 12, minWidth: 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div style={{ ...h3, marginBottom: 0 }}>Share {st.year}</div>
            <button onClick={onClose} aria-label="Close" style={{ background: "none", border: "none", color: "rgba(244,237,216,.6)", fontSize: 22, cursor: "pointer" }}>×</button>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {canShareFile && <button onClick={doShare} style={btn(true)}>Share…</button>}
            <button onClick={download} disabled={!url} style={btn(!canShareFile)}>Download image</button>
            <button onClick={copy} style={btn(false)}>Copy caption</button>
          </div>
          <textarea readOnly value={caption} style={{ width: "100%", minHeight: 190, resize: "vertical", background: "rgba(10,6,8,.7)", color: CREAM, border: "1px solid rgba(201,168,76,.22)", borderRadius: 10, padding: 12, fontSize: 13, lineHeight: 1.55, fontFamily: "inherit", boxSizing: "border-box" }} />
          <div style={{ fontSize: 12, color: "rgba(244,237,216,.55)", lineHeight: 1.6 }}>Post it: download the image, then attach it with the caption on</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{links.map(([n, h]) => <a key={n} href={h} target="_blank" rel="noopener noreferrer" style={{ ...btn(false), textDecoration: "none" }}>{n} ↗</a>)}</div>
          {msg && <div style={{ fontSize: 12.5, color: "#6fd39a" }}>{msg}</div>}
          {!st.complete && <div style={{ fontSize: 11.5, color: "rgba(244,237,216,.45)" }}>{st.year} isn't over yet, so the card says "so far".</div>}
        </div>
      </div>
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
  const [sharing, setSharing] = useState(false);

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
      const last = Number(new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" }).slice(0, 4)) - 1;
      setYear(y && y <= last ? y : last); // only finished years — the current one appears once it ends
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
  const yearChoices = useMemo(() => { const set = new Set(years.map((s) => s.year)); if (year) set.add(year); return [...set].sort((a, b) => b - a); }, [years, resp, year]);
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
                  {yearChoices.map((y) => <button key={y} onClick={() => setYear(y)} style={{ ...btn(y === year), padding: "7px 14px" }}>{y}</button>)}
                </div>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  <span style={{ fontSize: 12, color: "rgba(244,237,216,.55)" }}>Compare to</span>
                  <select className="mqsel" value={cmp} onChange={(e) => setCmp(e.target.value)}>
                    <option value="">— none —</option>
                    {years.filter((s) => s.year !== year).map((s) => <option key={s.year} value={s.year}>{s.year}</option>)}
                  </select>
                  {snap && <button onClick={() => setSharing(true)} style={btn(true)}>Share ↗</button>}
                  {snap && <button onClick={download} style={btn(false)}>Download JSON</button>}
                  {snap && !snap.complete && <button onClick={() => load(year, true)} style={btn(false)} disabled={loading}>Refresh</button>}
                  {snap && snap.complete && !confirmReplace && <button onClick={() => setConfirmReplace(true)} style={btn(false)}>Recount…</button>}
                  {confirmReplace && <span style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12 }}>Recount {year} from current data? The saved copy is kept as a backup.<button onClick={replace} disabled={busy} style={btn(true)}>{busy ? "Recounting…" : "Yes, recount"}</button><button onClick={() => setConfirmReplace(false)} style={btn(false)}>Cancel</button></span>}
                </div>
              </div>

              {err && <div style={{ ...card, borderColor: "rgba(255,138,122,.4)", color: "#ff8a7a", marginBottom: 14 }}>{err}</div>}
              {loading && !snap && <div style={card}>Crunching the year… the first time a year is opened this can take up to a minute.</div>}

              {sharing && snap && <ShareModal snap={snap} onClose={() => setSharing(false)} />}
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