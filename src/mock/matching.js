// PO matching engine: line-level 3-way / 2-way match with tolerances (port of services/matching.py).
import { fmtG } from "./util";
import { entities, entityByOu, po as findPo, rule, similarity, vendor } from "./refdata";

const POSTED_LIKE = new Set(["READY_TO_POST", "POSTING_RETRY", "POSTED", "POSTED_ON_HOLD", "CLOSED"]);

/** Quantities billed by other tickets on the same PO that EBS does not know about yet. */
function inflight(c, t) {
  const known = new Set(c.db.ebs.invoices.map((i) => i.invoice_id));
  const out = {};
  for (const o of c.db.tickets) {
    if (o.po_number !== t.po_number || o.id === t.id || !POSTED_LIKE.has(o.status)) continue;
    if (o.ebs_invoice_id && known.has(o.ebs_invoice_id)) continue;
    for (const ml of o.match_result?.lines ?? []) {
      if (ml.po_line) out[ml.po_line] = (out[ml.po_line] ?? 0) + Number(ml.quantity ?? 0);
    }
  }
  return out;
}

function pickPoLine(invLine, poLines, used) {
  if (invLine.po_line) return poLines.find((p) => p.line_num === invLine.po_line) ?? null;
  if (poLines.length === 1) return poLines[0];
  let best = null;
  let score = 0;
  for (const p of poLines) {
    let s = similarity((invLine.description ?? "").toLowerCase(), `${p.item ?? ""} ${p.description}`.toLowerCase());
    if (invLine.unit_price && Math.abs(Number(invLine.unit_price) - p.unit_price) < 0.005) s += 0.3;
    if (used.has(p.line_num)) s -= 0.1;
    if (s > score) { best = p; score = s; }
  }
  return score >= 0.5 ? best : null;
}

export function matchInvoice(c, t) {
  const tol = rule(c.db, "tolerances");
  const issues = [];
  const res = { po_number: t.po_number, lines: [], issues, match_type: null };
  const [po, release] = findPo(c.db, t.po_number);
  if (!t.po_number) {
    issues.push({ code: "PO_MISSING", category: "MATCHING", message: "Invoice has no PO number" });
    return { ...res, status: "ERROR" };
  }
  if (!po) {
    issues.push({ code: "PO_NOT_FOUND", category: "MATCHING", message: `PO ${t.po_number} not found in EBS open PO data (missing or incorrect PO#)` });
    return { ...res, status: "ERROR" };
  }
  Object.assign(res, { po_type: po.type, po_status: po.status, buyer: po.buyer, release: release ? release.release_num : null,
    po_vendor_id: po.vendor_id, po_revision: po.revision ?? 0 });
  if (po.status !== "OPEN" || (release && (release.status ?? "OPEN") !== "OPEN")) {
    issues.push({ code: "PO_CLOSED", category: "MATCHING", message: `PO ${t.po_number} is ${po.status} - invoice after PO closure` });
    return { ...res, status: "ERROR" };
  }
  if (t.vendor_id && po.vendor_id !== t.vendor_id) {
    const v = vendor(c.db, po.vendor_id) ?? {};
    issues.push({ code: "PO_VENDOR_MISMATCH", category: "VENDOR", message: `Invoice vendor differs from PO vendor ${v.vendor_name ?? po.vendor_id}` });
    return { ...res, status: "ERROR" };
  }
  if (t.currency && po.currency && t.currency !== po.currency) {
    issues.push({ code: "CURRENCY_MISMATCH", category: "MATCHING", message: `Invoice currency ${t.currency} differs from PO currency ${po.currency}` });
  }
  let poLines = release ? release.lines : po.lines;
  if (release) {
    const base = Object.fromEntries(po.lines.map((pl) => [pl.line_num, pl]));
    poLines = poLines.map((rl) => ({ ...(base[rl.line_num] ?? {}), ...rl }));
  }
  const infl = inflight(c, t);
  const prefixes = new Set(entities(c.db).map((e) => e.gl_prefix));
  const used = new Set();
  const itemLines = (t.lines ?? []).filter((ln) => (ln.line_type ?? "ITEM") === "ITEM");
  if (!itemLines.length) issues.push({ code: "LINES_MISSING", category: "MATCHING", message: "No item lines found on invoice" });
  let receiptShort = false;
  const credit = t.doc_type === "CREDIT_MEMO";
  for (const ln of itemLines) {
    const pl = pickPoLine(ln, poLines, used);
    const qty = Math.abs(Number(ln.quantity ?? 0));
    const price = Math.abs(Number(ln.unit_price ?? 0));
    const row = { invoice_line: ln.line_no, description: ln.description, quantity: credit ? -qty : qty, unit_price: price, po_line: null, status: "OK", notes: [] };
    res.lines.push(row);
    if (!pl) {
      row.status = "NO_PO_LINE";
      issues.push({ code: "PO_LINE_NOT_FOUND", category: "MATCHING", line: ln.line_no,
        message: `Line ${ln.line_no} '${ln.description}' not found on PO ${t.po_number} open lines` });
      continue;
    }
    used.add(pl.line_num);
    const match3 = (pl.match_option ?? "3-WAY") === "3-WAY";
    res.match_type = match3 || res.match_type === "3-WAY" ? "3-WAY" : "2-WAY";
    const billed = Number(pl.quantity_billed ?? 0) + (infl[pl.line_num] ?? 0);
    const received = Number(pl.quantity_received ?? 0);
    const ordered = Number(pl.quantity);
    Object.assign(row, { po_line: pl.line_num, po_price: pl.unit_price, ordered, received, billed, match_option: pl.match_option ?? "3-WAY",
      ship_to: pl.ship_to, dist_account: pl.dist_account });
    if (pl.closed) {
      row.status = "PO_LINE_CLOSED";
      issues.push({ code: "PO_CLOSED", category: "MATCHING", line: ln.line_no, message: `PO line ${pl.line_num} is closed` });
      continue;
    }
    const prefix = String(pl.dist_account ?? "").split("-")[0];
    if (!prefixes.has(prefix)) {
      row.notes.push("PO GL entity invalid");
      issues.push({ code: "PO_GL_ENTITY", category: "GL_MAPPING", line: ln.line_no,
        message: `PO line GL ${pl.dist_account} does not belong to entity ${[...prefixes].sort().join(", ")}` });
    }
    if (credit) continue;
    if (pl.unit_price) {
      const varAmt = (price - pl.unit_price) * qty;
      const varPct = ((price - pl.unit_price) / pl.unit_price) * 100;
      row.price_variance = Math.round(varAmt * 100) / 100;
      if (varAmt > 0.005 && (varPct > tol.price_pct || varAmt > tol.price_abs)) {
        row.status = "PRICE_VARIANCE";
        issues.push({ code: "PRICE_VARIANCE", category: "MATCHING", line: ln.line_no,
          message: `Line ${ln.line_no}: price ${price.toFixed(2)} vs PO ${pl.unit_price.toFixed(2)} (${varPct.toFixed(1)}%, ${varAmt.toFixed(2)}) exceeds tolerance` });
      }
    }
    const remaining = ordered - billed;
    const qtol = Math.max((remaining * tol.qty_pct) / 100, tol.qty_abs);
    if (qty > remaining + qtol + 1e-6) {
      row.status = "OVER_BILLED";
      issues.push({ code: "OVER_BILLING", category: "MATCHING", line: ln.line_no,
        message: `Line ${ln.line_no}: invoiced ${fmtG(qty)} but only ${fmtG(remaining)} of ${fmtG(ordered)} left to bill on PO line ${pl.line_num}` });
      continue;
    }
    if (match3 && qty > received - billed + qtol + 1e-6) {
      receiptShort = true;
      row.status = received > 0 ? "RECEIPT_SHORT" : "NO_RECEIPT";
      row.notes.push(`received ${fmtG(received)}, already billed ${fmtG(billed)}`);
    }
  }
  const ent = entityByOu(c.db, po.ou_id) ?? {};
  if (ent.tax_line_check && !credit) {
    let expected = 0;
    for (const row of res.lines) {
      const pl = poLines.find((p) => p.line_num === row.po_line);
      if (pl) expected += row.quantity * row.unit_price * Number(pl.tax_rate ?? 0);
    }
    const actual = (t.lines ?? []).filter((ln) => ln.line_type === "TAX").reduce((s, ln) => s + Number(ln.amount ?? 0), 0);
    res.tax = { expected: Math.round(expected * 100) / 100, invoiced: Math.round(actual * 100) / 100 };
    if (expected > 0 && actual === 0) {
      issues.push({ code: "TAX_LINE_MISSING", category: "MATCHING", message: `Cathx invoice has no tax line; expected tax ${expected.toFixed(2)}` });
    } else if (expected > 0 && Math.abs(actual - expected) > Math.max((expected * tol.tax_pct) / 100, tol.tax_abs)) {
      issues.push({ code: "TAX_VARIANCE", category: "MATCHING", message: `Tax ${actual.toFixed(2)} differs from expected ${expected.toFixed(2)} beyond tolerance` });
    }
  }
  res.status = issues.length ? "VARIANCE" : receiptShort ? "RECEIPT_WAIT" : "MATCHED";
  res.entity_ou = po.ou_id;
  return res;
}
