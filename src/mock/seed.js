// Builds the initial mock database from the JSON exported out of the original demo (scripts/export-mock-data.py).
import approvals from "./data/approvals.json";
import audit from "./data/audit.json";
import batches from "./data/batches.json";
import corrections from "./data/corrections.json";
import documents from "./data/documents.json";
import ebs from "./data/ebs.json";
import emails from "./data/emails.json";
import exceptions from "./data/exceptions.json";
import outbox from "./data/outbox.json";
import postings from "./data/postings.json";
import rules from "./data/rules.json";
import tickets from "./data/tickets.json";
import users from "./data/users.json";

export const DB_VERSION = 2;

const maxId = (rows) => rows.reduce((m, r) => Math.max(m, r.id), 0);

export function createSeedDb() {
  const clone = (x) => structuredClone(x);
  const db = {
    version: DB_VERSION,
    seeded_at: Date.now(),
    clock: { offset_ms: 0 },
    users: clone(users),
    tickets: clone(tickets).map((t) => ({ ...t, doc_key: documents[t.id] ? String(t.id) : null })),
    emails: clone(emails),
    exceptions: clone(exceptions),
    approvals: clone(approvals),
    audit: clone(audit),
    outbox: clone(outbox),
    postings: clone(postings),
    corrections: clone(corrections),
    rules: clone(rules),
    batches: clone(batches),
    ebs: clone(ebs),
    ref_history: clone(ebs.history),
    inbox: [], // emails waiting for "Poll mailbox" (sample names or simulator uploads)
    uploads: {}, // documents attached to simulator emails, keyed by doc_key
  };
  db.seq = {
    tickets: maxId(db.tickets), emails: maxId(db.emails), exceptions: maxId(db.exceptions),
    approvals: maxId(db.approvals), audit: maxId(db.audit), outbox: maxId(db.outbox), postings: maxId(db.postings),
    corrections: maxId(db.corrections), rules: maxId(db.rules), batches: maxId(db.batches),
  };
  return db;
}

/** Seed records that belong to the given sample emails (used to re-process samples from the simulator). */
export function seedRecordsForSamples(names) {
  const seed = createSeedDb();
  const emailIds = new Set(seed.emails.filter((e) => names.includes(e.sample)).map((e) => e.id));
  const ticketIds = new Set(seed.tickets.filter((t) => emailIds.has(t.email_id)).map((t) => t.id));
  const byTicket = (rows) => rows.filter((r) => ticketIds.has(r.ticket_id));
  return {
    emailIds, ticketIds,
    emails: seed.emails.filter((e) => emailIds.has(e.id)),
    tickets: seed.tickets.filter((t) => ticketIds.has(t.id)),
    exceptions: byTicket(seed.exceptions), approvals: byTicket(seed.approvals), audit: byTicket(seed.audit),
    outbox: byTicket(seed.outbox), postings: byTicket(seed.postings), corrections: byTicket(seed.corrections),
  };
}
