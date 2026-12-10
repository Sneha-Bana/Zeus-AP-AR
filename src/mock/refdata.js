// Read helpers over the mock EBS data and the active business rules (ports of refdata.py and rules.py).

const SUFFIX = /\b(inc|incorporated|llc|l\.l\.c|co|corp|corporation|company|ltd|limited|plc|lp|llp|the)\b\.?/gi;

export function normName(s) {
  return (s || "").toLowerCase().replace(/&/g, " and ").replace(SUFFIX, " ").replace(/[^a-z0-9]+/g, " ").trim();
}

export function normInvoiceNo(s) {
  return (s || "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^0+/, "");
}

/** Similarity 0..1 (character bigram Dice coefficient) - stands in for difflib's ratio. */
export function similarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const grams = (s) => {
    const m = new Map();
    for (let i = 0; i < s.length - 1; i++) m.set(s.slice(i, i + 2), (m.get(s.slice(i, i + 2)) ?? 0) + 1);
    return m;
  };
  const ga = grams(a);
  const gb = grams(b);
  let inter = 0;
  for (const [g, n] of ga) inter += Math.min(n, gb.get(g) ?? 0);
  const total = a.length - 1 + (b.length - 1);
  return total > 0 ? (2 * inter) / total : 0;
}

// ---- rules ---------------------------------------------------------------------------------------
export function rule(db, type) {
  return db.rules.find((r) => r.rule_type === type && r.status === "ACTIVE")?.data ?? {};
}
export const entities = (db) => rule(db, "entities").entities ?? [];
export const entity = (db, code) => entities(db).find((e) => e.code === code) ?? null;
export const entityByOu = (db, ou) => entities(db).find((e) => e.ou_id === String(ou)) ?? null;
export const entityByPrefix = (db, p) => entities(db).find((e) => e.gl_prefix === p) ?? null;
export const vendorRules = (db, vid) => (rule(db, "vendor_rules").rules ?? []).filter((r) => r.vendor_id === vid);
export function threshold(db, field) {
  const c = rule(db, "confidence");
  return Number(c.fields?.[field] ?? c.default_threshold ?? 0.9);
}

// ---- EBS reference data --------------------------------------------------------------------------
export const vendor = (db, id) => db.ebs.vendors.find((v) => v.vendor_id === id) ?? null;
export const sites = (db, vid) => db.ebs.vendor_sites.filter((s) => s.vendor_id === vid);
export const site = (db, sid) => db.ebs.vendor_sites.find((s) => s.site_id === sid) ?? null;
export const terms = (db, name) => (db.ebs.payment_terms ?? []).find((t) => t.name.toLowerCase() === (name || "").toLowerCase()) ?? null;
export const invoicesForVendor = (db, vid) => db.ebs.invoices.filter((i) => i.vendor_id === vid);

export function receivedQty(db, poNumber, lineNum) {
  return db.ebs.receipts.filter((r) => r.po_number === poNumber && r.line_num === lineNum).reduce((s, r) => s + r.quantity, 0);
}

/** PO with quantity_received filled from receipts (like the EBS shipment view); blanket releases as PO-n. */
export function po(db, poNumber) {
  if (!poNumber) return [null, null];
  const withReceipts = (p) => ({ ...p, lines: p.lines.map((l) => ({ ...l, quantity_received: receivedQty(db, p.po_number, l.line_num) })) });
  const num = poNumber.trim().toUpperCase();
  const found = db.ebs.pos.find((p) => p.po_number.toUpperCase() === num);
  if (found) return [withReceipts(found), null];
  const m = num.match(/^(.+)-(\d+)$/);
  if (m) {
    const p = db.ebs.pos.find((x) => x.po_number.toUpperCase() === m[1]);
    if (p && p.type === "BLANKET") {
      const rel = (p.releases ?? []).find((r) => Number(r.release_num) === Number(m[2])) ?? null;
      return [withReceipts(p), rel];
    }
  }
  return [null, null];
}

export function periodFor(db, d) {
  return d ? db.ebs.gl_periods.find((p) => p.start <= d && d <= p.end) ?? null : null;
}
export const openPeriod = (db, d) => periodFor(db, d)?.status === "OPEN";

export function matchVendor(db, name, remitTo) {
  const n = normName(name);
  if (!n) return [null, 0];
  let best = null;
  let score = 0;
  for (const v of db.ebs.vendors) {
    for (const cand of [v.vendor_name, ...(v.aliases ?? [])]) {
      const s = similarity(n, normName(cand));
      if (s > score) { best = v; score = s; }
    }
  }
  if (best && remitTo && score < 0.9) {
    for (const s of sites(db, best.vendor_id)) {
      if (normName(s.remit_to) && similarity(normName(remitTo), normName(s.remit_to)) > 0.8) score = Math.max(score, 0.9);
    }
  }
  score = Math.round(score * 1000) / 1000;
  return score >= 0.72 ? [best, score] : [null, score];
}

export function segmentValues(db) {
  const out = { cost_center: new Set(), account: new Set(), project: new Set() };
  for (const c of db.ebs.gl_combinations) {
    const [, cc, acct, proj] = c.split("-");
    out.cost_center.add(cc); out.account.add(acct); out.project.add(proj);
  }
  return out;
}

/** EBS posting history as of the last reference-data sync. */
export const history = (db) => db.ref_history ?? db.ebs.history ?? [];
