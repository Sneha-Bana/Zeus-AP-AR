// PO-guided extraction (port of services/po_assist.py): finds the PO number anywhere on the invoice by checking
// candidate numbers against EBS purchase orders. Only fills values the reader did not get from a clear label.
import { po as findPo } from "./refdata";

const CAND = /(?<![\w])([A-Z]{0,5}[-/]?\d[\d-]{2,14}\d)(?!\d)/gi;
const SPLIT = /(?<!\d)(\d{2,4})\s?[.\s]\s?(\d{2,4})(?!\d)/g; // OCR-split numbers: "400 .123", "400 123"
const PO_WORD = /\b(p\.?\s?[o0q]\.?|purchase\s*order|order\s*(?:no|number|#))/i;

function variants(raw) {
  const v = new Set([raw.trim(), raw.trim().toUpperCase()]);
  const compact = raw.trim().replace(/(?<=\d)[\s.]+(?=\d)/g, "");
  v.add(compact.toUpperCase());
  v.add(raw.replace(/\s/g, "").toUpperCase());
  const m = compact.toUpperCase().match(/^P[O0Q]?[-#:]?(\d{4,})$/);
  if (m) v.add(m[1]);
  if (/^\d+\.0+$/.test(compact)) v.add(compact.split(".")[0]);
  return [...v].filter(Boolean);
}

/** Best EBS PO referenced in the invoice text, or null when absent or ambiguous. */
export function discoverPo(db, text, vendorId) {
  if (!text) return null;
  const scores = new Map();
  const found = [...text.matchAll(CAND)].map((m) => [m.index, m[1]])
    .concat([...text.matchAll(SPLIT)].map((m) => [m.index, m[1] + m[2]]));
  for (const [start, raw] of found) {
    for (const cand of variants(raw)) {
      const [p, rel] = findPo(db, cand);
      if (!p) continue;
      const key = rel ? cand : p.po_number;
      let s = 1;
      if (vendorId && p.vendor_id === vendorId) s += 2;
      if (PO_WORD.test(text.slice(Math.max(0, start - 30), start))) s += 1.5;
      if (p.status === "OPEN") s += 0.5;
      scores.set(key, Math.max(scores.get(key) ?? 0, s));
    }
  }
  if (!scores.size) return null;
  const ranked = [...scores].sort((a, b) => b[1] - a[1]);
  const [best, s] = ranked[0];
  if (ranked.length > 1 && ranked[1][1] === s) return null; // two equally good POs: leave it to a person
  if (s < 2.5) return null; // needs the vendor's own PO or a PO label nearby
  const [p] = findPo(db, best);
  return { po_number: best, score: s, vendor_id: p.vendor_id, currency: p.currency ?? null, ou_id: p.ou_id };
}
