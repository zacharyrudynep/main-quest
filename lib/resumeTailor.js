// lib/resumeTailor.js — asks the AI to reword only the sentences of a resume that are safe to
// reword, then keeps only the answers that are truthful and fit the user's own layout.
import { readResume, editResume, plainText } from "./resumeLayout";

const SYSTEM = `You are a professional resume editor tailoring a candidate's EXISTING resume to one job. You see the whole resume for context. Lines that start with a number in brackets, like [3], are the only ones you may reword.

STRICT RULES:
- Only rephrase and re-emphasize experience the candidate already shows. NEVER invent skills, tools, employers, titles, dates, numbers, metrics or accomplishments.
- Work in a requested keyword ONLY where the candidate's real experience honestly supports it. Otherwise leave it out.
- Every number in your version must already be in that same line.
- Each line has a length range in characters. Stay inside it: the new text replaces the old in the candidate's own design. Never exceed the upper number.
- If a line opens with a label such as "Combat:", keep the label exactly.
- Skip lines that are already right for the job. Changing 40-80% of the numbered lines is typical.
OUTPUT: only the lines you changed, one per line, as [number] new text. No markdown, bullets, quotes or commentary.`;

const nums = (t) => (String(t).match(/\d+(?:[.,]\d+)*/g) || []).map((n) => n.replace(/,/g, ""));
// A number the original line didn't have is an invented fact, unless it's part of a requested keyword ("UE5").
export function truthful(before, after, keywords) {
  const ok = new Set([...nums(before), ...(keywords || []).flatMap(nums)]);
  return nums(after).every((n) => ok.has(n));
}
const tidy = (t) => String(t).replace(/\*\*|__/g, "").replace(/^\s*[-•]\s+/, "").replace(/^["“](.*)["”]$/, "$1").replace(/\s+/g, " ").trim();
const parse = (text) => { const m = {}; for (const line of String(text).split(/\r?\n/)) { const x = line.match(/^\s*\[(\d+)\]\s*(.+)$/); if (x) m[+x[1]] = tidy(x[2]); } return m; };

// generate(system, user) → { ok, text, busy, … }. Returns null when this file can't be edited in place.
export async function tailorInPlace({ b64, jobBlock, keywords, generate }) {
  const began = Date.now(); let r; try { r = await readResume(b64); } catch (e) { return null; }
  const open = r.blocks.filter((b) => b.ai); if (open.length < 2) return null;
  const no = new Map(open.map((b, i) => [b.id, i + 1]));
  const view = r.blocks.map((b) => (no.has(b.id) ? `[${no.get(b.id)}] (${b.min || 40}-${b.max} characters) ${b.text}` : b.text)).join("\n");
  const avoid = r.avoid && r.avoid.length <= 45 ? `\n\nThis file's font is missing some letters. Avoid words that need any of these characters: ${r.avoid.split("").join(" ")}` : "";
  const g = await generate(SYSTEM, `${jobBlock}\n\nRESUME:\n${view}${avoid}`);
  if (!g.ok) return { failed: g };
  const edits = {}, take = (map, only) => { for (const b of open) { const t = map[no.get(b.id)]; if (!t || (only && !only.has(b.id))) continue; const clean = t.replace(/^\(\d+-\d+ characters\)\s*/, ""); if (clean && clean !== b.text && truthful(b.text, clean, keywords) && clean.length > b.text.length * 0.35) edits[b.id] = clean; } };
  take(parse(g.text)); if (!Object.keys(edits).length) return { failed: { ok: false, error: "the AI didn't return any changes" } };
  let out; try { out = await editResume(b64, edits); } catch (e) { return null; }
  // One more try for lines that didn't fit.
  if (out.skipped.length && Date.now() - began > 45000) for (const s of out.skipped) delete edits[s.id]; // no time left for a second try
  else if (out.skipped.length) {
    const bad = new Set(out.skipped.map((s) => s.id)), ask = open.filter((b) => bad.has(b.id)).map((b) => { const why = out.skipped.find((s) => s.id === b.id).why; return `[${no.get(b.id)}] ${why === "short" ? `Too short: write ${b.min}-${b.max}` : why === "letters" ? `Uses letters this font doesn't have: reword without them, up to ${b.max}` : `Too long: write at most ${Math.floor(b.max * 0.93)}`} characters.\nORIGINAL: ${b.text}\nYOURS: ${edits[b.id]}`; }).join("\n\n");
    for (const id of bad) delete edits[id];
    const g2 = await generate(SYSTEM, `${jobBlock}${avoid}\n\nThese lines did not fit the page. Rewrite each one to fit, keeping the same facts:\n\n${ask}`).catch(() => ({ ok: false }));
    if (g2 && g2.ok) { take(parse(g2.text), bad); try { out = await editResume(b64, edits); } catch (e) { return null; } for (const s of out.skipped) delete edits[s.id]; }
  }
  if (!Object.keys(edits).length) return { failed: { ok: false, error: "the changes didn't fit your layout" } };
  return { kind: r.kind, hash: r.hash, edits, blocks: r.blocks.map(({ id, text, list, editable, max }) => ({ id, text, list, editable, max })), resume: plainText(r.blocks, edits) };
}
