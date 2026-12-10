// Runs the same action sequence through the mock API as through the ORIGINAL backend and compares every
// step's response and the final state. Timestamps are ignored (the original stamps some rows with wall-clock time).
//   npx vite build --ssr scripts/parity-scenario.js --outDir <tmp> && node <tmp>/parity-scenario.js <scenario.json> <original.json>
import { readFileSync } from "node:fs";
import { handle } from "../src/mock/router.js";
import { createSeedDb } from "../src/mock/seed.js";

const FIXED = 1_000_000_000_000;
Date.now = () => FIXED;

const steps = JSON.parse(readFileSync(process.argv[2], "utf-8"));
const original = JSON.parse(readFileSync(process.argv[3], "utf-8"));
let db = createSeedDb();
db.seeded_at = FIXED;

function call(user, method, path, body) {
  try {
    const r = handle(db, method, path, body, user);
    if (r.db) db = r.db;
    return { status: 200, body: r.result };
  } catch (e) {
    return { status: e.status ?? 500, body: { detail: e.message, stack: e.status ? undefined : e.stack } };
  }
}

const TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const SKIP = new Set(["doc_key", "split_docs", "at", "created_at", "updated_at", "requested_at", "decided_at", "resolved_at", "approved_at",
  "validated_at", "posted_at", "closed_at", "sla_due_at", "receipt_wait_until", "next_retry_at", "extracted_at", "as_of", "now",
  "paid_date", "message_id", "age_hours", "sla_breached", "overdue", "date", "received_at"]);
const diffs = [];
function compare(a, b, path) {
  if (typeof a === "number" && typeof b === "number") {
    if (Math.abs(a - b) > 0.011) diffs.push(`${path}: ${a} != ${b}`);
    return;
  }
  if (typeof a === "string" && typeof b === "string" && TS.test(a) && TS.test(b)) return;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
    if (a !== b && !(a === undefined && b === null)) diffs.push(`${path}: ${JSON.stringify(a)?.slice(0, 160)} != ${JSON.stringify(b)?.slice(0, 160)}`);
    return;
  }
  if (Array.isArray(a) !== Array.isArray(b)) { diffs.push(`${path}: array/object mismatch`); return; }
  if (Array.isArray(a) && a.length !== b.length) {
    diffs.push(`${path}: length ${a.length} != ${b.length}`);
    return;
  }
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (SKIP.has(k)) continue;
    if (!(k in a)) { diffs.push(`${path}.${k}: missing in mock`); continue; }
    compare(a[k], b[k], `${path}.${k}`);
  }
}

steps.forEach(([user, method, path, body], i) => {
  const got = call(user, method, path, body);
  const exp = original.steps[i];
  const label = `step ${i + 1} ${user} ${method} ${path}`;
  if (got.status !== exp.status) diffs.push(`${label}: status ${got.status} != ${exp.status} | mock: ${got.body.detail ?? ""} | orig: ${exp.body.detail ?? ""}`);
  else if (got.status === 200) compare(got.body, exp.body, label);
  else if (got.body.detail !== exp.body.detail) diffs.push(`${label}: message "${got.body.detail}" != "${exp.body.detail}"`);
  if (got.body.stack) console.log(got.body.stack);
});

for (const [key, exp] of Object.entries(original.final)) {
  const [user, path] = key.split(" ");
  const got = call(user, "GET", path);
  if (got.status !== exp.status) diffs.push(`${key}: status ${got.status} != ${exp.status}`);
  else compare(got.body, exp.body, `final ${key}`);
}
console.log(`${steps.length} steps + ${Object.keys(original.final).length} final responses compared, ${diffs.length} differences`);
for (const d of diffs.slice(0, Number(process.argv[4] ?? 80))) console.log(" -", d);
process.exit(diffs.length ? 1 : 0);
