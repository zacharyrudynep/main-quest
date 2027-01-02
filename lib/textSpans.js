// lib/textSpans.js — works out which original character each character of a reworded line
// "comes from", so the new text can borrow that character's styling (bold lead-ins, colors,
// links…). Shared by the Word and PDF resume editors.
const TOK = /\s+|[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu;
export const tokens = (s) => String(s).match(TOK) || [];

// → array the length of `b`; entry = index into `a` to borrow from, or -1 when `a` is empty.
// `usual(i)` (optional) says whether a[i] has the line's most common style; used for pure insertions.
export function donors(a, b, usual) {
  const A = tokens(a), B = tokens(b), n = A.length, m = B.length, out = new Array(b.length).fill(-1);
  if (!a.length) return out;
  const pos = []; { let p = 0; for (const t of A) { pos.push(p); p += t.length; } }
  const W = m + 1, L = new Uint16Array((n + 1) * W);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    L[i * W + j] = A[i] === B[j] ? L[(i + 1) * W + j + 1] + 1 : Math.max(L[(i + 1) * W + j], L[i * W + j + 1]);
  let i = 0, j = 0, q = 0;
  const gap = (i1, i2, j1, j2) => { // old tokens i1..i2 were replaced by new tokens j1..j2
    for (let k = j1; k < j2; k++) {
      let src;
      if (i2 > i1) src = pos[i1 + Math.floor(((k - j1) * (i2 - i1)) / (j2 - j1))];
      else {
        const prev = i1 > 0 ? pos[i1] === undefined ? a.length - 1 : pos[i1] - 1 : 0, next = i1 < n ? pos[i1] : prev;
        src = usual && !usual(prev) && usual(next) ? next : prev;
      }
      for (let c = 0; c < B[k].length; c++) out[q++] = src;
    }
  };
  while (i < n || j < m) {
    const i1 = i, j1 = j;
    while (i < n && j < m && A[i] !== B[j]) { if (L[(i + 1) * W + j] >= L[i * W + j + 1]) i++; else j++; }
    if (i >= n || j >= m) { i = n; j = m; }
    gap(i1, i, j1, j);
    if (i < n && j < m) { for (let c = 0; c < B[j].length; c++) out[q++] = pos[i] + c; i++; j++; }
  }
  return out;
}

const BULLET = /^[\u2022\u25cf\u25aa\u25a0\u25e6\u2023\u27a2\u2013\u2014*o\uf0b7\uf0a7\u00b7-]\s+/;
// Is this a sentence worth rewording (a summary or an accomplishment), as opposed to a
// heading, a job title, a date line, contact details or a list of skills?
export function isProse(text) {
  const t = String(text || "").replace(BULLET, "").trim(), words = t.split(/\s+/);
  if (t.length < 38 || words.length < 6 || /[\t\n]/.test(t)) return false;
  if (/@|https?:|www\.|\.com\b|\.io\b|\(\d{3}\)|\d{3}[-. ]\d{4}/i.test(t)) return false;
  const letters = t.replace(/[^A-Za-z\u00c0-\u024f]/g, ""); if (!letters || letters.replace(/[^A-Z\u00c0-\u00de]/g, "").length / letters.length > 0.5) return false;
  const seps = (t.match(/[,|•·/;]/g) || []).length; if (seps >= 3 && seps / words.length > 0.28) return false; // skills list
  const lower = words.filter((w) => /^[a-z\u00df-\u00ff]/.test(w)).length;
  return lower / words.length > 0.4; // headings and titles are mostly capitalised words
}

// For showing changes: [{ text, added }] — the pieces of `b`, marking what isn't in `a`.
export function changes(a, b) {
  const A = tokens(a), B = tokens(b), n = A.length, m = B.length, W = m + 1, L = new Uint16Array((n + 1) * W), out = [];
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i * W + j] = A[i] === B[j] ? L[(i + 1) * W + j + 1] + 1 : Math.max(L[(i + 1) * W + j], L[i * W + j + 1]);
  const put = (text, added) => { const l = out[out.length - 1]; if (l && (l.added === added || !text.trim())) l.text += text; else out.push({ text, added }); };
  let i = 0, j = 0; while (j < m) { if (i < n && A[i] === B[j]) { put(B[j], false); i++; j++; } else if (i < n && L[(i + 1) * W + j] >= L[i * W + j + 1]) i++; else { put(B[j], true); j++; } }
  return out;
}
