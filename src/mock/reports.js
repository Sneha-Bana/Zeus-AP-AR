// Dashboard KPIs and the daily reconciliation (ports of services/reports.py and jobs.daily_reconciliation).
import { DAY, addDays, iso, isoDate, parseTs } from "./clock";
import { entityByOu, rule, terms as findTerms } from "./refdata";
import { countBy, fmtNum, pyRound } from "./util";
import { FINAL_STATUSES, notify } from "./workflow";

const hours = (a, b) => (parseTs(b) - parseTs(a)) / 3600000;
const r1 = (v) => pyRound(v, 1);

export function dashboard(c) {
  const user = c.user;
  const tickets = c.db.tickets.filter((t) => t.kind === "INVOICE" && t.status !== "SPLIT"
    && (!(user.entities ?? []).length || t.entity === null || user.entities.includes(t.entity)));
  const ids = new Set(tickets.map((t) => t.id));
  const emails = c.db.tickets.filter((t) => t.kind === "EMAIL");
  const posted = tickets.filter((t) => t.posted_at);
  const openT = tickets.filter((t) => !FINAL_STATUSES.has(t.status));
  const closed = tickets.filter((t) => t.closed_at && t.status === "CLOSED");

  const ageing = {};
  for (const t of openT) {
    const d = (c.now - parseTs(t.received_at)) / DAY;
    const k = d < 1 ? "0-1 days" : d < 3 ? "1-3 days" : d < 7 ? "3-7 days" : "7+ days";
    ageing[k] = (ageing[k] ?? 0) + 1;
  }
  const slaBreached = openT.filter((t) => t.sla_due_at && parseTs(t.sla_due_at) < c.now);
  const slaMet = closed.filter((t) => t.sla_due_at && t.closed_at <= t.sla_due_at);

  const excs = c.db.exceptions.filter((e) => ids.has(e.ticket_id));
  const byTicket = Object.fromEntries(tickets.map((t) => [t.id, t]));
  const excByVendor = countBy(excs, (e) => byTicket[e.ticket_id].vendor_name || "Unknown");

  const approvals = c.db.approvals;
  const decided = approvals.filter((a) => a.decided_at && a.requested_at);
  const pendingByApprover = countBy(approvals.filter((a) => a.status === "PENDING"), (a) => a.approver);

  const cycle = posted.filter((t) => t.received_at).map((t) => hours(t.received_at, t.posted_at));
  const touchless = posted.filter((t) => (t.touch_count ?? 0) === 0);

  const today = isoDate(c.now);
  const dueSoon = [];
  const overdue = [];
  const discount = [];
  for (const t of posted) {
    if (t.payment_status === "PAID" || !t.due_date) continue;
    const row = { ticket: t.number, vendor: t.vendor_name, amount: t.amount, currency: t.currency, due_date: t.due_date };
    if (t.due_date < today) overdue.push(row);
    else if (t.due_date <= addDays(today, 7)) dueSoon.push(row);
    const tm = findTerms(c.db, t.payment_terms) ?? {};
    if (tm.discount_pct && t.invoice_date) {
      const by = addDays(t.invoice_date, Number(tm.discount_days));
      if (by >= today) discount.push({ ...row, discount_by: by, discount: Math.round((t.amount ?? 0) * tm.discount_pct) / 100 });
    }
  }
  const topVendors = Object.entries(excByVendor).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const volume = countBy(tickets, (t) => (t.received_at ?? "").slice(0, 10));
  const volumeByDay = Object.fromEntries(Object.entries(volume).sort(([a], [b]) => a.localeCompare(b)));

  return {
    as_of: iso(c.now).slice(0, 16),
    totals: {
      invoices: tickets.length, open: openT.length, posted: posted.length, closed: closed.length,
      rejected: tickets.filter((t) => t.status === "REJECTED").length,
      tracked_emails_open: emails.filter((t) => t.status === "TRACKED").length,
      amount_posted: Math.round(posted.reduce((s, t) => s + (t.amount ?? 0), 0) * 100) / 100,
    },
    by_status: countBy(tickets, (t) => t.status),
    by_entity: countBy(tickets, (t) => t.entity || "Unassigned"),
    by_type: countBy(tickets, (t) => t.invoice_type || "Unknown"),
    by_po_type: countBy(tickets, (t) => t.po_type || "Unknown"),
    by_channel: countBy(tickets, (t) => t.extraction_meta?.source_type ?? "n/a"),
    emails_by_intent: countBy(emails, (t) => t.intent),
    touchless_rate: posted.length ? r1((touchless.length / posted.length) * 100) : null,
    touchless_count: touchless.length,
    avg_cycle_hours: cycle.length ? r1(cycle.reduce((a, b) => a + b, 0) / cycle.length) : null,
    sla: { open_breached: slaBreached.length, adherence_pct: closed.length ? r1((slaMet.length / closed.length) * 100) : null },
    ageing,
    exceptions_open: countBy(excs.filter((e) => e.status === "OPEN"), (e) => e.category),
    exceptions_total: countBy(excs, (e) => e.category),
    exceptions_top_vendors: topVendors,
    approvals: {
      pending: Object.values(pendingByApprover).reduce((a, b) => a + b, 0), pending_by_approver: pendingByApprover,
      avg_turnaround_hours: decided.length ? r1(decided.reduce((s, a) => s + hours(a.requested_at, a.decided_at), 0) / decided.length) : null,
    },
    payments: { due_7_days: dueSoon, overdue_unpaid: overdue, discount_opportunities: discount, paid: posted.filter((t) => t.payment_status === "PAID").length },
    volume_by_day: volumeByDay,
    extraction: {
      corrections: c.db.corrections.length, by_field: countBy(c.db.corrections, (x) => x.field),
      auto_passed: tickets.filter((t) => t.auto_passed).length,
    },
    priority_vendor_open: openT.filter((t) => t.priority_vendor).length,
    ebs_invoices_known: c.db.ebs.invoices.length,
  };
}

export function dailyReconciliation(c, day, send = true) {
  const d = day || isoDate(c.now);
  const tickets = c.db.tickets.filter((t) => t.kind === "INVOICE");
  const received = tickets.filter((t) => (t.received_at ?? "").slice(0, 10) === d);
  const posted = tickets.filter((t) => (t.posted_at ?? "").slice(0, 10) === d);
  const ebsDlpm = c.db.ebs.invoices.filter((i) => i.source === "DLPM" && (i.created_at ?? "").slice(0, 10) === d);
  const postedIds = new Set(posted.flatMap((t) => (t.ebs_invoice_id ?? "").split(",").filter(Boolean)));
  const ebsIds = new Set(ebsDlpm.map((i) => i.invoice_id));
  const byEntity = {};
  for (const i of ebsDlpm) {
    const code = entityByOu(c.db, i.ou_id)?.code ?? i.ou_id;
    byEntity[code] = byEntity[code] ?? { count: 0, amount: 0 };
    byEntity[code].count += 1;
    byEntity[code].amount = Math.round((byEntity[code].amount + Number(i.amount)) * 100) / 100;
  }
  const openT = tickets.filter((t) => !FINAL_STATUSES.has(t.status));
  const openIds = new Set(openT.map((t) => t.id));
  const rejects = c.db.postings.filter((p) => p.status !== "SUCCESS");
  const diff = (a, b) => [...a].filter((x) => !b.has(x)).sort();
  const balanced = postedIds.size === ebsIds.size && diff(postedIds, ebsIds).length === 0;
  const report = {
    date: d,
    received: received.length,
    posted: posted.length,
    posted_by_entity: byEntity,
    batches: [...new Set(ebsDlpm.map((i) => i.batch_name))].sort(),
    pending_by_status: countBy(openT, (t) => t.status),
    open_exceptions_by_category: countBy(c.db.exceptions.filter((e) => e.status === "OPEN" && openIds.has(e.ticket_id)), (e) => e.category),
    ebs_rejections_today: rejects.filter((r) => (r.at ?? "").slice(0, 10) === d).length,
    reconciliation: {
      dlpm_posted_not_in_ebs: diff(postedIds, ebsIds),
      ebs_dlpm_source_not_in_dlpm: diff(ebsIds, postedIds),
      status: balanced ? "BALANCED" : "DIFFERENCES",
    },
    touchless_today: posted.filter((t) => (t.touch_count ?? 0) === 0).length,
  };
  if (send) {
    const sorted = (o) => Object.entries(o).sort(([a], [b]) => a.localeCompare(b));
    const lines = [`AP daily reconciliation - ${d}`, "", `Invoices received: ${report.received}`,
      `Invoices posted to EBS: ${report.posted} (touchless ${report.touchless_today})`,
      ...Object.entries(byEntity).map(([k, v]) => `  ${k}: ${v.count} invoices, ${fmtNum(v.amount)}`),
      "", "Open work by status:", ...sorted(report.pending_by_status).map(([k, v]) => `  ${k}: ${v}`),
      "", "Open exceptions:", ...sorted(report.open_exceptions_by_category).map(([k, v]) => `  ${k}: ${v}`),
      "", `Reconciliation with EBS: ${report.reconciliation.status}`];
    notify(c, rule(c.db, "integration").reconciliation_recipients, `AP daily reconciliation ${d}`, lines.join("\n"), "DAILY_RECONCILIATION");
  }
  return report;
}
