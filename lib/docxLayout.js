// lib/docxLayout.js — rewords text inside a Word file without touching anything else.
// Only the letters inside existing <w:t> elements change. Every style, tab, bullet, link, table,
// text box and image stays exactly as it was, because that XML is never rewritten.
import JSZip from "jszip";
import { donors, isProse } from "./textSpans";

const esc = (t) => String(t).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const unesc = (t) => String(t).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

const TAG = /<w:p(?=[\s>/])[^>]*>|<\/w:p>|<w:pPr(?=[\s>/])[^>]*>|<\/w:pPr>|<w:pStyle [^>]*>|<w:numPr>|<w:rPr(?=[\s>/])[^>]*>|<\/w:rPr>|<w:r(?=[\s>])[^>]*>|<w:b(?=[\s/])[^>]*>|<w:t(?=[\s>/])[^>]*>|<w:tab\/>|<w:br(?=[\s/])[^>]*>|<w:cr\/>|<w:noBreakHyphen\/>|<mc:Fallback>|<\/mc:Fallback>/g;

// Paragraphs in reading order. Text belongs to its nearest paragraph, so a text box anchored
// inside a paragraph doesn't get mixed up with it.
function paragraphs(xml) {
  const out = [], stack = []; let inP = 0, inR = 0, bold = false, fallback = 0, m; TAG.lastIndex = 0;
  while ((m = TAG.exec(xml))) {
    const t = m[0], self = t.endsWith("/>"), cur = stack[stack.length - 1];
    if (/^<w:p[\s>/]/.test(t)) { if (!self) { const p = { atoms: [], style: "", list: false, fallback: fallback > 0 }; out.push(p); stack.push(p); } }
    else if (t === "</w:p>") stack.pop();
    else if (t === "<mc:Fallback>") fallback++;
    else if (t === "</mc:Fallback>") fallback--;
    else if (/^<w:pPr/.test(t)) { if (!self) inP++; }
    else if (t === "</w:pPr>") inP--;
    else if (!cur) continue;
    else if (/^<w:pStyle/.test(t)) cur.style = (t.match(/w:val="([^"]*)"/) || [])[1] || "";
    else if (t === "<w:numPr>") cur.list = true;
    else if (/^<w:rPr/.test(t)) { if (!self) inR++; }
    else if (t === "</w:rPr>") inR--;
    else if (inP) continue;
    else if (/^<w:r[\s>]/.test(t)) bold = false;
    else if (/^<w:b[\s/]/.test(t)) { if (inR) bold = !/w:val="(0|false|off)"/.test(t); }
    else if (/^<w:t[\s>/]/.test(t)) {
      if (self) continue;
      const from = m.index + t.length, to = xml.indexOf("</w:t>", from); if (to < 0) break;
      cur.atoms.push({ open: m.index, from, to, text: unesc(xml.slice(from, to)), bold }); TAG.lastIndex = to;
    } else if (/^<w:noBreak/.test(t)) cur.atoms.push({ text: "\u2011", fixed: true });
    else cur.atoms.push({ text: t === "<w:tab/>" ? "\t" : "\n", fixed: true });
  }
  out.forEach((p, i) => { p.id = "p" + i; p.text = p.atoms.map((a) => a.text).join(""); });
  return out;
}

const loadXml = async (bytes) => {
  const zip = await JSZip.loadAsync(bytes), f = zip.file("word/document.xml");
  if (!f) throw new Error("not a Word file");
  return { zip, xml: await f.async("string") };
};
const blocksOf = (paras) => paras.filter((p) => !p.fallback && p.text.trim()).map((p) => {
  const solid = p.atoms.filter((a) => !a.fixed && a.text.trim()), allBold = solid.length && solid.every((a) => a.bold);
  return { id: p.id, text: p.text, list: p.list, editable: true, ai: !allBold && !/heading|title/i.test(p.style) && isProse(p.text) };
});

export async function readDocx(bytes) { return { blocks: blocksOf(paragraphs((await loadXml(bytes)).xml)) }; }

// New text for each atom of one paragraph, or null if the fixed pieces (tabs, line breaks) don't line up.
function spread(atoms, next) {
  const cut = /([\t\n\u2011])/, want = next.split(cut), groups = [[]];
  for (const a of atoms) { if (a.fixed) groups.push(a, []); else groups[groups.length - 1].push(a); }
  // a literal tab or non-breaking hyphen inside a text atom would not line up either
  if (want.length !== groups.length) return null;
  const out = new Map();
  for (let g = 0; g < groups.length; g++) {
    if (g % 2) { if (groups[g].text !== want[g]) return null; continue; }
    const list = groups[g], old = list.map((a) => a.text).join(""), neu = want[g];
    if (old === neu) continue;
    if (!list.length) return null;
    const owner = []; list.forEach((a, k) => { for (let c = 0; c < a.text.length; c++) owner.push(k); });
    const boldLen = list.reduce((s, a) => s + (a.bold ? a.text.length : 0), 0), mostlyBold = boldLen * 2 > old.length;
    const d = donors(old, neu, (i) => list[owner[i]].bold === mostlyBold), parts = list.map(() => "");
    for (let c = 0; c < neu.length; c++) parts[d[c] < 0 ? 0 : owner[d[c]]] += neu[c];
    list.forEach((a, k) => out.set(a, parts[k]));
  }
  return out;
}

// edits: { paragraphId: newText } → { bytes, done: [ids], skipped: [{id, why}] }
export async function editDocx(bytes, edits) {
  const { zip, xml } = await loadXml(bytes), paras = paragraphs(xml), patches = [], done = [], skipped = [];
  const apply = (p, text) => {
    const r = spread(p.atoms, text); if (!r) return false;
    for (const [a, t] of r) patches.push([a.open, a.to, `<w:t xml:space="preserve">${esc(t)}`]);
    return true;
  };
  for (const p of paras) {
    const neu = edits[p.id]; if (p.fallback || typeof neu !== "string" || neu === p.text) continue;
    if (!neu.trim() || !apply(p, neu)) { skipped.push({ id: p.id, why: "layout" }); continue; }
    // text boxes are stored twice (new and old Word versions): keep the copy in step
    for (const f of paras) if (f.fallback && f.text === p.text) apply(f, neu);
    done.push(p.id);
  }
  let out = xml; for (const [from, to, t] of patches.sort((a, b) => b[0] - a[0])) out = out.slice(0, from) + t + out.slice(to);
  // Read the result back: every paragraph must say exactly what we meant it to say.
  const check = paragraphs(out);
  if (check.length !== paras.length) throw new Error("check failed");
  paras.forEach((p, i) => { if (!p.fallback && check[i].text !== (done.includes(p.id) ? edits[p.id] : p.text)) throw new Error("check failed"); });
  zip.file("word/document.xml", out);
  return { bytes: await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }), done, skipped };
}
