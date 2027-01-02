// lib/pdfText.js — reads a PDF page's drawing instructions: which letters are drawn, where,
// in which font and color, and by which instruction. lib/pdfLayout.js uses this to swap words.
import { PDFName, PDFDict, PDFArray, PDFNumber, PDFRef, PDFRawStream, PDFStream, PDFContentStream, decodePDFRawStream } from "pdf-lib";
import { Encodings, Font as StdFont } from "@pdf-lib/standard-fonts";

const N = (s) => PDFName.of(s);
export const latin = (u8) => Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString("latin1");
export const streamText = (s) => s instanceof PDFRawStream ? latin(decodePDFRawStream(s).decode()) : s instanceof PDFContentStream ? latin(s.getUnencodedContents()) : "";
export const mul = (m, n) => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];
export const inv = (m) => { const d = m[0] * m[3] - m[1] * m[2]; return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d]; };

// ── instructions ──────────────────────────────────────────────────────────────
// Strings become {s: bytes}, names {n}, arrays JS arrays, dictionaries {d: source text}.
export function tokenize(src) {
  const ops = []; let i = 0, args = [], start = -1; const n = src.length;
  const ws = (c) => c === " " || c === "\n" || c === "\r" || c === "\t" || c === "\f" || c === "\0";
  const delim = (c) => "()<>[]{}/%".includes(c);
  const lit = () => {
    let out = "", depth = 1; i++;
    while (i < n) {
      const c = src[i++];
      if (c === "\\") {
        const e = src[i++];
        if (e >= "0" && e <= "7") { let o = e; while (o.length < 3 && src[i] >= "0" && src[i] <= "7") o += src[i++]; out += String.fromCharCode(parseInt(o, 8) & 255); }
        else if (e === "\r") { if (src[i] === "\n") i++; } else if (e === "\n") { /* line continues */ }
        else out += { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" }[e] || e;
      } else if (c === "(") { depth++; out += c; } else if (c === ")") { if (!--depth) break; out += c; } else out += c;
    }
    return { s: out };
  };
  const value = () => {
    const c = src[i];
    if (c === "(") return lit();
    if (c === "<") {
      if (src[i + 1] === "<") { const from = i; let depth = 0; while (i < n) { if (src[i] === "(") { lit(); continue; } if (src.startsWith("<<", i)) { depth++; i += 2; continue; } if (src.startsWith(">>", i)) { depth--; i += 2; if (!depth) break; continue; } i++; } return { d: src.slice(from, i) }; }
      const e = src.indexOf(">", i); let h = src.slice(i + 1, e).replace(/[^0-9a-f]/gi, ""); if (h.length % 2) h += "0"; i = e + 1; return { s: Buffer.from(h, "hex").toString("latin1") };
    }
    if (c === "[") { i++; const a = []; for (;;) { while (i < n && ws(src[i])) i++; if (i >= n) return a; if (src[i] === "]") { i++; return a; } a.push(value()); } }
    if (c === "/") { const f = ++i; while (i < n && !ws(src[i]) && !delim(src[i])) i++; return { n: src.slice(f, i).replace(/#([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))) }; }
    const f = i; while (i < n && !ws(src[i]) && !delim(src[i])) i++; if (i === f) { i++; return { op: "" }; }
    const w = src.slice(f, i); return /^[+-]?[\d.]/.test(w) ? parseFloat(w) || 0 : { op: w };
  };
  while (i < n) {
    if (ws(src[i])) { i++; continue; }
    if (src[i] === "%") { while (i < n && src[i] !== "\n" && src[i] !== "\r") i++; continue; }
    if (start < 0) start = i;
    const v = value();
    if (v && v.op !== undefined) {
      if (v.op === "true" || v.op === "false" || v.op === "null") { args.push(v); continue; }
      if (v.op === "BI") { const m = /[\s]EI(?=[\s]|$)/g; m.lastIndex = src.indexOf("ID", i) + 3; const r = m.exec(src); i = r ? r.index + 3 : n; }
      ops.push({ op: v.op, args, start, end: i }); args = []; start = -1;
    } else args.push(v);
  }
  return ops;
}

// ── fonts ─────────────────────────────────────────────────────────────────────
const nameToUni = {}; const codeMaps = {};
for (const [k, e] of [["WinAnsiEncoding", Encodings.WinAnsi], ["Symbol", Encodings.Symbol], ["ZapfDingbats", Encodings.ZapfDingbats]]) {
  codeMaps[k] = {}; for (const cp of e.supportedCodePoints) { const { code, name } = e.encodeUnicodeCodePoint(cp); codeMaps[k][code] = String.fromCodePoint(cp); if (!nameToUni[name]) nameToUni[name] = String.fromCodePoint(cp); }
}
Object.assign(nameToUni, { ff: "ff", fi: "fi", fl: "fl", ffi: "ffi", ffl: "ffl", f_f: "ff", f_i: "fi", f_l: "fl", t_t: "tt", t_i: "ti", nbspace: " ", sfthyphen: "-", hyphenminus: "-", bullet: "\u2022", periodcentered: "\u00b7", middot: "\u00b7", quotesingle: "'", dotlessi: "\u0131" });
const STD = { 0x27: "\u2019", 0x60: "\u2018", 0xae: "fi", 0xaf: "fl", 0xb1: "\u2013", 0xb7: "\u2022", 0xd0: "\u2014", 0xaa: "\u201c", 0xba: "\u201d", 0xa9: "'" };
codeMaps.StandardEncoding = {}; for (let c = 32; c < 127; c++) codeMaps.StandardEncoding[c] = String.fromCharCode(c); Object.assign(codeMaps.StandardEncoding, STD);
codeMaps.MacRomanEncoding = {}; "ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø¿¡¬√ƒ≈∆«»…\u00a0ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄€‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔ".split("").forEach((c, k) => { codeMaps.MacRomanEncoding[128 + k] = c; }); for (let c = 32; c < 127; c++) codeMaps.MacRomanEncoding[c] = String.fromCharCode(c);
const glyphUni = (name) => { if (nameToUni[name]) return nameToUni[name]; const b = name.split(".")[0]; if (nameToUni[b]) return nameToUni[b]; let m; if ((m = b.match(/^uni([0-9A-F]{4})+$/))) return b.slice(3).match(/.{4}/g).map((h) => String.fromCharCode(parseInt(h, 16))).join(""); if ((m = b.match(/^u([0-9A-F]{4,6})$/))) return String.fromCodePoint(parseInt(m[1], 16)); return null; };

const hexUni = (h) => { let o = ""; for (let k = 0; k + 3 < h.length; k += 4) o += String.fromCharCode(parseInt(h.slice(k, k + 4), 16)); return o; };
function toUnicode(src) {
  const map = {}; let m;
  const ch = /beginbfchar([\s\S]*?)endbfchar/g; while ((m = ch.exec(src))) for (const x of m[1].matchAll(/<([0-9a-f\s]+)>\s*<([0-9a-f\s]*)>/gi)) map[parseInt(x[1].replace(/\s/g, ""), 16)] = hexUni(x[2].replace(/\s/g, ""));
  const rg = /beginbfrange([\s\S]*?)endbfrange/g; while ((m = rg.exec(src))) for (const x of m[1].matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>\s*(?:<([0-9a-f\s]+)>|\[([^\]]*)\])/gi)) {
    const a = parseInt(x[1], 16), b = Math.min(parseInt(x[2], 16), a + 65535);
    if (x[4] !== undefined) [...x[4].matchAll(/<([0-9a-f\s]+)>/gi)].forEach((y, k) => { if (a + k <= b) map[a + k] = hexUni(y[1].replace(/\s/g, "")); });
    else { const u = hexUni(x[3].replace(/\s/g, "")), head = u.slice(0, -1), last = u.charCodeAt(u.length - 1); for (let c = a; c <= b; c++) map[c] = head + String.fromCharCode(last + c - a); }
  }
  return map;
}
const num = (o, d = 0) => (o instanceof PDFNumber ? o.asNumber() : d);

// → { id, base, two, width(code), uni(code) }; `bad` = we can't read this font reliably
export function readFont(doc, ref, cache) {
  const key = ref instanceof PDFRef ? ref.toString() : ref; if (cache.has(key)) return cache.get(key);
  const ctx = doc.context, f = ctx.lookup(ref), get = (d, k) => (d ? ctx.lookup(d.get(N(k))) : undefined);
  const out = { id: cache.size, base: "", two: false, bad: true, width: () => 0, uni: () => null, flags: 0 }; cache.set(key, out);
  try {
    if (!(f instanceof PDFDict)) return out;
    out.base = String(get(f, "BaseFont") || "").replace(/^\//, "").replace(/#20/g, " "); const sub = String(get(f, "Subtype") || "");
    const tu = f.get(N("ToUnicode")), tuS = tu ? ctx.lookup(tu) : null, umap = tuS instanceof PDFStream ? toUnicode(streamText(tuS)) : null;
    if (sub === "/Type0") {
      const enc = get(f, "Encoding"); if (!(enc instanceof PDFName) || enc.toString() !== "/Identity-H" || !umap) return out;
      const d = ctx.lookup(get(f, "DescendantFonts").get(0)), W = get(d, "W"), dw = num(get(d, "DW"), 1000), w = {};
      out.flags = num(get(get(d, "FontDescriptor"), "Flags"));
      if (W) for (let k = 0; k < W.size();) { const a = num(ctx.lookup(W.get(k))), b = ctx.lookup(W.get(k + 1)); if (b instanceof PDFArray) { for (let q = 0; q < b.size(); q++) w[a + q] = num(ctx.lookup(b.get(q))); k += 2; } else { const x = num(ctx.lookup(W.get(k + 2))); for (let q = a; q <= num(b); q++) w[q] = x; k += 3; } }
      Object.assign(out, { two: true, bad: false, width: (c) => (w[c] === undefined ? dw : w[c]), uni: (c) => umap[c] || null }); return out;
    }
    const first = num(get(f, "FirstChar")), W = get(f, "Widths"), fd = get(f, "FontDescriptor"), miss = num(get(fd, "MissingWidth")); out.flags = num(get(fd, "Flags"));
    let scale = 1; if (sub === "/Type3" && !out.base) out.base = String(get(fd, "FontName") || get(f, "Name") || "").replace(/^\//, "");
    if (sub === "/Type3") scale = num(ctx.lookup(get(f, "FontMatrix").get(0)), 0.001) * 1000;
    const enc = get(f, "Encoding"), map = {}; let baseEnc = enc instanceof PDFName ? enc.toString().slice(1) : enc instanceof PDFDict && get(enc, "BaseEncoding") ? get(enc, "BaseEncoding").toString().slice(1) : "StandardEncoding";
    if (/symbol/i.test(out.base) && !enc) baseEnc = "Symbol"; if (/dingbats/i.test(out.base) && !enc) baseEnc = "ZapfDingbats";
    Object.assign(map, codeMaps[baseEnc] || codeMaps.StandardEncoding);
    const diff = enc instanceof PDFDict ? get(enc, "Differences") : null; if (diff) { let c = 0; for (let k = 0; k < diff.size(); k++) { const v = ctx.lookup(diff.get(k)); if (v instanceof PDFNumber) c = v.asNumber(); else map[c++] = glyphUni(v.toString().slice(1).replace(/#([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))); } }
    let width;
    if (W instanceof PDFArray) { const w = []; for (let k = 0; k < W.size(); k++) w.push(num(ctx.lookup(W.get(k)))); width = (c) => (c >= first && c - first < w.length ? w[c - first] : miss) * scale; }
    else { const s = /times|serif/i.test(out.base) ? "Times" : /cour/i.test(out.base) ? "Courier" : "Helvetica", b = /bold/i.test(out.base), it = /ital|obli/i.test(out.base); const std = StdFont.load(s === "Times" ? `Times-${b ? (it ? "BoldItalic" : "Bold") : it ? "Italic" : "Roman"}` : `${s}${b || it ? "-" : ""}${b ? "Bold" : ""}${it ? "Oblique" : ""}`); width = (c) => { const u = map[c]; if (!u) return 0; try { return std.getWidthOfGlyph(Encodings.WinAnsi.encodeUnicodeCodePoint(u.codePointAt(0)).name) || 0; } catch (e) { return 0; } }; }
    Object.assign(out, { bad: false, width, uni: (c) => (umap && umap[c]) || map[c] || null });
  } catch (e) { out.bad = true; }
  return out;
}

const plain = (c) => (c && /[\ufb00-\ufb06]/.test(c) ? c.normalize("NFKC") : c); // ligature symbols → letters

// ── run the instructions ──────────────────────────────────────────────────────
const SHOW = new Set(["Tj", "TJ", "'", '"']), COLOR = new Set(["g", "rg", "k", "sc", "scn"]);

// Every letter on the page → glyphs[], each knowing its place on the page and in the stream.
export function readPage(doc, page, pageNo, fonts) {
  const ctx = doc.context, streams = [], glyphs = [], seenForms = new Map();
  const walk = (src, res, base, ref, depth, gs0) => {
    const sid = streams.length, ops = tokenize(src), st = { sid, src, ops, res, ref, pageNo }; streams.push(st);
    const resFont = (name) => { const fd = ctx.lookup(res && res.get(N("Font"))); return fd ? fd.get(N(name)) : null; };
    let g = { ctm: base, fill: null, cs: null, font: null, fname: "", size: 0, Tc: 0, Tw: 0, Tz: 1, TL: 0, Ts: 0, Tr: 0, ...(gs0 || {}), ctm: base }, stack = [], Tm = [1, 0, 0, 1, 0, 0], Tlm = Tm; const spans = [];
    const next = (x, y) => { Tlm = mul([1, 0, 0, 1, x, y], Tlm); Tm = Tlm; };
    ops.forEach((o, oi) => {
      const a = o.args, k = o.op;
      if (k === "q") stack.push({ ...g }); else if (k === "Q") { if (stack.length) g = stack.pop(); }
      else if (k === "cm") g.ctm = mul(a, g.ctm);
      else if (k === "BT") { Tm = [1, 0, 0, 1, 0, 0]; Tlm = Tm; }
      else if (k === "Tf") { g.fname = a[0] && a[0].n; g.size = a[1]; const r = resFont(g.fname); g.font = r ? readFont(doc, r, fonts) : null; }
      else if (k === "Tc") g.Tc = a[0]; else if (k === "Tw") g.Tw = a[0]; else if (k === "Tz") g.Tz = a[0] / 100; else if (k === "TL") g.TL = a[0]; else if (k === "Ts") g.Ts = a[0]; else if (k === "Tr") g.Tr = a[0];
      else if (k === "Td") next(a[0], a[1]); else if (k === "TD") { g.TL = -a[1]; next(a[0], a[1]); } else if (k === "Tm") { Tm = a.slice(0, 6); Tlm = Tm; } else if (k === "T*") next(0, -g.TL);
      else if (k === "cs") { g.cs = src.slice(o.start, o.end); g.fill = g.cs; } else if (COLOR.has(k)) g.fill = (k[0] === "s" && g.cs ? g.cs + " " : "") + src.slice(o.start, o.end);
      else if (k === "gs") { const e = ctx.lookup((ctx.lookup(res && res.get(N("ExtGState"))) || { get() {} }).get(N(a[0] && a[0].n))); if (e && e.get(N("Font"))) g.font = null; }
      else if (k === "BDC" || k === "BMC") spans.push({ oi, at: k === "BDC" && a[1] && a[1].d ? /\/ActualText/.test(a[1].d) : false }); else if (k === "EMC") spans.pop();
      else if (k === "Do") {
        const xr = (ctx.lookup(res && res.get(N("XObject"))) || { get() {} }).get(N(a[0] && a[0].n)), x = ctx.lookup(xr);
        if (x instanceof PDFStream && String(x.dict.get(N("Subtype"))) === "/Form" && depth < 4) {
          const key = String(xr); seenForms.set(key, (seenForms.get(key) || 0) + 1);
          const M = ctx.lookup(x.dict.get(N("Matrix"))), m = M ? [0, 1, 2, 3, 4, 5].map((q) => num(ctx.lookup(M.get(q)))) : [1, 0, 0, 1, 0, 0];
          walk(streamText(x), ctx.lookup(x.dict.get(N("Resources"))) || res, mul(m, g.ctm), xr, depth + 1, { ...g });
        }
      } else if (SHOW.has(k)) {
        if (k === "'" || k === '"') { if (k === '"') { g.Tw = a[0]; g.Tc = a[1]; } next(0, -g.TL); }
        const parts = k === "TJ" ? a[0] || [] : [a[k === '"' ? 2 : 0]], f = g.font;
        o.state = { ...g, Tm, Tlm }; o.glyphs = 0;
        parts.forEach((p) => {
          if (typeof p === "number") { Tm = mul([1, 0, 0, 1, (-p / 1000) * g.size * g.Tz, 0], Tm); return; }
          const s = (p && p.s) || "", step = f && f.two ? 2 : 1;
          for (let c = 0; c + step <= s.length; c += step) {
            const code = step === 2 ? (s.charCodeAt(c) << 8) | s.charCodeAt(c + 1) : s.charCodeAt(c), w = f ? f.width(code) : 500;
            const adv = ((w / 1000) * g.size + g.Tc + (step === 1 && code === 32 ? g.Tw : 0)) * g.Tz, M = mul(Tm, g.ctm), P = mul([1, 0, 0, 1, 0, g.Ts], M), E = mul([1, 0, 0, 1, (w / 1000) * g.size * g.Tz, g.Ts], M);
            const span = spans.find((q) => q.at);
            glyphs.push({ sid, oi, gi: o.glyphs++, code, raw: s.slice(c, c + step), ch: f && !f.bad ? plain(f.uni(code)) : null, x: P[4], y: P[5], x1: E[4], lin: [M[0], M[1], M[2], M[3]], size: Math.abs(g.size * Math.hypot(M[2], M[3])), adv, font: f, fname: g.fname, fs: g.size, Tc: g.Tc, Tz: g.Tz, Ts: g.Ts, Tr: g.Tr, fill: g.fill || "0 g", span: span ? span.oi : -1 });
            Tm = mul([1, 0, 0, 1, adv, 0], Tm);
          }
        });
        o.after = Tm;
      }
    });
    st.open = stack.length;
  };
  const C = ctx.lookup(page.node.get(N("Contents"))), list = C instanceof PDFArray ? Array.from({ length: C.size() }, (_, k) => ctx.lookup(C.get(k))) : C ? [C] : [];
  walk(list.map(streamText).join("\n"), page.node.Resources(), [1, 0, 0, 1, 0, 0], null, 0, null);
  streams.forEach((s) => { s.reused = s.ref ? seenForms.get(String(s.ref)) > 1 : false; });
  return { streams, glyphs };
}
