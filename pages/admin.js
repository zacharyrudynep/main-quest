import Head from "next/head";
import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";

const GOLD = "#c9a84c", G = "linear-gradient(135deg,#c9a84c,#e8613a)";
const TABS = [["overview", "Overview"], ["jobs", "Jobs & Search"], ["newjobs", "New Jobs"], ["applications", "Applications"], ["users", "Users"], ["engagement", "Engagement"], ["revenue", "Premium & Revenue"], ["aitx", "AI Transactions"], ["tools", "Tools"]];
const COUNTRY_NAMES = { US:"United States", GB:"United Kingdom", CA:"Canada", DE:"Germany", FR:"France", NL:"Netherlands", SE:"Sweden", FI:"Finland", NO:"Norway", DK:"Denmark", PL:"Poland", ES:"Spain", IT:"Italy", IE:"Ireland", PT:"Portugal", BE:"Belgium", CH:"Switzerland", AT:"Austria", CZ:"Czechia", RO:"Romania", UA:"Ukraine", RU:"Russia", TR:"Turkey", JP:"Japan", KR:"South Korea", CN:"China", IN:"India", SG:"Singapore", PH:"Philippines", ID:"Indonesia", MY:"Malaysia", TH:"Thailand", VN:"Vietnam", AU:"Australia", NZ:"New Zealand", BR:"Brazil", MX:"Mexico", AR:"Argentina", CL:"Chile", CO:"Colombia", ZA:"South Africa", NG:"Nigeria", EG:"Egypt", KE:"Kenya", IL:"Israel", AE:"UAE", SA:"Saudi Arabia", PK:"Pakistan", BD:"Bangladesh", HK:"Hong Kong", TW:"Taiwan", GR:"Greece", HU:"Hungary", BG:"Bulgaria", HR:"Croatia", RS:"Serbia", SK:"Slovakia", SI:"Slovenia", LT:"Lithuania", LV:"Latvia", EE:"Estonia", IS:"Iceland", LU:"Luxembourg" };
const SEGMENT_LABELS = { student: "Student", grad: "Post Grad", veteran: "Industry Veteran" };
const HEARD_LABELS = { linkedin: "LinkedIn", google: "Google / Search", word_of_mouth: "Word of mouth", school: "School / University", other: "Other" };
function countryLabel(code) {
  const cc = String(code || "").toUpperCase();
  const flag = /^[A-Z]{2}$/.test(cc) ? cc.replace(/./g, (ch) => String.fromCodePoint(127397 + ch.charCodeAt(0))) : "";
  return `${flag} ${COUNTRY_NAMES[cc] || cc}`.trim();
}


export default function Admin() {
  const [status, setStatus] = useState("loading");
  const [s, setS] = useState(null);
  const [tab, setTab] = useState("overview");
  const [rev, setRev] = useState(null);
  const [revStatus, setRevStatus] = useState("idle");
  const [eng, setEng] = useState(null);
  const [engStatus, setEngStatus] = useState("idle");
  const [live, setLive] = useState(null);
  const [aitx, setAitx] = useState(null);
  const [aitxStatus, setAitxStatus] = useState("idle");
  const [usersData, setUsersData] = useState(null);
  const [usersStatus, setUsersStatus] = useState("idle");
  const [uq, setUq] = useState("");
  const [selUser, setSelUser] = useState(null);
  const [njobs, setNjobs] = useState(null);
  const [njStatus, setNjStatus] = useState("idle");

  useEffect(() => {
    if (tab !== "engagement" || engStatus !== "idle") return;
    setEngStatus("loading");
    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const token = data && data.session && data.session.access_token;
        const r = await fetch("/api/admin/engagement", { headers: { Authorization: `Bearer ${token}` } });
        if (!r.ok) { setEngStatus("error"); return; }
        setEng(await r.json());
        setEngStatus("ready");
      } catch (e) { setEngStatus("error"); }
    })();
  }, [tab, engStatus]); // idle | loading | ready | error

  // Live & Visits — refreshes every 60s while the Engagement tab is open and visible.
  useEffect(() => {
    if (tab !== "engagement") return;
    let alive = true;
    const pull = async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const token = data && data.session && data.session.access_token;
        const r = await fetch("/api/admin/live", { headers: { Authorization: `Bearer ${token}` } });
        if (!r.ok) return;
        const j = await r.json();
        if (alive) setLive(j);
      } catch (e) {}
    };
    pull();
    // 60s (server caches for 60s anyway); skipped while the admin tab is in the background.
    const id = setInterval(() => { if (!document.hidden) pull(); }, 60000);
    return () => { alive = false; clearInterval(id); };
  }, [tab]);

  useEffect(() => {
    if (tab !== "newjobs" || njStatus !== "idle") return;
    setNjStatus("loading");
    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const token = data && data.session && data.session.access_token;
        const r = await fetch("/api/admin/new-jobs", { headers: { Authorization: `Bearer ${token}` } });
        if (!r.ok) { setNjStatus("error"); return; }
        setNjobs(await r.json());
        setNjStatus("ready");
      } catch (e) { setNjStatus("error"); }
    })();
  }, [tab, njStatus]);

  useEffect(() => {
    if (tab !== "aitx" || aitxStatus !== "idle") return;
    setAitxStatus("loading");
    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const token = data && data.session && data.session.access_token;
        const r = await fetch("/api/admin/ai-transactions", { headers: { Authorization: `Bearer ${token}` } });
        if (!r.ok) { setAitxStatus("error"); return; }
        setAitx(await r.json());
        setAitxStatus("ready");
      } catch (e) { setAitxStatus("error"); }
    })();
  }, [tab, aitxStatus]);

  useEffect(() => {
    if (tab !== "revenue" || revStatus !== "idle") return;
    setRevStatus("loading");
    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const token = data && data.session && data.session.access_token;
        const r = await fetch("/api/admin/revenue", { headers: { Authorization: `Bearer ${token}` } });
        if (!r.ok) { setRevStatus("error"); return; }
        setRev(await r.json());
        setRevStatus("ready");
      } catch (e) { setRevStatus("error"); }
    })();
  }, [tab, revStatus]);

  useEffect(() => {
    if (tab !== "users" || usersStatus !== "idle") return;
    setUsersStatus("loading");
    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const token = data && data.session && data.session.access_token;
        const r = await fetch("/api/admin/users", { headers: { Authorization: `Bearer ${token}` } });
        if (!r.ok) { setUsersStatus("error"); return; }
        setUsersData(await r.json());
        setUsersStatus("ready");
      } catch (e) { setUsersStatus("error"); }
    })();
  }, [tab, usersStatus]);

  useEffect(() => {
    (async () => {
      const { data } = await supabase.auth.getSession();
      const token = data && data.session && data.session.access_token;
      if (!token) { setStatus("login"); return; }
      try {
        const r = await fetch("/api/admin/stats", { headers: { Authorization: `Bearer ${token}` } });
        if (r.status === 401 || r.status === 403) { setStatus("denied"); return; }
        if (!r.ok) { setStatus("error"); return; }
        setS(await r.json());
        setStatus("ready");
      } catch (e) { setStatus("error"); }
    })();
  }, []);

  return (
    <>
      <Head>
        <title>Main Quest — Admin</title>
        <meta name="robots" content="noindex" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link href="https://fonts.googleapis.com/css2?family=Cinzel:wght@400;600;700;800&family=Cinzel+Decorative:wght@700&display=swap" rel="stylesheet" />
      </Head>
      <div style={{ minHeight: "100vh", overflowX: "hidden", maxWidth: "100%", background: "radial-gradient(1100px 620px at 50% -12%, rgba(139,32,32,.14), transparent), #080608", color: "#f4edd8", fontFamily: "system-ui,-apple-system,Segoe UI,Roboto,sans-serif", padding: "28px 20px 60px" }}>
        <div style={{ maxWidth: 1080, margin: "0 auto" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12, marginBottom: 20 }}>
            <div style={{ fontFamily: "'Cinzel Decorative',serif", fontSize: 22, fontWeight: 700, background: G, WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>Main Quest — Admin</div>
            <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
              <a href="/admin/companies" style={{ textDecoration: "none", background: G, color: "#0a0608", fontSize: 12.5, fontFamily: "'Cinzel',serif", fontWeight: 800, letterSpacing: .4, padding: "9px 16px", borderRadius: 9, boxShadow: "0 4px 16px rgba(201,168,76,.3)", whiteSpace: "nowrap" }}>Company Editor →</a>
              <a href="/" style={{ textDecoration: "none", color: "rgba(244,237,216,.55)", fontSize: 12, fontFamily: "'Cinzel',serif" }}>← Back to board</a>
            </div>
          </div>

          {status === "loading" && <Note>Loading…</Note>}
          {status === "login" && <AdminLogin />}
          {status === "denied" && <Note>You’re signed in with an account that isn’t the owner. <button onClick={async () => { try { await supabase.auth.signOut(); } catch (e) {} setStatus("login"); }} style={{ background: "none", border: "none", padding: 0, color: GOLD, cursor: "pointer", font: "inherit", textDecoration: "underline" }}>Sign out &amp; sign in as the owner</button>, or go <a href="/" style={{ color: GOLD }}>back to the board</a>.</Note>}
          {status === "error" && <Note>Couldn't load stats. Check that the <code>events</code> / <code>saved_jobs</code> tables exist and <code>ADMIN_EMAIL</code> is set.</Note>}

          {status === "ready" && s && (
            <>
              <div style={{ display: "flex", gap: 8, marginBottom: 22, flexWrap: "wrap" }}>
                {TABS.map(([id, label]) => (
                  <button key={id} onClick={() => setTab(id)} style={{ background: tab === id ? "rgba(201,168,76,.16)" : "rgba(201,168,76,.05)", border: `1px solid ${tab === id ? "rgba(201,168,76,.45)" : "rgba(201,168,76,.14)"}`, color: tab === id ? "#f0d080" : "rgba(244,237,216,.55)", cursor: "pointer", borderRadius: 20, fontSize: 12, padding: "7px 16px", fontFamily: "'Cinzel',serif", fontWeight: 600, letterSpacing: .4 }}>{label}</button>
                ))}
              </div>

              {tab === "overview" && (
                <>
                  <Kpis items={[
                    ["Active Users", s.activeUsers, null, null, "Accounts that currently exist — drops when someone deletes their account."], ["Lifetime Users", s.lifetimeUsers, "never decreases", "#e8a070", "The most accounts you’ve ever had. Tracks Active Users but never drops when someone deletes their account."], ["Premium", s.premiumUsers, `${s.premiumPct}% of users`, "#7ecfb3"],
                    ["Applications", s.totalApplications], ["Saves", s.totalSaves, null, "#e8a070"],
                    ["Job Views", s.totalViews, null, "#e8a070"], ["Apply Clicks", s.totalClicks, null, "#e8a070"], ["Shares", s.totalShares, null, "#e8a070"],
                  ]} />
                  <TwoCol>
                    <Panel title="Signups"><LineChart series={s.signupSeries} color="#c9a84c" /></Panel>
                    <Panel title="Applications"><LineChart series={s.appSeries} color="#7ecfb3" /></Panel>
                  </TwoCol>
                  <TwoCol>
                    <Panel title="Share methods"><BarList rows={s.shareMethods} empty="No shares yet." plain /></Panel>
                    <Panel title="All events"><Events e={s.eventTotals} /></Panel>
                  </TwoCol>
                </>
              )}

              {tab === "jobs" && (
                <>
                  <Kpis items={[["Job Views", s.totalViews, null, "#e8a070"], ["Apply Clicks", s.totalClicks, null, "#e8a070"], ["Saves", s.totalSaves, null, "#e8a070"], ["Shares", s.totalShares, null, "#e8a070"], ["Searches", s.totalSearches]]} />
                  <Panel title="⚠ Searches that returned nothing — jobs users want that you don't have" accent>
                    <BarList rows={s.zeroResultSearches} empty="No zero-result searches recorded yet." color="linear-gradient(90deg,#e8613a,#c0703a)" />
                  </Panel>
                  <TwoCol>
                    <Panel title="Top searches"><BarList rows={s.topSearches} empty="No searches yet." plain /></Panel>
                    <Panel title="Most-applied companies"><BarList rows={s.topAppliedCompanies} empty="No applications yet." plain /></Panel>
                  </TwoCol>
                  <TwoCol>
                    <Panel title="Most-viewed jobs"><BarList rows={s.topViewed} empty="No job views yet." /></Panel>
                    <Panel title="Most-clicked jobs"><BarList rows={s.topClicked} empty="No apply clicks yet." /></Panel>
                  </TwoCol>
                  <TwoCol>
                    <Panel title="Most-saved jobs"><BarList rows={s.topSaved} empty="No saved jobs yet." /></Panel>
                    <Panel title="Most-shared jobs"><BarList rows={s.topShared} empty="No shares yet." /></Panel>
                  </TwoCol>
                </>
              )}

              {tab === "newjobs" && (
                <>
                  {njStatus === "loading" && <Note>Loading new jobs…</Note>}
                  {njStatus === "error" && <Note>Couldn't load new jobs.</Note>}
                  {njStatus === "ready" && njobs && (
                    <>
                      <Kpis items={[
                        ["Posted today", (njobs.counts && njobs.counts.today) || 0, null, "#7ecfb3", "Jobs whose posted date is today — either a real ATS date or the day our first-seen tracker first pulled the job."],
                        ["Last 7 days", (njobs.counts && njobs.counts.week) || 0, null, "#c9a84c", "Jobs posted in the last 7 days."],
                        [`Last ${njobs.windowDays || 30} days`, (njobs.counts && njobs.counts.dated) || 0, null, null, "All dated jobs currently on the board within the window, newest first."],
                      ]} />
                      <Panel title={`New & recent postings — newest first${njobs.total > 500 ? ` (showing 500 of ${njobs.total})` : ""}`}>
                        <NewJobsList rows={njobs.jobs} />
                      </Panel>
                      <p style={{ fontSize: 11, color: "rgba(244,237,216,.4)", marginTop: 8, fontStyle: "italic", lineHeight: 1.5 }}>
                        A “New find” tag means our first-seen tracker dated the job by when we first pulled it (its ATS gave no real post date). The rest show the real date from the company’s feed. Jobs with no date at all don’t appear until first-seen dates them — which begins after the tracker’s 24-hour baseline window.
                      </p>
                    </>
                  )}
                </>
              )}

              {tab === "applications" && (
                <>
                  <Kpis items={[
                    ["Applications", s.totalApplications],
                    ["Response Rate", `${s.responseRate}%`, null, "#7ecfb3"],
                    ["Interview Rate", `${s.interviewRate}%`, null, "#7ecfb3"],
                    ["Offer Rate", `${s.offerRate}%`, null, "#7ecfb3"],
                  ]} />
                  <TwoCol>
                    <Panel title="Application status distribution"><BarList rows={s.statusDist} empty="No applications yet." plain /></Panel>
                    <Panel title="Applications"><LineChart series={s.appSeries} color="#7ecfb3" /></Panel>
                  </TwoCol>
                  <Panel title="Premium vs Free — outcome rates"><TierCompare a={s.outcomeByTier.premium} b={s.outcomeByTier.free} /></Panel>
                  <div style={{ marginTop: 16 }}><Panel title="Most-applied companies"><BarList rows={s.topAppliedCompanies} empty="No applications yet." plain /></Panel></div>
                </>
              )}

              {tab === "users" && (
                <>
                  <Kpis items={[
                    ["Active Users", s.activeUsers, null, null, "Accounts that currently exist — drops when someone deletes their account."], ["Lifetime Users", s.lifetimeUsers, "never decreases", "#e8a070", "The most accounts you’ve ever had. Tracks Active Users but never drops when someone deletes their account."], ["Free", s.freeUsers], ["Premium", s.premiumUsers, `${s.premiumPct}% of users`, "#7ecfb3"],
                    ["Resumes Uploaded", s.resumesUploaded], ["Complete Profiles", s.completeProfiles],
                  ]} />
                  <Panel title="Signups"><LineChart series={s.signupSeries} color="#c9a84c" /></Panel>
                  <TwoCol>
                    <Panel title="Who's signing up"><BarList rows={(s.segmentSplit||[]).map((x)=>({label:SEGMENT_LABELS[x.key]||x.key,count:x.count}))} empty="No segment data yet." plain /></Panel>
                    <Panel title="How they heard about us"><BarList rows={(s.heardSplit||[]).map((x)=>({label:HEARD_LABELS[x.key]||x.key,count:x.count}))} empty="No referral data yet." plain /></Panel>
                  </TwoCol>
                  <UserDirectory data={usersData} status={usersStatus} q={uq} setQ={setUq} sel={selUser} setSel={setSelUser} onChanged={() => setUsersStatus("idle")} />
                </>
              )}

              {tab === "engagement" && (
                <>
                  {live && <LivePanel live={live} />}
                  {engStatus === "loading" && <Note>Computing engagement…</Note>}
                  {engStatus === "error" && <Note>Couldn't load engagement data.</Note>}
                  {engStatus === "ready" && eng && (
                    <>
                      <Kpis items={[
                        ["DAU (today)", eng.dau, null, null, "Daily Active Users — unique visitors on the site today."],
                        ["Avg DAU", eng.avgDau, null, null, "Average Daily Active Users across the last 30 days."],
                        ["WAU", eng.wau, null, null, "Weekly Active Users — unique visitors in the last 7 days."],
                        ["MAU", eng.mau, null, null, "Monthly Active Users — unique visitors in the last 30 days."],
                        ["Stickiness", `${eng.stickiness}%`, "DAU / MAU", "#7ecfb3", "How habitually people return: average DAU ÷ MAU. Higher means a larger share of your monthly users show up on a typical day."],
                        ["Sessions / Visitor", eng.sessionsPerVisitor, null, null, "Average number of separate visit-days per unique visitor. Higher = people coming back repeatedly."],
                        ["Avg Session", `${eng.avgSessionMin}m`, null, null, "Rough average minutes between a visitor’s first and last action within a day."],
                        ["Signed-in (30d)", eng.signedInVisitors, null, "#c9a84c", "Distinct signed-in visitors in the last 30 days."],
                        ["Guest (30d)", eng.guestVisitors, null, "#7f8fa0", "Distinct visitors in the last 30 days who were not signed in."],
                        ["Viewed landing (30d)", eng.landingVisitors, null, "#7ecfb3", "Distinct visitors who saw the landing page in the last 30 days."],
                        ["Viewed board (30d)", eng.boardVisitors, null, "#c9a84c", "Distinct visitors who reached the job board in the last 30 days."],
                      ]} />
                      <Panel title="Active visitors"><LineChart series={eng.dauSeries} color="#7ecfb3" /></Panel>
                      <Panel title="Signed-in vs guest visitors"><VisitorChart series={eng.visitorSplit} /></Panel>
                      <Panel title="Landing page vs job board"><VisitorChart series={eng.pageSplit} keys={["landing","board"]} labels={["Landing page","Job board"]} colors={["#7ecfb3","#c9a84c"]} /></Panel>
                      <Panel title="Visitors by country"><BarList rows={(eng.topCountries||[]).map((c)=>({label:countryLabel(c.country),count:c.count}))} empty="No location data yet — new visits will populate this once the Cloudflare country header is flowing." plain /></Panel>
                      <TwoCol>
                        <Panel title="New vs returning (last 30 days)">
                          <NRChart data={eng.newReturning} />
                          <div style={{ display: "flex", gap: 16, marginTop: 8, fontSize: 11 }}><span style={{ color: "#c9a84c" }}>■ New</span><span style={{ color: "#7ecfb3" }}>■ Returning</span></div>
                        </Panel>
                        <Panel title="Retention — % active N days after first visit"><BarList rows={eng.retention} empty="Not enough history yet." plain /></Panel>
                      </TwoCol>
                    </>
                  )}
                </>
              )}

              {tab === "revenue" && (
                <>
                  {revStatus === "loading" && <Note>Loading revenue from Stripe…</Note>}
                  {revStatus === "error" && <Note>Couldn't load Stripe data. Make sure the <code>stripe</code> package is installed and <code>STRIPE_SECRET_KEY</code> is set.</Note>}
                  {revStatus === "ready" && rev && !rev.configured && <Note>Stripe isn't configured — set <code>STRIPE_SECRET_KEY</code> to see revenue here.</Note>}
                  {revStatus === "ready" && rev && rev.configured && (
                    <>
                      <Kpis items={[
                        ["MRR", `$${rev.mrr.toLocaleString()}`], ["ARR", `$${rev.arr.toLocaleString()}`],
                        ["Active Subs", rev.activeSubs, null, "#7ecfb3"], ["Total Revenue", `$${rev.totalRevenue.toLocaleString()}`],
                        ["Revenue (30d)", `$${rev.revenue30.toLocaleString()}`], ["Lifetime Sales", rev.lifetimeCount],
                        ["Churn (30d)", `${rev.churnPct}%`, `${rev.canceledSubs30} cancelled`, "#e8a070"],
                      ]} money />
                      <Panel title="Revenue (last 30 days)"><LineChart data={rev.revenueSeries} color="#7ecfb3" money /></Panel>
                      <TwoCol>
                        <Panel title="Plan mix"><BarList rows={rev.planCounts} empty="No active subscriptions." plain /></Panel>
                        <Panel title="Subscriptions (last 30 days)"><Events e={{ "new": rev.newSubs30, "cancelled": rev.canceledSubs30 }} /></Panel>
                      </TwoCol>
                    </>
                  )}
                </>
              )}

              {tab === "aitx" && <AiTransactionsPanel data={aitx} status={aitxStatus} />}

              {tab === "tools" && (
                <>
                  <DigestTogglePanel />
                  <PolicyEmailPanel />
                  <StudentCodePanel />
                </>
              )}

              <div style={{ fontSize: 10.5, color: "rgba(244,237,216,.3)", marginTop: 18, lineHeight: 1.6 }}>
                Generated {new Date(s.generatedAt).toLocaleString()} · all computed natively from your Supabase data. Traffic via PostHog; engagement computed from your own Supabase events.
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

function AiTransactionsPanel({ data, status }) {
  if (status === "loading" || status === "idle") return <Panel title="AI Transactions"><div style={{ color: "rgba(244,237,216,.5)", fontSize: 13 }}>Loading AI transactions…</div></Panel>;
  if (status === "error") return <Panel title="AI Transactions"><Note>Couldn't load AI transactions. Make sure the <code>ai_transactions</code> table exists (run its migration).</Note></Panel>;
  const st = (data && data.stats) || {};
  const kinds = (st.byKind) || {};
  const KLBL = { resume: "Resume tailor", interview: "Interview prep", email_company: "Company blurb", email_template: "Email template", other: "Other" };
  const money = (n) => "$" + (Number(n || 0)).toFixed(Number(n || 0) < 1 ? 4 : 2);
  const txns = (data && data.transactions) || [];
  const topUsers = (data && data.topUsers) || [];
  const fmtTime = (d) => { try { return new Date(d).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }); } catch { return "—"; } };
  const th = { fontSize: 9.5, color: "rgba(201,168,76,.7)", textTransform: "uppercase", letterSpacing: .5, fontFamily: "'Cinzel',serif", textAlign: "left", padding: "6px 8px", whiteSpace: "nowrap" };
  const td = { fontSize: 11.5, color: "rgba(244,237,216,.8)", padding: "6px 8px", borderTop: "1px solid rgba(201,168,76,.07)", whiteSpace: "nowrap" };
  return (
    <>
      <TwoCol>
        <KpiBox label="Attempts" value={st.total || 0} sub={`last ${st.window || 0} logged`} />
        <KpiBox label="Success rate" value={(st.successRate || 0) + "%"} sub={`${st.success || 0} ok · ${st.failed || 0} failed`} accent="#7ecfb3" />
        <KpiBox label="Est. API cost" value={money(st.totalCost)} sub="Google API — estimated" accent="#f0a050" />
        <KpiBox label="Tokens used" value={(st.totalTokens || 0).toLocaleString()} sub="prompt + output" />
      </TwoCol>

      <Panel title="By feature">
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={th}>Feature</th><th style={th}>Attempts</th><th style={th}>Success</th><th style={th}>Failed</th><th style={th}>Tokens</th><th style={th}>Est. cost</th></tr></thead>
            <tbody>
              {Object.keys(kinds).filter(k => kinds[k].count > 0).sort((a, b) => kinds[b].count - kinds[a].count).map(k => (
                <tr key={k}>
                  <td style={{ ...td, color: "#f0d080", fontWeight: 600 }}>{KLBL[k] || k}</td>
                  <td style={td}>{kinds[k].count}</td>
                  <td style={{ ...td, color: "#7ecfb3" }}>{kinds[k].success}</td>
                  <td style={{ ...td, color: kinds[k].failed ? "#e07060" : "rgba(244,237,216,.4)" }}>{kinds[k].failed}</td>
                  <td style={td}>{(kinds[k].tokens || 0).toLocaleString()}</td>
                  <td style={td}>{money(kinds[k].cost)}</td>
                </tr>
              ))}
              {Object.keys(kinds).filter(k => kinds[k].count > 0).length === 0 && <tr><td style={td} colSpan={6}>No AI transactions yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Panel>

      {topUsers.length > 0 && (
        <Panel title="Top users by AI usage">
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><th style={th}>User</th><th style={th}>Attempts</th><th style={th}>Failed</th><th style={th}>Est. cost</th></tr></thead>
              <tbody>
                {topUsers.map(u => (
                  <tr key={u.userId}>
                    <td style={{ ...td, maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis" }}>{u.email || u.userId.slice(0, 8) + "…"}</td>
                    <td style={td}>{u.count}</td>
                    <td style={{ ...td, color: u.failed ? "#e07060" : "rgba(244,237,216,.4)" }}>{u.failed}</td>
                    <td style={td}>{money(u.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      <Panel title={`Recent transactions (${txns.length})`}>
        <div style={{ overflowX: "auto", maxHeight: 520, overflowY: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={th}>Time</th><th style={th}>User</th><th style={th}>Feature</th><th style={th}>Status</th><th style={th}>Tokens</th><th style={th}>Est. cost</th></tr></thead>
            <tbody>
              {txns.map(t => (
                <tr key={t.id} title={t.error || ""}>
                  <td style={{ ...td, color: "rgba(244,237,216,.5)" }}>{fmtTime(t.created)}</td>
                  <td style={{ ...td, maxWidth: 190, overflow: "hidden", textOverflow: "ellipsis" }}>{t.email}</td>
                  <td style={{ ...td, color: "#f0d080" }}>{KLBL[t.kind] || t.kind}</td>
                  <td style={td}>{t.success ? <span style={{ color: "#7ecfb3", fontWeight: 700 }}>✓ Success</span> : <span style={{ color: "#e07060", fontWeight: 700 }}>✗ Failed</span>}</td>
                  <td style={td}>{(t.tokens || 0).toLocaleString()}</td>
                  <td style={td}>{money(t.cost)}</td>
                </tr>
              ))}
              {txns.length === 0 && <tr><td style={td} colSpan={6}>No AI transactions yet.</td></tr>}
            </tbody>
          </table>
        </div>
        <div style={{ fontSize: 10, color: "rgba(244,237,216,.35)", marginTop: 8, lineHeight: 1.5 }}>Cost is estimated from Gemini-reported tokens × your configured per-token price (GEMINI_PRICE_IN_PER_M / GEMINI_PRICE_OUT_PER_M). Each row is one billed generation attempt; a single resume tailor may log two attempts if it falls back from the formatted path.</div>
      </Panel>
    </>
  );
}

function Note({ children }) {
  return <div style={{ background: "rgba(16,10,22,.6)", border: "1px solid rgba(201,168,76,.2)", borderRadius: 12, padding: "20px 22px", fontSize: 13, color: "rgba(244,237,216,.7)", lineHeight: 1.6 }}>{children}</div>;
}

function AdminLogin() {
  const [email, setEmail] = useState("");
  const [pass, setPass] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const inp = { width: "100%", boxSizing: "border-box", background: "rgba(201,168,76,.06)", border: "1px solid rgba(201,168,76,.22)", color: "#f4edd8", colorScheme: "dark", borderRadius: 9, padding: "11px 13px", fontSize: 14, outline: "none" };
  const submit = async () => {
    setErr(""); setBusy(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password: pass });
      if (error) { setErr("Invalid email or password."); setBusy(false); return; }
      window.location.reload();
    } catch (e) { setErr("Something went wrong."); setBusy(false); }
  };
  return (
    <div style={{ maxWidth: 360, margin: "50px auto", background: "rgba(16,10,22,.6)", border: "1px solid rgba(201,168,76,.2)", borderRadius: 14, padding: "26px 24px" }}>
      <div style={{ fontFamily: "'Cinzel',serif", fontSize: 16, color: "#f0d080", fontWeight: 800, marginBottom: 6, textAlign: "center" }}>Owner Sign-In</div>
      <p style={{ fontSize: 12, color: "rgba(244,237,216,.5)", textAlign: "center", marginBottom: 18, lineHeight: 1.5 }}>Sign in with the owner account to view the dashboard.</p>
      <input style={inp} type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="Email" onKeyDown={e => e.key === "Enter" && submit()} />
      <input style={{ ...inp, marginTop: 10 }} type="password" value={pass} onChange={e => setPass(e.target.value)} placeholder="Password" onKeyDown={e => e.key === "Enter" && submit()} />
      {err && <div style={{ fontSize: 11.5, color: "#e07060", marginTop: 10 }}>{err}</div>}
      <button onClick={submit} disabled={busy} style={{ width: "100%", marginTop: 14, background: G, border: "none", color: "#0a0608", borderRadius: 10, padding: "12px", fontSize: 13, fontWeight: 800, cursor: "pointer", fontFamily: "'Cinzel',serif", opacity: busy ? .7 : 1 }}>{busy ? "Signing in…" : "Sign In"}</button>
    </div>
  );
}
function TwoCol({ children }) {
  return <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(320px,1fr))", gap: 16, marginBottom: 16 }}>{children}</div>;
}
function KpiBox({ label, value, sub, accent, tip }) {
  const [show, setShow] = useState(false);
  return (
    <div style={{ position: "relative", background: "rgba(16,10,22,.6)", border: "1px solid rgba(201,168,76,.16)", borderRadius: 12, padding: "16px 18px" }}
      onMouseEnter={() => setShow(true)} onMouseLeave={() => setShow(false)}>
      <div style={{ fontSize: 10.5, color: "rgba(244,237,216,.5)", textTransform: "uppercase", letterSpacing: .6, fontFamily: "'Cinzel',serif", marginBottom: 8, display: "flex", alignItems: "center", gap: 5 }}>
        {label}{tip && <span style={{ fontSize: 11, opacity: .55, cursor: "help", border: "1px solid rgba(244,237,216,.3)", borderRadius: "50%", width: 13, height: 13, display: "inline-flex", alignItems: "center", justifyContent: "center", lineHeight: 1 }}>i</span>}
      </div>
      <div style={{ fontSize: 28, fontWeight: 800, color: accent || "#c9a84c", fontFamily: "'Cinzel',serif", lineHeight: 1 }}>{(value ?? 0).toLocaleString()}</div>
      {sub && <div style={{ fontSize: 11, color: "rgba(244,237,216,.4)", marginTop: 6 }}>{sub}</div>}
      {tip && show && (
        <div style={{ position: "absolute", bottom: "100%", left: 10, right: 10, marginBottom: 6, background: "#140e0a", border: "1px solid rgba(201,168,76,.4)", borderRadius: 8, padding: "8px 11px", fontSize: 11, color: "rgba(244,237,216,.88)", lineHeight: 1.45, zIndex: 10, boxShadow: "0 8px 24px rgba(0,0,0,.55)" }}>{tip}</div>
      )}
    </div>
  );
}
function Kpis({ items }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 12, marginBottom: 20 }}>
      {items.map((it, i) => <KpiBox key={i} label={it[0]} value={it[1]} sub={it[2]} accent={it[3]} tip={it[4]} />)}
    </div>
  );
}
// Pause / resume the weekly digest emails (writes a server flag the digest cron checks).
function DigestTogglePanel() {
  const [off, setOff] = useState(null); // null = loading
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const tok = async () => { const { data } = await supabase.auth.getSession(); return data && data.session && data.session.access_token; };
  useEffect(() => { (async () => {
    try { const t = await tok(); const r = await fetch("/api/admin/digests", { headers: { Authorization: `Bearer ${t}` } }); if (r.ok) { const j = await r.json(); setOff(!!j.disabled); } else setErr("Couldn't load status."); }
    catch (e) { setErr("Couldn't load status."); }
  })(); }, []);
  const toggle = async () => {
    setBusy(true); setErr("");
    try {
      const t = await tok();
      const r = await fetch("/api/admin/digests", { method: "POST", headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" }, body: JSON.stringify({ disabled: !off }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) setOff(!!j.disabled); else setErr(j.error || "Couldn't update.");
    } catch (e) { setErr("Couldn't update."); }
    setBusy(false);
  };
  return (
    <Panel title="Alert & digest emails">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, flexWrap: "wrap" }}>
        <div style={{ fontSize: 12.5, color: "rgba(244,237,216,.65)", lineHeight: 1.55, maxWidth: 480 }}>
          {off == null ? "Checking…" : off
            ? "PAUSED — the weekly digest, job-match alerts, and instant alerts all skip their runs, so no alert or digest emails are sent (and no egress is used) until you resume. Sign-up and login emails are unaffected."
            : "ON. Pause to stop ALL job-alert and digest emails (weekly digest + match + instant) while you investigate. Sign-up and login emails keep working."}
          {err && <span style={{ color: "#e07060" }}> · {err}</span>}
        </div>
        <button onClick={toggle} disabled={busy || off == null}
          style={{ background: off ? "rgba(126,207,179,.12)" : "rgba(232,97,58,.12)", border: `1px solid ${off ? "rgba(126,207,179,.4)" : "rgba(232,97,58,.4)"}`, color: off ? "#7ecfb3" : "#e8613a", padding: "10px 18px", borderRadius: 8, fontSize: 13, fontWeight: 700, fontFamily: "'Cinzel',serif", cursor: (busy || off == null) ? "default" : "pointer", opacity: (busy || off == null) ? .5 : 1, whiteSpace: "nowrap" }}>
          {off == null ? "…" : off ? "Resume digests" : "Pause digests"}
        </button>
      </div>
    </Panel>
  );
}
function Panel({ title, children, accent }) {
  return (
    <div style={{ background: "rgba(16,10,22,.5)", border: `1px solid ${accent ? "rgba(232,97,58,.3)" : "rgba(201,168,76,.14)"}`, borderRadius: 14, padding: "16px 18px", marginBottom: accent ? 16 : 0 }}>
      <div style={{ fontSize: 12, color: accent ? "#e8a070" : "#f0d080", fontFamily: "'Cinzel',serif", fontWeight: 700, letterSpacing: .4, marginBottom: 14 }}>{title}</div>
      {children}
    </div>
  );
}
function Stat({ label, value, sub, color }) {
  return (
    <div style={{ background: "rgba(16,10,22,.5)", border: "1px solid rgba(201,168,76,.14)", borderRadius: 14, padding: "14px 16px" }}>
      <div style={{ fontSize: 10, color: "rgba(244,237,216,.5)", textTransform: "uppercase", letterSpacing: .8, fontFamily: "'Cinzel',serif", marginBottom: 6 }}>{label}</div>
      <div style={{ fontSize: 30, fontWeight: 800, color: color || "#f4edd8", fontFamily: "'Cinzel',serif", lineHeight: 1 }}>{value}</div>
      {sub && <div style={{ fontSize: 10.5, color: "rgba(244,237,216,.4)", marginTop: 5 }}>{sub}</div>}
    </div>
  );
}
function LivePanel({ live }) {
  const L = live.live || {}, V = live.visits || {};
  return (
    <div style={{ marginBottom: 16 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 12, marginBottom: 14 }}>
        <div style={{ background: "rgba(16,10,22,.5)", border: "1px solid rgba(126,207,179,.35)", borderRadius: 14, padding: "14px 16px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
            <span style={{ width: 9, height: 9, borderRadius: "50%", background: "#4ade80", boxShadow: "0 0 8px #4ade80", animation: "pnew 1.3s ease-in-out infinite" }} />
            <span style={{ fontSize: 10, color: "rgba(244,237,216,.55)", textTransform: "uppercase", letterSpacing: .8, fontFamily: "'Cinzel',serif" }}>On the site now</span>
          </div>
          <div style={{ fontSize: 38, fontWeight: 800, color: "#f4edd8", fontFamily: "'Cinzel',serif", lineHeight: 1 }}>{L.now || 0}</div>
          <div style={{ fontSize: 11, color: "rgba(244,237,216,.5)", marginTop: 6 }}>{L.signedIn || 0} signed-in · {L.guest || 0} guest{L.bots ? ` · ${L.bots} bot` : ""}</div>
        </div>
        <Stat label="Visits today" value={V.today || 0} sub="incl. repeat visits" color="#c9a84c" />
        <Stat label="Visits this month" value={V.month || 0} sub="incl. repeat visits" color="#7ecfb3" />
        <Stat label="Bot visits today" value={V.botsToday || 0} sub="crawlers/monitors" color="#7f8fa0" />
      </div>
      <Panel title="Visits by identity — last 14 days">
        <IdentityBars rows={live.timeline || []} />
      </Panel>
      <div style={{ marginTop: 16 }}>
        <Panel title="Most active signed-in users — last 35 days">
          <BarList rows={live.topUsers || []} empty="No signed-in visits recorded yet (this fills in as signed-in users return)." plain />
        </Panel>
      </div>
      <p style={{ fontSize: 10.5, color: "rgba(244,237,216,.4)", marginTop: 8, fontStyle: "italic", lineHeight: 1.5 }}>
        “On the site now” counts real people active in the last ~3 minutes (bots excluded). A “visit” is a session — a burst of a visitor’s activity with gaps under 30 minutes — so repeat visits by the same person each count. Bot and per-user attribution fill in from here forward, as the new tracking records it.
      </p>
    </div>
  );
}
// Stacked 14-day "visits by identity" graph. rows: [{ date, signedIn, guest, bot }].
function IdentityBars({ rows }) {
  const data = Array.isArray(rows) ? rows : [];
  if (!data.length) return <div style={{ color: "rgba(244,237,216,.4)", fontSize: 12, fontStyle: "italic" }}>No visits recorded in this window yet.</div>;
  const COLORS = { signedIn: "#7ecfb3", guest: "#c9a84c", bot: "#7f8fa0" };
  const LABELS = { signedIn: "Signed-in", guest: "Guest", bot: "Bot / other" };
  const max = Math.max(1, ...data.map((d) => (d.signedIn || 0) + (d.guest || 0) + (d.bot || 0)));
  const H = 120;
  const dayLabel = (s) => { try { return new Date(s + "T00:00:00").toLocaleDateString("en-US", { month: "numeric", day: "numeric" }); } catch { return s; } };
  return (
    <div>
      <div style={{ display: "flex", gap: 16, marginBottom: 12 }}>
        {["signedIn", "guest", "bot"].map((k) => (
          <div key={k} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "rgba(244,237,216,.65)" }}>
            <span style={{ width: 10, height: 10, borderRadius: 3, background: COLORS[k] }} />{LABELS[k]}
          </div>
        ))}
      </div>
      <div style={{ display: "flex", alignItems: "flex-end", gap: "2.2%", height: H + 24 }}>
        {data.map((d, i) => {
          const total = (d.signedIn || 0) + (d.guest || 0) + (d.bot || 0);
          const seg = (v) => (max ? (v / max) * H : 0);
          return (
            <div key={i} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 5 }} title={`${dayLabel(d.date)} — ${total} visit${total === 1 ? "" : "s"}\nSigned-in ${d.signedIn || 0} · Guest ${d.guest || 0} · Bot/other ${d.bot || 0}`}>
              <div style={{ width: "100%", maxWidth: 34, height: H, display: "flex", flexDirection: "column", justifyContent: "flex-end", borderRadius: 5, overflow: "hidden", background: "rgba(244,237,216,.05)" }}>
                <div style={{ height: seg(d.bot || 0), background: COLORS.bot }} />
                <div style={{ height: seg(d.guest || 0), background: COLORS.guest }} />
                <div style={{ height: seg(d.signedIn || 0), background: COLORS.signedIn }} />
              </div>
              <span style={{ fontSize: 9, color: "rgba(244,237,216,.4)", whiteSpace: "nowrap" }}>{dayLabel(d.date)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
function NewJobsList({ rows }) {
  if (!rows || !rows.length) return <Note>No dated jobs in this window yet. Once the first-seen tracker starts dating newly-pulled jobs (after its 24-hour baseline), they’ll appear here, newest first.</Note>;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {rows.map((j, i) => (
        <div key={i} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", padding: "9px 12px", background: "rgba(201,168,76,.04)", border: "1px solid rgba(201,168,76,.12)", borderRadius: 9 }}>
          <span style={{ fontSize: 11, color: "rgba(244,237,216,.45)", minWidth: 92 }}>{j.postedStr || "—"}</span>
          {j.firstSeen && <span style={{ fontSize: 9, color: "#7ecfb3", background: "rgba(126,207,179,.12)", border: "1px solid rgba(126,207,179,.3)", padding: "1px 7px", borderRadius: 20, fontFamily: "'Cinzel',serif", fontWeight: 700 }}>New find</span>}
          <span style={{ flex: 1, minWidth: 180, fontSize: 13, color: "#f4edd8", fontWeight: 600 }}>{j.url ? <a href={j.url} target="_blank" rel="noreferrer" style={{ color: "#f4edd8", textDecoration: "none" }}>{j.title}</a> : j.title}</span>
          <span style={{ fontSize: 12, color: "rgba(244,237,216,.6)", minWidth: 120 }}>{j.company}</span>
          {j.location && <span style={{ fontSize: 10, color: "rgba(244,237,216,.4)" }}>{j.location}</span>}
        </div>
      ))}
    </div>
  );
}
function TierCompare({ a, b }) {
  const metric = (label, pRate, fRate) => (
    <div style={{ marginBottom: 13 }}>
      <div style={{ fontSize: 11, color: "rgba(244,237,216,.6)", marginBottom: 6 }}>{label}</div>
      <div style={{ display: "flex", gap: 12 }}>
        <div style={{ flex: 1 }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10.5, marginBottom: 3 }}><span style={{ color: "#7ecfb3" }}>Premium</span><b style={{ color: "#7ecfb3" }}>{pRate}%</b></div>
          <div style={{ height: 5, borderRadius: 3, background: "rgba(244,237,216,.08)", overflow: "hidden" }}><div style={{ height: "100%", width: `${Math.min(100, pRate)}%`, background: "#7ecfb3", borderRadius: 3 }} /></div>
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10.5, marginBottom: 3 }}><span style={{ color: "rgba(244,237,216,.6)" }}>Free</span><b style={{ color: "#c9a84c" }}>{fRate}%</b></div>
          <div style={{ height: 5, borderRadius: 3, background: "rgba(244,237,216,.08)", overflow: "hidden" }}><div style={{ height: "100%", width: `${Math.min(100, fRate)}%`, background: "#c9a84c", borderRadius: 3 }} /></div>
        </div>
      </div>
    </div>
  );
  return (
    <div>
      <div style={{ fontSize: 10.5, color: "rgba(244,237,216,.4)", marginBottom: 14 }}>Premium: {a.total} apps · Free: {b.total} apps</div>
      {metric("Response rate", a.responseRate, b.responseRate)}
      {metric("Interview rate", a.interviewRate, b.interviewRate)}
      {metric("Offer rate", a.offerRate, b.offerRate)}
    </div>
  );
}
function NRChart({ data }) {
  const W = 460, H = 150, pad = 6;
  const max = Math.max(1, ...data.map(d => d.new + d.returning));
  const bw = (W - pad * 2) / (data.length || 1);
  const scale = (H - pad * 2 - 14);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", display: "block" }}>
      {data.map((d, i) => {
        const x = pad + i * bw;
        const rh = (d.returning / max) * scale;
        const nh = (d.new / max) * scale;
        return (
          <g key={i}>
            <rect x={x + 0.5} y={H - pad - rh} width={Math.max(0.5, bw - 1)} height={rh} fill="#7ecfb3" opacity="0.85" />
            <rect x={x + 0.5} y={H - pad - rh - nh} width={Math.max(0.5, bw - 1)} height={nh} fill="#c9a84c" opacity="0.85" />
          </g>
        );
      })}
      <text x={pad} y={12} fill="rgba(244,237,216,.4)" fontSize="10">max {max}/day</text>
    </svg>
  );
}
function Events({ e }) {
  const keys = Object.keys(e || {});
  if (keys.length === 0) return <div style={{ color: "rgba(244,237,216,.4)", fontSize: 12, fontStyle: "italic" }}>No events recorded yet.</div>;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
      {Object.entries(e).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
        <span key={k} style={{ background: "rgba(201,168,76,.08)", border: "1px solid rgba(201,168,76,.2)", borderRadius: 20, padding: "5px 13px", fontSize: 12 }}><span style={{ color: "rgba(244,237,216,.6)" }}>{k}</span> <b style={{ color: GOLD }}>{v}</b></span>
      ))}
    </div>
  );
}
function LineChart({ data, series, color = "#c9a84c", money }) {
  // Accepts a plain array (data) OR a ranged object (series = {weekly,monthly,annually,lifetime}).
  const ranged = series && typeof series === "object" && !Array.isArray(series);
  const [range, setRange] = useState("monthly");
  const pts0 = ranged ? (series[range] || series.monthly || []) : (data || []);
  const [hi, setHi] = useState(null);
  const W = 460, H = 150, pad = 6;
  const vals = pts0.map(d => d.count);
  const max = Math.max(1, ...vals);
  const n = pts0.length || 1;
  const x = (i) => pad + (i / (n - 1 || 1)) * (W - pad * 2);
  const y = (v) => H - pad - (v / max) * (H - pad * 2 - 14);
  const pts = pts0.map((d, i) => `${x(i)},${y(d.count)}`).join(" ");
  const area = `${pad},${H - pad} ${pts} ${x(n - 1)},${H - pad}`;
  const fmt = (v) => money ? `$${(v || 0).toLocaleString()}` : (v || 0).toLocaleString();
  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const rx = ((e.clientX - r.left) / r.width) * W;
    let idx = Math.round(((rx - pad) / (W - pad * 2)) * (n - 1));
    idx = Math.max(0, Math.min(n - 1, idx));
    setHi({ idx, mx: e.clientX - r.left });
  };
  const tabs = [["weekly", "1W"], ["monthly", "1M"], ["annually", "1Y"], ["lifetime", "All"]];
  const p = hi && pts0[hi.idx];
  return (
    <div style={{ position: "relative" }}>
      <div style={{ position: "relative" }} onMouseMove={onMove} onMouseLeave={() => setHi(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", display: "block" }}>
          <polygon points={area} fill={color} opacity="0.08" />
          <polyline points={pts} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          <text x={pad} y={12} fill="rgba(244,237,216,.4)" fontSize="10">max {fmt(max)}</text>
          <text x={pad} y={H - 1} fill="rgba(244,237,216,.35)" fontSize="9">{pts0[0] && (pts0[0].date || "").slice(5)}</text>
          <text x={W - pad} y={H - 1} fill="rgba(244,237,216,.35)" fontSize="9" textAnchor="end">{pts0[n - 1] && (pts0[n - 1].date || "").slice(5)}</text>
          {p && <line x1={x(hi.idx)} y1={pad} x2={x(hi.idx)} y2={H - pad} stroke="rgba(244,237,216,.2)" strokeWidth="1" />}
          {p && <circle cx={x(hi.idx)} cy={y(p.count)} r="3.5" fill={color} stroke="#0a0608" strokeWidth="1.5" />}
        </svg>
        {p && (
          <div style={{ position: "absolute", left: `${Math.min(Math.max((x(hi.idx) / W) * 100, 8), 92)}%`, top: 0, transform: "translateX(-50%)", pointerEvents: "none", background: "#140e0a", border: "1px solid rgba(201,168,76,.4)", borderRadius: 8, padding: "5px 10px", fontSize: 11.5, color: "#f4edd8", whiteSpace: "nowrap", boxShadow: "0 6px 20px rgba(0,0,0,.55)", zIndex: 5 }}>
            <div style={{ color: "rgba(244,237,216,.5)", fontSize: 10 }}>{p.date}</div>
            <div style={{ fontWeight: 800, color }}>{fmt(p.count)}</div>
          </div>
        )}
      </div>
      {ranged && (
        <div style={{ display: "flex", gap: 4, marginTop: 8, justifyContent: "center" }}>
          {tabs.map(([k, lbl]) => (
            <button key={k} onClick={() => { setRange(k); setHi(null); }} style={{ background: range === k ? "rgba(201,168,76,.2)" : "transparent", border: "1px solid rgba(201,168,76,.2)", color: range === k ? "#f0d080" : "rgba(244,237,216,.5)", borderRadius: 7, padding: "3px 12px", fontSize: 11, cursor: "pointer", fontFamily: "'Cinzel',serif", fontWeight: range === k ? 700 : 400 }}>{lbl}</button>
          ))}
        </div>
      )}
    </div>
  );
}
function VisitorChart({ series, keys, labels, colors }) {
  const K = keys || ["authed", "guest"]; const L = labels || ["Signed-in", "Guest"]; const C = colors || ["#c9a84c", "#7f8fa0"];
  const [range, setRange] = useState("monthly");
  const pts0 = (series && series[range]) || (series && series.monthly) || [];
  const [hi, setHi] = useState(null);
  const W = 460, H = 150, pad = 6;
  const max = Math.max(1, ...pts0.map(d => Math.max(d[K[0]] || 0, d[K[1]] || 0)));
  const n = pts0.length || 1;
  const x = (i) => pad + (i / (n - 1 || 1)) * (W - pad * 2);
  const y = (v) => H - pad - (v / max) * (H - pad * 2 - 14);
  const line = (key) => pts0.map((d, i) => `${x(i)},${y(d[key] || 0)}`).join(" ");
  const onMove = (e) => { const r = e.currentTarget.getBoundingClientRect(); const rx = ((e.clientX - r.left) / r.width) * W; let idx = Math.round(((rx - pad) / (W - pad * 2)) * (n - 1)); idx = Math.max(0, Math.min(n - 1, idx)); setHi({ idx }); };
  const p = hi && pts0[hi.idx];
  return (
    <div style={{ position: "relative" }}>
      <div style={{ display: "flex", gap: 16, justifyContent: "center", marginBottom: 6, fontSize: 11, fontFamily: "'Cinzel',serif" }}>
        <span style={{ color: C[0] }}>&#9679; {L[0]}</span><span style={{ color: C[1] }}>&#9679; {L[1]}</span>
      </div>
      <div style={{ position: "relative" }} onMouseMove={onMove} onMouseLeave={() => setHi(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", display: "block" }}>
          <polyline points={line(K[1])} fill="none" stroke={C[1]} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          <polyline points={line(K[0])} fill="none" stroke={C[0]} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          <text x={pad} y={12} fill="rgba(244,237,216,.4)" fontSize="10">max {max}</text>
          {p && <line x1={x(hi.idx)} y1={pad} x2={x(hi.idx)} y2={H - pad} stroke="rgba(244,237,216,.2)" strokeWidth="1" />}
          {p && <circle cx={x(hi.idx)} cy={y(p[K[0]] || 0)} r="3.5" fill={C[0]} stroke="#0a0608" strokeWidth="1.5" />}
          {p && <circle cx={x(hi.idx)} cy={y(p[K[1]] || 0)} r="3.5" fill={C[1]} stroke="#0a0608" strokeWidth="1.5" />}
        </svg>
        {p && (
          <div style={{ position: "absolute", left: `${Math.min(Math.max((x(hi.idx) / W) * 100, 8), 92)}%`, top: 0, transform: "translateX(-50%)", pointerEvents: "none", background: "#140e0a", border: "1px solid rgba(201,168,76,.4)", borderRadius: 8, padding: "6px 10px", fontSize: 11, color: "#f4edd8", whiteSpace: "nowrap", zIndex: 5, boxShadow: "0 6px 20px rgba(0,0,0,.55)" }}>
            <div style={{ color: "rgba(244,237,216,.5)", fontSize: 10 }}>{p.date}</div>
            <div style={{ color: C[0] }}>{L[0]}: {p[K[0]] || 0}</div>
            <div style={{ color: C[1] }}>{L[1]}: {p[K[1]] || 0}</div>
          </div>
        )}
      </div>
      <div style={{ display: "flex", gap: 4, marginTop: 8, justifyContent: "center" }}>
        {[["weekly", "1W"], ["monthly", "1M"], ["annually", "1Y"], ["lifetime", "All"]].map(([k, lbl]) => (
          <button key={k} onClick={() => { setRange(k); setHi(null); }} style={{ background: range === k ? "rgba(201,168,76,.2)" : "transparent", border: "1px solid rgba(201,168,76,.2)", color: range === k ? "#f0d080" : "rgba(244,237,216,.5)", borderRadius: 7, padding: "3px 12px", fontSize: 11, cursor: "pointer", fontFamily: "'Cinzel',serif", fontWeight: range === k ? 700 : 400 }}>{lbl}</button>
        ))}
      </div>
    </div>
  );
}

function BarList({ rows, empty, color = "linear-gradient(90deg,#c9a84c,#e8613a)", plain }) {
  if (!rows || rows.length === 0) return <div style={{ color: "rgba(244,237,216,.4)", fontSize: 12, fontStyle: "italic" }}>{empty}</div>;
  const max = Math.max(1, ...rows.map(r => r.count));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
      {rows.map((r, i) => {
        const name = plain ? r.label : (r.label || "").split("|").slice(0, 2).join(" · ");
        return (
          <div key={i}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: "rgba(244,237,216,.75)", marginBottom: 3 }}>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "82%" }}>{name}</span>
              <b style={{ color: "#c9a84c" }}>{r.count}</b>
            </div>
            <div style={{ height: 5, borderRadius: 3, background: "rgba(244,237,216,.08)", overflow: "hidden" }}>
              <div style={{ height: "100%", width: `${(r.count / max) * 100}%`, background: color, borderRadius: 3 }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function tierBadge(tier) {
  const t = String(tier || "basic").toLowerCase();
  const map = { premium: ["#e8a070", "rgba(232,160,112,.15)", "rgba(232,160,112,.4)"], plus: ["#7ecfb3", "rgba(126,207,179,.15)", "rgba(126,207,179,.4)"] };
  const [c, bg, bd] = map[t] || ["rgba(244,237,216,.6)", "rgba(244,237,216,.06)", "rgba(244,237,216,.18)"];
  return <span style={{ color: c, background: bg, border: `1px solid ${bd}`, borderRadius: 20, fontSize: 9, fontWeight: 800, padding: "2px 8px", textTransform: "uppercase", letterSpacing: .6, fontFamily: "'Cinzel',serif" }}>{t}</span>;
}
// Students get their own badge so they can be told apart from paid Premium members.
function studentBadge() {
  return <span style={{ color: "#f0d080", background: "rgba(201,168,76,.16)", border: "1px solid rgba(201,168,76,.5)", borderRadius: 20, fontSize: 9, fontWeight: 800, padding: "2px 8px", textTransform: "uppercase", letterSpacing: .6, fontFamily: "'Cinzel',serif" }}>🎓 Student</span>;
}
// Student badge when on an active trial, otherwise the plan badge.
function planBadge(u) { return u && u.student ? studentBadge() : tierBadge(u ? u.tier : "basic"); }
function fmtDate(d) { if (!d) return "—"; try { return new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }); } catch { return "—"; } }

function Field({ label, value }) {
  if (value == null || value === "") return null;
  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{ fontSize: 9.5, color: "rgba(201,168,76,.6)", textTransform: "uppercase", letterSpacing: .7, fontFamily: "'Cinzel',serif", marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: 12.5, color: "#f4edd8", lineHeight: 1.5, wordBreak: "break-word" }}>{value}</div>
    </div>
  );
}

function PlanControl({ u, onChanged }) {
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [days, setDays] = useState(30);
  const current = u.student ? "student" : String(u.tier || "basic").toLowerCase();
  async function setPlan(plan) {
    setErr(""); setMsg(""); setBusy(plan);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data && data.session && data.session.access_token;
      const r = await fetch("/api/admin/set-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ userId: u.id, plan, days: plan === "student" ? (Number(days) || 30) : undefined }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setErr(j.error || "Couldn't update plan."); return; }
      setMsg(plan === "student" ? `Set to Student for ${j.days} days.` : `Set to ${plan.charAt(0).toUpperCase() + plan.slice(1)}.`);
      if (onChanged) onChanged();
    } catch (e) { setErr("Couldn't update plan."); }
    finally { setBusy(""); }
  }
  const opts = [["basic", "Basic"], ["plus", "Plus"], ["premium", "Premium"], ["student", "Student"]];
  const btn = (active) => ({ cursor: "pointer", borderRadius: 8, padding: "6px 13px", fontSize: 11.5, fontWeight: 700, fontFamily: "'Cinzel',serif", letterSpacing: .3,
    background: active ? "rgba(201,168,76,.2)" : "rgba(201,168,76,.06)",
    border: `1px solid ${active ? "rgba(201,168,76,.6)" : "rgba(201,168,76,.2)"}`,
    color: active ? "#f0d080" : "rgba(244,237,216,.6)" });
  return (
    <div style={{ margin: "14px 0 18px", padding: 14, background: "rgba(201,168,76,.04)", border: "1px solid rgba(201,168,76,.18)", borderRadius: 10 }}>
      <div style={{ fontSize: 9.5, color: "rgba(201,168,76,.7)", textTransform: "uppercase", letterSpacing: .7, fontFamily: "'Cinzel',serif", marginBottom: 8 }}>Admin — set plan</div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 7, alignItems: "center" }}>
        {opts.map(([id, lbl]) => <button key={id} disabled={!!busy} onClick={() => setPlan(id)} style={{ ...btn(current === id), opacity: (busy && busy !== id) ? .5 : 1 }}>{busy === id ? "Saving…" : (current === id ? `● ${lbl}` : lbl)}</button>)}
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5, marginLeft: 4 }}>
          <input type="number" min="1" value={days} onChange={e => setDays(e.target.value)} title="Student trial length (days)" style={{ width: 56, background: "rgba(201,168,76,.06)", border: "1px solid rgba(201,168,76,.22)", color: "#f4edd8", borderRadius: 7, padding: "5px 8px", fontSize: 11.5, outline: "none" }} />
          <span style={{ fontSize: 10.5, color: "rgba(244,237,216,.4)" }}>days (Student)</span>
        </span>
      </div>
      {u.student && u.premiumUntil ? <div style={{ fontSize: 10.5, color: "#7ecfb3", marginTop: 8 }}>🎓 Student trial active — ends {fmtDate(u.premiumUntil)}.</div> : null}
      {err && <div style={{ fontSize: 11, color: "#e07060", marginTop: 8 }}>⚠ {err}</div>}
      {msg && <div style={{ fontSize: 11, color: "#7ecfb3", marginTop: 8 }}>✓ {msg} The list will refresh.</div>}
    </div>
  );
}
function AdminActions({ u, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [credits, setCredits] = useState(String(u.freeCredits || 0));
  const [trialDays, setTrialDays] = useState(30);
  const [reason, setReason] = useState("");
  async function run(action, extra) {
    setErr(""); setMsg(""); setBusy(true);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data && data.session && data.session.access_token;
      const r = await fetch("/api/admin/user-action", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ userId: u.id, action, ...(extra || {}) }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setErr(j.error || "Action failed."); return; }
      setMsg("Done — the list will refresh.");
      if (onChanged) onChanged();
    } catch (e) { setErr("Action failed."); }
    finally { setBusy(false); }
  }
  const sct = { marginBottom: 13 };
  const lbl = { fontSize: 9.5, color: "rgba(201,168,76,.6)", textTransform: "uppercase", letterSpacing: .7, fontFamily: "'Cinzel',serif", marginBottom: 5, display: "block" };
  const inp = { background: "rgba(201,168,76,.06)", border: "1px solid rgba(201,168,76,.22)", color: "#f4edd8", borderRadius: 7, padding: "5px 9px", fontSize: 11.5, outline: "none" };
  const btn = (danger) => ({ cursor: "pointer", borderRadius: 7, padding: "5px 12px", fontSize: 11, fontWeight: 700, fontFamily: "'Cinzel',serif", letterSpacing: .3, opacity: busy ? .6 : 1,
    background: danger ? "rgba(224,112,96,.1)" : "rgba(201,168,76,.1)", border: `1px solid ${danger ? "rgba(224,112,96,.4)" : "rgba(201,168,76,.3)"}`, color: danger ? "#e07060" : "#f0d080" });
  return (
    <div style={{ margin: "0 0 18px", padding: 14, background: "rgba(201,168,76,.04)", border: "1px solid rgba(201,168,76,.18)", borderRadius: 10 }}>
      <div style={{ fontSize: 9.5, color: "rgba(201,168,76,.7)", textTransform: "uppercase", letterSpacing: .7, fontFamily: "'Cinzel',serif", marginBottom: 10 }}>Admin — account actions</div>

      <div style={{ ...sct, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 11.5, color: "rgba(244,237,216,.6)" }}>Email: {u.emailVerified ? <b style={{ color: "#7ecfb3" }}>verified</b> : <b style={{ color: "#e07060" }}>unverified</b>}</span>
        {u.emailVerified
          ? <button disabled={busy} onClick={() => run("verifyEmail", { value: false })} style={btn(false)}>Un-verify</button>
          : <button disabled={busy} onClick={() => run("verifyEmail", { value: true })} style={btn(false)}>Mark verified</button>}
        {!u.emailVerified &&
          <button disabled={busy} onClick={() => run("resendVerification")} style={btn(false)} title="Email this user a verification reminder with a fresh link and code">Send verification reminder</button>}
      </div>

      <div style={sct}>
        <label style={lbl}>Free AI credits</label>
        <div style={{ display: "flex", gap: 7, alignItems: "center" }}>
          <input type="number" min="0" value={credits} onChange={e => setCredits(e.target.value)} style={{ ...inp, width: 70 }} />
          <button disabled={busy} onClick={() => run("setCredits", { credits: Number(credits) || 0 })} style={btn(false)}>Set credits</button>
        </div>
      </div>

      <div style={{ ...sct, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={{ fontSize: 11.5, color: "rgba(244,237,216,.6)" }}>AI used this month: <b style={{ color: "#f0d080" }}>{u.aiUsed || 0}</b></span>
        <button disabled={busy} onClick={() => run("resetUsage")} style={btn(false)}>Reset usage</button>
      </div>

      <div style={sct}>
        <label style={lbl}>Student trial {u.premiumUntil ? `(ends ${fmtDate(u.premiumUntil)})` : ""}</label>
        <div style={{ display: "flex", gap: 7, alignItems: "center", flexWrap: "wrap" }}>
          <input type="number" value={trialDays} onChange={e => setTrialDays(e.target.value)} style={{ ...inp, width: 70 }} />
          <span style={{ fontSize: 10.5, color: "rgba(244,237,216,.4)" }}>days</span>
          <button disabled={busy} onClick={() => run("extendTrial", { days: Number(trialDays) || 0 })} style={btn(false)}>Extend</button>
          <span style={{ fontSize: 10, color: "rgba(244,237,216,.35)" }}>(negative shortens)</span>
        </div>
      </div>

      <div style={sct}>
        <label style={lbl}>Moderation {u.banned ? "— currently BANNED" : ""}</label>
        {u.banned
          ? <button disabled={busy} onClick={() => run("unban")} style={btn(false)}>Unban account</button>
          : <div style={{ display: "flex", gap: 7, alignItems: "center", flexWrap: "wrap" }}>
              <input value={reason} onChange={e => setReason(e.target.value)} placeholder="Reason (optional)" style={{ ...inp, flex: 1, minWidth: 140 }} />
              <button disabled={busy} onClick={() => run("ban", { reason })} style={btn(true)}>Ban account</button>
            </div>}
      </div>

      <div style={{ marginBottom: 2 }}>
        <label style={lbl}>Account deletion {u.deletionRequestedAt ? `— scheduled ${fmtDate(u.deletionRequestedAt)}` : ""}</label>
        {u.deletionRequestedAt
          ? <button disabled={busy} onClick={() => run("cancelDelete")} style={btn(false)}>Cancel deletion</button>
          : <button disabled={busy} onClick={() => { if (typeof window !== "undefined" && window.confirm(`Schedule ${u.email || "this account"} for deletion (14-day grace)?`)) run("scheduleDelete"); }} style={btn(true)}>Schedule deletion</button>}
      </div>

      {err && <div style={{ fontSize: 11, color: "#e07060", marginTop: 10 }}>⚠ {err}</div>}
      {msg && <div style={{ fontSize: 11, color: "#7ecfb3", marginTop: 10 }}>✓ {msg}</div>}
    </div>
  );
}
function UserDetail({ u, onBack, onChanged }) {
  const [resumeText, setResumeText] = useState("");
  const [resumeLoading, setResumeLoading] = useState(true);
  useEffect(() => {
    let alive = true; setResumeLoading(true); setResumeText("");
    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const tk = data && data.session && data.session.access_token;
        const r = await fetch("/api/admin/user-detail?id=" + encodeURIComponent(u.id), { headers: { Authorization: `Bearer ${tk}` } });
        const j = await r.json().catch(() => ({}));
        if (alive) setResumeText(j.resumeText || "");
      } catch (e) {}
      if (alive) setResumeLoading(false);
    })();
    return () => { alive = false; };
  }, [u.id]);
  const L = u.links || {};
  const links = Object.entries(L).filter(([, v]) => v);
  const asList = (x) => Array.isArray(x) ? x.filter(Boolean) : (x ? String(x).split(/[,;]+/).map(s => s.trim()).filter(Boolean) : []);
  const alertArr = Array.isArray(u.jobAlerts) ? u.jobAlerts : (u.jobAlerts && typeof u.jobAlerts === "object" ? [u.jobAlerts] : []);
  const alerts = alertArr.filter(a => a && [a.roles, a.seniority, a.locations, a.companies].some(x => asList(x).length));
  return (
    <div style={{ background: "rgba(16,10,22,.55)", border: "1px solid rgba(201,168,76,.18)", borderRadius: 12, padding: 18 }}>
      <button onClick={onBack} style={{ background: "rgba(201,168,76,.08)", border: "1px solid rgba(201,168,76,.22)", color: "#f0d080", cursor: "pointer", borderRadius: 8, padding: "5px 12px", fontSize: 11, fontFamily: "'Cinzel',serif", fontWeight: 700, marginBottom: 14 }}>← All users</button>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 4 }}>
        <span style={{ fontFamily: "'Cinzel',serif", fontSize: 18, fontWeight: 700, color: "#f4edd8" }}>{u.name || "(no name)"}</span>
        {planBadge(u)}
        {u.emailVerified ? <span style={{ color: "#7ecfb3", fontSize: 10, fontWeight: 700 }}>✓ Verified</span> : <span style={{ color: "#e07060", fontSize: 10, fontWeight: 700 }}>✗ Unverified</span>}
      </div>
      <div style={{ fontSize: 12.5, color: "rgba(244,237,216,.65)", marginBottom: 2 }}>{u.email || "—"}</div>
      <div style={{ fontSize: 11, color: "rgba(244,237,216,.4)", marginBottom: 16 }}>Joined {fmtDate(u.created)} · Last seen {fmtDate(u.lastSignIn)} · {u.appliedCount} application{u.appliedCount === 1 ? "" : "s"} · ID {u.id}</div>

      <PlanControl u={u} onChanged={onChanged} />
      <AdminActions u={u} onChanged={onChanged} />

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0 20px" }}>
        <Field label="Target Role" value={u.role} />
        <Field label="Experience" value={u.experience} />
        <Field label="Location" value={[u.location, u.country].filter(Boolean).join(" · ")} />
        <Field label="Target Salary" value={u.targetSalary} />
        <Field label="Education" value={u.education} />
        <Field label="Open To" value={(u.openTo || []).join(", ")} />
      </div>
      <Field label="Skills" value={u.skills} />
      <Field label="Bio" value={u.bio} />
      <Field label="Achievements" value={u.achievements} />

      {links.length > 0 && (
        <div style={{ marginBottom: 10 }}>
          <div style={{ fontSize: 9.5, color: "rgba(201,168,76,.6)", textTransform: "uppercase", letterSpacing: .7, fontFamily: "'Cinzel',serif", marginBottom: 4 }}>Links</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {links.map(([k, v]) => <a key={k} href={v} target="_blank" rel="noreferrer" style={{ fontSize: 11.5, color: "#7ecfb3", background: "rgba(126,207,179,.07)", border: "1px solid rgba(126,207,179,.2)", borderRadius: 6, padding: "3px 9px", textDecoration: "none" }}>{k}</a>)}
          </div>
        </div>
      )}

      {(u.workBlocks || []).some(b => b && (b.company || b.role || b.description)) && (
        <div style={{ marginTop: 6, marginBottom: 10 }}>
          <div style={{ fontSize: 9.5, color: "rgba(201,168,76,.6)", textTransform: "uppercase", letterSpacing: .7, fontFamily: "'Cinzel',serif", marginBottom: 6 }}>Work History</div>
          {u.workBlocks.map((b, i) => (b && (b.company || b.role || b.description || b.project)) ? (
            <div key={i} style={{ borderLeft: "2px solid rgba(201,168,76,.2)", paddingLeft: 10, marginBottom: 8 }}>
              <div style={{ fontSize: 12.5, color: "#f4edd8", fontWeight: 600 }}>{[b.role, b.company].filter(Boolean).join(" · ") || b.project || "Role"}</div>
              {(b.project || b.timeframe) && <div style={{ fontSize: 10.5, color: "rgba(244,237,216,.45)" }}>{[b.project, b.timeframe].filter(Boolean).join(" · ")}</div>}
              {b.description && <div style={{ fontSize: 11.5, color: "rgba(244,237,216,.7)", marginTop: 2, whiteSpace: "pre-wrap" }}>{b.description}</div>}
              {b.achievements && <div style={{ fontSize: 11.5, color: "rgba(126,207,179,.75)", marginTop: 2, whiteSpace: "pre-wrap" }}>{b.achievements}</div>}
            </div>
          ) : null)}
        </div>
      )}
      {!(u.workBlocks || []).length && u.workHistory && <Field label="Work History" value={<span style={{ whiteSpace: "pre-wrap" }}>{u.workHistory}</span>} />}

      {alerts && alerts.length > 0 && (
        <Field label="Job Alerts" value={alerts.map((a, i) => {
          const parts = [asList(a.roles).join(", "), asList(a.seniority).join(", "), asList(a.locations).join(", "), asList(a.companies).join(", ")].filter(Boolean);
          return <div key={i} style={{ fontSize: 11.5 }}>• {parts.join(" / ") || "any"}{a.matchAll ? " (match all)" : ""}</div>;
        })} />
      )}
      {(u.notifyCompanies || []).length > 0 && <Field label={`Followed Studios (${u.notifyCompanies.length})`} value={u.notifyCompanies.join(", ")} />}

      <div style={{ marginTop: 8 }}>
        <div style={{ fontSize: 9.5, color: "rgba(201,168,76,.6)", textTransform: "uppercase", letterSpacing: .7, fontFamily: "'Cinzel',serif", marginBottom: 4 }}>Résumé {u.resumeFileName ? `· ${u.resumeFileName}` : ""}</div>
        {resumeLoading
          ? <div style={{ fontSize: 12, color: "rgba(244,237,216,.4)", fontStyle: "italic" }}>Loading résumé…</div>
          : resumeText
            ? <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: 11.5, color: "rgba(244,237,216,.78)", background: "rgba(10,6,14,.5)", border: "1px solid rgba(201,168,76,.12)", borderRadius: 8, padding: 12, maxHeight: 420, overflow: "auto", fontFamily: "ui-monospace,Menlo,Consolas,monospace", lineHeight: 1.5, margin: 0 }}>{resumeText}</pre>
            : <div style={{ fontSize: 12, color: "rgba(244,237,216,.4)", fontStyle: "italic" }}>No résumé on file.</div>}
      </div>
    </div>
  );
}

function UserDirectory({ data, status, q, setQ, sel, setSel, onChanged }) {
  if (status === "loading" || status === "idle") return <Panel title="Users"><div style={{ color: "rgba(244,237,216,.5)", fontSize: 13 }}>Loading users…</div></Panel>;
  if (status === "error") return <Panel title="Users"><div style={{ color: "#e07060", fontSize: 13 }}>Couldn’t load users.</div></Panel>;
  const all = (data && data.users) || [];
  const selU = sel ? all.find(u => u.id === sel) : null;
  if (selU) return <Panel title="User detail"><UserDetail u={selU} onBack={() => setSel(null)} onChanged={onChanged} /></Panel>;
  const needle = q.trim().toLowerCase();
  const rows = needle
    ? all.filter(u => [u.name, u.email, u.role, u.skills, u.location].some(f => String(f || "").toLowerCase().includes(needle)))
    : all;
  return (
    <Panel title={`All users (${all.length})`}>
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search name, email, role, skills…"
        style={{ width: "100%", boxSizing: "border-box", background: "rgba(201,168,76,.06)", border: "1px solid rgba(201,168,76,.22)", color: "#f4edd8", borderRadius: 9, padding: "9px 12px", fontSize: 12.5, outline: "none", marginBottom: 12 }} />
      {rows.length === 0 ? <div style={{ color: "rgba(244,237,216,.4)", fontSize: 12, fontStyle: "italic" }}>No matches.</div> : (
        <div style={{ display: "flex", flexDirection: "column", gap: 2, maxHeight: 560, overflow: "auto" }}>
          {rows.map(u => (
            <div key={u.id} onClick={() => setSel(u.id)} style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 10px", borderRadius: 8, cursor: "pointer", borderBottom: "1px solid rgba(201,168,76,.06)" }}
              onMouseEnter={e => e.currentTarget.style.background = "rgba(201,168,76,.06)"} onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 12.5, color: "#f4edd8", fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{u.name || "(no name)"} {u.emailVerified ? <span title="Email verified" style={{ color: "#7ecfb3", fontSize: 10 }}>✓</span> : <span title="Email unverified" style={{ color: "#e07060", fontSize: 10 }}>✗</span>}</div>
                <div style={{ fontSize: 11, color: "rgba(244,237,216,.45)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{u.email}{u.role ? ` · ${u.role}` : ""}</div>
              </div>
              <span style={{ fontSize: 10.5, color: "rgba(244,237,216,.4)", whiteSpace: "nowrap" }}>{u.appliedCount > 0 ? `${u.appliedCount} app${u.appliedCount === 1 ? "" : "s"}` : ""}</span>
              {planBadge(u)}
              <span style={{ fontSize: 10.5, color: "rgba(244,237,216,.35)", whiteSpace: "nowrap", minWidth: 62, textAlign: "right" }}>{fmtDate(u.created)}</span>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

function PolicyEmailPanel() {
  const [policy, setPolicy] = useState("both");
  const [version, setVersion] = useState("");
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState("");
  const [result, setResult] = useState(null);
  const [err, setErr] = useState("");

  async function post(payload) {
    const { data } = await supabase.auth.getSession();
    const token = data && data.session && data.session.access_token;
    const r = await fetch("/api/admin/send-policy-update", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || j.detail || `HTTP ${r.status}`);
    return j;
  }
  async function sendTest() {
    setErr(""); setResult(null); setBusy("test");
    try { const j = await post({ policy, version, summary, test: true }); setResult({ test: true, to: j.to }); }
    catch (e) { setErr(String(e.message || e)); }
    finally { setBusy(""); }
  }
  async function sendAll() {
    setErr(""); setResult(null);
    if (!version.trim()) { setErr("Enter an effective date / version first."); return; }
    const label = policy === "terms" ? "Terms of Service" : policy === "privacy" ? "Privacy Policy" : "Terms of Service and Privacy Policy";
    if (!window.confirm(`Email EVERY user about the updated ${label} (effective ${version})?\n\nThis is a one-time legal notice and will send to all accounts that haven't received this version yet.`)) return;
    setBusy("all");
    try { const j = await post({ policy, version, summary }); setResult(j); }
    catch (e) { setErr(String(e.message || e)); }
    finally { setBusy(""); }
  }

  const lbl = { fontSize: 10, color: "rgba(201,168,76,.7)", textTransform: "uppercase", letterSpacing: .7, fontFamily: "'Cinzel',serif", marginBottom: 5, display: "block" };
  const inp = { width: "100%", boxSizing: "border-box", background: "rgba(201,168,76,.06)", border: "1px solid rgba(201,168,76,.22)", color: "#f4edd8", borderRadius: 9, padding: "9px 12px", fontSize: 13, outline: "none", fontFamily: "inherit" };
  const btn = (bg, bd, c) => ({ background: bg, border: `1px solid ${bd}`, color: c, cursor: "pointer", borderRadius: 9, padding: "9px 16px", fontSize: 12, fontWeight: 700, fontFamily: "'Cinzel',serif", letterSpacing: .3, opacity: busy ? .6 : 1 });

  return (
    <Panel title="Policy update email">
      <div style={{ fontSize: 12, color: "rgba(244,237,216,.6)", lineHeight: 1.6, marginBottom: 16 }}>
        Sends a legal notice to <strong style={{ color: "#f0d080" }}>all users</strong> that the Terms and/or Privacy Policy changed. It ignores marketing opt-outs (required notice), and won't double-send: each account only receives a given version once. Update the policy text + its "Last updated" date in <code style={{ color: "#7ecfb3" }}>terms.js</code>/<code style={{ color: "#7ecfb3" }}>privacy.js</code> and deploy <em>first</em>, then send this.
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginBottom: 14 }}>
        <div>
          <label style={lbl}>Which policy changed</label>
          <select value={policy} onChange={e => setPolicy(e.target.value)} style={inp}>
            <option value="both">Terms &amp; Privacy</option>
            <option value="terms">Terms of Service</option>
            <option value="privacy">Privacy Policy</option>
          </select>
        </div>
        <div>
          <label style={lbl}>Effective date / version</label>
          <input value={version} onChange={e => setVersion(e.target.value)} placeholder="e.g. October 2026" style={inp} />
        </div>
      </div>
      <div style={{ marginBottom: 16 }}>
        <label style={lbl}>What changed (optional summary, shown in the email)</label>
        <textarea value={summary} onChange={e => setSummary(e.target.value)} rows={4} placeholder="e.g. Clarified how résumé data is stored and added a section on AI feature usage." style={{ ...inp, resize: "vertical", lineHeight: 1.5 }} />
      </div>

      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <button onClick={sendTest} disabled={!!busy} style={btn("rgba(126,207,179,.1)", "rgba(126,207,179,.35)", "#7ecfb3")}>{busy === "test" ? "Sending…" : "Send test to me"}</button>
        <button onClick={sendAll} disabled={!!busy} style={btn("rgba(232,97,58,.12)", "rgba(232,97,58,.4)", "#e8a070")}>{busy === "all" ? "Sending…" : "Send to all users"}</button>
      </div>

      {err && <div style={{ marginTop: 14, color: "#e07060", fontSize: 12.5 }}>⚠ {err}</div>}
      {result && result.test && <div style={{ marginTop: 14, color: "#7ecfb3", fontSize: 12.5 }}>✓ Test sent to {result.to}. Check your inbox.</div>}
      {result && !result.test && (
        <div style={{ marginTop: 14, color: "#7ecfb3", fontSize: 12.5, lineHeight: 1.7 }}>
          ✓ Done. Sent <strong>{result.sent}</strong> · already had this version: {result.skipped} · no email on file: {result.noEmail}{result.failed ? ` · failed: ${result.failed} (re-run to retry those)` : ""}.
        </div>
      )}
    </Panel>
  );
}

function StudentCodePanel() {
  const [codes, setCodes] = useState(null);
  const [status, setStatus] = useState("idle");
  const [form, setForm] = useState({ code: "", active: true, daysGranted: 30, maxRedemptions: "", expiresAt: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [editingCode, setEditingCode] = useState(null);

  async function load() {
    setStatus("loading");
    try {
      const { data } = await supabase.auth.getSession();
      const token = data && data.session && data.session.access_token;
      const r = await fetch("/api/admin/student-code", { headers: { Authorization: `Bearer ${token}` } });
      const j = await r.json();
      setCodes(j.codes || []);
      setStatus("ready");
    } catch (e) { setStatus("error"); }
  }
  useEffect(() => { load(); }, []);

  async function save() {
    setErr(""); setMsg("");
    if (!form.code.trim()) { setErr("Enter a code."); return; }
    setBusy(true);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data && data.session && data.session.access_token;
      const r = await fetch("/api/admin/student-code", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ code: form.code.trim(), active: form.active, daysGranted: Number(form.daysGranted) || 30, maxRedemptions: form.maxRedemptions === "" ? null : Number(form.maxRedemptions), expiresAt: form.expiresAt || null }),
      });
      const j = await r.json();
      if (!r.ok) { setErr(j.error || "Save failed."); }
      else {
        const original = editingCode;
        const newCode = form.code.trim().toUpperCase();
        if (original && original !== newCode) {
          try { await fetch("/api/admin/student-code?code=" + encodeURIComponent(original), { method: "DELETE", headers: { Authorization: `Bearer ${token}` } }); } catch (e) {}
        }
        setMsg(original ? "Updated." : "Saved."); resetForm(); load();
      }
    } catch (e) { setErr("Save failed."); }
    finally { setBusy(false); }
  }
  function resetForm() { setForm({ code: "", active: true, daysGranted: 30, maxRedemptions: "", expiresAt: "" }); setEditingCode(null); }
  const edit = (c) => { setEditingCode(c.code); setErr(""); setMsg(""); setForm({ code: c.code, active: c.active !== false, daysGranted: c.days_granted || 30, maxRedemptions: c.max_redemptions == null ? "" : c.max_redemptions, expiresAt: c.expires_at ? String(c.expires_at).slice(0, 10) : "" }); if (typeof window !== "undefined") { try { window.scrollTo({ top: 0, behavior: "smooth" }); } catch (e) {} } };
  async function del(c) {
    if (typeof window !== "undefined" && !window.confirm(`Delete code "${c.code}"? This can't be undone.`)) return;
    setErr(""); setMsg("");
    try {
      const { data } = await supabase.auth.getSession();
      const token = data && data.session && data.session.access_token;
      const r = await fetch("/api/admin/student-code?code=" + encodeURIComponent(c.code), { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
      if (!r.ok) { const j = await r.json().catch(() => ({})); setErr(j.error || "Delete failed."); return; }
      if (editingCode === c.code) resetForm();
      setMsg("Deleted."); load();
    } catch (e) { setErr("Delete failed."); }
  }

  const lbl = { fontSize: 10, color: "rgba(201,168,76,.7)", textTransform: "uppercase", letterSpacing: .7, fontFamily: "'Cinzel',serif", marginBottom: 5, display: "block" };
  const inp = { width: "100%", boxSizing: "border-box", background: "rgba(201,168,76,.06)", border: "1px solid rgba(201,168,76,.22)", color: "#f4edd8", borderRadius: 9, padding: "9px 12px", fontSize: 13, outline: "none", fontFamily: "inherit" };

  return (
    <Panel title="Student codes">
      <div style={{ fontSize: 12, color: "rgba(244,237,216,.6)", lineHeight: 1.6, marginBottom: 14 }}>
        Codes students redeem (with a verified school email) for a free Premium trial. Each account and each school email can redeem once.
      </div>

      {status === "ready" && (codes || []).length > 0 && (
        <div style={{ marginBottom: 16, display: "flex", flexDirection: "column", gap: 6 }}>
          {codes.map((c) => (
            <div key={c.code} style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 10px", borderRadius: 8, border: `1px solid ${editingCode === c.code ? "rgba(201,168,76,.45)" : "rgba(201,168,76,.12)"}`, background: editingCode === c.code ? "rgba(201,168,76,.08)" : "transparent" }}>
              <span style={{ fontFamily: "'Cinzel',serif", fontWeight: 700, color: "#f0d080", fontSize: 13 }}>{c.code}</span>
              <span style={{ fontSize: 10.5, color: c.active !== false ? "#7ecfb3" : "rgba(244,237,216,.4)", border: `1px solid ${c.active !== false ? "rgba(126,207,179,.4)" : "rgba(244,237,216,.18)"}`, borderRadius: 20, padding: "1px 8px", fontWeight: 700 }}>{c.active !== false ? "Active" : "Off"}</span>
              <span style={{ flex: 1 }} />
              <span style={{ fontSize: 11, color: "rgba(244,237,216,.5)" }}>{c.days_granted || 30}d · {c.redeemed_count || 0} redeemed{c.max_redemptions != null ? ` / ${c.max_redemptions}` : ""}</span>
              <button onClick={() => edit(c)} title="Edit this code" style={{ background: "rgba(201,168,76,.1)", border: "1px solid rgba(201,168,76,.3)", color: "#f0d080", cursor: "pointer", borderRadius: 7, padding: "4px 11px", fontSize: 11, fontWeight: 700, fontFamily: "'Cinzel',serif", flexShrink: 0 }}>Edit</button>
              <button onClick={() => del(c)} title="Delete this code" style={{ background: "rgba(224,112,96,.1)", border: "1px solid rgba(224,112,96,.35)", color: "#e07060", cursor: "pointer", borderRadius: 7, width: 28, height: 28, fontSize: 14, fontWeight: 700, lineHeight: 1, flexShrink: 0 }}>✕</button>
            </div>
          ))}
        </div>
      )}
      {status === "loading" && <div style={{ color: "rgba(244,237,216,.5)", fontSize: 12, marginBottom: 14 }}>Loading…</div>}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 12 }}>
        <div style={{ gridColumn: "1 / -1" }}><label style={lbl}>Code</label><input style={{ ...inp, textTransform: "uppercase" }} value={form.code} onChange={e => setForm(f => ({ ...f, code: e.target.value.toUpperCase() }))} placeholder="BREAKINGIN" /></div>
        <div><label style={lbl}>Days granted</label><input style={inp} type="number" value={form.daysGranted} onChange={e => setForm(f => ({ ...f, daysGranted: e.target.value }))} /></div>
        <div><label style={lbl}>Max redemptions (blank = ∞)</label><input style={inp} type="number" value={form.maxRedemptions} onChange={e => setForm(f => ({ ...f, maxRedemptions: e.target.value }))} placeholder="∞" /></div>
        <div><label style={lbl}>Expires (blank = never)</label><input style={inp} type="date" value={form.expiresAt} onChange={e => setForm(f => ({ ...f, expiresAt: e.target.value }))} /></div>
        <div><label style={lbl}>Status</label>
          <button onClick={() => setForm(f => ({ ...f, active: !f.active }))} style={{ ...inp, cursor: "pointer", textAlign: "left", color: form.active ? "#7ecfb3" : "rgba(244,237,216,.5)" }}>{form.active ? "● Active" : "○ Off"}</button>
        </div>
      </div>
      {err && <div style={{ color: "#e07060", fontSize: 12.5, marginBottom: 8 }}>⚠ {err}</div>}
      {msg && <div style={{ color: "#7ecfb3", fontSize: 12.5, marginBottom: 8 }}>✓ {msg}</div>}
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <button onClick={save} disabled={busy} style={{ background: "rgba(201,168,76,.12)", border: "1px solid rgba(201,168,76,.3)", color: "#f0d080", cursor: "pointer", borderRadius: 9, padding: "9px 16px", fontSize: 12, fontWeight: 700, fontFamily: "'Cinzel',serif", letterSpacing: .3, opacity: busy ? .6 : 1 }}>{busy ? "Saving…" : editingCode ? "Update code" : "Save code"}</button>
        {editingCode && <button onClick={resetForm} disabled={busy} style={{ background: "transparent", border: "1px solid rgba(244,237,216,.2)", color: "rgba(244,237,216,.6)", cursor: "pointer", borderRadius: 9, padding: "9px 16px", fontSize: 12, fontWeight: 700, fontFamily: "'Cinzel',serif", letterSpacing: .3 }}>Cancel</button>}
        {editingCode && <span style={{ fontSize: 11, color: "rgba(244,237,216,.45)" }}>Editing <strong style={{ color: "#f0d080" }}>{editingCode}</strong> — changing the Code field renames it.</span>}
      </div>
    </Panel>
  );
}