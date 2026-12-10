// User actions on tickets (port of services/actions.py plus split confirmation and reclassification).
import { addDays, iso, isoDate, parseTs } from "./clock";
import { decide, delegate as delegateStep } from "./approvals";
import { validateCoding } from "./coding";
import { fail } from "./errors";
import { reenter, run, syncHeaderFromFields } from "./pipeline";
import { openPeriod, rule } from "./refdata";
import {
  addOverride, audit, nextId, openExceptions, raiseException, resolveOpen, roundApprovals, setMeta, setStatus, ticketNumber, touch,
} from "./workflow";

const EDITABLE_HEADER = new Set(["invoice_type", "entity", "doc_type"]);
const OVERRIDE_ROLES = {
  DUPLICATE: ["supervisor"], MATCHING: ["buyer", "supervisor"], RECEIPT_MISSING: ["receiver", "buyer", "supervisor"],
  VENDOR_RULE: ["processor", "supervisor"], MISSING_DATA: ["processor", "supervisor"], VENDOR: ["supervisor"],
  CREDIT_NOTE: ["processor", "supervisor"], GL_MAPPING: ["supervisor"], POSTING: ["supervisor"], COMPLIANCE: ["supervisor"],
  APPROVAL: ["supervisor"], INTAKE: ["supervisor"],
};

export const hasRole = (user, ...roles) => roles.some((r) => (user?.roles ?? []).includes(r));
const actionError = (msg) => fail(400, msg);

export function updateFields(c, t, fields, lines, header) {
  if (["CLOSED", "REJECTED", "SPLIT", "POSTED", "POSTING"].includes(t.status)) actionError("Ticket can no longer be edited");
  const cur = { ...(t.fields ?? {}) };
  for (const [name, raw] of Object.entries(fields ?? {})) {
    let value = raw;
    const old = cur[name] ?? { value: null, confidence: 0 };
    if (String(old.value ?? "None") !== String(value ?? "None")) {
      c.db.corrections.push({ id: nextId(c.db, "corrections"), ticket_id: t.id, field: name, old: old.value === null || old.value === undefined ? null : String(old.value),
        new: value === null ? null : String(value), confidence: old.confidence ?? null, invoice_type: t.invoice_type, vendor_id: t.vendor_id,
        user: c.user.username, at: c.ts });
      audit(c, c.user.username, "FIELD_CORRECTED", t, { field: name, old: old.value ?? null, new: value });
      if (name === "amount" && value !== null && value !== "") {
        value = Number(value);
        if (Number.isNaN(value)) actionError("Invoice amount must be a number");
      }
      cur[name] = { ...old, value: value !== "" ? value : null, confidence: 1.0, source: "USER", passed: true };
    }
  }
  t.fields = cur;
  if (lines !== null && lines !== undefined) {
    audit(c, c.user.username, "LINES_EDITED", t, { before: (t.lines ?? []).length, after: lines.length });
    t.lines = lines.map((ln, i) => ({ ...ln, line_no: i + 1, confidence: 1.0 }));
  }
  for (const [k, v] of Object.entries(header ?? {})) {
    if (EDITABLE_HEADER.has(k) && v !== t[k]) {
      audit(c, c.user.username, "HEADER_CHANGED", t, { field: k, old: t[k], new: v });
      t[k] = v;
      setMeta(t, `${k}_confirmed`, true);
    }
  }
  touch(t);
  syncHeaderFromFields(t);
  return t;
}

export function confirmValidation(c, t) {
  if (!["VALIDATION_PENDING", "EXCEPTION", "VENDOR_HOLD"].includes(t.status)) actionError(`Ticket is ${t.status}; nothing to validate`);
  t.validated_by = c.user.username;
  t.validated_at = c.ts;
  touch(t);
  audit(c, c.user.username, "VALIDATED", t, {});
  if (t.status === "VALIDATION_PENDING") {
    t.status = "NEW";
    return run(c, t, "ENRICH");
  }
  return t;
}

/** AP-FR-11: during month-end close (first N working days) the GL date may be set to the prior month. */
export function overrideGlDate(c, t, glDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(glDate ?? "")) actionError("Enter a valid GL date");
  if (!openPeriod(c.db, glDate)) actionError(`${glDate} is not in an open EBS period`);
  const today = isoDate(c.now);
  const ym = (d) => d.slice(0, 7);
  const prevMonth = addDays(`${ym(today)}-01`, -1);
  if (ym(glDate) !== ym(today)) {
    if (ym(glDate) !== ym(prevMonth)) actionError("GL date must be in the current month, or the prior month during the close window");
    const n = rule(c.db, "close_window").working_days;
    let wd = 0;
    let day = `${ym(today)}-01`;
    let lastAllowed = null;
    while (wd < n) {
      const dow = new Date(parseTs(day)).getUTCDay();
      if (dow >= 1 && dow <= 5) { wd += 1; lastAllowed = day; }
      day = addDays(day, 1);
    }
    if (today > lastAllowed) {
      const label = new Date(parseTs(lastAllowed)).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" }).replace(" ", "-");
      actionError(`Close window ended on working day ${n} (${label}); prior-month GL date not allowed`);
    }
  }
  audit(c, c.user.username, "GL_DATE_OVERRIDE", t, { old: t.gl_date, new: glDate });
  t.gl_date = glDate;
  setMeta(t, "gl_date_overridden", true);
  touch(t);
  return t;
}

export function resolveException(c, t, excId, action, note) {
  const excs = openExceptions(c, t);
  const exc = excs.find((e) => e.id === excId) ?? excs[0] ?? null;
  if (!exc && action !== "RESUBMIT") actionError("No open exception on this ticket");
  if (["OVERRIDE", "FIXED_OUTSIDE", "REJECT"].includes(action) && !note) actionError("A reason is required");
  touch(t);
  if (action === "REJECT") {
    if (!hasRole(c.user, "processor", "supervisor")) actionError("Only AP processors or supervisors can reject");
    resolveOpen(c, t, c.user.username, `Rejected: ${note}`);
    audit(c, c.user.username, "TICKET_REJECTED", t, { reason: note });
    setStatus(c, t, "REJECTED", c.user.username, { reason: note });
    return t;
  }
  if (action === "OVERRIDE") {
    const roles = OVERRIDE_ROLES[exc.category] ?? ["supervisor"];
    if (!hasRole(c.user, ...roles)) actionError(`Override of ${exc.category} requires role: ${roles.join(", ")}`);
    addOverride(t, exc.code);
    audit(c, c.user.username, "EXCEPTION_OVERRIDDEN", t, { code: exc.code, reason: note });
    resolveOpen(c, t, c.user.username, `Override: ${note}`, [exc.code]);
  } else if (action === "USE_SUGGESTED_NUMBER") {
    const sugg = t.extraction_meta?.suggested_invoice_number;
    if (!sugg) actionError("No suggested invoice number");
    updateFields(c, t, { invoice_number: sugg }, null, null);
    resolveOpen(c, t, c.user.username, `Invoice number set to ${sugg}`, [exc.code]);
  } else if (["RETRY", "FIXED_OUTSIDE", "RESUBMIT"].includes(action)) {
    if (exc) resolveOpen(c, t, c.user.username, note || (action === "RETRY" ? "Corrected in the app" : "Resubmitted"), [exc.code]);
    audit(c, c.user.username, "EXCEPTION_RESOLVED", t, { action, note: note || null });
  } else {
    actionError(`Unknown action ${action}`);
  }
  if (openExceptions(c, t).length) return t;
  if (exc?.code === "EBS_HOLD") return refreshPosted(c, t);
  if (exc?.code === "RECEIPT_MISSING") {
    t.receipt_wait_until = null;
    if (action === "OVERRIDE") addOverride(t, "RECEIPT_MISSING");
  }
  if (exc?.category === "APPROVAL") {
    for (const a of roundApprovals(c, t)) if (["PENDING", "WAITING"].includes(a.status)) a.status = "CANCELLED";
  }
  return reenter(c, t, c.user.username);
}

export function confirmCoding(c, t, distributions) {
  if (t.po_type === "PO") actionError("PO invoices take coding from the PO");
  if (distributions) {
    const keys = ["company", "cost_center", "account", "project"];
    const next = distributions.map((d) => {
      const parts = keys.map((k) => String(d[k] ?? ""));
      const changed = (t.coding ?? []).some((o) => o.line_no === d.line_no && keys.some((k) => String(o[k]) !== String(d[k])));
      return { ...d, combo: parts.join("-"), source: changed || [null, undefined, "NONE"].includes(d.source) ? "USER" : d.source, amount: Number(d.amount ?? 0) };
    });
    audit(c, c.user.username, "CODING_CONFIRMED", t, { distributions: next.map((x) => x.combo) });
    t.coding = next;
  }
  setMeta(t, "coding_confirmed", true);
  touch(t);
  const gl = openExceptions(c, t).filter((e) => e.category === "GL_MAPPING").map((e) => e.code);
  if (gl.length) resolveOpen(c, t, c.user.username, "Coding corrected", gl);
  if (openExceptions(c, t).length) {
    const dists = t.coding.map((d) => ({ ...d }));
    for (const i of validateCoding(c, dists)) raiseException(c, t, "GL_MAPPING", i.code, i.message, "CODING");
    return t;
  }
  t.status = "NEW";
  return run(c, t, "CODING");
}

export function approvalDecision(c, t, decision, comment) {
  const a = roundApprovals(c, t).find((x) => x.status === "PENDING" && x.approver === c.user.username);
  if (!a) actionError("You have no pending approval on this ticket");
  let result;
  try {
    result = decide(c, t, a, c.user, decision, comment);
  } catch (e) {
    actionError(e.message);
  }
  if (result === "COMPLETE") {
    resolveOpen(c, t, c.user.username, "Approved", ["APPROVAL_OVERDUE"]);
    t.status = "NEW";
    return run(c, t, "PRE_POST");
  }
  if (result === "REJECTED") raiseException(c, t, "APPROVAL", "APPROVAL_REJECTED", `Rejected by ${c.user.name}: ${comment}`, "APPROVAL");
  return t;
}

export function approvalDelegate(c, t, toUser) {
  const a = roundApprovals(c, t).find((x) => x.status === "PENDING" && x.approver === c.user.username);
  if (!a) actionError("You have no pending approval on this ticket");
  try {
    delegateStep(c, t, a, c.user, toUser);
  } catch (e) {
    actionError(e.message);
  }
  return t;
}

export function assign(c, tickets, toUser) {
  for (const t of tickets) {
    audit(c, c.user.username, "ASSIGNED", t, { from: t.assigned_to, to: toUser, manual: true });
    t.assigned_to = toUser;
  }
  return tickets.length;
}

export function closeTracked(c, t, note) {
  if (t.kind !== "EMAIL") actionError("Only tracked email tickets can be closed this way");
  audit(c, c.user.username, "TRACKED_CLOSED", t, { note });
  setStatus(c, t, "DONE", c.user.username);
  return t;
}

/** Pull EBS holds and payment status for a posted ticket (AP-FR-26). */
export function refreshPosted(c, t) {
  const ids = (t.ebs_invoice_id ?? "").split(",").filter(Boolean);
  const invs = c.db.ebs.invoices.filter((i) => ids.includes(i.invoice_id));
  if (!invs.length) return t;
  const holds = invs.flatMap((i) => (i.holds ?? []).filter((h) => !h.released));
  t.ebs_holds = invs.flatMap((i) => i.holds ?? []);
  t.payment_status = invs.every((i) => i.payment_status === "PAID") ? "PAID" : invs[0].payment_status;
  t.ebs_status = holds.length ? "NEEDS REVALIDATION" : "VALIDATED";
  const hasOpen = openExceptions(c, t).some((e) => e.code === "EBS_HOLD");
  if (holds.length) {
    if (!hasOpen) raiseException(c, t, "COMPLIANCE", "EBS_HOLD", "EBS hold(s): " + holds.map((h) => `${h.hold_code} - ${h.reason}`).join("; "), "POST");
    t.status = "POSTED_ON_HOLD";
  } else if (t.status === "POSTED_ON_HOLD" || hasOpen) {
    resolveOpen(c, t, "system", "Holds released in EBS", ["EBS_HOLD"]);
    setStatus(c, t, "CLOSED");
  }
  return t;
}

// ---- new tickets (split children, reclassified emails, simulator uploads) -------------------------
export function newTicket(c, base) {
  const id = nextId(c.db, "tickets");
  const t = {
    id, number: null, kind: "INVOICE", email_id: null, parent_id: null, intent: "INVOICE", document_name: "", document_pages: [],
    supporting_docs: [], status: "NEW", stage: "INTAKE", failed_stage: null, queue: "AP", exception_category: null, po_type: null,
    doc_type: "INVOICE", invoice_type: null, entity: null, priority_vendor: false, fields: {}, lines: [], vendor_id: null,
    vendor_site_id: null, vendor_name: null, invoice_number: null, invoice_date: null, gl_date: null, amount: null, currency: null,
    po_number: null, payment_terms: null, due_date: null, payment_method: null, flags: [], extraction_meta: {}, split_proposal: null,
    duplicate_result: {}, match_result: {}, coding: [], approval_route: {}, assigned_to: null, validated_by: null, auto_passed: false,
    touch_count: 0, ebs_invoice_id: null, ebs_invoice_num: null, ebs_batch: null, ebs_status: null, ebs_holds: [], payment_status: null,
    received_at: c.ts, sla_due_at: null, receipt_wait_until: null, validated_at: null, posted_at: null, closed_at: null,
    created_at: c.ts, updated_at: c.ts, doc_key: null, ...base,
  };
  t.number = ticketNumber(t);
  t.sla_due_at = t.sla_due_at ?? iso(parseTs(t.received_at) + rule(c.db, "sla").invoice_hours * 3600 * 1000);
  c.db.tickets.push(t);
  return t;
}

/** Port of intake.apply_extraction: puts an extracted document on a ticket and readies it for ENRICH. */
export function applyExtraction(c, t, doc, sourceType, supporting = []) {
  const fields = doc.fields ?? {};
  t.fields = fields;
  t.lines = doc.lines ?? [];
  t.doc_type = doc.doc_type ?? "INVOICE";
  t.document_pages = doc.pages ?? [];
  t.supporting_docs = [...new Set([...supporting, ...(doc.supporting ?? [])])].sort();
  t.doc_text = (doc.text ?? "").slice(0, 6000);
  const confs = Object.values(fields).map((v) => v.confidence ?? 0);
  t.extraction_meta = { source_type: sourceType, title: doc.title ?? "INVOICE", allocations: doc.allocations ?? [], extracted_at: c.ts,
    min_confidence: confs.length ? Math.min(...confs) : 0, ocr_confidence: doc.ocr_confidence ?? null, quality_note: doc.quality_note ?? null };
  t.vendor_name = fields.vendor_name?.value ?? null;
  audit(c, "system", "EXTRACTED", t, { source: sourceType, doc_type: t.doc_type, lines: t.lines.length,
    fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.confidence ?? null])) });
  t.stage = "ENRICH";
  t.status = "NEW";
}

export function confirmSplit(c, parent, groups) {
  const proposal = parent.split_proposal ?? [];
  const docs = parent.split_docs ?? [];
  const gs = groups ?? proposal.map((_, i) => [i]);
  const children = gs.map((g) => {
    let doc = structuredClone(docs[g[0]] ?? {});
    if (g.length > 1) {
      // merged by the user: one invoice with every page's lines, the combined total and all of the text
      const total = g.reduce((s, i) => s + Number(docs[i]?.fields?.amount?.value ?? proposal[i].amount ?? 0), 0);
      doc = { ...doc, pages: g.flatMap((i) => proposal[i].pages), text: g.map((i) => docs[i]?.text ?? "").join("\n"),
        lines: g.flatMap((i) => structuredClone(docs[i]?.lines ?? [])).map((ln, k) => ({ ...ln, line_no: k + 1 })),
        fields: { ...doc.fields, amount: { value: Math.round(total * 100) / 100, confidence: 0.9 } } };
    }
    doc.pages = doc.pages ?? g.flatMap((i) => proposal[i].pages);
    const t = newTicket(c, {
      email_id: parent.email_id, parent_id: parent.id, received_at: parent.received_at,
      document_name: `${parent.document_name} (pages ${doc.pages.map((p) => p + 1).join(", ")})`, doc_key: parent.doc_key,
    });
    applyExtraction(c, t, doc, parent.extraction_meta?.source_type ?? "pdf_native");
    t.touch_count = 1;
    return t;
  });
  parent.touch_count = (parent.touch_count ?? 0) + 1;
  setStatus(c, parent, "SPLIT", c.user.username, { children: children.map((x) => x.number) });
  audit(c, c.user.username, "SPLIT_CONFIRMED", parent, { children: children.map((x) => x.number) });
  for (const ch of children) run(c, ch, "ENRICH");
  return children;
}

/** A tracked email that actually holds an invoice is re-processed as an invoice. */
export function reclassifyAsInvoice(c, t) {
  const email = c.db.emails.find((e) => e.id === t.email_id);
  if (!email) actionError("Email not found");
  audit(c, c.user.username, "RECLASSIFIED_AS_INVOICE", t, {});
  setStatus(c, t, "DONE", c.user.username);
  const atts = email.attachments.length ? email.attachments : [null];
  return atts.map((a) => {
    const key = a ? `e${email.id}-${a.index}` : null;
    const child = newTicket(c, {
      email_id: email.id, received_at: email.received_at, document_name: a?.name ?? "", doc_key: key,
      fields: { vendor_name: { value: t.vendor_name ?? null, confidence: 0.5 } },
      extraction_meta: { source_type: "pdf_native", title: "INVOICE", allocations: [], extracted_at: c.ts,
        review_reason: "Re-processed from a tracked email - check and key the invoice fields" },
    });
    if (!a) {
      raiseException(c, child, "INTAKE", "NO_ATTACHMENT", "Email has no attachment to process", "INTAKE");
    } else {
      child.stage = "VALIDATION";
      setStatus(c, child, "VALIDATION_PENDING");
    }
    return child.number;
  });
}
