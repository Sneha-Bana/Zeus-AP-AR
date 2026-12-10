// Ticket workflow helpers: audit, notifications, exceptions, status, assignment (port of workflow.py).
import { HOUR, iso } from "./clock";
import { rule } from "./refdata";
import metaJson from "./data/meta.json";

export const CATEGORIES = metaJson.categories;
export const HUMAN_STATUSES = new Set(["VALIDATION_PENDING", "CODING_REVIEW", "EXCEPTION", "SPLIT_REVIEW", "VENDOR_HOLD", "TRACKED"]);
export const OPEN_STATUSES = new Set([...HUMAN_STATUSES, "NEW", "RECEIPT_WAIT", "APPROVAL_PENDING", "READY_TO_POST", "POSTING_RETRY", "POSTED_ON_HOLD"]);
export const FINAL_STATUSES = new Set(["CLOSED", "REJECTED", "SPLIT", "DONE"]);

export function nextId(db, table) {
  db.seq[table] = (db.seq[table] ?? 0) + 1;
  return db.seq[table];
}

export function ticketNumber(t) {
  return `${t.kind === "EMAIL" ? "EM" : "AP"}-${String(t.id).padStart(6, "0")}`;
}

// ---- audit & notifications ---------------------------------------------------------------------
export function audit(c, actor, action, obj, details = {}, objectType, objectId) {
  const isTicket = obj && obj.number !== undefined && obj.kind !== undefined;
  c.db.audit.push({
    id: nextId(c.db, "audit"), at: c.ts, actor, action,
    object_type: objectType ?? (isTicket ? "ticket" : obj ? obj.__type ?? "system" : "system"),
    object_id: objectId ?? (isTicket ? obj.number : obj ? String(obj.id ?? "-") : "-"),
    ticket_id: isTicket ? obj.id : obj?.ticket_id ?? null,
    details: JSON.parse(JSON.stringify(details ?? {})),
  });
}

export function notify(c, to, subject, body, kind, ticketId = null) {
  c.db.outbox.push({ id: nextId(c.db, "outbox"), to: Array.isArray(to) ? to.join(", ") : to, subject, body, kind,
    ticket_id: ticketId, created_at: c.ts });
}

export const userEmail = (c, username) => c.db.users.find((u) => u.username === username)?.email ?? username;

// ---- extraction meta, overrides, flags ---------------------------------------------------------
export const meta = (t, key, def = undefined) => (t.extraction_meta ?? {})[key] ?? def;
export function setMeta(t, key, value) {
  t.extraction_meta = { ...(t.extraction_meta ?? {}), [key]: value };
}
export const overridden = (t, code) => meta(t, "overrides", []).includes(code);
export function addOverride(t, code) {
  const ov = [...meta(t, "overrides", [])];
  if (!ov.includes(code)) ov.push(code);
  setMeta(t, "overrides", ov);
}
export function addFlag(t, flag) {
  if (!(t.flags ?? []).includes(flag)) t.flags = [...(t.flags ?? []), flag];
}
export function touch(t) {
  t.touch_count = (t.touch_count ?? 0) + 1;
}

// ---- exceptions ---------------------------------------------------------------------------------
export const ticketExceptions = (c, t) => c.db.exceptions.filter((e) => e.ticket_id === t.id);
export const openExceptions = (c, t) => ticketExceptions(c, t).filter((e) => e.status === "OPEN");

export function raiseException(c, t, category, code, message, stage, ownerRole) {
  let exc = openExceptions(c, t).find((e) => e.code === code);
  if (exc) {
    exc.message = message;
  } else {
    const hours = rule(c.db, "sla").exception_hours?.[category] ?? 48;
    exc = {
      id: nextId(c.db, "exceptions"), ticket_id: t.id, category, code, message, stage, status: "OPEN",
      owner_role: ownerRole ?? CATEGORIES[category]?.owner_role ?? "processor",
      sla_due_at: iso(c.now + hours * HOUR), created_at: c.ts, resolved_at: null, resolved_by: null, resolution: null,
    };
    c.db.exceptions.push(exc);
    audit(c, "system", "EXCEPTION_RAISED", t, { category, code, message, stage });
  }
  t.failed_stage = stage;
  t.exception_category = category;
  if (category === "VENDOR" && code === "VENDOR_NOT_FOUND") {
    t.queue = "VENDOR_MASTER";
    setStatus(c, t, "VENDOR_HOLD");
  } else {
    setStatus(c, t, "EXCEPTION", "system", { category });
  }
  return exc;
}

export function resolveOpen(c, t, actor, resolution, codes = null) {
  for (const e of openExceptions(c, t)) {
    if (codes === null || codes.includes(e.code)) {
      Object.assign(e, { status: "RESOLVED", resolved_at: c.ts, resolved_by: actor, resolution });
    }
  }
  if (!openExceptions(c, t).length) t.exception_category = null;
}

// ---- status & assignment ------------------------------------------------------------------------
export function setStatus(c, t, status, actor = "system", details = {}) {
  if (t.status !== status) {
    audit(c, actor, "STATUS", t, { from: t.status, to: status, ...details });
    t.status = status;
  }
  if (HUMAN_STATUSES.has(status)) autoAssign(c, t);
  if (FINAL_STATUSES.has(status) && !t.closed_at) t.closed_at = c.ts;
}

/** Round robin by current load within the ticket's queue (AP-FR-40). */
export function autoAssign(c, t) {
  if (t.assigned_to) return;
  const queues = rule(c.db, "assignment").queues ?? {};
  const users = (queues[t.queue] ?? queues.AP ?? []).filter((u) => c.db.users.some((x) => x.username === u));
  if (!users.length) return;
  const load = (u) => c.db.tickets.filter((x) => x.assigned_to === u && OPEN_STATUSES.has(x.status)).length;
  t.assigned_to = [...users].sort((a, b) => load(a) - load(b) || users.indexOf(a) - users.indexOf(b))[0];
  audit(c, "system", "ASSIGNED", t, { to: t.assigned_to, rule: "round_robin" });
}

// ---- approvals ----------------------------------------------------------------------------------
export const ticketApprovals = (c, t) => c.db.approvals.filter((a) => a.ticket_id === t.id);
export const currentRound = (c, t) => ticketApprovals(c, t).reduce((m, a) => Math.max(m, a.round), 0);
export const roundApprovals = (c, t) => {
  const r = currentRound(c, t);
  return ticketApprovals(c, t).filter((a) => a.round === r);
};
