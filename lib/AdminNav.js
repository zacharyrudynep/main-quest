// Shared header + navigation for every admin page (/admin and its tool pages),
// so the dashboard and the Company Editor / ATS Detector / Feed Health pages read as one place.
// On /admin, sections switch in place (onSelect). Elsewhere they link to /admin?tab=….
export const ADMIN_SECTIONS = [
  { id: "overview", label: "Overview" },
  { id: "audience", label: "Audience" },
  { id: "jobs", label: "Jobs" },
  { id: "revenue", label: "Revenue" },
  { id: "directory", label: "Directory" },
  { id: "tools", label: "Tools" },
];
const TOOL_PAGES = [
  { href: "/admin/wrapped", label: "✦ Year in Review" },
  { href: "/admin/companies", label: "Company Editor" },
  { href: "/admin/feed-health", label: "Feed Health" },
  { href: "/admin/verify", label: "Verify Slug" },
  { href: "/admin/ats-detect", label: "ATS Detector" },
];
const G = "linear-gradient(135deg,#c9a84c,#e8613a)";

export default function AdminNav({ current, onSelect, page }) {
  const tabStyle = (on) => ({
    position: "relative", background: on ? "linear-gradient(135deg,rgba(201,168,76,.24),rgba(232,97,58,.14))" : "transparent",
    border: "none", color: on ? "#f0d080" : "rgba(244,237,216,.6)", cursor: "pointer", borderRadius: 10,
    fontSize: 12.5, padding: "8px 14px", fontFamily: "'Cinzel',serif", fontWeight: 700, letterSpacing: .3,
    textDecoration: "none", whiteSpace: "nowrap", boxShadow: on ? "inset 0 0 0 1px rgba(201,168,76,.45)" : "none",
  });
  return (
    <div style={{ marginBottom: 22 }}>
      <link href="https://fonts.googleapis.com/css2?family=Cinzel:wght@400;600;700;800&family=Cinzel+Decorative:wght@700&display=swap" rel="stylesheet" />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12, marginBottom: 14 }}>
        <a href="/admin" style={{ textDecoration: "none", fontFamily: "'Cinzel Decorative',serif", fontSize: 22, fontWeight: 700, background: G, WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent" }}>Main Quest — Admin</a>
        <a href="/" style={{ textDecoration: "none", color: "rgba(244,237,216,.55)", fontSize: 12, fontFamily: "'Cinzel',serif" }}>← Back to board</a>
      </div>
      <nav style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap", padding: 5, background: "rgba(16,10,22,.6)", border: "1px solid rgba(201,168,76,.16)", borderRadius: 14, backdropFilter: "blur(6px)" }}>
        {ADMIN_SECTIONS.map((s) => onSelect
          ? <button key={s.id} onClick={() => onSelect(s.id)} style={tabStyle(current === s.id)}>{s.label}</button>
          : <a key={s.id} href={s.id === "overview" ? "/admin" : `/admin?tab=${s.id}`} style={tabStyle(false)}>{s.label}</a>)}
        <span style={{ width: 1, height: 22, background: "rgba(201,168,76,.2)", margin: "0 6px" }} />
        {TOOL_PAGES.map((t) => <a key={t.href} href={t.href} style={{ ...tabStyle(page === t.href), fontSize: 11.5, color: page === t.href ? "#f0d080" : "rgba(201,168,76,.75)" }}>{t.label}</a>)}
      </nav>
    </div>
  );
}