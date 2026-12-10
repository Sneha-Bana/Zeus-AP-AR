// Compares the mock API with responses captured from the ORIGINAL backend (see scripts/export-mock-data.py
// and the parity dump). Build and run:
//   npx vite build --ssr scripts/parity-check.js --outDir <tmp> && node <tmp>/parity-check.js <original_responses.json>
import { readFileSync } from "node:fs";
import { handle } from "../src/mock/router.js";
import { createSeedDb } from "../src/mock/seed.js";

const FIXED = 1_000_000_000_000;
Date.now = () => FIXED; // pin the mock clock to the capture moment (seed_now)

const original = JSON.parse(readFileSync(process.argv[2], "utf-8"));
const db = createSeedDb();
db.seeded_at = FIXED;

const diffs = [];
function compare(a, b, path) {
  if (typeof a === "number" && typeof b === "number") {
    if (Math.abs(a - b) > 0.051) diffs.push(`${path}: ${a} != ${b}`);
    return;
  }
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
    if (a !== b && !(a === undefined && b === null)) diffs.push(`${path}: ${JSON.stringify(a)?.slice(0, 120)} != ${JSON.stringify(b)?.slice(0, 120)}`);
    return;
  }
  if (Array.isArray(a) !== Array.isArray(b)) { diffs.push(`${path}: array/object mismatch`); return; }
  if (Array.isArray(a) && a.length !== b.length) { diffs.push(`${path}: length ${a.length} != ${b.length}`); return; }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (["doc_key", "split_docs"].includes(k)) continue; // mock-only fields
    if (!(k in b) && !(k in a)) continue;
    if (!(k in a)) { diffs.push(`${path}.${k}: missing in mock`); continue; }
    compare(a[k], b[k], `${path}.${k}`);
  }
}

let checked = 0;
for (const [key, exp] of Object.entries(original)) {
  const [user, path] = key.split(" ");
  let got;
  let status = 200;
  try {
    got = handle(db, "GET", path, undefined, user === "-" ? "sgarcia" : user).result;
  } catch (e) {
    status = e.status ?? 500;
    got = { detail: e.message };
  }
  checked += 1;
  if (status !== exp.status) { diffs.push(`${key}: status ${status} != ${exp.status} (${got.detail ?? ""})`); continue; }
  if (status === 200) compare(got, exp.body, key);
}
console.log(`${checked} responses compared, ${diffs.length} differences`);
const byKind = {};
for (const d of diffs) {
  const k = d.replace(/^\S+ /, "").replace(/\/\d+/g, "/:id").replace(/\.\d+\./g, ".N.").split(":")[0];
  byKind[k] = byKind[k] ?? [];
  byKind[k].push(d);
}
for (const [k, list] of Object.entries(byKind).sort((a, b) => b[1].length - a[1].length).slice(0, 40)) {
  console.log(`\n[${list.length}x] ${k}\n   e.g. ${list[0]}`);
}
process.exit(diffs.length ? 1 : 0);
