// In-browser stand-in for the original REST API: same paths, same response shapes, no network.
import { iso, isoDate, nowMs } from "./clock";
import * as A from "./actions";
import { fail } from "./errors";
import * as J from "./jobs";
import { reenter } from "./pipeline";
import { dailyReconciliation, dashboard } from "./reports";
import { canSeeEntity, emailDict, exceptionDict, ticketDetail, ticketPage, ticketSummary } from "./serializers";
import { CATEGORIES, audit, nextId } from "./workflow";
import documents from "./data/documents.json";
import samples from "./data/samples.json";

const MUTATING = new Set(["POST", "PATCH"]);
const FINAL = ["CLOSED", "REJECTED", "SPLIT", "DONE"];

const requireRole = (c, ...roles) => {
  if (!A.hasRole(c.user, ...roles)) fail(403, `Requires role: ${roles.join(" or ")}`);
};

function getTicket(c, id) {
  const t = c.db.tickets.find((x) => x.id === Number(id));
  if (!t) fail(404, "Ticket not found");
  if (!canSeeEntity(c.user, t.entity)) fail(403, "No access to this operating unit");
  return t;
}

const sortDesc = (rows) => [...rows].sort((a, b) => b.id - a.id);

function listTickets(c, q) {
  const kind = q.get("kind") ?? "INVOICE";
  const status = q.get("status");
  const like = (q.get("q") ?? "").toLowerCase();
  const assigned = q.get("assigned_to");
  return sortDesc(c.db.tickets)
    .filter((t) => !kind || t.kind === kind)
    .filter((t) => !status || status.split(",").includes(t.status))
    .filter((t) => !q.get("queue") || t.queue === q.get("queue"))
    .filter((t) => !q.get("entity") || t.entity === q.get("entity"))
    .filter((t) => !q.get("category") || t.exception_category === q.get("category"))
    .filter((t) => !assigned || t.assigned_to === (assigned === "me" ? c.user.username : assigned))
    .filter((t) => q.get("open_only") !== "true" || !FINAL.includes(t.status))
    .filter((t) => q.get("priority") !== "true" || t.priority_vendor)
    .filter((t) => !like || [t.number, t.invoice_number, t.vendor_name, t.po_number, t.ebs_invoice_num].some((v) => (v ?? "").toLowerCase().includes(like)))
    .slice(0, 500)
    .filter((t) => canSeeEntity(c.user, t.entity))
    .map((t) => ticketSummary(c, t));
}

function exceptionsHub(c, status = "OPEN") {
  const cats = Object.fromEntries(Object.entries(CATEGORIES).map(([k, v]) => [k, { label: v.label, owner_role: v.owner_role, count: 0, overdue: 0 }]));
  const rows = c.db.exceptions.filter((e) => e.status === status)
    .sort((a, b) => (a.sla_due_at ?? "").localeCompare(b.sla_due_at ?? ""))
    .map((e) => [e, c.db.tickets.find((t) => t.id === e.ticket_id)])
    .filter(([, t]) => t && canSeeEntity(c.user, t.entity));
  const items = rows.map(([e, t]) => {
    const d = exceptionDict(c, e);
    cats[e.category] = cats[e.category] ?? { label: e.category, owner_role: e.owner_role, count: 0, overdue: 0 };
    cats[e.category].count += 1;
    cats[e.category].overdue += Number(d.overdue);
    return { ...d, ticket: ticketSummary(c, t) };
  });
  return { categories: cats, items };
}

function myApprovals(c) {
  return sortDesc(c.db.approvals.filter((a) => a.approver === c.user.username)).map((a) => {
    const t = c.db.tickets.find((x) => x.id === a.ticket_id);
    return {
      approval: { id: a.id, level: a.level, status: a.status, requested_at: a.requested_at, decided_at: a.decided_at, comment: a.comment,
        delegated_from: a.delegated_from, reminders_sent: a.reminders_sent },
      ticket: { ...ticketSummary(c, t), coding: t.coding, approval_route: t.approval_route },
    };
  });
}

const ruleVersion = (r) => ({ ...r });

function rulesList(c) {
  const out = {};
  const rows = [...c.db.rules].sort((a, b) => a.rule_type.localeCompare(b.rule_type) || b.version - a.version);
  for (const r of rows) {
    const o = (out[r.rule_type] = out[r.rule_type] ?? { active: null, drafts: [], history: [] });
    if (r.status === "ACTIVE") o.active = ruleVersion(r);
    else if (r.status === "DRAFT") o.drafts.push(ruleVersion(r));
    const { data: _data, ...hist } = r;
    o.history.push(hist);
  }
  return out;
}

function saveDraft(c, type, body) {
  requireRole(c, "admin");
  if (!c.db.rules.some((r) => r.rule_type === type)) fail(400, `Unknown rule type ${type}`);
  const version = Math.max(...c.db.rules.filter((r) => r.rule_type === type).map((r) => r.version)) + 1;
  const rv = { id: nextId(c.db, "rules"), rule_type: type, version, data: body.data, status: "DRAFT", comment: body.comment || null,
    created_by: c.user.username, created_at: c.ts, approved_by: null, approved_at: null };
  c.db.rules.push(rv);
  return rv;
}

function publishDraft(c, vid) {
  requireRole(c, "admin");
  const rv = c.db.rules.find((r) => r.id === vid) ?? fail(404, "Not Found");
  if (rv.status !== "DRAFT") fail(400, "Only drafts can be published");
  if (rv.created_by === c.user.username) fail(400, "Maker/checker: a different admin must publish this change");
  for (const old of c.db.rules) if (old.rule_type === rv.rule_type && old.status === "ACTIVE") old.status = "RETIRED";
  Object.assign(rv, { status: "ACTIVE", approved_by: c.user.username, approved_at: c.ts });
  audit(c, c.user.username, "RULES_PUBLISHED", null, { rule_type: rv.rule_type, version: rv.version, maker: rv.created_by }, "ruleversion", String(rv.id));
  return rv;
}

function rejectDraft(c, vid) {
  requireRole(c, "admin");
  const rv = c.db.rules.find((r) => r.id === vid);
  if (!rv || rv.status !== "DRAFT") fail(400, "Not a draft");
  rv.status = "REJECTED";
  return rv;
}

function runJob(c, name) {
  const fns = {
    poll: () => J.pollMailbox(c),
    sync: () => ({ run: J.syncReferenceData(c), after: J.afterSync(c) }),
    retries: () => J.retryPostings(c),
    reminders: () => J.approvalReminders(c),
    cycle: () => ({ intake: J.pollMailbox(c), after_sync: J.afterSync(c), retries: J.retryPostings(c), approvals: J.approvalReminders(c) }),
  };
  if (!fns[name]) fail(404, "Unknown job");
  return { job: name, result: fns[name]() };
}

/** Route table: [method, pattern, handler(c, params, body, query)]. More specific paths first. */
const ROUTES = [
  ["GET", /^\/me$/, (c) => {
    const { email: _email, ...me } = c.user;
    return me;
  }],
  ["GET", /^\/users$/, (c) => c.db.users.map((u) => ({ ...u }))],
  ["POST", /^\/me\/out-of-office$/, (c, _p, b) => {
    const u = c.db.users.find((x) => x.username === c.user.username);
    u.out_of_office = Boolean(b.out_of_office);
    u.delegate_to = b.delegate_to ?? null;
    return { ok: true };
  }],
  ["GET", /^\/tickets$/, (c, _p, _b, q) => listTickets(c, q)],
  ["POST", /^\/tickets\/assign$/, (c, _p, b) => {
    if (!A.hasRole(c.user, "supervisor") && !(b.to === c.user.username && A.hasRole(c.user, "processor"))) {
      fail(403, "Only supervisors can assign tickets to others");
    }
    return { assigned: A.assign(c, (b.ticket_ids ?? []).map((id) => getTicket(c, id)), b.to || null) };
  }],
  ["GET", /^\/tickets\/(\d+)$/, (c, [id]) => ticketPage(c, getTicket(c, id))],
  // Stands in for the original /preview and /document endpoints: pre-rendered page images and the original file.
  ["GET", /^\/tickets\/(\d+)\/document$/, (c, [id]) => {
    const t = getTicket(c, id);
    const doc = t.doc_key ? documents[t.doc_key] ?? c.db.uploads?.[t.doc_key] : null;
    if (!doc || t.kind === "EMAIL") fail(404, "Document not found");
    return { name: doc.name, file: doc.file ?? null, type: doc.type ?? null, pages: doc.pages ?? [] };
  }],
  ["PATCH", /^\/tickets\/(\d+)$/, (c, [id], b) => {
    requireRole(c, "processor", "supervisor");
    const t = getTicket(c, id);
    A.updateFields(c, t, b.fields, b.lines, b.header);
    return ticketDetail(c, t);
  }],
  ["POST", /^\/tickets\/(\d+)\/validate$/, (c, [id], b) => {
    requireRole(c, "processor", "supervisor");
    const t = getTicket(c, id);
    if (b && (Object.keys(b.fields ?? {}).length || (b.lines !== null && b.lines !== undefined) || Object.keys(b.header ?? {}).length)) {
      A.updateFields(c, t, b.fields, b.lines, b.header);
    }
    A.confirmValidation(c, t);
    return ticketSummary(c, t);
  }],
  ["POST", /^\/tickets\/(\d+)\/gl-date$/, (c, [id], b) => {
    requireRole(c, "processor", "supervisor");
    return ticketSummary(c, A.overrideGlDate(c, getTicket(c, id), b.gl_date));
  }],
  ["POST", /^\/tickets\/(\d+)\/split$/, (c, [id], b) => {
    requireRole(c, "processor", "supervisor");
    const t = getTicket(c, id);
    if (t.status !== "SPLIT_REVIEW") fail(400, "Ticket is not awaiting split review");
    return A.confirmSplit(c, t, b.groups ?? null).map((x) => ticketSummary(c, x));
  }],
  ["POST", /^\/tickets\/(\d+)\/coding$/, (c, [id], b) => {
    requireRole(c, "processor", "supervisor");
    return ticketSummary(c, A.confirmCoding(c, getTicket(c, id), b.distributions ?? null));
  }],
  ["POST", /^\/tickets\/(\d+)\/resolve$/, (c, [id], b) => {
    const t = getTicket(c, id);
    A.resolveException(c, t, b.exception_id ?? null, b.action, b.note ?? null);
    return ticketSummary(c, t);
  }],
  ["POST", /^\/tickets\/(\d+)\/approve$/, (c, [id], b) => {
    requireRole(c, "approver");
    const t = getTicket(c, id);
    A.approvalDecision(c, t, b.decision, b.comment ?? null);
    return ticketSummary(c, t);
  }],
  ["POST", /^\/tickets\/(\d+)\/delegate$/, (c, [id], b) => {
    requireRole(c, "approver");
    const t = getTicket(c, id);
    A.approvalDelegate(c, t, b.to);
    return ticketSummary(c, t);
  }],
  ["POST", /^\/tickets\/(\d+)\/close-tracked$/, (c, [id], b) => ticketSummary(c, A.closeTracked(c, getTicket(c, id), b.note ?? ""))],
  ["POST", /^\/tickets\/(\d+)\/reclassify$/, (c, [id]) => {
    requireRole(c, "processor", "supervisor");
    return { created: A.reclassifyAsInvoice(c, getTicket(c, id)) };
  }],
  ["POST", /^\/tickets\/(\d+)\/rerun$/, (c, [id]) => {
    requireRole(c, "supervisor");
    return ticketSummary(c, reenter(c, getTicket(c, id), c.user.username));
  }],
  ["POST", /^\/tickets\/(\d+)\/refresh-ebs$/, (c, [id]) => ticketSummary(c, A.refreshPosted(c, getTicket(c, id)))],
  ["GET", /^\/emails\/(\d+)$/, (c, [id]) => emailDict(c.db.emails.find((e) => e.id === Number(id))) ?? fail(404, "Not Found")],
  ["GET", /^\/exceptions$/, (c, _p, _b, q) => exceptionsHub(c, q.get("status") ?? "OPEN")],
  ["GET", /^\/approvals\/mine$/, (c) => myApprovals(c)],
  ["GET", /^\/dashboard$/, (c) => dashboard(c)],
  ["POST", /^\/reports\/reconciliation$/, (c, _p, b) => dailyReconciliation(c, b.day ?? null, b.send ?? true)],
  ["GET", /^\/batches$/, (c) => sortDesc(c.db.batches).map(({ id: _id, ...b }) => b)],
  ["GET", /^\/outbox$/, (c) => sortDesc(c.db.outbox).slice(0, 300)],
  ["GET", /^\/audit$/, (c, _p, _b, q) => {
    requireRole(c, "supervisor", "admin", "management");
    return sortDesc(c.db.audit).slice(0, Number(q.get("limit") ?? 300));
  }],
  ["GET", /^\/corrections$/, (c) => sortDesc(c.db.corrections)],
  ["GET", /^\/rules$/, (c) => rulesList(c)],
  ["POST", /^\/rules\/versions\/(\d+)\/publish$/, (c, [vid]) => publishDraft(c, Number(vid))],
  ["POST", /^\/rules\/versions\/(\d+)\/reject$/, (c, [vid]) => rejectDraft(c, Number(vid))],
  ["POST", /^\/rules\/([a-z_]+)$/, (c, [type], b) => saveDraft(c, type, b)],
  ["POST", /^\/jobs\/([a-z]+)$/, (c, [name]) => runJob(c, name)],
  ["GET", /^\/clock$/, (c) => ({ now: iso(c.now), offset_days: Math.round(((c.db.clock?.offset_ms ?? 0) / 86400000) * 100) / 100 })],
  // simulator
  ["GET", /^\/sim\/ebs$/, (c) => J.ebsState(c)],
  ["POST", /^\/sim\/ebs\/receipt$/, (c, _p, b) => J.addReceipt(c, b)],
  ["POST", /^\/sim\/ebs\/vendor$/, (c, _p, b) => J.createVendor(c, b)],
  ["POST", /^\/sim\/ebs\/vendor-status$/, (c, _p, b) => J.vendorStatus(c, b)],
  ["POST", /^\/sim\/ebs\/hold$/, (c, _p, b) => J.placeHold(c, b)],
  ["POST", /^\/sim\/ebs\/release-holds\/([^/]+)$/, (c, [id]) => J.releaseHolds(c, id)],
  ["POST", /^\/sim\/ebs\/pay\/([^/]+)$/, (c, [id]) => J.payInvoice(c, id)],
  ["POST", /^\/sim\/ebs\/fail-next$/, (c, _p, b) => J.failNext(c, Number(b.n ?? 1))],
  ["POST", /^\/sim\/clock\/advance$/, (c, _p, b) => {
    c.db.clock = { offset_ms: (c.db.clock?.offset_ms ?? 0) + ((b.days ?? 0) * 24 + (b.hours ?? 0)) * 3600000 };
    const now = nowMs(c.db);
    return { now: iso(now).slice(0, 16), offset_days: c.db.clock.offset_ms / 86400000 };
  }],
  ["POST", /^\/sim\/clock\/reset$/, (c) => {
    c.db.clock = { offset_ms: 0 };
    return { now: iso(nowMs(c.db)).slice(0, 16) };
  }],
  ["POST", /^\/sim\/reset$/, (c) => {
    const fresh = J.freshDb();
    for (const k of Object.keys(c.db)) delete c.db[k];
    Object.assign(c.db, fresh);
    return { ok: true, tickets: fresh.tickets.length };
  }],
  ["GET", /^\/sim\/samples$/, () => [...samples]],
  ["POST", /^\/sim\/samples\/load$/, (c, _p, b) => J.loadSamples(c, b.names ?? null, samples)],
  // The page sends { sender, subject, body, files: [{ name, type, size, data_url }] } in place of the original multipart form.
  // A file's content (data URL) is kept only when small enough for browser storage; the viewer then shows it.
  ["POST", /^\/sim\/mailbox\/send$/, (c, _p, b) => {
    c.db.uploads = c.db.uploads ?? {};
    const files = (b.files ?? []).map((f) => {
      const key = `u${nextId(c.db, "uploads")}`;
      const image = (f.type ?? "").startsWith("image/");
      c.db.uploads[key] = { name: f.name, type: f.type ?? "", size: f.size ?? 0, file: f.data_url ?? null,
        pages: image && f.data_url ? [f.data_url] : [] };
      return { name: f.name, type: f.type ?? "", size: f.size ?? 0, doc_key: key };
    });
    c.db.inbox = [...(c.db.inbox ?? []), { type: "upload", sender: b.sender || "vendor@example.com", subject: b.subject || "Invoice",
      body: b.body ?? "", files }];
    return { queued: `upload-${isoDate(c.now).replace(/-/g, "")}.eml` };
  }],
];

/**
 * Handles one request against `db`. Mutating requests work on a copy; the caller commits `db` from the
 * result only when the handler succeeds, so a failed action leaves the data untouched (like a rollback).
 */
export function handle(db, method, path, body, username) {
  const [pathname, search = ""] = path.split("?");
  const query = new URLSearchParams(search);
  const work = MUTATING.has(method) ? structuredClone(db) : db;
  const user = work.users.find((u) => u.username === username) ?? fail(401, "Unknown user");
  const now = nowMs(work);
  const c = { db: work, user, now, ts: iso(now) };
  for (const [m, re, fn] of ROUTES) {
    if (m !== method) continue;
    const match = pathname.match(re);
    if (match) {
      const result = fn(c, match.slice(1), body ?? {}, query);
      return { result: structuredClone(result), db: MUTATING.has(method) ? work : null };
    }
  }
  return fail(404, "Not Found");
}
