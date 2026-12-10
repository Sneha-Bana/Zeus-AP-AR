// EBS posting (port of services/posting.py) and the mock EBS Payables interface (adapters/ebs.py MockEBS).
import documents from "./data/documents.json";
import { MINUTE_MS } from "./util";
import { iso, isoDate } from "./clock";
import { deriveLine } from "./coding";
import { entity, rule, sites } from "./refdata";
import { audit, nextId, notify, raiseException, setMeta, setStatus } from "./workflow";

const TYPE_CODES = { CREDIT_MEMO: "CREDIT", DEBIT_MEMO: "DEBIT" };
const REQUIRED_HEADER = ["source", "ou_id", "invoice_num", "invoice_type_lookup_code", "invoice_date", "gl_date",
  "vendor_id", "vendor_site_id", "invoice_amount", "invoice_currency_code", "lines", "batch_name"];

class TransportError extends Error {}

function batchName(c, ent) {
  const e = entity(c.db, ent) ?? {};
  const group = e.batch_group ?? ent;
  return [`AP-${group}-${isoDate(c.now).replace(/-/g, "")}`, group];
}

function buildPayloads(c, t) {
  const itype = TYPE_CODES[t.doc_type] ?? (t.invoice_type === "PREPAYMENT" ? "PREPAYMENT" : "STANDARD");
  const byEntity = new Map();
  const push = (ent, row) => byEntity.set(ent, [...(byEntity.get(ent) ?? []), row]);
  if (t.po_type === "PO") {
    const e = entity(c.db, t.entity);
    const ml = Object.fromEntries((t.match_result?.lines ?? []).map((m) => [m.invoice_line, m]));
    for (const ln of t.lines ?? []) {
      const row = { line_number: ln.line_no, line_type_lookup_code: ln.line_type ?? "ITEM", amount: Math.round(Number(ln.amount ?? 0) * 100) / 100, description: ln.description };
      if ((ln.line_type ?? "ITEM") === "ITEM") {
        const m = ml[ln.line_no] ?? {};
        Object.assign(row, { po_number: t.match_result?.release ? t.po_number.replace(/-[^-]*$/, "") : t.po_number,
          po_release_num: t.match_result?.release ?? null, po_line_number: m.po_line, quantity_invoiced: m.quantity ?? ln.quantity, unit_price: ln.unit_price });
      } else if (["FREIGHT", "MISCELLANEOUS"].includes(ln.line_type)) {
        row.dist_code_combination = deriveLine(c, t, ln.description || "freight", e?.gl_prefix ?? "21").combo;
      }
      push(t.entity, row);
    }
  } else {
    let n = 0;
    for (const d of t.coding ?? []) {
      n += 1;
      push(d.entity, { line_number: n, line_type_lookup_code: (d.description ?? "").toLowerCase() === "freight" ? "FREIGHT" : "ITEM",
        amount: Math.round(Number(d.amount) * 100) / 100, description: d.description, dist_code_combination: d.combo, asset_flag: d.fixed_asset ? "Y" : "N" });
    }
    for (const ln of t.lines ?? []) {
      if (ln.line_type === "TAX") {
        n += 1;
        push(t.entity, { line_number: n, line_type_lookup_code: "TAX", amount: Math.round(Number(ln.amount) * 100) / 100, description: "Tax" });
      }
    }
  }
  const multi = byEntity.size > 1;
  return [...byEntity.entries()].map(([ent, lines]) => {
    const e = entity(c.db, ent) ?? {};
    let siteId = t.vendor_site_id;
    if (ent !== t.entity) siteId = sites(c.db, t.vendor_id).find((s) => String(s.ou_id) === e.ou_id && s.status === "ACTIVE")?.site_id ?? null;
    const [bname, group] = batchName(c, ent);
    return {
      source: "DLPM", ticket_number: t.number, ou_id: e.ou_id, entity: ent,
      invoice_num: multi ? `${t.invoice_number}-${ent}` : t.invoice_number, invoice_type_lookup_code: itype, dlpm_invoice_type: t.invoice_type,
      invoice_date: t.invoice_date, gl_date: t.gl_date, vendor_id: t.vendor_id, vendor_site_id: siteId,
      invoice_amount: Math.round(lines.reduce((s, x) => s + x.amount, 0) * 100) / 100, invoice_currency_code: t.currency,
      terms_name: t.payment_terms, terms_date: t.invoice_date, payment_method_code: t.payment_method, po_number: t.po_number,
      description: `AP ${t.number} ${t.invoice_type ?? ""}`.trim(), batch_name: bname, batch_group: group, lines,
      attachment: { filename: t.document_name, category: "Invoice Internal" },
    };
  });
}

// ---- mock EBS Payables Open Interface ---------------------------------------------------------------
function ebsNext(ebs, name, start) {
  ebs.seq = ebs.seq ?? {};
  ebs.seq[name] = (ebs.seq[name] ?? start) + 1;
  return ebs.seq[name];
}

function ebsValidate(ebs, p) {
  const errs = [];
  const v = ebs.vendors.find((x) => x.vendor_id === p.vendor_id);
  const s = ebs.vendor_sites.find((x) => x.site_id === p.vendor_site_id);
  if (!v || v.status !== "ACTIVE") errs.push("INACTIVE VENDOR");
  if (!s || s.status !== "ACTIVE" || String(s.ou_id) !== String(p.ou_id)) errs.push("INVALID SUPPLIER SITE");
  const period = ebs.gl_periods.find((x) => x.start <= p.gl_date && p.gl_date <= x.end);
  if (!period || period.status !== "OPEN") errs.push("ACCT DATE NOT IN OPEN PD");
  if (ebs.invoices.some((i) => i.vendor_id === p.vendor_id && i.invoice_num.toUpperCase() === p.invoice_num.toUpperCase() && String(i.ou_id) === String(p.ou_id))) {
    errs.push("DUPLICATE INVOICE NUMBER");
  }
  const combos = new Set(ebs.gl_combinations);
  for (const ln of p.lines) {
    if (ln.po_number) {
      const po = ebs.pos.find((x) => x.po_number === ln.po_number);
      if (!po || po.status !== "OPEN") errs.push(`INVALID PO NUM line ${ln.line_number}`);
    } else if (ln.dist_code_combination && !combos.has(ln.dist_code_combination)) {
      errs.push(`INVALID DISTRIBUTION ACCT line ${ln.line_number}`);
    }
  }
  const total = Math.round(p.lines.reduce((s, ln) => s + Number(ln.amount), 0) * 100) / 100;
  if (Math.abs(total - Number(p.invoice_amount)) > 0.01) errs.push("LINE TOTAL DOES NOT MATCH INVOICE AMOUNT");
  return errs;
}

function ebsHolds(ebs, p) {
  const holds = [];
  for (const ln of p.lines) {
    if (!ln.po_number || !ln.po_line_number) continue;
    const po = ebs.pos.find((x) => x.po_number === ln.po_number);
    const pl = po?.lines.find((x) => x.line_num === ln.po_line_number);
    if (!pl) continue;
    pl.quantity_billed = Math.round((Number(pl.quantity_billed ?? 0) + Number(ln.quantity_invoiced ?? 0)) * 10000) / 10000;
    const rec = ebs.receipts.filter((r) => r.po_number === po.po_number && r.line_num === pl.line_num).reduce((s, r) => s + r.quantity, 0);
    if (pl.match_option === "3-WAY" && pl.quantity_billed > rec + 1e-6) {
      holds.push({ hold_code: "QTY REC", reason: `Quantity billed exceeds quantity received (line ${pl.line_num})`, released: false });
    }
    if (ln.unit_price && Number(ln.unit_price) > pl.unit_price * 1.05) {
      holds.push({ hold_code: "PRICE", reason: `Invoice price exceeds PO price (line ${pl.line_num})`, released: false });
    }
  }
  return holds;
}

function ebsBatch(c, p) {
  const ebs = c.db.ebs;
  let b = ebs.batches.find((x) => x.batch_name === p.batch_name);
  if (!b) {
    b = { batch_id: String(ebsNext(ebs, "batch_id", 9000)), batch_name: p.batch_name, batch_group: p.batch_group, ou_ids: [],
      invoice_count: 0, control_total: 0, created_at: c.ts };
    ebs.batches.push(b);
  }
  if (!b.ou_ids.includes(String(p.ou_id))) b.ou_ids.push(String(p.ou_id));
  b.invoice_count += 1;
  b.control_total = Math.round((b.control_total + Number(p.invoice_amount)) * 100) / 100;
  return b;
}

/** Posted lines become EBS posting history (read by GL coding and invoice typing after the next sync). */
function ebsHistory(ebs, p) {
  ebs.history = ebs.history ?? [];
  for (const ln of p.lines) {
    if (ln.dist_code_combination) {
      ebs.history.push({ vendor_id: p.vendor_id, description: ln.description ?? "", combo: ln.dist_code_combination,
        invoice_type: p.dlpm_invoice_type ?? null, po_number: null, date: p.invoice_date });
    } else if (ln.po_number) {
      ebs.history.push({ vendor_id: p.vendor_id, description: ln.description ?? "", combo: null,
        invoice_type: p.dlpm_invoice_type ?? null, po_number: ln.po_number, date: p.invoice_date });
    }
  }
}

function ebsPostInvoice(c, p) {
  const ebs = c.db.ebs;
  ebs.sim = ebs.sim ?? { fail_next_posts: 0 };
  if ((ebs.sim.fail_next_posts ?? 0) > 0) {
    ebs.sim.fail_next_posts -= 1;
    throw new TransportError("OIC endpoint unavailable (simulated HTTP 503)");
  }
  const missing = REQUIRED_HEADER.filter((k) => [null, undefined, ""].includes(p[k]) || (Array.isArray(p[k]) && !p[k].length));
  if (missing.length) return { status: "REJECTED", error_type: "STRUCTURAL", errors: [`Missing required field(s): ${missing.join(", ")}`] };
  const errors = ebsValidate(ebs, p);
  if (errors.length) return { status: "REJECTED", error_type: "DATA", errors };
  const invId = String(ebsNext(ebs, "invoice_id", 500000));
  const holds = ebsHolds(ebs, p);
  const batch = ebsBatch(c, p);
  const inv = {
    invoice_id: invId, invoice_num: p.invoice_num, vendor_id: p.vendor_id, vendor_site_id: p.vendor_site_id, ou_id: p.ou_id,
    invoice_date: p.invoice_date, gl_date: p.gl_date, amount: p.invoice_amount, currency: p.invoice_currency_code,
    invoice_type: p.invoice_type_lookup_code, po_number: p.po_number, terms: p.terms_name, source: p.source, batch_name: batch.batch_name,
    status: holds.length ? "NEEDS REVALIDATION" : "VALIDATED", payment_status: "UNPAID", holds, attachments: [], lines: p.lines,
    external_ref: p.ticket_number, created_at: c.ts,
  };
  ebs.invoices.push(inv);
  ebsHistory(ebs, p);
  return { status: "SUCCESS", invoice_id: invId, invoice_num: inv.invoice_num, batch_name: batch.batch_name, ebs_status: inv.status, holds };
}

function ebsAttach(c, invoiceId, filename, bytes) {
  const inv = c.db.ebs.invoices.find((i) => i.invoice_id === invoiceId);
  if (inv) inv.attachments.push({ filename, bytes, category: "Invoice Internal", entity: "AP_INVOICES" });
}

const documentSize = (c, key) => (key ? documents[key]?.size ?? c.db.uploads?.[key]?.size ?? 0 : 0);

// ---- posting ------------------------------------------------------------------------------------------
function recordBatch(c, name, p) {
  let b = c.db.batches.find((x) => x.name === name);
  if (!b) {
    b = { id: nextId(c.db, "batches"), name, group: p.batch_group, date: isoDate(c.now), count: 0, total: 0 };
    c.db.batches.push(b);
  }
  b.count = (b.count ?? 0) + 1;
  b.total = Math.round(((b.total ?? 0) + Number(p.invoice_amount)) * 100) / 100;
}

function addAttempt(c, t, attempt, fields) {
  c.db.postings.push({ id: nextId(c.db, "postings"), ticket_id: t.id, attempt, at: c.ts, status: "SUCCESS", error_type: null, response: null,
    resolution_status: "N/A", next_retry_at: null, ...fields });
}

export function postTicket(c, t) {
  const cfg = rule(c.db, "integration");
  setStatus(c, t, "POSTING");
  const done = new Set((t.extraction_meta?.ebs_invoices ?? []).map((p) => p.entity));
  const payloads = buildPayloads(c, t).filter((p) => !done.has(p.entity));
  const attemptNo = c.db.postings.filter((p) => p.ticket_id === t.id).length + 1;
  for (const p of payloads) {
    let r;
    try {
      r = ebsPostInvoice(c, p);
    } catch (e) {
      if (!(e instanceof TransportError)) throw e;
      const errors = c.db.postings.filter((a) => a.ticket_id === t.id && a.error_type === "TRANSPORT");
      const retry = errors.length < cfg.max_retries;
      const nxt = retry ? iso(c.now + cfg.retry_interval_minutes * MINUTE_MS) : null;
      addAttempt(c, t, attemptNo, { status: "ERROR", error_type: "TRANSPORT", response: { error: e.message }, next_retry_at: nxt,
        resolution_status: retry ? "RETRYING" : "OPEN" });
      audit(c, "system", "POST_ERROR", t, { error: e.message, retry });
      if (retry) {
        setMeta(t, "next_retry_at", nxt);
        setStatus(c, t, "POSTING_RETRY");
      } else {
        notify(c, cfg.support_email, `AP Automation posting failed after ${cfg.max_retries} retries: ${t.number}`, `Ticket ${t.number}: ${e.message}`, "SUPPORT_ALERT", t.id);
        raiseException(c, t, "POSTING", "POSTING_TRANSPORT", `EBS/OIC unavailable after ${cfg.max_retries} retries: ${e.message}`, "POST");
      }
      return;
    }
    if (r.status !== "SUCCESS") {
      addAttempt(c, t, attemptNo, { status: "REJECTED", error_type: r.error_type, response: r, resolution_status: "OPEN" });
      audit(c, "system", "POST_REJECTED", t, r);
      raiseException(c, t, "POSTING", `EBS_${r.error_type ?? "DATA"}`, `Payables Open Interface rejected ${p.invoice_num}: ${(r.errors ?? []).join("; ")}`, "POST");
      return;
    }
    addAttempt(c, t, attemptNo, { response: r });
    ebsAttach(c, r.invoice_id, t.document_name || `${t.number}.pdf`, documentSize(c, t.doc_key));
    const posted = [...(t.extraction_meta?.ebs_invoices ?? []),
      { entity: p.entity, invoice_id: r.invoice_id, invoice_num: r.invoice_num, batch_name: r.batch_name, holds: r.holds ?? [], amount: p.invoice_amount }];
    setMeta(t, "ebs_invoices", posted);
    recordBatch(c, r.batch_name, p);
    audit(c, "system", "POSTED", t, { invoice_id: r.invoice_id, batch: r.batch_name, entity: p.entity });
  }
  const posted = t.extraction_meta?.ebs_invoices ?? [];
  for (const a of c.db.postings) {
    if (a.ticket_id === t.id && ["OPEN", "RETRYING"].includes(a.resolution_status)) a.resolution_status = "RESOLVED";
  }
  t.ebs_invoice_id = posted.map((x) => x.invoice_id).join(",");
  t.ebs_invoice_num = posted.map((x) => x.invoice_num).join(", ");
  t.ebs_batch = [...new Set(posted.map((x) => x.batch_name))].sort().join(", ");
  const holds = posted.flatMap((x) => x.holds ?? []);
  t.ebs_holds = holds;
  t.ebs_status = holds.length ? "NEEDS REVALIDATION" : "VALIDATED";
  t.payment_status = "UNPAID";
  t.posted_at = c.ts;
  if (holds.length) {
    setStatus(c, t, "POSTED_ON_HOLD");
    raiseException(c, t, "COMPLIANCE", "EBS_HOLD", "EBS placed hold(s): " + holds.map((h) => `${h.hold_code} - ${h.reason}`).join("; "), "POST");
    t.status = "POSTED_ON_HOLD";
  } else {
    setStatus(c, t, "CLOSED");
  }
}
