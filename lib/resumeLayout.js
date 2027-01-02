// lib/resumeLayout.js — one interface over the Word and PDF resume editors.
//   kindOf(b64)            "pdf" | "docx" | null
//   readResume(b64)        { kind, hash, blocks: [{ id, text, list, editable, ai, max, min }], avoid }
//   editResume(b64, edits) { b64, kind, done, skipped } — edits is { blockId: new text }
import crypto from "crypto";
import { readDocx, editDocx } from "./docxLayout";
import { readPdf, editPdf } from "./pdfLayout";

const bytesOf = (b64) => Buffer.from(String(b64 || ""), "base64");
export const resumeHash = (b64) => crypto.createHash("sha256").update(String(b64 || "")).digest("hex");
export function kindOf(b64) {
  const head = bytesOf(String(b64 || "").slice(0, 1400)).toString("latin1");
  return head.startsWith("PK\u0003\u0004") ? "docx" : head.slice(0, 1024).includes("%PDF-") ? "pdf" : null;
}

export async function readResume(b64) {
  const kind = kindOf(b64); if (!kind) throw new Error("unsupported file");
  const r = await (kind === "pdf" ? readPdf : readDocx)(bytesOf(b64));
  for (const b of r.blocks) if (!b.max) { b.max = Math.round(b.text.length * 1.12) + 6; b.min = Math.round(b.text.length * 0.75); }
  return { kind, hash: resumeHash(b64), blocks: r.blocks, avoid: r.avoid || "" };
}

export async function editResume(b64, edits) {
  const kind = kindOf(b64); if (!kind) throw new Error("unsupported file");
  const r = await (kind === "pdf" ? editPdf : editDocx)(bytesOf(b64), edits || {});
  return { kind, b64: Buffer.from(r.bytes).toString("base64"), done: r.done, skipped: r.skipped };
}

// Keep only { id: text } pairs of sane size, whatever the browser sent.
export function cleanEdits(e) {
  const out = {}; if (!e || typeof e !== "object") return out;
  for (const [k, v] of Object.entries(e).slice(0, 400)) if (/^(p\d{1,5}|\d{1,3}\.\d{1,5})$/.test(k) && typeof v === "string" && v.trim()) out[k] = v.slice(0, 4000);
  return out;
}
export const plainText = (blocks, edits) => blocks.map((b) => (b.list ? "• " : "") + ((edits && edits[b.id]) || b.text).replace(/\t/g, "  ")).join("\n");
