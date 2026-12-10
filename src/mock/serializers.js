// Response shapes - identical to the original API (port of api/serializers.py and the route handlers).
import { parseTs } from "./clock";
import { hasRole } from "./actions";
import { pyRound } from "./util";
import { FINAL_STATUSES, ticketApprovals, ticketExceptions } from "./workflow";

const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k] ?? null]));

export function ticketSummary(c, t) {
  const open = ticketExceptions(c, t).filter((e) => e.status === "OPEN");
  const sla = parseTs(t.sla_due_at);
  return {
    ...pick(t, ["id", "number", "kind", "intent", "status", "stage", "queue", "entity", "po_type", "doc_type", "invoice_type", "vendor_name",
      "vendor_id", "invoice_number", "invoice_date", "amount", "currency", "po_number", "assigned_to", "priority_vendor", "received_at",
      "sla_due_at", "exception_category", "ebs_invoice_num", "ebs_batch", "auto_passed", "touch_count", "document_name", "parent_id", "payment_status"]),
    flags: t.flags ?? [],
    sla_breached: Boolean(sla && sla < c.now && !FINAL_STATUSES.has(t.status)),
    age_hours: t.received_at ? pyRound((c.now - parseTs(t.received_at)) / 3600000, 1) : null,
    open_exceptions: open.length,
    exception_reason: open.length ? open[0].message : null,
    source_type: t.extraction_meta?.source_type ?? null,
  };
}

export function exceptionDict(c, e) {
  const sla = parseTs(e.sla_due_at);
  return { ...e, overdue: Boolean(e.status === "OPEN" && sla && sla < c.now) };
}

export const approvalDict = (a) => pick(a, ["id", "round", "level", "approver", "delegated_from", "status", "comment", "requested_at", "decided_at", "reminders_sent", "escalated"]);

export function emailDict(e) {
  if (!e) return null;
  return pick(e, ["id", "message_id", "sender", "subject", "body", "received_at", "intent", "intent_confidence", "attachments"]);
}

export function ticketDetail(c, t) {
  const meta = { ...(t.extraction_meta ?? {}) };
  delete meta.text;
  return {
    ...ticketSummary(c, t),
    ...pick(t, ["fields", "lines", "vendor_site_id", "gl_date", "payment_terms", "due_date", "payment_method", "supporting_docs", "document_pages",
      "split_proposal", "duplicate_result", "match_result", "coding", "approval_route", "validated_by", "validated_at", "ebs_invoice_id",
      "ebs_status", "ebs_holds", "posted_at", "closed_at", "receipt_wait_until", "failed_stage", "doc_key"]),
    extraction_meta: meta,
    exceptions: ticketExceptions(c, t).sort((a, b) => a.id - b.id).map((e) => exceptionDict(c, e)),
    approvals: ticketApprovals(c, t).sort((a, b) => a.id - b.id).map(approvalDict),
  };
}

/** GET /tickets/:id - detail plus email, audit, postings, children, corrections and the caller's permissions. */
export function ticketPage(c, t) {
  const d = ticketDetail(c, t);
  d.email = emailDict(c.db.emails.find((e) => e.id === t.email_id));
  d.audit = c.db.audit.filter((a) => a.ticket_id === t.id).sort((a, b) => a.id - b.id);
  d.postings = c.db.postings.filter((p) => p.ticket_id === t.id)
    .map((p) => pick(p, ["attempt", "at", "status", "error_type", "response", "resolution_status", "next_retry_at"]));
  d.children = c.db.tickets.filter((x) => x.parent_id === t.id).map((x) => ticketSummary(c, x));
  d.corrections = c.db.corrections.filter((x) => x.ticket_id === t.id).map((x) => pick(x, ["field", "old", "new", "user", "at"]));
  d.permissions = {
    can_validate: hasRole(c.user, "processor", "supervisor"),
    can_approve: ticketApprovals(c, t).some((a) => a.status === "PENDING" && a.approver === c.user.username) && c.user.username !== t.validated_by,
    can_override: hasRole(c.user, "supervisor", "buyer", "receiver", "processor"),
  };
  return d;
}

export const canSeeEntity = (user, ent) => !(user.entities ?? []).length || ent === null || ent === undefined || user.entities.includes(ent);
