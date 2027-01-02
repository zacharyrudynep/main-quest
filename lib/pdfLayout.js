// lib/pdfLayout.js — rewords text inside a PDF without changing how it looks.
// The old letters are taken out of the page's own drawing instructions and the new ones are
// drawn on the same lines, in the same fonts, sizes and colors. Nothing is covered up: text
// readers (and applicant tracking systems) see only the new words, in the right order.
// A change that can't be made cleanly is skipped and that line keeps its original wording.
import fs from "fs";
import path from "path";
import { PDFDocument, PDFName, PDFDict, PDFArray, PDFNumber } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { donors, isProse } from "./textSpans";
import { readPage, mul, inv } from "./pdfText";

const N = (s) => PDFName.of(s), BUL = /^[\u2022\u25cf\u25cb\u25aa\u25ab\u25a0\u25a1\u25e6\u2023\u27a2\u25b8\u25ba\u2013\u2014\u2212\u2666\u2756\u2605\u2217\uf0b7\uf0a7\uf0d8\uf076\u00b7*o-]$/;
const ODD = /^[^A-Za-z0-9\u00c0-\u024f"'\u201c\u2018($#&+~<@\u20ac\u00a3]$/; // any other lone symbol at the start of a line is a bullet too
const med = (a) => (a.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0);

// Block ids ("page.index") are stored with saved resumes. If you change how lines are grouped
// below, older saved resumes may point at different lines — so add to these rules with care.

// ── letters → lines → paragraphs ──────────────────────────────────────────────
function linesOf(glyphs) {
  const live = glyphs.filter((g) => g.size > 2 && Math.abs(g.lin[1]) < 1e-3 * Math.abs(g.lin[0] || 1) && g.lin[0] > 0 && g.lin[3] > 0);
  const order = live.map((g, i) => ({ g, i })).sort((a, b) => b.g.y - a.g.y || a.i - b.i), rows = [];
  for (const { g } of order) { const r = rows.find((q) => Math.abs(q.y - g.y) < Math.min(q.size, g.size) * 0.28); if (r) { r.glyphs.push(g); if (g.size > r.size) { r.size = g.size; r.y = g.y; } } else rows.push({ y: g.y, size: g.size, glyphs: [g] }); }
  const segs = [];
  for (const r of rows) {
    r.glyphs.sort((a, b) => a.x - b.x); let cur = null, last = null;
    for (const g of r.glyphs) {
      const blank = g.ch !== null && !g.ch.trim();
      if (!cur || (last && g.x - last.x1 > 1.7 * r.size && !blank)) { if (blank) continue; cur = { row: r, items: [] }; segs.push(cur); last = null; }
      if (last && !blank && g.x - last.x1 > 0.17 * g.size && cur.items.length && cur.items[cur.items.length - 1].ch.trim()) cur.items.push({ ch: " ", g: null, gap: g.x - last.x1, by: last });
      cur.items.push({ ch: g.ch === null ? "\ufffd" : blank ? " " : g.ch, g }); if (!blank) last = g;
    }
  }
  for (const s of segs) {
    while (s.items.length && !s.items[s.items.length - 1].ch.trim()) s.items.pop();
    s.bullet = []; let k = 0; // a leading bullet mark stays where it is
    if (s.items.length > 2 && (BUL.test(s.items[0].ch) || ODD.test(s.items[0].ch)) && !s.items[1].ch.trim()) { k = 1; while (k < s.items.length && !s.items[k].ch.trim()) k++; s.bullet = s.items.slice(0, k); s.items = s.items.slice(k); }
    const gs = s.items.filter((i) => i.g && i.ch.trim()).map((i) => i.g); s.gs = gs; if (!gs.length) continue;
    s.x = gs[0].x; s.x1 = Math.max(...gs.map((g) => g.x1)); s.y = med(gs.map((g) => g.y)); s.size = med(gs.map((g) => g.size)); s.text = s.items.map((i) => i.ch).join("");
    let dup = 0; for (let q = 1; q < gs.length; q++) if (gs[q].ch === gs[q - 1].ch && gs[q].x - gs[q - 1].x < 0.12 * s.size) dup++;
    s.locked = dup > 2 && dup > gs.length * 0.2 || gs.some((g) => g.ch === null || g.Tr > 2 || g.sid !== gs[0].sid);
  }
  return segs.filter((s) => s.gs && s.gs.length);
}

function blocksOf(segs, annots, streams) {
  // reading order: a bullet mark drawn as its own segment belongs to the text on its right
  const marks = segs.filter((s) => s.text.trim().length === 1 && (BUL.test(s.text.trim()) || ODD.test(s.text.trim()))), rest = segs.filter((s) => !marks.includes(s));
  for (const m of marks) { const t = rest.filter((s) => s.row === m.row && s.x > m.x).sort((a, b) => a.x - b.x)[0]; if (t) { t.bullet = m.items; } }
  const blocks = [];
  for (const s of rest) {
    const prev = blocks.filter((b) => { const l = b.lines[b.lines.length - 1]; return !b.closed && l.y > s.y && Math.abs(l.x - s.x) < 1.6 && Math.abs(l.size - s.size) < 0.6; }).sort((a, b) => a.lines[a.lines.length - 1].y - b.lines[b.lines.length - 1].y)[0];
    if (prev && !s.bullet.length) {
      const l = prev.lines[prev.lines.length - 1], gap = l.y - s.y, was = prev.lines.length > 1 ? prev.lines[0].y - prev.lines[1].y : 0;
      const between = rest.some((q) => q !== s && q !== l && q.y < l.y - 0.5 && q.y > s.y + 0.5 && q.x < l.x1 && q.x1 > l.x);
      if (gap < 1.75 * s.size && (!was || Math.abs(gap - was) < 0.12 * s.size) && !between) { prev.lines.push(s); continue; }
    }
    blocks.push({ lines: [s] });
  }
  // A paragraph only wraps when the next word doesn't fit. If it would have fit, it's a new item.
  const right = (b) => { const near = blocks.filter((q) => q.lines.length > 1 && Math.abs(q.lines[0].x - b.lines[0].x) < 60 && q.lines[0].x1 > b.lines[0].x); return Math.max(...b.lines.map((l) => l.x1), ...near.flatMap((q) => q.lines.map((l) => l.x1))); };
  const out = [];
  for (const b of blocks) {
    const lim = right(b); let cur = [b.lines[0]]; const first = (l) => { const k = l.items.findIndex((i) => !i.ch.trim()), e = l.items.slice(0, k < 0 ? undefined : k).filter((i) => i.g); return e[e.length - 1].g.x1 - l.x; };
    for (let k = 1; k < b.lines.length; k++) { const p = b.lines[k - 1]; if (p.x1 + first(b.lines[k]) + 0.2 * p.size < lim - 0.6 * p.size) { out.push({ lines: cur }); cur = []; } cur.push(b.lines[k]); }
    out.push({ lines: cur });
  }
  // short stacked items (a skills column) are separate lines, not one wrapped sentence
  for (let k = out.length - 1; k >= 0; k--) { const b = out[k]; if (b.lines.length > 1 && !b.lines.some((l) => l.text.length > 45) && !isProse(b.lines.map((l) => l.text).join(" "))) out.splice(k, 1, ...b.lines.map((l) => ({ lines: [l] }))); }
  for (const b of out) {
    b.x = Math.min(...b.lines.map((l) => l.x)); b.size = b.lines[0].size; b.top = b.lines[0].y + b.size; b.bottom = b.lines[b.lines.length - 1].y - 0.3 * b.size;
    const aside = rest.filter((s) => !b.lines.includes(s) && s.y < b.top && s.y > b.bottom && s.x >= Math.min(...b.lines.map((l) => l.x1)) - 1);
    b.aside = aside.some((s) => b.lines.some((l) => l.row === s.row));
    b.right = Math.max(...b.lines.map((l) => l.x1)); const near = out.filter((q) => q.lines.length > 1 && Math.abs(q.lines[0].x - b.lines[0].x) < 60 && q.lines[0].x1 > b.x).flatMap((q) => q.lines.map((l) => l.x1)); b.right = Math.max(b.right, ...near);
    if (aside.length) b.right = Math.max(...b.lines.map((l) => l.x1), Math.min(b.right, Math.min(...aside.map((s) => s.x)) - b.size));
    const tex = b.lines.some((l) => l.items.some((i) => !i.g)) && !b.lines.some((l) => l.items.some((i) => i.g && i.ch === " "));
    // joined text, with the source letter of every character
    b.chars = []; b.lines.forEach((l, k) => {
      l.from = b.chars.length; for (const i of l.items) for (const c of i.ch) b.chars.push({ c, g: i.g || i.by }); l.to = b.chars.length;
      if (k < b.lines.length - 1) { const e = b.chars[b.chars.length - 1]; if (e.c === "-" && /[a-z]/.test((b.lines[k + 1].items[0] || {}).ch || "")) { if (tex) b.chars.pop(), l.to--, l.soft = true; } else b.chars.push({ c: " ", g: e.g }); }
    });
    b.text = b.chars.map((c) => c.c).join("").replace(/\u00a0/g, " "); b.tex = tex;
    const linked = annots.some(([x, y, x1, y1]) => b.lines.some((l) => x < l.x1 && x1 > l.x && y < l.y + l.size * 0.6 && y1 > l.y));
    const g0 = b.lines[0].gs[0]; b.sid = g0.sid;
    b.editable = !b.lines.some((l) => l.locked) && !linked && b.lines.every((l) => l.gs[0].sid === b.sid) && !streams[b.sid].reused;
    const bold = b.lines.flatMap((l) => l.gs).filter((g) => /bold|black|heavy|semib/i.test(g.font.base)).length, all = b.lines.reduce((t, l) => t + l.gs.length, 0);
    b.ai = b.editable && !b.aside && bold < all * 0.8 && isProse(b.text);
  }
  // one-line text that is centered (a name) or set against the right edge (a date) should stay that way
  const L = Math.min(...out.map((b) => b.x)), R = Math.max(...out.map((b) => Math.max(...b.lines.map((l) => l.x1))));
  for (const b of out) {
    if (b.lines.length > 1 || b.lines[0].bullet.length) continue; const l = b.lines[0], mate = rest.filter((s) => s.row === l.row && s !== l && s.x1 <= l.x).sort((p, q) => q.x1 - p.x1)[0], alone = !mate && !b.aside;
    if (alone && l.x - L > 12 && Math.abs(l.x + l.x1 - L - R) < 4) { b.anchor = "c"; b.left = L; b.right = R; }
    else if (mate && Math.abs(l.x1 - R) < 1.5) { // the title and the date share the space between them, half each
      const mid = (mate.x1 + l.x) / 2, m = out.find((q) => q.lines.includes(mate)); b.anchor = "r"; b.left = mid + b.size / 2; b.right = l.x1; if (m) m.right = Math.max(mate.x1, Math.min(m.right, mid - b.size / 2));
    }
  }
  return out.sort((p, q) => q.top - p.top);
}

// Keep columns together: a sidebar's text shouldn't be shuffled into the main column.
function readingOrder(blocks) {
  const list = blocks.map((b, i) => ({ b, i, s: Math.min(...b.lines.flatMap((l) => l.gs.map((g) => g.oi))) })).sort((p, q) => (p.b.sid === q.b.sid ? p.s - q.s : p.i - q.i)).map((x) => x.b);
  // a date on the right belongs after the job title on its left
  for (const b of [...list]) { const mate = list.filter((q) => q !== b && q.lines.length === 1 && b.lines.length === 1 && q.lines[0].row === b.lines[0].row && q.x < b.x && q.sid === b.sid).sort((p, q) => q.x - p.x)[0]; if (mate && list.indexOf(b) < list.indexOf(mate)) { list.splice(list.indexOf(b), 1); list.splice(list.indexOf(mate) + 1, 0, b); } }
  return list;
}

async function open(bytes) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false }); // throws on password-protected files
  const fonts = new Map(), pages = doc.getPages().map((page, no) => {
    const r = readPage(doc, page, no, fonts), an = doc.context.lookup(page.node.get(N("Annots"))), rects = [];
    if (an instanceof PDFArray) for (let k = 0; k < an.size(); k++) { const a = doc.context.lookup(an.get(k)), q = a instanceof PDFDict && doc.context.lookup(a.get(N("Rect"))); if (q) { const v = [0, 1, 2, 3].map((z) => doc.context.lookup(q.get(z)).asNumber()); rects.push([Math.min(v[0], v[2]), Math.min(v[1], v[3]), Math.max(v[0], v[2]), Math.max(v[1], v[3])]); } }
    const blocks = readingOrder(blocksOf(linesOf(r.glyphs), rects, r.streams)); blocks.forEach((b, k) => { b.id = `${no}.${k}`; b.page = no; });
    return { page, no, ...r, blocks };
  });
  // letters this file really contains, per font (subset fonts only hold what was used)
  const known = new Map();
  for (const p of pages) for (const g of p.glyphs) if (g.font && g.ch) { let m = known.get(g.font); if (!m) known.set(g.font, (m = new Map())); if (!m.has(g.ch)) m.set(g.ch, { raw: g.raw, w: g.font.width(g.code) }); }
  for (const p of pages) for (const b of p.blocks) for (const l of b.lines) for (const i of l.items) if (i.gap) { const m = known.get(i.by.font); if (m) (m.gaps = m.gaps || []).push(i.gap / i.by.size); }
  return { doc, pages, known };
}

// ── matching fonts for letters the file doesn't contain ───────────────────────
// A PDF only carries the letters it uses. If a new word needs, say, a "J" that never appeared,
// that word is set in a metric-compatible twin of the same typeface.
const TWINS = [[/calibri|carlito/, "carlito"], [/cambria|caladea/, "caladea"], [/georgia|gelasio/, "gelasio"], [/arial|helvetica|liberationsans|arimo|nimbussan/, "sans"], [/times|liberationserif|tinos|nimbusrom|termes/, "serif"], [/^roboto/, "roboto"], [/opensans/, "opensans"], [/montserrat/, "montserrat"], [/sourcesans/, "sourcesans"], [/poppins/, "poppins"], [/^lato/, "lato"], [/^inter/, "inter"], [/^(lmroman|cmr\d|cmbx|cmti|cmb\d|sfrm|sfbx|sfti)/, "lm"]];
const norm = (b) => b.replace(/^[A-Z]{6}\+/, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const styleOf = (n) => (/bold|^cmbx|^cmb\d|^sfbx/.test(n) ? "b" : "") + (/ital|obli|^cmti|^sfti|^cmbxti/.test(n) ? "i" : "") || "r";
const shelf = {}; // twin fonts opened so far
const twinFile = (t) => { if (shelf[t] === undefined) { const f = path.join(process.cwd(), "public", "resume-fonts", t + ".ttf"); try { const bytes = fs.readFileSync(f), fk = fontkit.create(bytes); shelf[t] = { bytes, wide: (c) => { const g = fk.glyphForCodePoint(c.codePointAt(0)); return g && g.id ? (g.advanceWidth / fk.unitsPerEm) * 1000 : 0; } }; } catch (e) { shelf[t] = null; } } return shelf[t]; };
// How differently two fonts space the same letters. Font names can lie about weight; widths don't.
const mismatch = (m, wide) => { let n = 0, d = 0; for (const [c, e] of m) { if (!/^[A-Za-z0-9]$/.test(c) || !e.w) continue; const w = wide(c); if (!w) continue; n++; d += Math.abs(w - e.w) / e.w; } return n < 4 ? 1 : d / n; };
function twinOf(font, known) {
  if (font.twin !== undefined) return font.twin; font.twin = null;
  const n = norm(font.base), m = known.get(font), t = TWINS.find(([r]) => r.test(n)); if (!t || !m || /narrow|black|light|condensed|thin|medium|slab|mono|robotoserif/.test(n)) return null;
  const first = styleOf(n), found = [first, ...["r", "b", "i", "bi"].filter((s) => s !== first)].map((s) => ({ id: `${t[1]}-${s}`, f: twinFile(`${t[1]}-${s}`) })).filter((x) => x.f).map((x) => ({ id: x.id, d: mismatch(m, x.f.wide) }));
  const best = Math.min(...found.map((x) => x.d)), hit = found.find((x) => x.d <= best + 0.002); // the named style wins a tie
  return (font.twin = hit && hit.d < 0.04 ? hit.id : null);
}

function encoder(doc, known, stream, twins) {
  const res = stream.res, fontDict = () => doc.context.lookup(res.get(N("Font")));
  const greedy = (m, word) => { const out = []; let i = 0; while (i < word.length) { let hit = null; for (let n = Math.min(4, word.length - i); n > 0; n--) { const e = m.get(word.slice(i, i + n)); if (e) { hit = e; i += n; break; } } if (!hit) return null; out.push(hit); } return out; };
  // → [{ font resource name, size basis, hex, width per 1pt }] for one word in one style
  return async (word, g) => {
    const m = known.get(g.font); if (m) { const r = greedy(m, word); if (r) return { name: g.fname, hex: Buffer.from(r.map((x) => x.raw).join(""), "latin1").toString("hex"), w: r.reduce((s, x) => s + x.w, 0) / 1000, n: r.length, spaces: 0 }; }
    for (const [f, mm] of known) if (f !== g.font && norm(f.base) === norm(g.font.base) && m && mismatch(m, (c) => (mm.get(c) || {}).w) < 0.002) { const r = greedy(mm, word); if (!r) continue; const fd = fontDict(); for (const k of fd.keys()) if (fd.get(k).toString() === f.ref) return { name: k.toString().slice(1), hex: Buffer.from(r.map((x) => x.raw).join(""), "latin1").toString("hex"), w: r.reduce((s, x) => s + x.w, 0) / 1000, n: r.length }; }
    const t = twinOf(g.font, known); if (!t) return null;
    if (!twins[t]) { twins[t] = await doc.embedFont(twinFile(t).bytes, { subset: true }); twins[t].cps = new Set(twins[t].getCharacterSet()); }
    const font = twins[t]; for (const c of word) if (!font.cps.has(c.codePointAt(0))) return null;
    const name = "MQ" + t.replace("-", ""), fd = fontDict(); if (!fd.get(N(name))) fd.set(N(name), font.ref);
    return { name, hex: font.encodeText(word).toString().replace(/[<>]/g, ""), w: font.widthOfTextAtSize(word, 1), n: [...word].length, twin: true };
  };
}

// ── set new text on the old lines ─────────────────────────────────────────────
const fmt = (n) => (Math.abs(n) < 1e-7 ? "0" : n.toFixed(7).replace(/\.?0+$/, ""));

async function plan(b, text, enc, known) {
  const usual = new Map(); for (const c of b.chars) if (c.g) usual.set(c.g.fname + c.g.fill, (usual.get(c.g.fname + c.g.fill) || 0) + 1);
  const main = [...usual].sort((p, q) => q[1] - p[1])[0][0], isMain = (i) => b.chars[i].g.fname + b.chars[i].g.fill === main;
  const src = donors(b.text, text, isMain), words = [];
  for (const m of text.matchAll(/\S+/g)) { // split a word where its style changes
    const parts = []; for (let k = 0; k < m[0].length; k++) { const g = b.chars[src[m.index + k]].g, p = parts[parts.length - 1]; if (p && p.g.fname === g.fname && p.g.fill === g.fill && Math.abs(p.g.size - g.size) < 0.05 && p.g.Ts === g.Ts) p.t += m[0][k]; else parts.push({ t: m[0][k], g }); }
    for (const p of parts) { const e = await enc(p.t, p.g); if (!e) return { why: "letters" }; p.e = e; p.sx = p.g.fs * p.g.Tz * p.g.lin[0]; p.Tc = Math.abs(p.g.Tc) > 0.1 ? p.g.Tc : 0; p.w = e.w * p.sx + p.Tc * p.g.Tz * p.g.lin[0] * e.n; }
    const g = parts[parts.length - 1].g, kn = known.get(g.font), sp = kn && kn.get(" "); // the gap after this word
    words.push({ t: m[0], parts, w: parts.reduce((s, p) => s + p.w, 0), gap: sp ? (sp.w / 1000) * g.fs * g.Tz * g.lin[0] : (kn && kn.gaps ? med(kn.gaps) : 0.25) * g.size, sp: sp && sp.raw });
  }
  if (!words.length) return { why: "layout" };
  const width = (ws) => ws.reduce((s, w, k) => s + w.w + (k ? ws[k - 1].gap : 0), 0), L = b.lines, n = L.length;
  const wrap = (ws, from, count, squeeze) => { const rows = [[]]; for (const w of ws) { const r = rows[rows.length - 1], room = (b.right - (b.anchor ? b.left : L[Math.min(from + rows.length - 1, n - 1)].x)) / squeeze + 0.3; if (r.length && width([...r, w]) > room) rows.push([w]); else r.push(w); } return rows.length <= count ? rows : null; };
  const lineWords = L.map((l) => b.text.slice(l.from, l.to).trim().split(/\s+/)), all = words.map((w) => w.t);
  // leave untouched lines untouched, top and bottom
  let head = 0, used = 0; while (head < n - 1 && !L[head].soft && lineWords[head].every((t, k) => all[used + k] === t)) { used += lineWords[head].length; head++; }
  let tail = 0, back = 0; while (tail < n - head - 1 && !L[n - tail - 2].soft) { const lw = lineWords[n - 1 - tail]; if (!lw.every((t, k) => all[all.length - back - lw.length + k] === t) || all.length - back - lw.length < used) break; back += lw.length; tail++; }
  for (const sq of [1, 0.985, 0.97, 0.955]) for (let t = tail; t >= 0; t--) {
    const keep = lineWords.slice(n - t).reduce((s, x) => s + x.length, 0), mid = words.slice(used, words.length - keep), room = n - head - t; if (!mid.length) continue;
    let rows = wrap(mid, head, room, sq); if (!rows) continue;
    if (t && (rows.length < room || width(rows[rows.length - 1]) < 0.72 * (b.right - b.x))) continue;
    if (rows.length < room) { // a little short: narrow the lines slightly so no line is left empty
      for (let f = 0.97; f > 0.6 && rows.length < room; f -= 0.03) { const r = wrap(mid, head, room, sq / f); if (r) rows = r; }
      if (rows.length < room && rows.length < n - head) { if (room - rows.length > 1) return { why: "short" }; }
    }
    return { head, t, rows, sq, width };
  }
  return { why: "long" };
}

function drawRow(b, line, row, p, state, last) {
  const just = b.justified && !last && row.length > 2, total = p.width(row) * p.sq, extra = just ? (b.right - line.x - total) / (row.length - 1) : 0, add = just && extra > -1 && extra < 0.5 * b.size ? extra : 0;
  let x = b.anchor === "c" ? (line.x + line.x1 - total) / 2 : b.anchor === "r" ? line.x1 - total : line.x, out = "", fill = state.fill, cur = ""; const to = inv(state.ctm);
  row.forEach((w, wi) => {
    w.parts.forEach((q, qi) => {
      const g = q.g, lastPart = qi === w.parts.length - 1 && wi < row.length - 1, M = mul([g.lin[0], 0, 0, g.lin[3], x, line.y], to);
      if (g.fill !== fill) { out += g.fill + " "; fill = g.fill; }
      const st = `/${q.e.name} ${fmt(g.fs)} Tf ${fmt(q.Tc)} Tc 0 Tw ${fmt(g.Tz * 100 * p.sq)} Tz ${fmt(g.Ts)} Ts `; if (st !== cur) { out += st; cur = st; }
      // a real space after each word when the font has one, so copied text keeps its spaces
      out += `${M.map(fmt).join(" ")} Tm <${q.e.hex}${lastPart && w.sp && !q.e.twin && q.e.name === g.fname ? Buffer.from(w.sp, "latin1").toString("hex") : ""}> Tj `;
      x += q.w * p.sq;
    });
    x += w.gap * p.sq + add;
  });
  return { out, fill };
}

// Straight right edge? All of this paragraph's full lines, and those of its neighbours, end at the same spot.
function justified(b, blocks) {
  const full = (q) => q.lines.slice(0, -1).map((l) => l.x1), own = full(b); if (!own.length) return false;
  const near = blocks.filter((q) => Math.abs(q.right - b.right) < 1 && q.lines.length > 1).flatMap(full);
  return near.length > 2 && own.every((x) => Math.abs(x - b.right) < 1) && near.filter((x) => Math.abs(x - b.right) < 1).length >= near.length * 0.9;
}

// edits: { blockId: newText } → { bytes, done, skipped }
export async function editPdf(bytes, edits) {
  const { doc, pages, known } = await open(bytes); doc.registerFontkit(fontkit);
  for (const [f] of known) for (const p of pages) for (const s of p.streams) { const fd = s.res && doc.context.lookup(s.res.get(N("Font"))); if (fd) for (const k of fd.keys()) { const r = fd.get(k); for (const g of p.glyphs) if (g.font === f && g.fname === k.toString().slice(1) && g.sid === s.sid) { f.ref = r.toString(); break; } } }
  const done = [], skipped = [], twins = {}, expect = [];
  for (const p of pages) {
    const drop = new Set(), insert = new Map(); // letters to remove; text to add before an instruction
    for (const b of p.blocks) {
      const neu = typeof edits[b.id] === "string" ? edits[b.id].replace(/\s+/g, " ").trim() : null; if (neu === null || neu === b.text.trim()) continue;
      const fail = (why) => skipped.push({ id: b.id, why });
      if (!b.editable || !neu) { fail("layout"); continue; }
      b.justified = justified(b, p.blocks);
      const r = await plan(b, neu, encoder(doc, known, p.streams[b.sid], twins), known); if (r.why) { fail(r.why); continue; }
      const n = b.lines.length, work = b.lines.slice(r.head, n - r.t);
      work.forEach((l, k) => {
        const own = l.items.filter((i) => i.g).map((i) => i.g); own.forEach((g) => drop.add(g)); const row = r.rows[k]; if (!row) return;
        const g = own.reduce((m, q) => (q.oi < m.oi ? q : m)), key = `${g.sid}:${g.oi}`; if (!insert.has(key)) insert.set(key, []);
        insert.get(key).push({ b, l, row, r, last: k === work.length - 1 && !r.t });
      });
      done.push(b.id); expect.push({ id: b.id, page: p.no, text: neu, top: b.top, bottom: b.bottom, x: b.anchor ? b.left : b.x, x1: b.right });
    }
    if (!drop.size) continue;
    for (const s of p.streams) {
      const hit = p.glyphs.filter((g) => g.sid === s.sid); if (!hit.some((g) => drop.has(g))) continue;
      const byOp = new Map(); for (const g of hit) { if (!byOp.has(g.oi)) byOp.set(g.oi, []); byOp.get(g.oi).push(g); }
      let out = "", at = 0; const spans = new Set();
      for (const [oi, list] of byOp) if (list.some((g) => drop.has(g))) for (const g of list) if (g.span >= 0) spans.add(g.span);
      s.ops.forEach((o, oi) => {
        if (spans.has(oi)) { out += s.src.slice(at, o.start) + `/${o.args[0].n} BMC`; at = o.end; return; } // its stored "actual text" is out of date now
        const list = byOp.get(oi); if (!list || !list.some((g) => drop.has(g))) return;
        out += s.src.slice(at, o.start); at = o.end; const st = o.state;
        if (o.op === "'" || o.op === '"') out += (o.op === '"' ? `${fmt(o.args[0])} Tw ${fmt(o.args[1])} Tc ` : "") + "T* ";
        const add = insert.get(`${s.sid}:${oi}`);
        if (add) {
          for (const q of add) { const d = drawRow(q.b, q.l, q.row, q.r, st, q.last); out += d.out; if (d.fill !== st.fill) out += (st.fill || "0 g") + " "; }
          // put everything back exactly as it was
          const dx = mul(st.Tm, inv(st.Tlm))[4];
          out += `/${st.fname} ${fmt(st.size)} Tf ${fmt(st.Tc)} Tc ${fmt(st.Tw)} Tw ${fmt(st.Tz * 100)} Tz ${fmt(st.Ts)} Ts ${st.Tlm.map(fmt).join(" ")} Tm `;
          if (Math.abs(dx) > 1e-4) out += `[${fmt((-dx * 1000) / (st.size * st.Tz))}] TJ `;
        }
        // keep the other letters; the removed ones become empty space of the same width
        const parts = o.op === "TJ" ? o.args[0] : [o.args[o.op === '"' ? 2 : 0]]; let gi = 0, tj = "", run = "", skip = 0;
        const flush = () => { if (run) { tj += `<${Buffer.from(run, "latin1").toString("hex")}>`; run = ""; } }, gapOut = () => { if (Math.abs(skip) > 1e-4) tj += ` ${fmt(skip)} `; skip = 0; };
        for (const q of parts) {
          if (typeof q === "number") { flush(); skip += q; continue; }
          for (let c = 0; c < ((q && q.s) || "").length; c += list[0].raw.length) { const g = list[gi++]; if (drop.has(g)) { flush(); skip -= (g.adv * 1000) / (st.size * st.Tz); } else { gapOut(); run += g.raw; } }
        }
        flush(); gapOut(); out += `[${tj}] TJ `;
      });
      out += s.src.slice(at);
      const data = Buffer.from(out, "latin1");
      if (s.ref) { const old = doc.context.lookup(s.ref), d = {}; for (const [k, v] of old.dict.entries()) { const nk = k.toString().slice(1); if (!["Length", "Filter", "DecodeParms"].includes(nk)) d[nk] = v; } doc.context.assign(s.ref, doc.context.flateStream(data, d)); }
      else p.page.node.set(N("Contents"), doc.context.register(doc.context.flateStream(data)));
    }
  }
  if (!done.length) return { bytes: Buffer.from(bytes), done, skipped };
  const result = Buffer.from(await doc.save({ useObjectStreams: true, updateFieldAppearances: false }));
  await verify(pages, expect, result);
  return { bytes: result, done, skipped, areas: expect };
}

// Read the finished file back. Every untouched letter must be exactly where it was, and every
// reworded line must read exactly as intended. Otherwise the caller falls back to the original.
async function verify(before, expect, bytes) {
  const after = await open(bytes); if (after.pages.length !== before.length) throw new Error("check failed: pages");
  const key = (g) => `${g.ch}|${g.x.toFixed(1)}|${g.y.toFixed(1)}`, flat = (s) => s.replace(/[\s\u00a0\u2010-\u2014|\u2022-]+/g, "");
  before.forEach((p, no) => {
    const mine = expect.filter((e) => e.page === no), inside = (g) => mine.some((e) => g.y < e.top && g.y > e.bottom && g.x > e.x - 1.5 && g.x < e.x1 + 6);
    const near = new Map(); for (const g of after.pages[no].glyphs) { const k = g.ch; if (!near.has(k)) near.set(k, []); near.get(k).push(g); }
    for (const g of p.glyphs) if (!inside(g) && g.ch && g.ch.trim() && !(near.get(g.ch) || []).some((q) => Math.abs(q.x - g.x) < 0.08 && Math.abs(q.y - g.y) < 0.08)) throw new Error("check failed: moved " + key(g));
    for (const e of mine) {
      const got = linesOf(after.pages[no].glyphs.filter((g) => g.y < e.top && g.y > e.bottom && g.x > e.x - 1.5 && g.x < e.x1 + 6)).map((s) => flat(s.text)).join("");
      if (got !== flat(e.text)) throw new Error(`check failed: "${got.slice(0, 80)}" vs "${flat(e.text).slice(0, 80)}"`);
    }
  });
}

// How long the new wording may be (and should be) to fill the same lines.
function budget(b) {
  const used = b.lines.reduce((s, l) => s + l.x1 - l.x, 0), per = used / Math.max(1, b.text.length), room = b.lines.map((l) => b.right - (b.anchor ? b.left : l.x)), all = room.reduce((s, r) => s + r, 0);
  return { max: Math.max(b.text.length, Math.floor((all * (b.lines.length > 1 ? 0.95 : 0.985)) / per)), min: b.lines.length > 1 ? Math.ceil(((all - room[room.length - 1]) * 1.03) / per) : 0 };
}

export async function readPdf(bytes) {
  const { pages, known } = await open(bytes), blocks = [];
  for (const p of pages) for (const b of p.blocks) blocks.push({ id: b.id, text: b.text.trim(), list: b.lines[0].bullet.length > 0, editable: b.editable, ai: b.ai, lines: b.lines.length, ...budget(b) });
  // letters the AI should avoid, when the file's main font has no twin to borrow from
  let avoid = ""; const body = new Map(); for (const p of pages) for (const b of p.blocks) if (b.ai) for (const c of b.chars) body.set(c.g.font, (body.get(c.g.font) || 0) + 1);
  const main = [...body].sort((a, b) => b[1] - a[1])[0];
  if (main && !twinOf(main[0], known)) { const m = known.get(main[0]), have = [...m.keys()].join(""); avoid = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789#+/&%()"].filter((c) => !have.includes(c)).join(""); }
  return { blocks, avoid, pages: pages.length };
}
