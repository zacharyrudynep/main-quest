// lib/AtsVerify.js — the ATS slug checker, shared by /admin/verify and the Company Editor.
//
// You give a slug (or paste a careers-page URL) and, optionally, the platform you think
// the studio uses. Your guess is checked first and shown right away; then every other
// platform that accepts that slug format is checked in the background, so you also see
// when the same studio has a board somewhere else (or your guess was wrong).
import { useEffect, useRef, useState } from "react";
import { detectInHtml } from "./atsDetect";

// Plain-slug platforms (a single word like "rockstargames").
export const PLAIN_PLATFORMS = ["greenhouse", "lever", "ashby", "workable", "smartrecruiters", "recruitee", "applytojob", "bamboohr", "jobvite", "personio", "rippling", "breezy", "teamtailor", "hrmos", "pinpoint", "paylocity", "humi", "leapsome", "hibob", "gusto", "manatal", "dover", "herp", "homerun", "talentlyft", "zohorecruit", "eightfold", "jobylon", "skillshot"];
// Everything the proxy can read, for the "I think it's…" picker.
export const ALL_PLATFORMS = [...PLAIN_PLATFORMS, "workday", "dayforce", "avature", "phenom", "oraclecloud", "successfactors", "erecruiter"].sort();

// Which platforms a slug's *shape* fits. Format slugs only make sense on one platform.
export function platformsForSlug(s) {
  s = String(s || "").split("#")[0];
  if (/oraclecloud\.com|\.fa\.[a-z0-9-]+(\/|$)/i.test(s)) return ["oraclecloud"];
  if (/^\d+$/.test(s)) return ["jobylon", "skillshot"];
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return ["dover"];
  if (/^[a-z0-9-]+\/[A-Za-z0-9_-]+$/.test(s)) return ["zohorecruit"];
  if (/^[^:\s]+:wd\d+:[^:\s]+$/i.test(s)) return ["workday"];
  if (/^[^:\s]+:[^:\s]+$/.test(s)) return ["dayforce"];
  if (/^[a-z0-9.-]+\.[a-z]{2,}\/\S+$/i.test(s)) return ["avature", "phenom", "successfactors"];
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(s)) return ["teamtailor", "recruitee", "talentlyft", "homerun", "successfactors", "eightfold"]; // a careers domain (custom-domain boards)
  return PLAIN_PLATFORMS;
}

// A careers-page URL → { platform, slug } when we recognise it.
export function parseCareersUrl(text) {
  const t = String(text || "").trim();
  if (!/^https?:\/\/|\.(com|io|co|hr|net|de)\//i.test(t)) return null;
  try {
    const hit = (detectInHtml(t) || []).find((h) => h.supported !== false && h.slug && h.slug !== "?");
    return hit ? { platform: hit.platform, slug: hit.slug } : null;
  } catch (e) { return null; }
}

// Public board link for a hit, so you can eyeball it.
export function boardUrl(platform, slug) {
  slug = String(slug || "").split("#")[0];
  const s = encodeURIComponent(slug);
  switch (platform) {
    case "greenhouse": return `https://job-boards.greenhouse.io/${s}`;
    case "lever": return `https://jobs.lever.co/${s}`;
    case "ashby": return `https://jobs.ashbyhq.com/${s}`;
    case "workable": return `https://apply.workable.com/${s}`;
    case "smartrecruiters": return `https://careers.smartrecruiters.com/${s}`;
    case "recruitee": return slug.includes(".") ? `https://${slug}` : `https://${s}.recruitee.com`;
    case "applytojob": return `https://${s}.applytojob.com`;
    case "bamboohr": return `https://${s}.bamboohr.com/careers`;
    case "jobvite": return `https://jobs.jobvite.com/${s}`;
    case "personio": return `https://${s}.jobs.personio.de`;
    case "rippling": return `https://ats.rippling.com/${s}`;
    case "breezy": return `https://${s}.breezy.hr`;
    case "teamtailor": return slug.includes(".") ? `https://${slug}/jobs` : `https://${s}.teamtailor.com`;
    case "hrmos": return `https://hrmos.co/pages/${s}`;
    case "pinpoint": return `https://${s}.pinpointhq.com`;
    case "humi": return `https://${s}.applytojobs.ca`;
    case "leapsome": return `https://jobs.leapsome.com/${s}`;
    case "hibob": return `https://${s}.careers.hibob.com`;
    case "gusto": return `https://jobs.gusto.com/boards/${s}`;
    case "workday": { const [t, wd, site] = slug.split(":"); return `https://${t}.${wd}.myworkdayjobs.com/${site}`; }
    case "dayforce": { const [ns, code] = slug.split(":"); return `https://jobs.dayforcehcm.com/en-US/${ns}/${code}`; }
    case "manatal": return `https://www.careers-page.com/${s}`;
    case "dover": return `https://app.dover.com/jobs/${s}`;
    case "herp": return `https://herp.careers/v1/${s}`;
    case "homerun": return slug.includes(".") ? `https://${slug}` : `https://${s}.homerun.co`;
    case "talentlyft": return slug.includes(".") ? `https://${slug}` : `https://${s}.talentlyft.com`;
    case "zohorecruit": { const [sub, page] = slug.split("/"); return `https://${sub.includes(".") ? sub : sub + ".zohorecruit.com"}/jobs/${page || "Careers"}`; }
    case "jobylon": return /^group:/i.test(slug) ? null : `https://emp.jobylon.com/companies/${s}/`;
    case "eightfold": { const h = slug.split("|")[0]; return `https://${h.includes(".") ? h : h + ".eightfold.ai"}/careers`; }
    case "oraclecloud": { const t = slug.replace(/^https?:\/\//, "").split("?")[0]; const [host, site] = t.split("/"); return /sites\//.test(t) ? `https://${t}` : `https://${host}/hcmUI/CandidateExperience/en/sites/${site || "CX_1"}/jobs`; }
    case "successfactors": return `https://${slug.replace(/^https?:\/\//, "")}/search/`;
    case "skillshot": return `https://www.skillshot.pl/users/${s}`;
    case "erecruiter": return `https://skk.erecruiter.pl/Offers.aspx?cfg=${s}`;
    case "avature": case "phenom": return `https://${slug}`;
    default: return null;
  }
}

export async function checkOne(platform, slug) {
  try {
    const r = await fetch(`/api/jobs/ats?platform=${platform}&slug=${encodeURIComponent(slug)}&debug=1`);
    const d = await r.json();
    const count = d.count || 0;
    const via = ((d.attempts || []).find((a) => a.via) || {}).via || "";
    const state = count > 0 ? "found" : d.slugValid ? "empty" : d.upstreamUnavailable ? "blocked" : "none";
    return { platform, count, state, via };
  } catch (e) { return { platform, count: 0, state: "blocked" }; }
}

// Runs the check: guess first, then the rest 4 at a time. Results stream in.
export function useAtsCheck() {
  const [run, setRun] = useState(null); // { slug, guess, results:{}, order:[], done, guessDone }
  const token = useRef(0);
  const start = async (slugIn, guess) => {
    const slug = String(slugIn || "").trim();
    if (!slug) return;
    const id = ++token.current;
    const fits = platformsForSlug(slug);
    const rest = fits.filter((p) => p !== guess);
    const order = guess ? [guess, ...rest] : rest;
    setRun({ slug, guess: guess || "", results: {}, order, done: false, guessDone: !guess });
    const put = (res) => { if (token.current === id) setRun((r) => r && ({ ...r, results: { ...r.results, [res.platform]: res } })); };
    if (guess) { put(await checkOne(guess, slug)); if (token.current === id) setRun((r) => r && ({ ...r, guessDone: true })); }
    let i = 0;
    const worker = async () => { while (i < rest.length && token.current === id) { const p = rest[i++]; put(await checkOne(p, slug)); } };
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (token.current === id) setRun((r) => r && ({ ...r, done: true }));
  };
  const cancel = () => { token.current++; setRun(null); };
  return { run, start, cancel };
}

const GOLD = "#c9a84c", G = "linear-gradient(135deg,#c9a84c,#e8613a)";
const ST = {
  found: ["#7ecfb3", "✓", (r) => `${r.count.toLocaleString()} live job${r.count === 1 ? "" : "s"}`],
  empty: ["#f0d080", "◐", () => "board exists · 0 jobs right now"],
  blocked: ["#e8a070", "!", (r) => `refused / rate-limited${r.via ? ` · via ${r.via}` : ""} — try again later`],
  none: ["rgba(244,237,216,.4)", "✗", () => "no board"],
};
const inp = { width: "100%", padding: "11px 13px", background: "rgba(201,168,76,.06)", border: "1px solid rgba(201,168,76,.24)", borderRadius: 10, color: "#f4edd8", fontSize: 14, boxSizing: "border-box", outline: "none", colorScheme: "dark", fontFamily: "inherit" };

// The whole tool. onUse(platform, slug) shows a "Use this" button on hits (Company Editor).
export function AtsVerifier({ initialSlug = "", initialPlatform = "", studioName: nameIn = "", onUse, compact }) {
  const [slug, setSlug] = useState(initialSlug);
  const [guess, setGuess] = useState(initialPlatform);
  const [name, setName] = useState(nameIn);
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState("");
  const { run, start } = useAtsCheck();
  useEffect(() => { setSlug(initialSlug); }, [initialSlug]);
  useEffect(() => { setGuess(initialPlatform); }, [initialPlatform]);

  const onSlug = (v) => {
    const hit = parseCareersUrl(v);
    if (hit) { setSlug(hit.slug); setGuess(hit.platform); setNote(`Read from the URL: ${hit.platform} · ${hit.slug}`); return; }
    // A careers site on the studio's own domain (e.g. a TeamTailor site at jobs.studio.com):
    // the domain itself is the slug.
    const m = String(v).trim().match(/^https?:\/\/([a-z0-9.-]+\.[a-z]{2,})(?:[/?#]|$)/i);
    if (m) { setSlug(m[1].toLowerCase()); setNote(`Using the domain ${m[1].toLowerCase()} — that's the slug for a TeamTailor (or Recruitee) site on its own domain.`); return; }
    setSlug(v); setNote("");
  };
  const go = () => start(slug, guess);
  const fits = platformsForSlug(slug.trim());
  const mismatch = guess && slug.trim() && !fits.includes(guess);

  const res = run ? run.order.map((p) => run.results[p]).filter(Boolean) : [];
  const checked = res.length, total = run ? run.order.length : 0;
  const g = run && run.guess ? run.results[run.guess] : null;
  const others = res.filter((r) => r.platform !== (run && run.guess));
  const otherHits = others.filter((r) => r.state === "found" || r.state === "empty").sort((a, b) => b.count - a.count);
  const line = (p) => `  "${name || "Studio Name"}": { platform:"${p}", slug:"${run.slug}" },`;
  const copy = async (p) => { try { await navigator.clipboard.writeText(line(p)); setCopied(p); setTimeout(() => setCopied(""), 1500); } catch (e) {} };

  const HitCard = ({ r, label }) => {
    const [c, icon, txt] = ST[r.state];
    const url = boardUrl(r.platform, run.slug);
    return <div style={{ border: `1px solid ${c}55`, background: `${r.state === "none" ? "rgba(244,237,216,.03)" : c + "12"}`, borderRadius: 12, padding: "12px 14px" }}>
      {label && <div style={{ fontSize: 10, letterSpacing: .8, textTransform: "uppercase", color: "rgba(244,237,216,.45)", fontFamily: "'Cinzel',serif", marginBottom: 6 }}>{label}</div>}
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span style={{ color: c, fontWeight: 800, fontSize: 16 }}>{icon}</span>
        <b style={{ fontSize: 15, color: "#f4edd8" }}>{r.platform}</b>
        <span style={{ fontSize: 12.5, color: c }}>{txt(r)}</span>
        <span style={{ flex: 1 }} />
        {url && (r.state === "found" || r.state === "empty") && <a href={url} target="_blank" rel="noreferrer" style={{ fontSize: 11.5, color: GOLD, textDecoration: "none" }}>Open board ↗</a>}
        {(r.state === "found" || r.state === "empty") && (onUse
          ? <button onClick={() => onUse(r.platform, run.slug)} style={btn(true)}>Use this</button>
          : <>
              {name && <a href={`/admin/companies?q=${encodeURIComponent(name)}`} style={{ ...btn(true), textDecoration: "none" }}>Open {name} in Company Editor</a>}
              <button onClick={() => copy(r.platform)} style={btn(false)}>{copied === r.platform ? "Copied ✓" : "Copy studios.js line"}</button>
            </>)}
      </div>
    </div>;
  };

  return (
    <div>
      <div style={{ display: "grid", gridTemplateColumns: compact ? "1fr" : "minmax(0,1.3fr) minmax(0,1fr)", gap: 10, marginBottom: 10 }}>
        <div>
          <Lbl>Slug or careers-page URL</Lbl>
          <input value={slug} onChange={(e) => onSlug(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} placeholder="e.g. rockstargames — or paste https://job-boards.greenhouse.io/…" style={inp} />
        </div>
        <div>
          <Lbl>I think it's on…</Lbl>
          <select value={guess} onChange={(e) => setGuess(e.target.value)} style={{ ...inp, cursor: "pointer" }}>
            <option value="" style={{ background: "#140d14" }}>Not sure — check everything</option>
            {ALL_PLATFORMS.map((p) => <option key={p} value={p} style={{ background: "#140d14" }}>{p}</option>)}
          </select>
        </div>
        {!compact && <div style={{ gridColumn: "1 / -1" }}>
          <Lbl>Studio name (for the copy-ready line)</Lbl>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Rockstar Games" style={inp} />
        </div>}
      </div>
      {note && <div style={{ fontSize: 12, color: "#7ecfb3", marginBottom: 8 }}>{note}</div>}
      {mismatch && <div style={{ fontSize: 12, color: "#e8a070", marginBottom: 8 }}>Heads-up: {guess} slugs don't usually look like this{guess === "workday" ? " (Workday needs tenant:wd5:Site)" : guess === "dayforce" ? " (Dayforce needs namespace:BOARDCODE)" : ""}. It'll still be checked first.</div>}
      <button onClick={go} disabled={!slug.trim() || (run && !run.done)} style={{ width: "100%", background: G, border: "none", color: "#0a0608", padding: "12px", borderRadius: 10, fontSize: 14, fontWeight: 800, fontFamily: "'Cinzel',serif", cursor: "pointer", opacity: !slug.trim() || (run && !run.done) ? .6 : 1 }}>
        {run && !run.done ? `Checking… ${checked}/${total}` : guess ? `Check ${guess} first, then everything else` : "Check every platform"}
      </button>

      {run && (
        <div style={{ marginTop: 16, display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ height: 4, borderRadius: 3, background: "rgba(244,237,216,.07)", overflow: "hidden" }}>
            <div style={{ height: "100%", width: `${total ? (checked / total) * 100 : 0}%`, background: G, transition: "width .25s" }} />
          </div>
          {run.guess && (g ? <HitCard r={g} label="Your guess" /> : <div style={{ fontSize: 13, color: "rgba(244,237,216,.55)" }}>Checking {run.guess}…</div>)}
          {run.guessDone && (
            <>
              <div style={{ fontSize: 10, letterSpacing: .8, textTransform: "uppercase", color: "rgba(244,237,216,.45)", fontFamily: "'Cinzel',serif", marginTop: 4 }}>
                {run.guess ? "Also on" : "Found on"} {!run.done && <span style={{ textTransform: "none", letterSpacing: 0 }}>— still checking {total - checked} more…</span>}
              </div>
              {otherHits.map((r) => <HitCard key={r.platform} r={r} />)}
              {run.done && otherHits.length === 0 && <div style={{ fontSize: 12.5, color: "rgba(244,237,216,.5)" }}>{run.guess ? `No other platform has a board for "${run.slug}".` : `No platform has a board for "${run.slug}". Check the careers page URL, or they may use an ATS we don't support yet.`}</div>}
              {run.done && (() => { const bl = others.filter((r) => r.state === "blocked"); return bl.length ? <div style={{ fontSize: 12, color: "#e8a070" }}>{bl.map((r) => r.platform).join(", ")} refused the request — that's rate-limiting, not a wrong slug. Re-check in a few minutes.</div> : null; })()}
              <details style={{ marginTop: 2 }}>
                <summary style={{ fontSize: 11.5, color: "rgba(244,237,216,.5)", cursor: "pointer" }}>All {total} platforms</summary>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(210px,1fr))", gap: 6, marginTop: 8 }}>
                  {run.order.map((p) => { const r = run.results[p]; const [c, icon, txt] = r ? ST[r.state] : ["rgba(244,237,216,.3)", "…", () => "checking"]; return <div key={p} title={r ? txt(r) : ""} style={{ fontSize: 12, padding: "5px 9px", borderRadius: 8, background: "rgba(244,237,216,.03)", color: c, display: "flex", gap: 7 }}><span>{icon}</span><span style={{ color: "rgba(244,237,216,.8)" }}>{p}</span><span style={{ marginLeft: "auto" }}>{r && r.state === "found" ? r.count : ""}</span></div>; })}
                </div>
              </details>
            </>
          )}
        </div>
      )}
    </div>
  );
}
const btn = (primary) => ({ background: primary ? G : "rgba(201,168,76,.1)", border: primary ? "none" : "1px solid rgba(201,168,76,.35)", color: primary ? "#0a0608" : "#f0d080", borderRadius: 8, padding: "6px 12px", fontSize: 11.5, fontWeight: 800, fontFamily: "'Cinzel',serif", cursor: "pointer" });
function Lbl({ children }) { return <div style={{ fontSize: 10.5, color: "rgba(201,168,76,.75)", textTransform: "uppercase", letterSpacing: .6, fontFamily: "'Cinzel',serif", marginBottom: 5 }}>{children}</div>; }