// Stage engine: advances a ticket until it stops (port of services/pipeline.py).
// Document reading and invoice-type classification happened when the demo data was captured; re-runs
// keep the extracted values and re-apply every business check against the current mock EBS state.
import { DAY, addDays, iso, isoDate, parseTs } from "./clock";
import { deriveCoding, validateCoding } from "./coding";
import { matchInvoice } from "./matching";
import { postTicket } from "./posting";
import { allApproved, route } from "./approvals";
import { fmtNum, mostCommon } from "./util";
import { classifyInvoiceType } from "./classifier";
import { discoverPo } from "./poAssist";
import {
  entities, entity, entityByOu, invoicesForVendor, matchVendor, normInvoiceNo, normName, openPeriod, po as findPo, rule,
  history as refHistory, similarity, site as findSite, sites, terms as findTerms, threshold, vendor as findVendor, vendorRules,
} from "./refdata";
import {
  addFlag, audit, meta, notify, overridden, raiseException, roundApprovals, setMeta, setStatus, userEmail,
} from "./workflow";

const PO_STAGES = ["ENRICH", "VALIDATION", "VENDOR", "DUPLICATE", "MATCH", "PRE_POST", "POST"];
const NONPO_STAGES = ["ENRICH", "VALIDATION", "VENDOR", "DUPLICATE", "CODING", "APPROVAL", "PRE_POST", "POST"];
const KEY_FIELDS = ["vendor_name", "invoice_number", "invoice_date", "amount", "currency"];
const INACTIVE = new Set(["REJECTED", "SPLIT", "DONE"]);
const STOP = "STOP";
const NEXT = "NEXT";

export const stagesFor = (t) => (t.po_type === "PO" ? PO_STAGES : NONPO_STAGES);

export function run(c, t, start = null) {
  let stage = start ?? t.stage ?? "ENRICH";
  for (let i = 0; i < 20; i++) {
    if (!stagesFor(t).includes(stage)) stage = "VENDOR";
    t.stage = stage;
    if (STAGE_FUNCS[stage](c, t) === STOP) return t;
    const order = stagesFor(t);
    const idx = order.includes(stage) ? order.indexOf(stage) : 0;
    if (idx + 1 >= order.length) return t;
    stage = order[idx + 1];
  }
  return t;
}

/** Re-run a ticket from the stage that failed (after an exception is resolved). */
export function reenter(c, t, actor) {
  const stage = t.failed_stage ?? t.stage ?? "ENRICH";
  t.failed_stage = null;
  audit(c, actor, "REENTER", t, { stage });
  if (["EXCEPTION", "VENDOR_HOLD"].includes(t.status)) t.status = "NEW";
  return run(c, t, stage);
}

export function syncHeaderFromFields(t) {
  const g = (k) => t.fields?.[k]?.value ?? null;
  t.invoice_number = g("invoice_number");
  t.invoice_date = g("invoice_date");
  t.amount = g("amount");
  t.currency = (g("currency") || "USD").toUpperCase();
  t.po_number = g("po_number") || null;
  t.payment_terms = g("payment_terms");
  t.due_date = g("due_date");
}

function entityFromBillTo(c, billTo) {
  const b = (billTo || "").toLowerCase();
  if (!b) return null;
  let best = null;
  for (const e of entities(c.db)) {
    for (const a of e.bill_to_aliases ?? []) {
      if (b.includes(a) && (!best || a.length > best[1])) best = [e.code, a.length];
    }
  }
  return best ? best[0] : null;
}

const sameVendor = (t, o) => (t.vendor_id ? o.vendor_id === t.vendor_id : o.vendor_name === t.vendor_name);
const olderOthers = (c, t) => c.db.tickets.filter((o) => o.id !== t.id && o.kind === "INVOICE" && sameVendor(t, o)
  && !INACTIVE.has(o.status) && (o.created_at ?? "") <= (t.created_at ?? "") && o.id !== t.parent_id);

// ---- ENRICH ---------------------------------------------------------------------------------------
function stageEnrich(c, t) {
  syncHeaderFromFields(t);
  let f = t.fields ?? {};
  let [vendor, score] = matchVendor(c.db, f.vendor_name?.value, f.remit_to?.value);
  let [po] = findPo(c.db, t.po_number);
  const poField = { ...(f.po_number ?? {}) };
  if (!po && poField.source !== "USER" && !meta(t, "po_discovery_off")) {
    // PO-guided extraction: find the PO anywhere on the invoice by checking candidates against EBS POs
    const hit = discoverPo(c.db, t.doc_text ?? "", vendor && score >= 0.85 ? vendor.vendor_id : null);
    if (hit) {
      f = { ...f, po_number: { value: hit.po_number, confidence: 0.95, source: "ebs_po_match", original: poField.value ?? null, passed: true } };
      t.fields = f;
      t.po_number = hit.po_number;
      [po] = findPo(c.db, t.po_number);
      audit(c, "system", "PO_FOUND_IN_EBS", t, { po: hit.po_number, read_as: poField.value ?? null, score: hit.score });
    }
  }
  if (po && (!vendor || score < 0.85)) {
    const pv = findVendor(c.db, po.vendor_id);
    if (pv && (!vendor || vendor.vendor_id !== pv.vendor_id) && score < 0.85) {
      // header facts come from the confirmed EBS PO, not the scan
      vendor = pv;
      score = Math.max(score, f.po_number?.source !== "ebs_po_match" ? 0.9 : 0.85);
    }
  }
  const pf = f.po_number ?? {};
  if (po && vendor && po.vendor_id === vendor.vendor_id && score >= 0.85 && (pf.confidence ?? 0) < 0.9 && !["USER", "ebs_po_match"].includes(pf.source)) {
    f = { ...f, po_number: { ...pf, confidence: 0.95, source: "ebs_po_confirmed", passed: true } };
  }
  if (po && po.currency && (f.currency?.confidence ?? 0) < 0.9 && f.currency?.source !== "USER") {
    f = { ...f, currency: { value: po.currency, confidence: 0.95, source: "ebs_po" } };
    t.currency = po.currency;
  }
  t.vendor_id = vendor ? vendor.vendor_id : null;
  t.vendor_name = vendor ? vendor.vendor_name : f.vendor_name?.value ?? null;
  if (f.vendor_name) f = { ...f, vendor_name: { ...f.vendor_name, ebs_match: score, ebs_vendor_id: t.vendor_id } };
  t.fields = f;

  t.po_type = t.po_number ? "PO" : "NON_PO";
  // invoice type: document title, then keywords; PO invoices take the category from EBS history (AP-FR-08)
  const title = meta(t, "title", "");
  let itype = ({ "PAYMENT REQUEST FORM": "PRF", "CHECK REQUEST": "CHECK_REQUEST", "PREPAYMENT INVOICE": "PREPAYMENT" })[title]
    ?? classifyInvoiceType(`${t.vendor_name}\n${t.doc_text ?? ""}`);
  if (vendor?.vendor_type === "ONE_TIME" && itype === "STANDARD") itype = "PRF";
  if (vendor?.vendor_type === "INTERCOMPANY") itype = "INTERCOMPANY";
  if (t.po_type === "PO" && t.vendor_id) {
    const hist = refHistory(c.db).filter((h) => h.vendor_id === t.vendor_id && h.po_number && h.invoice_type).map((h) => h.invoice_type);
    if (hist.length) {
      const histType = mostCommon(hist);
      if (histType !== itype) audit(c, "system", "CATEGORY_FROM_HISTORY", t, { extracted: itype, history: histType });
      itype = histType;
    }
  }
  if (!meta(t, "invoice_type_confirmed")) t.invoice_type = itype;

  let ent = null;
  if (po) ent = entityByOu(c.db, po.ou_id)?.code ?? null;
  if (!ent && meta(t, "allocations", []).length) ent = meta(t, "allocations")[0].entity;
  if (!ent) ent = entityFromBillTo(c, f.bill_to?.value);
  if (!ent && vendor) {
    const ous = [...new Set(sites(c.db, vendor.vendor_id).filter((s) => s.status === "ACTIVE").map((s) => s.ou_id))];
    if (ous.length === 1) ent = entityByOu(c.db, ous[0])?.code ?? null;
  }
  if (!meta(t, "entity_confirmed")) t.entity = ent;
  const e = entity(c.db, t.entity);
  if (e && ["AP", "CATHX"].includes(t.queue)) t.queue = e.queue ?? "AP";

  t.priority_vendor = Boolean(t.vendor_id && (rule(c.db, "priority_vendors").vendor_ids ?? []).includes(t.vendor_id));
  if (t.priority_vendor) addFlag(t, "PRIORITY_VENDOR");

  if (vendor && t.entity) {
    const s = sites(c.db, vendor.vendor_id).find((x) => e && String(x.ou_id) === e.ou_id);
    if (s) {
      t.payment_method = s.payment_method;
      if (!t.payment_terms) t.payment_terms = s.payment_terms;
    }
  }
  if (t.invoice_date && !t.due_date && t.payment_terms) {
    const tm = findTerms(c.db, t.payment_terms);
    if (tm) t.due_date = addDays(t.invoice_date, Number(tm.due_days));
  }
  if (!t.gl_date || !meta(t, "gl_date_overridden")) {
    t.gl_date = t.invoice_date && openPeriod(c.db, t.invoice_date) ? t.invoice_date : isoDate(c.now);
  }
  if (t.invoice_number && !overridden(t, "EXACT_DUPLICATE")) {
    const dup = exactDuplicate(c, t);
    if (dup) {
      raiseException(c, t, "DUPLICATE", "EXACT_DUPLICATE", dup, "ENRICH");
      return STOP;
    }
  }
  return NEXT;
}

function exactDuplicate(c, t) {
  const n = normInvoiceNo(t.invoice_number);
  for (const o of olderOthers(c, t)) {
    if (normInvoiceNo(o.invoice_number) === n && o.amount !== null && t.amount !== null && Math.abs(o.amount - t.amount) < 0.01) {
      return `Exact duplicate of ticket ${o.number} (same vendor, invoice number and amount)`;
    }
  }
  if (t.vendor_id) {
    for (const i of invoicesForVendor(c.db, t.vendor_id)) {
      if (normInvoiceNo(i.invoice_num) === n && Math.abs(Number(i.amount) - (t.amount ?? 0)) < 0.01) {
        return `Exact duplicate of EBS invoice ${i.invoice_num} (id ${i.invoice_id}, ${i.payment_status})`;
      }
    }
  }
  return null;
}

// ---- VALIDATION -----------------------------------------------------------------------------------
function completeness(c, t) {
  if ((t.amount === null || t.amount === undefined || t.amount === 0) && !overridden(t, "MISSING_AMOUNT")) {
    raiseException(c, t, "MISSING_DATA", "MISSING_AMOUNT", "Invoice amount could not be found", "VALIDATION");
    return false;
  }
  if (!t.invoice_number && !overridden(t, "MISSING_INVOICE_NUMBER")) {
    let msg = "Invoice number is missing";
    if (["UTILITY", "PRF", "CHECK_REQUEST"].includes(t.invoice_type)) {
      const acct = t.fields?.account_number?.value || t.vendor_id || "PRF";
      const sugg = `${acct}-${(t.invoice_date || isoDate(c.now)).replace(/-/g, "")}`;
      setMeta(t, "suggested_invoice_number", sugg);
      msg += ` (${t.invoice_type}). Suggested number per Zeus convention: ${sugg}`;
    }
    raiseException(c, t, "MISSING_DATA", "MISSING_INVOICE_NUMBER", msg, "VALIDATION");
    return false;
  }
  if (!t.invoice_date) {
    raiseException(c, t, "MISSING_DATA", "MISSING_INVOICE_DATE", "Invoice date is missing", "VALIDATION");
    return false;
  }
  if (t.invoice_date > isoDate(c.now + DAY) && !overridden(t, "FUTURE_DATED")) {
    raiseException(c, t, "MISSING_DATA", "FUTURE_DATED", `Invoice is future-dated (${t.invoice_date})`, "VALIDATION");
    return false;
  }
  return true;
}

function stageValidation(c, t) {
  const conf = rule(c.db, "confidence");
  const source = meta(t, "source_type", "pdf_native");
  if (t.validated_by) return completeness(c, t) ? NEXT : STOP;
  if ((conf.always_review_sources ?? []).includes(source)) {
    const note = meta(t, "quality_note");
    setMeta(t, "review_reason", `${source} document - fields keyed/confirmed by a person${note ? `. ${note}` : ""}`);
    setStatus(c, t, "VALIDATION_PENDING");
    return STOP;
  }
  if (!completeness(c, t)) return STOP;
  const fields = { ...(t.fields ?? {}) };
  const needed = [...KEY_FIELDS, ...(t.po_type === "PO" ? ["po_number"] : [])];
  const failing = [];
  for (const name of needed) {
    const fv = { ...(fields[name] ?? { value: null, confidence: 0 }) };
    let ok = ![null, undefined, ""].includes(fv.value) && (fv.confidence ?? 0) >= threshold(c.db, name);
    if (name === "vendor_name") ok = ok && (fv.ebs_match ?? 0) >= 0.9;
    if (name === "po_number") ok = ok && findPo(c.db, t.po_number)[0] !== null;
    fv.passed = ok;
    fields[name] = fv;
    if (!ok) failing.push(name);
  }
  t.fields = fields;
  const reasons = [];
  if (conf.mode === "REVIEW_ALL") reasons.push("review-all mode (threshold calibration)");
  if ((conf.always_review_invoice_types ?? []).includes(t.invoice_type)) reasons.push(`${t.invoice_type} always reviewed`);
  if (failing.length) reasons.push(`low confidence or not matched to EBS: ${failing.join(", ")}`);
  if (reasons.length) {
    setMeta(t, "review_reason", reasons.join("; "));
    setStatus(c, t, "VALIDATION_PENDING");
    return STOP;
  }
  t.auto_passed = true;
  t.validated_by = "system";
  t.validated_at = c.ts;
  audit(c, "system", "AUTO_VALIDATED", t, { rule: "P1 confidence + EBS match" });
  return NEXT;
}

// ---- VENDOR -----------------------------------------------------------------------------------------
function stageVendor(c, t) {
  if (!t.vendor_id && t.vendor_name) {
    const [v] = matchVendor(c.db, t.vendor_name, t.fields?.remit_to?.value);
    if (v) { t.vendor_id = v.vendor_id; t.vendor_name = v.vendor_name; }
  }
  if (!t.vendor_id) {
    if (!meta(t, "vendor_request_sent")) {
      notify(c, "vendormaster@zeusinc.com", `Vendor master request: ${t.vendor_name}`,
        `Ticket ${t.number} holds an invoice from '${t.vendor_name}' (remit to: ${t.fields?.remit_to?.value ?? null}) which is not in EBS. Please create the vendor; `
        + "The invoice is released automatically on the next EBS sync.", "VENDOR_MASTER_REQUEST", t.id);
      setMeta(t, "vendor_request_sent", true);
    }
    raiseException(c, t, "VENDOR", "VENDOR_NOT_FOUND", `Vendor '${t.vendor_name}' not found in EBS - vendor master request raised`, "VENDOR");
    return STOP;
  }
  const v = findVendor(c.db, t.vendor_id);
  if (t.queue === "VENDOR_MASTER") t.queue = entity(c.db, t.entity)?.queue ?? "AP";
  if (v.status === "PENDING") {
    raiseException(c, t, "VENDOR", "VENDOR_PENDING", `Vendor ${v.vendor_name} creation is pending approval in EBS`, "VENDOR");
    return STOP;
  }
  if (v.status !== "ACTIVE" && !overridden(t, "VENDOR_INACTIVE")) {
    raiseException(c, t, "VENDOR", "VENDOR_INACTIVE", `Vendor ${v.vendor_name} is inactive in EBS`, "VENDOR");
    return STOP;
  }
  if (t.po_type === "PO" && findPo(c.db, t.po_number)[0] === null) {
    raiseException(c, t, "MATCHING", "PO_NOT_FOUND", `PO ${t.po_number} not found in EBS open PO data (missing or incorrect PO#)`, "VENDOR");
    return STOP;
  }
  const e = entity(c.db, t.entity);
  if (!e) {
    raiseException(c, t, "GL_MAPPING", "ENTITY_UNKNOWN", "Operating unit could not be determined (bill-to / PO / vendor site)", "VENDOR");
    return STOP;
  }
  const [po] = findPo(c.db, t.po_number);
  const active = sites(c.db, t.vendor_id).filter((s) => String(s.ou_id) === e.ou_id && s.status === "ACTIVE");
  const s = (po && active.find((x) => x.site_id === po.vendor_site_id)) || active[0] || null;
  if (!s) {
    raiseException(c, t, "VENDOR", "NO_SITE_FOR_OU", `Vendor has no active site for ${e.name}`, "VENDOR");
    return STOP;
  }
  t.vendor_site_id = s.site_id;
  t.payment_method = s.payment_method;
  if (!t.payment_terms) t.payment_terms = s.payment_terms;
  const remit = t.fields?.remit_to?.value;
  if (remit && s.remit_to && !overridden(t, "REMIT_TO_MISMATCH") && similarity(normName(remit), normName(s.remit_to)) < 0.6) {
    raiseException(c, t, "VENDOR", "REMIT_TO_MISMATCH", `Remit-to on invoice '${remit}' differs from EBS site '${s.remit_to}' - verify bank/remit details`, "VENDOR");
    return STOP;
  }
  if (["WIRE", "CREDIT_CARD"].includes(t.payment_method)) addFlag(t, `PAYMENT_METHOD_${t.payment_method}`);
  const vt = v.vendor_type ?? "STANDARD";
  if (vt !== "STANDARD") addFlag(t, `VENDOR_TYPE_${vt}`);
  if (vt === "FOREIGN" && s.currency && t.currency !== s.currency && !overridden(t, "CURRENCY_MISMATCH")) {
    raiseException(c, t, "VENDOR", "CURRENCY_MISMATCH", `Invoice currency ${t.currency} differs from vendor site currency ${s.currency}`, "VENDOR");
    return STOP;
  }
  if (t.currency !== (e.currency ?? "USD")) addFlag(t, "FOREIGN_CURRENCY");
  for (const r of vendorRules(c.db, t.vendor_id)) {
    if (r.rule === "PACKING_SLIP_REQUIRED" && !(t.supporting_docs ?? []).includes("PACKING_SLIP") && !overridden(t, "PACKING_SLIP_MISSING")) {
      raiseException(c, t, "VENDOR_RULE", "PACKING_SLIP_MISSING", r.note, "VENDOR");
      return STOP;
    }
    if (r.rule === "SPECIAL_HANDLING" && !overridden(t, "SPECIAL_HANDLING")) {
      raiseException(c, t, "VENDOR_RULE", "SPECIAL_HANDLING", r.note, "VENDOR");
      return STOP;
    }
  }
  if (t.doc_type === "CREDIT_MEMO" && !overridden(t, "CREDIT_REF")) {
    const orig = t.fields?.original_invoice?.value;
    const found = orig && invoicesForVendor(c.db, t.vendor_id).some((i) => normInvoiceNo(i.invoice_num) === normInvoiceNo(orig));
    if (!found) {
      raiseException(c, t, "CREDIT_NOTE", "CREDIT_REF", `Credit memo must reference an original EBS invoice (${orig || "none quoted"} not found)`, "VENDOR");
      return STOP;
    }
    setMeta(t, "credit_applies_to", orig);
  }
  return NEXT;
}

// ---- DUPLICATE --------------------------------------------------------------------------------------
function stageDuplicate(c, t) {
  const cfg = rule(c.db, "duplicates");
  const n = normInvoiceNo(t.invoice_number);
  if (!overridden(t, "DUPLICATE")) {
    for (const o of olderOthers(c, t)) {
      if (cfg.cross_entity === false && o.entity !== t.entity) continue;
      if (n && normInvoiceNo(o.invoice_number) === n) {
        const where = o.entity !== t.entity ? "another entity" : "the same entity";
        raiseException(c, t, "DUPLICATE", "DUPLICATE", `Invoice number already on ticket ${o.number} (${where})`, "DUPLICATE");
        return STOP;
      }
    }
    for (const i of invoicesForVendor(c.db, t.vendor_id ?? "")) {
      if (n && normInvoiceNo(i.invoice_num) === n) {
        const codeMsg = i.payment_status === "PAID" ? "already PAID" : `${i.status}`;
        raiseException(c, t, "DUPLICATE", "DUPLICATE", `Invoice number exists in EBS (invoice id ${i.invoice_id}, ${codeMsg})`, "DUPLICATE");
        return STOP;
      }
    }
  }
  if (!overridden(t, "PROBABLE_DUPLICATE") && t.amount && t.invoice_date) {
    const d0 = parseTs(t.invoice_date);
    const win = Number(cfg.probable_same_amount_days ?? 45);
    const cands = [
      ...olderOthers(c, t).filter((o) => o.amount === t.amount).map((o) => [o.invoice_number, o.invoice_date, `ticket ${o.number}`]),
      ...invoicesForVendor(c.db, t.vendor_id ?? "").filter((i) => Math.abs(Number(i.amount) - t.amount) < 0.01)
        .map((i) => [i.invoice_num, i.invoice_date, `EBS invoice ${i.invoice_id} (${i.payment_status})`]),
    ];
    for (const [num, dt, where] of cands) {
      const days = dt ? Math.abs(Math.round((parseTs(dt) - d0) / DAY)) : null;
      if (dt && days <= win && normInvoiceNo(num) !== n) {
        if (["UTILITY", "RENT", "SUBSCRIPTION_GYM", "INSURANCE"].includes(t.invoice_type) && days >= 25) continue;
        raiseException(c, t, "DUPLICATE", "PROBABLE_DUPLICATE", `Same vendor and amount with a different invoice number (${num}) on ${where}`, "DUPLICATE");
        return STOP;
      }
    }
  }
  return NEXT;
}

// ---- MATCH ------------------------------------------------------------------------------------------
function stageMatch(c, t) {
  const res = matchInvoice(c, t);
  res.issues = res.issues.filter((i) => !overridden(t, i.code));
  if (res.status === "VARIANCE" && !res.issues.length) {
    res.status = res.lines.some((r) => ["RECEIPT_SHORT", "NO_RECEIPT"].includes(r.status)) ? "RECEIPT_WAIT" : "MATCHED";
  }
  if (res.status === "RECEIPT_WAIT" && overridden(t, "RECEIPT_MISSING")) res.status = "MATCHED";
  t.match_result = res;
  if (res.entity_ou) {
    const e = entityByOu(c.db, res.entity_ou);
    if (e) { t.entity = e.code; t.queue = e.queue ?? "AP"; }
  }
  if (["ERROR", "VARIANCE"].includes(res.status)) {
    const [first, ...rest] = res.issues;
    for (const i of rest) raiseException(c, t, i.category, i.code, i.message, "MATCH");
    raiseException(c, t, first.category, first.code, first.message, "MATCH");
    if (first.category === "MATCHING" && res.buyer) {
      notify(c, userEmail(c, res.buyer), `PO match exception ${t.number} - PO ${t.po_number}`,
        `${res.issues.map((i) => i.message).join("\n")}\nPlease respond on AP ticket ${t.number}.`, "BUYER_NOTIFICATION", t.id);
    }
    return STOP;
  }
  if (res.status === "RECEIPT_WAIT") {
    const cfg = rule(c.db, "receipt_wait");
    if (!t.receipt_wait_until) {
      const until = c.now + cfg.wait_days * DAY;
      t.receipt_wait_until = iso(until);
      const [po] = findPo(c.db, t.po_number);
      const recips = [...new Set([...po.lines.map((l) => l.receiver).filter(Boolean), ...(po.buyer ? [po.buyer] : [])])].sort();
      const emails = recips.map((u) => c.db.users.find((x) => x.username === u)?.email).filter(Boolean);
      const untilText = new Date(until).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).replace(/ /g, "-");
      notify(c, emails.length ? emails : recips, `Goods receipt missing: PO ${t.po_number} (${t.number})`,
        `Invoice ${t.invoice_number} from ${t.vendor_name} is waiting for a goods receipt on PO ${t.po_number}. `
        + `Please post the receipt in EBS by ${untilText}; after that the invoice moves to the 'receipt missing' exception queue.`, "RECEIPT_REQUEST", t.id);
      audit(c, "system", "RECEIPT_WAIT_STARTED", t, { until: t.receipt_wait_until });
    }
    if (c.now >= parseTs(t.receipt_wait_until)) {
      raiseException(c, t, "RECEIPT_MISSING", "RECEIPT_MISSING", `No goods receipt after ${cfg.wait_days} days for PO ${t.po_number}`, "MATCH");
      return STOP;
    }
    setStatus(c, t, "RECEIPT_WAIT");
    return STOP;
  }
  t.receipt_wait_until = null;
  t.approval_route = { status: "AUTO", reason: "PO invoice matched within tolerance (PO approved at creation)" };
  audit(c, "system", "MATCHED", t, { match_type: res.match_type, lines: res.lines.length });
  return NEXT;
}

// ---- CODING + APPROVAL ------------------------------------------------------------------------------
function stageCoding(c, t) {
  if (!t.entity) {
    raiseException(c, t, "GL_MAPPING", "ENTITY_UNKNOWN", "Entity could not be determined", "CODING");
    return STOP;
  }
  if (!meta(t, "coding_confirmed")) t.coding = deriveCoding(c, t);
  const dists = t.coding.map((d) => ({ ...d }));
  const issues = validateCoding(c, dists);
  t.coding = dists;
  if (dists.some((d) => d.fixed_asset)) addFlag(t, "FIXED_ASSET");
  if (new Set(dists.map((d) => d.entity)).size > 1) addFlag(t, "MULTI_ENTITY");
  if (issues.length) {
    const [first, ...rest] = issues;
    for (const i of rest) raiseException(c, t, "GL_MAPPING", i.code, i.message, "CODING");
    raiseException(c, t, "GL_MAPPING", first.code, first.message, "CODING");
    return STOP;
  }
  if (!meta(t, "coding_confirmed") && dists.some((d) => d.source === "AI_SUGGESTION")) {
    setMeta(t, "review_reason", "AI-suggested GL coding needs user confirmation");
    setStatus(c, t, "CODING_REVIEW");
    return STOP;
  }
  return NEXT;
}

function stageApproval(c, t) {
  if (allApproved(c, t)) return NEXT;
  if (roundApprovals(c, t).some((a) => ["PENDING", "WAITING"].includes(a.status))) {
    setStatus(c, t, "APPROVAL_PENDING");
    return STOP;
  }
  const r = route(c, t);
  if (r.status === "AUTO") return NEXT;
  if (r.status === "NO_ROUTE") {
    raiseException(c, t, "APPROVAL", "NO_APPROVAL_ROUTE", "No approval matrix row matches this invoice", "APPROVAL");
    return STOP;
  }
  if (r.status === "SOD_CONFLICT") {
    raiseException(c, t, "APPROVAL", "SOD_CONFLICT", `Approver ${r.approver} validated this invoice and has no delegate (segregation of duties)`, "APPROVAL");
    return STOP;
  }
  setStatus(c, t, "APPROVAL_PENDING");
  return STOP;
}

// ---- PRE_POST + POST --------------------------------------------------------------------------------
function stagePrePost(c, t) {
  const v = findVendor(c.db, t.vendor_id);
  const s = findSite(c.db, t.vendor_site_id);
  const errs = [];
  if (!v || v.status !== "ACTIVE") errs.push(["VENDOR", "PRE_POST_VENDOR", "Vendor is not active in EBS"]);
  if (!s || s.status !== "ACTIVE") errs.push(["VENDOR", "PRE_POST_SITE", "Supplier site is not active"]);
  if (!openPeriod(c.db, t.gl_date)) errs.push(["POSTING", "GL_PERIOD_CLOSED", `GL date ${t.gl_date} is not in an open period`]);
  if (t.payment_terms && !findTerms(c.db, t.payment_terms)) errs.push(["MISSING_DATA", "INVALID_TERMS", `Payment terms '${t.payment_terms}' do not exist in EBS`]);
  if (!t.payment_method) errs.push(["VENDOR", "NO_PAYMENT_METHOD", "No payment method on supplier site"]);
  if (t.po_type === "PO") {
    const [po] = findPo(c.db, t.po_number);
    if (!po || po.status !== "OPEN") errs.push(["MATCHING", "PO_CLOSED", "PO is no longer open"]);
    const total = Math.round((t.lines ?? []).reduce((sum, ln) => sum + Number(ln.amount ?? 0), 0) * 100) / 100;
    if ((t.lines ?? []).length && Math.abs(total - (t.amount ?? 0)) > rule(c.db, "tolerances").header_total_abs && !overridden(t, "TOTAL_MISMATCH")) {
      errs.push(["MATCHING", "TOTAL_MISMATCH", `Lines total ${fmtNum(total)} does not equal invoice amount ${fmtNum(t.amount)}`]);
    }
  } else {
    const coded = Math.round((t.coding ?? []).reduce((sum, d) => sum + Number(d.amount ?? 0), 0) * 100) / 100;
    const tax = Math.round((t.lines ?? []).filter((ln) => ln.line_type === "TAX").reduce((sum, ln) => sum + Number(ln.amount ?? 0), 0) * 100) / 100;
    if (Math.abs(coded + tax - (t.amount ?? 0)) > 0.01 && !overridden(t, "TOTAL_MISMATCH")) {
      errs.push(["GL_MAPPING", "TOTAL_MISMATCH", `Distributions ${fmtNum(coded + tax)} do not equal invoice amount ${fmtNum(t.amount)}`]);
    }
    for (const ent of new Set((t.coding ?? []).map((d) => d.entity))) {
      if (ent === t.entity) continue;
      const e = entity(c.db, ent);
      if (e && !sites(c.db, t.vendor_id).some((x) => String(x.ou_id) === e.ou_id && x.status === "ACTIVE")) {
        errs.push(["VENDOR", "NO_SITE_FOR_OU", `Multi-entity split: vendor has no active site for ${e.name}`]);
      }
    }
  }
  if (errs.length) {
    const [first, ...rest] = errs;
    for (const [cat, code, msg] of rest) raiseException(c, t, cat, code, msg, "PRE_POST");
    raiseException(c, t, ...first, "PRE_POST");
    return STOP;
  }
  setStatus(c, t, "READY_TO_POST");
  return NEXT;
}

function stagePost(c, t) {
  postTicket(c, t);
  return STOP;
}

const STAGE_FUNCS = {
  ENRICH: stageEnrich, VALIDATION: stageValidation, VENDOR: stageVendor, DUPLICATE: stageDuplicate, MATCH: stageMatch,
  CODING: stageCoding, APPROVAL: stageApproval, PRE_POST: stagePrePost, POST: stagePost,
};
