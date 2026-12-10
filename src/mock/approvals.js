// Non-PO approval workflow with segregation of duties (port of services/approvals.py).
import { fmtNum } from "./util";
import { rule } from "./refdata";
import { audit, currentRound, nextId, notify, roundApprovals, userEmail } from "./workflow";

export function findMatrixRow(c, t) {
  const amt = Math.abs(t.amount ?? 0);
  for (const row of rule(c.db, "approval_matrix").rows ?? []) {
    if (!["*", t.entity].includes(row.entity)) continue;
    if (!["*", t.invoice_type].includes(row.invoice_type)) continue;
    if (!["*", t.vendor_id].includes(row.vendor_id ?? "*")) continue;
    if (amt < Number(row.min ?? 0)) continue;
    if (row.max !== null && row.max !== undefined && amt >= Number(row.max)) continue;
    return row;
  }
  return null;
}

export function autoApprovalReason(c, t) {
  const th = rule(c.db, "auto_approval").thresholds?.[t.invoice_type ?? ""];
  if (th !== undefined && th !== null && Math.abs(t.amount ?? 0) < Number(th)) return `${t.invoice_type} below auto-approval threshold ${fmtNum(th)}`;
  if (t.doc_type === "CREDIT_MEMO") return "Credit memo reduces the amount payable";
  return null;
}

const findUser = (c, username) => c.db.users.find((u) => u.username === username) ?? null;

/** Applies out-of-office delegation; returns [approver, delegatedFrom]. */
function resolveApprover(c, username) {
  const u = findUser(c, username);
  if (u && u.out_of_office && u.delegate_to) return [u.delegate_to, username];
  return [username, null];
}

export function allApproved(c, t) {
  const r = roundApprovals(c, t);
  return r.length > 0 && r.every((a) => a.status === "APPROVED");
}

export function route(c, t) {
  const reason = autoApprovalReason(c, t);
  if (reason) {
    t.approval_route = { status: "AUTO", reason };
    audit(c, "system", "AUTO_APPROVED", t, { reason });
    return t.approval_route;
  }
  const row = findMatrixRow(c, t);
  if (!row) {
    t.approval_route = { status: "NO_ROUTE" };
    return t.approval_route;
  }
  const rnd = currentRound(c, t) + 1;
  const steps = [];
  const created = [];
  for (const [i, name] of row.approvers.entries()) {
    let [appr, frm] = resolveApprover(c, name);
    if (appr === t.validated_by) {
      const u = findUser(c, appr);
      if (u && u.delegate_to && u.delegate_to !== t.validated_by) {
        frm = appr;
        appr = u.delegate_to;
      } else {
        c.db.approvals = c.db.approvals.filter((a) => !created.includes(a));
        t.approval_route = { status: "SOD_CONFLICT", approver: appr };
        return t.approval_route;
      }
    }
    const a = { id: nextId(c.db, "approvals"), ticket_id: t.id, round: rnd, level: i + 1, approver: appr, delegated_from: frm,
      status: "WAITING", comment: null, requested_at: null, decided_at: null, reminders_sent: 0, escalated: false };
    c.db.approvals.push(a);
    created.push(a);
    steps.push({ level: i + 1, approver: appr, delegated_from: frm });
  }
  t.approval_route = { status: "PENDING", round: rnd, matrix_row: row, steps };
  activateNext(c, t);
  return t.approval_route;
}

export function activateNext(c, t) {
  for (const a of [...roundApprovals(c, t)].sort((x, y) => x.level - y.level)) {
    if (a.status === "WAITING") {
      a.status = "PENDING";
      a.requested_at = c.ts;
      notify(c, userEmail(c, a.approver), `Approval required: ${t.number} ${t.vendor_name} ${t.currency} ${fmtNum(t.amount)}`,
        `Invoice ${t.invoice_number} from ${t.vendor_name} for ${t.currency} ${fmtNum(t.amount)} (${t.invoice_type}, ${t.entity}) ` +
        `needs your approval (level ${a.level}). Open AP ticket ${t.number} to approve or reject.`, "APPROVAL_REQUEST", t.id);
      audit(c, "system", "APPROVAL_REQUESTED", t, { approver: a.approver, level: a.level, round: a.round });
      return a;
    }
    if (a.status === "PENDING") return a;
  }
  return null;
}

/** Returns COMPLETE, NEXT_LEVEL or REJECTED. Throws Error with the original messages. */
export function decide(c, t, approval, user, decision, comment) {
  if (approval.status !== "PENDING") throw new Error("This approval step is not pending");
  if (approval.approver !== user.username) throw new Error("Only the assigned approver can act on this step");
  if (user.username === t.validated_by) throw new Error("Segregation of duties: you validated this invoice");
  if (decision === "APPROVE") {
    approval.decided_at = c.ts;
    approval.comment = comment ?? null;
    approval.status = "APPROVED";
    audit(c, user.username, "APPROVED", t, { level: approval.level, comment: comment ?? null });
    const nxt = activateNext(c, t);
    return nxt === null && allApproved(c, t) ? "COMPLETE" : "NEXT_LEVEL";
  }
  if (decision === "REJECT") {
    if (!comment) throw new Error("A rejection reason is required");
    approval.decided_at = c.ts;
    approval.comment = comment;
    approval.status = "REJECTED";
    for (const a of roundApprovals(c, t)) if (["WAITING", "PENDING"].includes(a.status)) a.status = "CANCELLED";
    audit(c, user.username, "REJECTED", t, { level: approval.level, comment });
    return "REJECTED";
  }
  throw new Error("Decision must be APPROVE or REJECT");
}

export function delegate(c, t, approval, user, toUser) {
  if (approval.status !== "PENDING" || approval.approver !== user.username) throw new Error("Only the current approver can delegate a pending step");
  const target = findUser(c, toUser);
  if (!target || !(target.roles ?? []).includes("approver")) throw new Error("Delegate must be an approver");
  if (toUser === t.validated_by) throw new Error("Segregation of duties: delegate validated this invoice");
  approval.delegated_from = approval.approver;
  approval.approver = toUser;
  approval.requested_at = c.ts;
  notify(c, target.email, `Approval delegated to you: ${t.number}`, `${user.name} delegated approval of ${t.number} to you.`, "APPROVAL_REQUEST", t.id);
  audit(c, user.username, "DELEGATED", t, { to: toUser, level: approval.level });
}
