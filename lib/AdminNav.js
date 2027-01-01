// Shared header + navigation for every admin page (/admin and its tool pages),
// so the dashboard and the Company Editor / ATS Detector / Feed Health pages read as one place.
// On /admin, sections switch in place (onSelect). Elsewhere they link to /admin?tab=….
//
// Layout: one row, fixed to the top (with a spacer, so it works whatever the page wrapper does).
//   Desktop — title · dashboard tabs · "More ▾" (tool pages) · ← Board
//   Mobile  — title · current page · ☰ menu (everything, grouped)
// Also renders the back-to-top button (same as the job board) on every admin page.
import { useEffect, useRef, useState } from "react";

export const ADMIN_SECTIONS = [
  { id: "overview", label: "Overview" },
  { id: "audience", label: "Audience" },
  { id: "jobs", label: "Jobs" },
  { id: "revenue", label: "Revenue" },
  { id: "directory", label: "Directory" },
  { id: "tools", label: "Tools" },
];
const TOOL_PAGES = [
  { href: "/admin/wrapped", label: "Year in Review", icon: "✦" },
  { href: "/admin/companies", label: "Company Editor", icon: "✎" },
  { href: "/admin/feed-health", label: "Feed Health", icon: "♥" },
  { href: "/admin/verify", label: "Verify Slug", icon: "✓" },
  { href: "/admin/ats-detect", label: "ATS Detector", icon: "⌕" },
];
const G = "linear-gradient(135deg,#c9a84c,#e8613a)";
const CSS = `
.mqan{position:fixed;top:0;left:0;right:0;z-index:60;padding:12px 18px;background:rgba(8,6,8,.82);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);border-bottom:1px solid rgba(201,168,76,.14)}
.mqan-row{display:flex;align-items:center;gap:14px;max-width:1140px;margin:0 auto;min-width:0}
.mqan-title{text-decoration:none;font-family:'Cinzel Decorative',serif;font-size:19px;font-weight:700;background:${G};-webkit-background-clip:text;-webkit-text-fill-color:transparent;white-space:nowrap;flex-shrink:0}
.mqan-tabs{display:flex;align-items:center;gap:2px;padding:4px;background:rgba(16,10,22,.6);border:1px solid rgba(201,168,76,.16);border-radius:12px;min-width:0}
.mqan-tab{position:relative;background:transparent;border:none;color:rgba(244,237,216,.62);cursor:pointer;border-radius:9px;font-size:12px;padding:7px 11px;font-family:'Cinzel',serif;font-weight:700;letter-spacing:.3px;text-decoration:none;white-space:nowrap;display:inline-flex;align-items:center;gap:6px}
.mqan-tab:hover{color:#f4edd8;background:rgba(201,168,76,.07)}
.mqan-tab.on{color:#f0d080;background:linear-gradient(135deg,rgba(201,168,76,.24),rgba(232,97,58,.14));box-shadow:inset 0 0 0 1px rgba(201,168,76,.45)}
.mqan-sep{width:1px;height:20px;background:rgba(201,168,76,.2);margin:0 4px;flex-shrink:0}
.mqan-back{margin-left:auto;text-decoration:none;color:rgba(244,237,216,.55);font-size:12px;font-family:'Cinzel',serif;white-space:nowrap;flex-shrink:0}
.mqan-back:hover{color:#f0d080}
.mqan-drop{position:absolute;top:calc(100% + 8px);right:0;min-width:230px;background:rgba(18,11,24,.98);border:1px solid rgba(201,168,76,.28);border-radius:14px;padding:6px;box-shadow:0 18px 50px rgba(0,0,0,.55);z-index:70}
.mqan-item{display:flex;align-items:center;gap:10px;width:100%;text-align:left;background:none;border:none;border-radius:9px;padding:10px 12px;color:rgba(244,237,216,.8);font-size:13px;font-family:'Cinzel',serif;font-weight:700;text-decoration:none;cursor:pointer;box-sizing:border-box}
.mqan-item:hover{background:rgba(201,168,76,.08);color:#f4edd8}
.mqan-item.on{color:#f0d080;background:rgba(201,168,76,.12)}
.mqan-ico{width:18px;text-align:center;color:#c9a84c;flex-shrink:0}
.mqan-grp{font-size:10px;letter-spacing:2px;text-transform:uppercase;color:rgba(201,168,76,.7);padding:10px 12px 4px;font-family:'Cinzel',serif}
.mqan-burger{margin-left:auto;display:none;align-items:center;justify-content:center;width:42px;height:42px;border-radius:12px;background:rgba(201,168,76,.08);border:1px solid rgba(201,168,76,.3);cursor:pointer;flex-shrink:0}
.mqan-cur{display:none;font-family:'Cinzel',serif;font-size:12px;font-weight:700;color:#f0d080;background:rgba(201,168,76,.1);border:1px solid rgba(201,168,76,.28);border-radius:8px;padding:5px 9px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.mqan-mob{display:none}
@media(max-width:1060px){
  .mqan-tabs,.mqan-back,.mqan-desk{display:none !important}
  .mqan-burger{display:inline-flex}
  .mqan-cur{display:inline-block}
  .mqan-title{font-size:17px}
  .mqan-mob{display:block;max-width:1140px;margin:10px auto 0;background:rgba(18,11,24,.98);border:1px solid rgba(201,168,76,.28);border-radius:14px;padding:6px;box-shadow:0 18px 50px rgba(0,0,0,.55);max-height:calc(100vh - 90px);overflow-y:auto}
}
@media(max-width:380px){.mqan-title{font-size:15px}}
.mqan-top{position:fixed;bottom:24px;right:24px;z-index:200;width:46px;height:46px;border-radius:50%;background:rgba(201,168,76,.5);border:1px solid rgba(201,168,76,.6);cursor:pointer;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 16px rgba(0,0,0,.4);backdrop-filter:blur(4px);animation:mqanIn .2s ease}
.mqan-top:hover{background:rgba(201,168,76,.7)}
@keyframes mqanIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
`;

export default function AdminNav({ current, onSelect, page }) {
  const [more, setMore] = useState(false);   // desktop "More" dropdown
  const [menu, setMenu] = useState(false);   // mobile ☰ menu
  const [showTop, setShowTop] = useState(false);
  const moreRef = useRef(null), barRef = useRef(null), rowRef = useRef(null);
  const [barH, setBarH] = useState(66);

  useEffect(() => {
    const onScroll = () => setShowTop(window.scrollY > window.innerHeight * 0.6);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  // Spacer follows the bar's real height (title wrapping, font load, window resize).
  useEffect(() => {
    const el = rowRef.current; if (!el) return;
    const upd = () => setBarH(Math.ceil(el.getBoundingClientRect().height) + 25);
    upd();
    let ro = null;
    try { ro = new ResizeObserver(upd); ro.observe(el); } catch (e) { window.addEventListener("resize", upd); }
    return () => { if (ro) ro.disconnect(); else window.removeEventListener("resize", upd); };
  }, []);
  useEffect(() => {
    if (!more && !menu) return;
    const close = (e) => {
      if (more && moreRef.current && !moreRef.current.contains(e.target)) setMore(false);
      if (menu && barRef.current && !barRef.current.contains(e.target)) setMenu(false);
    };
    const key = (e) => { if (e.key === "Escape") { setMore(false); setMenu(false); } };
    document.addEventListener("mousedown", close); document.addEventListener("touchstart", close, { passive: true });
    window.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("touchstart", close); window.removeEventListener("keydown", key); };
  }, [more, menu]);

  const toolOn = TOOL_PAGES.find((t) => t.href === page);
  const secOn = !page && onSelect ? ADMIN_SECTIONS.find((s) => s.id === current) : null;
  const curLabel = toolOn ? toolOn.label : secOn ? secOn.label : "Dashboard";

  const pick = (id) => { setMenu(false); setMore(false); if (onSelect) { onSelect(id); try { window.scrollTo({ top: 0 }); } catch (e) {} } };
  const section = (s, cls) => onSelect
    ? <button key={s.id} onClick={() => pick(s.id)} className={`${cls}${current === s.id ? " on" : ""}`}>{s.label}</button>
    : <a key={s.id} href={s.id === "overview" ? "/admin" : `/admin?tab=${s.id}`} className={cls}>{s.label}</a>;
  const tool = (t, cls) => <a key={t.href} href={t.href} className={`${cls}${page === t.href ? " on" : ""}`}><span className="mqan-ico">{t.icon}</span>{t.label}</a>;

  return (
    <>
      <link href="https://fonts.googleapis.com/css2?family=Cinzel:wght@400;600;700;800&family=Cinzel+Decorative:wght@700&display=swap" rel="stylesheet" />
      <style>{CSS}</style>
      <header className="mqan" ref={barRef}>
        <div className="mqan-row" ref={rowRef}>
          <a href="/admin" className="mqan-title">Main Quest — Admin</a>
          <nav className="mqan-tabs" aria-label="Admin sections">
            {ADMIN_SECTIONS.map((s) => section(s, "mqan-tab"))}
            <span className="mqan-sep" />
            <div ref={moreRef} style={{ position: "relative" }}>
              <button className={`mqan-tab${toolOn ? " on" : ""}`} onClick={() => setMore((v) => !v)} aria-expanded={more} aria-haspopup="menu">
                {toolOn ? <>{toolOn.icon} {toolOn.label}</> : "More"}
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" style={{ transform: more ? "rotate(180deg)" : "none", transition: "transform .15s" }}><path d="M6 9l6 6 6-6" /></svg>
              </button>
              {more && <div className="mqan-drop" role="menu">{TOOL_PAGES.map((t) => tool(t, "mqan-item"))}</div>}
            </div>
          </nav>
          <a href="/" className="mqan-back">← Board</a>
          <span className="mqan-cur">{curLabel}</span>
          <button className="mqan-burger" onClick={() => setMenu((v) => !v)} aria-label={menu ? "Close menu" : "Open menu"} aria-expanded={menu}>
            {menu
              ? <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#f0d080" strokeWidth="2.4" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
              : <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#f0d080" strokeWidth="2.4" strokeLinecap="round"><path d="M4 7h16M4 12h16M4 17h16" /></svg>}
          </button>
        </div>
        {menu && (
          <div className="mqan-mob" role="menu">
            <div className="mqan-grp">Dashboard</div>
            {ADMIN_SECTIONS.map((s) => section(s, "mqan-item"))}
            <div className="mqan-grp">Tools</div>
            {TOOL_PAGES.map((t) => tool(t, "mqan-item"))}
            <div style={{ height: 1, background: "rgba(201,168,76,.15)", margin: "6px 8px" }} />
            <a href="/" className="mqan-item"><span className="mqan-ico">←</span>Back to board</a>
          </div>
        )}
      </header>
      <div aria-hidden="true" style={{ height: Math.max(0, barH - 10), marginBottom: 8 }} />
      {showTop && (
        <button className="mqan-top" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })} title="Back to top" aria-label="Back to top">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#0a0608" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M18 15l-6-6-6 6" /></svg>
        </button>
      )}
    </>
  );
}