// Scheduled jobs and the demo simulator (ports of services/jobs.py and api/sim.py).
import { HOUR, iso, parseTs } from "./clock";
import { newTicket, refreshPosted } from "./actions";
import { fail } from "./errors";
import { matchVendor, rule, vendor as findVendor } from "./refdata";
import { createSeedDb, seedRecordsForSamples } from "./seed";
import { fmtNum } from "./util";
import { audit, nextId, notify, openExceptions, raiseException, resolveOpen, setStatus } from "./workflow";
import { reenter, run } from "./pipeline";

// ---- jobs ---------------------------------------------------------------------------------------------
export function afterSync(c) {
  const out = {};
  const inc = (k) => { out[k] = (out[k] ?? 0) + 1; };
  for (const t of c.db.tickets.filter((x) => x.status === "VENDOR_HOLD")) {
    const v = t.vendor_id ? findVendor(c.db, t.vendor_id) : matchVendor(c.db, t.vendor_name, t.fields?.remit_to?.value)[0];
    if (v && v.status === "ACTIVE") {
      t.vendor_id = v.vendor_id;
      resolveOpen(c, t, "system", "Vendor now active in EBS", ["VENDOR_NOT_FOUND", "VENDOR_PENDING"]);
      if (!openExceptions(c, t).length) {
        reenter(c, t, "system");
        inc("vendor_released");
      }
    }
  }
  for (const t of c.db.tickets.filter((x) => x.status === "RECEIPT_WAIT")) {
    run(c, t, "MATCH");
    inc("receipt_rechecked");
  }
  for (const t of c.db.tickets.filter((x) => ["POSTED_ON_HOLD", "CLOSED"].includes(x.status) && x.ebs_invoice_id)) {
    if (t.payment_status === "PAID" && t.status === "CLOSED") continue;
    refreshPosted(c, t);
    inc("posted_refreshed");
  }
  return out;
}

const EXTRACT_KINDS = ["operating_units", "vendors", "vendor_sites", "pos", "receipts", "gl_combinations", "gl_periods",
  "payment_terms", "invoices", "history"];

/** Refreshes the cached EBS extracts; the only cache the mock keeps apart from live EBS is the posting history. */
export function syncReferenceData(c) {
  const e = c.db.ebs;
  c.db.ref_history = structuredClone(e.history ?? []);
  return Object.fromEntries(EXTRACT_KINDS.map((k) => [k, (e[k] ?? []).length]));
}

export function retryPostings(c) {
  let n = 0;
  for (const t of c.db.tickets.filter((x) => x.status === "POSTING_RETRY")) {
    const nxt = t.extraction_meta?.next_retry_at;
    if (nxt && parseTs(nxt) <= c.now) {
      run(c, t, "POST");
      n += 1;
    }
  }
  return n;
}

export function approvalReminders(c) {
  const sla = rule(c.db, "sla");
  const limit = sla.reminders_before_escalation;
  const out = {};
  for (const a of c.db.approvals.filter((x) => x.status === "PENDING")) {
    const due = (parseTs(a.requested_at) ?? c.now) + sla.approval_hours * HOUR * (a.reminders_sent + 1);
    if (c.now < due || a.escalated) continue;
    const t = c.db.tickets.find((x) => x.id === a.ticket_id);
    const u = c.db.users.find((x) => x.username === a.approver);
    if (a.reminders_sent < limit) {
      a.reminders_sent += 1;
      notify(c, u?.email ?? a.approver, `Reminder ${a.reminders_sent}: approval pending for ${t.number}`,
        `Invoice ${t.invoice_number} from ${t.vendor_name} (${t.currency} ${fmtNum(t.amount)}) is awaiting your approval.`, "APPROVAL_REMINDER", t.id);
      out.reminders = (out.reminders ?? 0) + 1;
    } else {
      a.escalated = true;
      notify(c, c.db.users.filter((s) => s.roles.includes("supervisor")).map((s) => s.email), `Escalation: approval overdue ${t.number}`,
        `Approval by ${a.approver} (level ${a.level}) is overdue after ${limit} reminders.`, "APPROVAL_ESCALATION", t.id);
      c.db.exceptions.push({ id: nextId(c.db, "exceptions"), ticket_id: t.id, category: "APPROVAL", code: "APPROVAL_OVERDUE", stage: "APPROVAL",
        status: "OPEN", owner_role: "supervisor", message: `Missing approval: ${a.approver} has not acted after ${limit} reminders`,
        sla_due_at: iso(c.now + 24 * HOUR), created_at: c.ts, resolved_at: null, resolved_by: null, resolution: null });
      audit(c, "system", "APPROVAL_ESCALATED", t, { approver: a.approver });
      out.escalations = (out.escalations ?? 0) + 1;
    }
  }
  return out;
}

// ---- mailbox intake -----------------------------------------------------------------------------------
/** Re-processes sample emails: their tickets are restored to the state the original pipeline produced. */
function processSamples(c, names) {
  const db = c.db;
  // like the original poll: a message that was already ingested is fetched but skipped (no new ticket)
  const known = new Set(db.emails.map((e) => e.message_id));
  const fresh = names.filter((n) => !seedRecordsForSamples([n]).emails.some((e) => known.has(e.message_id)));
  const rec = seedRecordsForSamples(fresh);
  const drop = (rows, key = "ticket_id") => rows.filter((r) => !rec.ticketIds.has(r[key]));
  db.tickets = [...db.tickets.filter((t) => !rec.ticketIds.has(t.id)), ...rec.tickets].sort((a, b) => a.id - b.id);
  db.emails = [...db.emails.filter((e) => !rec.emailIds.has(e.id)), ...rec.emails].sort((a, b) => a.id - b.id);
  for (const k of ["exceptions", "approvals", "postings", "corrections", "outbox"]) db[k] = [...drop(db[k]), ...rec[k]].sort((a, b) => a.id - b.id);
  db.audit = [...drop(db.audit), ...rec.audit].sort((a, b) => a.id - b.id);
  return { emails: names.length, tickets: rec.tickets.map((t) => t.number) };
}

function processUpload(c, msg) {
  const db = c.db;
  const email = {
    id: nextId(db, "emails"), message_id: `<${Date.now()}.${db.seq.emails}@sim.local>`, sender: msg.sender, subject: msg.subject,
    body: msg.body, received_at: c.ts, intent: "INVOICE", intent_confidence: msg.files.length ? 0.9 : 0.6,
    attachments: msg.files.map((f, i) => ({ name: f.name, content_type: f.type, size: f.size, index: i })), sample: null, status: "PROCESSED",
  };
  db.emails.push(email);
  const tickets = [];
  if (!msg.files.length) {
    const t = newTicket(c, { email_id: email.id, received_at: c.ts, stage: "INTAKE" });
    raiseException(c, t, "INTAKE", "NO_ATTACHMENT", "Email has no attachment - vendor asked to resend", "INTAKE");
    tickets.push(t.number);
    return { emails: 1, tickets };
  }
  for (const f of msg.files) {
    const t = newTicket(c, {
      email_id: email.id, received_at: c.ts, document_name: f.name, doc_key: f.doc_key, stage: "VALIDATION",
      fields: Object.fromEntries(["vendor_name", "invoice_number", "invoice_date", "amount", "currency", "po_number"].map((k) => [k, { value: null, confidence: 0 }])),
      extraction_meta: { source_type: f.type.startsWith("image/") ? "image" : f.name.toLowerCase().endsWith(".xlsx") ? "excel" : "pdf_native",
        title: "INVOICE", allocations: [], extracted_at: c.ts,
        review_reason: "Uploaded through the simulator - key the invoice fields from the document" },
    });
    setStatus(c, t, "VALIDATION_PENDING");
    tickets.push(t.number);
  }
  return { emails: 1, tickets };
}

export function pollMailbox(c) {
  const inbox = c.db.inbox ?? [];
  c.db.inbox = [];
  const samples = inbox.filter((m) => m.type === "sample").map((m) => m.name);
  const result = { emails: 0, tickets: [] };
  if (samples.length) {
    const r = processSamples(c, samples);
    result.emails += r.emails;
    result.tickets.push(...r.tickets);
  }
  for (const m of inbox.filter((x) => x.type === "upload")) {
    const r = processUpload(c, m);
    result.emails += r.emails;
    result.tickets.push(...r.tickets);
  }
  return result;
}

// ---- simulator ---------------------------------------------------------------------------------------
export function ebsState(c) {
  const e = c.db.ebs;
  const pos = e.pos.map((p) => ({ ...p, lines: p.lines.map((l) => ({ ...l,
    quantity_received: e.receipts.filter((r) => r.po_number === p.po_number && r.line_num === l.line_num).reduce((s, r) => s + r.quantity, 0) })) }));
  return { operating_units: e.operating_units, vendors: e.vendors, vendor_sites: e.vendor_sites, pos, invoices: e.invoices,
    batches: e.batches, gl_periods: e.gl_periods, sim: e.sim ?? {}, receipts: e.receipts };
}

export function addReceipt(c, { po_number, line_num, quantity }) {
  if (!Number.isFinite(quantity) || quantity <= 0) fail(422, "Enter a positive receipt quantity");
  const n = c.db.ebs.receipts.length + 7001;
  const r = { receipt_num: `RCV${n}`, po_number, line_num, quantity, date: c.ts.slice(0, 10) };
  c.db.ebs.receipts.push(r);
  return r;
}

export function createVendor(c, body) {
  const e = c.db.ebs;
  const vid = `V${1100 + e.vendors.length}`;
  const ou = body.ou_id ?? "101";
  e.vendors.push({ vendor_id: vid, vendor_name: body.vendor_name, vendor_type: body.vendor_type ?? "STANDARD", status: "ACTIVE", aliases: [] });
  e.vendor_sites.push({ site_id: `S${vid.slice(1)}-${ou}`, vendor_id: vid, ou_id: ou, site_code: "MAIN", remit_to: body.remit_to ?? "",
    payment_method: body.payment_method ?? "ACH", payment_terms: body.payment_terms ?? "Net 30", currency: body.currency ?? "USD", status: "ACTIVE" });
  return { vendor_id: vid };
}

const ebsInvoice = (c, id) => c.db.ebs.invoices.find((x) => x.invoice_id === id) ?? fail(404, "Not Found");

export function vendorStatus(c, { vendor_id, status }) {
  const v = c.db.ebs.vendors.find((x) => x.vendor_id === vendor_id) ?? fail(404, "Not Found");
  v.status = status;
  return v;
}

export function placeHold(c, { invoice_id, hold_code = "COMPLIANCE", reason = "Compliance review" }) {
  const inv = ebsInvoice(c, invoice_id);
  inv.holds.push({ hold_code, reason, released: false });
  inv.status = "NEEDS REVALIDATION";
  return inv;
}

export function releaseHolds(c, id) {
  const inv = ebsInvoice(c, id);
  for (const h of inv.holds) h.released = true;
  inv.status = "VALIDATED";
  return inv;
}

export function payInvoice(c, id) {
  const inv = ebsInvoice(c, id);
  inv.payment_status = "PAID";
  inv.paid_date = c.ts.slice(0, 10);
  return inv;
}

export function failNext(c, n) {
  c.db.ebs.sim = { ...(c.db.ebs.sim ?? {}), fail_next_posts: n };
  return c.db.ebs.sim;
}

export function loadSamples(c, names, allNames) {
  const list = [...(names ?? allNames)].sort();
  c.db.inbox = [...(c.db.inbox ?? []), ...list.filter((n) => allNames.includes(n)).map((name) => ({ type: "sample", name }))];
  return { loaded: list.length };
}

/** Full reset to the captured demo data (keeps nothing from the current session). */
export const freshDb = () => createSeedDb();
