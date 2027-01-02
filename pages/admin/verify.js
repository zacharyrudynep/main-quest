// pages/admin/verify.js — check which job platform (ATS) a studio's slug lives on.
// Pick the platform you think it is: that one is checked first, then every other
// platform is checked too, so you see if the studio also has (or really has) a board elsewhere.
import Head from "next/head";
import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import AdminNav from "../../lib/AdminNav";
import { AtsVerifier } from "../../lib/AtsVerify";

const GOLD = "#c9a84c";

export default function VerifyPage() {
  const [auth, setAuth] = useState("checking");
  const [init, setInit] = useState({ slug: "", platform: "", name: "" });
  useEffect(() => {
    try { const p = new URLSearchParams(window.location.search); setInit({ slug: p.get("slug") || "", platform: p.get("platform") || "", name: p.get("name") || "" }); } catch (e) {}
    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const userId = data && data.session && data.session.user && data.session.user.id;
        if (!userId) { setAuth("denied"); return; }
        const r = await fetch(`/api/stripe/status?userId=${encodeURIComponent(userId)}`);
        const d = await r.json().catch(() => ({}));
        setAuth(d && d.isAdmin ? "ok" : "denied");
      } catch { setAuth("denied"); }
    })();
  }, []);
  const card = { background: "linear-gradient(180deg, rgba(24,15,30,.62), rgba(12,8,16,.55))", border: "1px solid rgba(201,168,76,.16)", borderRadius: 16, padding: "18px 20px" };
  return (
    <>
      <Head><title>Main Quest — Verify a slug</title><meta name="robots" content="noindex" /></Head>
      <div style={{ minHeight: "100vh", overflowX: "hidden", background: "radial-gradient(1100px 620px at 50% -12%, rgba(139,32,32,.14), transparent), #080608", color: "#f4edd8", fontFamily: "system-ui,-apple-system,Segoe UI,Roboto,sans-serif", padding: "22px 18px 60px" }}>
        <div style={{ maxWidth: 1140, margin: "0 auto" }}>
          <AdminNav page="/admin/verify" />
          {auth === "checking" && <div style={card}>Checking access…</div>}
          {auth === "denied" && <div style={card}>This tool is for the owner only. <a href="/admin" style={{ color: GOLD }}>Sign in on the admin page</a> first.</div>}
          {auth === "ok" && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(320px,1fr))", gap: 16, alignItems: "start" }}>
              <div style={{ ...card, gridColumn: "span 2", minWidth: 0 }} className="mq-vmain">
                <style>{`@media (max-width:760px){.mq-vmain{grid-column:auto !important}}`}</style>
                <div style={{ fontFamily: "'Cinzel',serif", fontSize: 18, fontWeight: 800, color: "#f0d080", marginBottom: 4 }}>Verify a slug</div>
                <div style={{ fontSize: 12.5, color: "rgba(244,237,216,.55)", marginBottom: 16, lineHeight: 1.6 }}>Pick the platform you think the studio uses — it's checked first — then every other platform is checked too. You can also paste the careers-page URL and the platform and slug are filled in for you.</div>
                <AtsVerifier initialSlug={init.slug} initialPlatform={init.platform} studioName={init.name} />
              </div>
              <div style={{ ...card, fontSize: 12.5, lineHeight: 1.7, color: "rgba(244,237,216,.62)" }}>
                <div style={{ fontFamily: "'Cinzel',serif", fontWeight: 800, color: "#f0d080", marginBottom: 8 }}>Where the slug is</div>
                {[["greenhouse", "job-boards.greenhouse.io/SLUG"], ["lever", "jobs.lever.co/SLUG"], ["ashby", "jobs.ashbyhq.com/SLUG"], ["workable", "apply.workable.com/SLUG"], ["smartrecruiters", "careers.smartrecruiters.com/SLUG"], ["recruitee", "SLUG.recruitee.com"], ["breezy", "SLUG.breezy.hr"], ["manatal", "careers-page.com/SLUG"], ["herp", "herp.careers/v1/SLUG"], ["homerun", "SLUG.homerun.co"], ["talentlyft", "SLUG.talentlyft.com"], ["rippling", "ats.rippling.com/SLUG"], ["teamtailor", "SLUG.teamtailor.com"], ["pinpoint", "SLUG.pinpointhq.com"], ["hrmos", "hrmos.co/pages/SLUG"], ["personio", "SLUG.jobs.personio.de (or .com)"], ["humi", "SLUG.applytojobs.ca"], ["leapsome", "jobs.leapsome.com/SLUG"], ["hibob", "SLUG.careers.hibob.com"], ["gusto", "jobs.gusto.com/boards/SLUG"]].sort((a, b) => a[0].localeCompare(b[0])).map(([p, u]) => <div key={p} style={{ display: "flex", gap: 8 }}><span style={{ minWidth: 112, color: "rgba(244,237,216,.8)" }}>{p}</span><code style={{ fontSize: 11.5, color: GOLD }}>{u}</code></div>)}
                <div style={{ marginTop: 10, paddingTop: 10, borderTop: "1px solid rgba(201,168,76,.12)" }}>
                  <b style={{ color: "#f0d080" }}>Workday</b>: <code style={{ color: GOLD }}>TENANT.wd5.myworkdayjobs.com/SITE</code> → enter <code style={{ color: GOLD }}>tenant:wd5:SITE</code><br />
                  <b style={{ color: "#f0d080" }}>Dayforce</b>: <code style={{ color: GOLD }}>jobs.dayforcehcm.com/en-US/NS/CODE</code> → <code style={{ color: GOLD }}>ns:CODE</code><br />
                  <b style={{ color: "#f0d080" }}>Avature / Phenom</b>: the careers host + path, e.g. <code style={{ color: GOLD }}>jobs.ea.com/en_US/careers/Home</code><br />
                  <b style={{ color: "#f0d080" }}>Oracle Cloud</b>: <code style={{ color: GOLD }}>HOST.fa.ocs.oraclecloud.com/SITE</code> (paste the whole CandidateExperience link — a <code style={{ color: GOLD }}>?locationId=</code> in it is kept)<br />
                  <b style={{ color: "#f0d080" }}>SuccessFactors</b>: the careers host, plus any path before <code style={{ color: GOLD }}>/search</code>, e.g. <code style={{ color: GOLD }}>corporate.gameforge.com</code><br />
                  <b style={{ color: "#f0d080" }}>Zoho Recruit</b>: <code style={{ color: GOLD }}>SUB.zohorecruit.com/jobs/PAGE</code> → <code style={{ color: GOLD }}>sub/PAGE</code> · <b style={{ color: "#f0d080" }}>Jobylon</b>: the company number (<code style={{ color: GOLD }}>emp.jobylon.com/companies/1909</code> → <code style={{ color: GOLD }}>1909</code>)<br />
                  <b style={{ color: "#f0d080" }}>Dover</b>: the id or name after <code style={{ color: GOLD }}>app.dover.com/jobs/</code> · <b style={{ color: "#f0d080" }}>Eightfold</b>: the careers host, e.g. <code style={{ color: GOLD }}>explore.jobs.netflix.net</code> · <b style={{ color: "#f0d080" }}>Skillshot</b>: the number in <code style={{ color: GOLD }}>skillshot.pl/users/10232</code><br />
                  <b style={{ color: "#f0d080" }}>Shared boards</b>: add <code style={{ color: GOLD }}>#word</code> to keep only jobs that mention it (e.g. <code style={{ color: GOLD }}>…#games</code>, <code style={{ color: GOLD }}>…#dublin|ireland</code>; <code style={{ color: GOLD }}>#!word</code> excludes)
                </div>
                <div style={{ marginTop: 6 }}><b style={{ color: "#f0d080" }}>TeamTailor on its own domain</b>: enter the domain as the slug, e.g. <code style={{ color: GOLD }}>jobs.arrowheadgamestudios.com</code></div>
                <div style={{ marginTop: 10 }}>Easier: just paste the whole careers URL into the slug box.</div>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}