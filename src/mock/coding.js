// Non-PO GL coding (port of services/coding.py). Layers, first hit wins per line: vendor default GL,
// invoice attributes (keywords, service location), EBS posting history for the vendor, AI suggestion.
import { entity, entityByPrefix, history as refHistory, rule, segmentValues } from "./refdata";
import { mostCommon, pyRound } from "./util";

const CODED_TYPES = new Set(["ITEM", "MISCELLANEOUS", "FREIGHT"]);
const STOP = new Set(["the", "and", "for", "service", "services", "invoice"]);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const tokens = (s) => new Set(((s ?? "").toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((w) => !STOP.has(w)));
function sim(a, b) {
  const ta = tokens(a), tb = tokens(b);
  if (!ta.size || !tb.size) return 0;
  const inter = [...ta].filter((w) => tb.has(w)).length;
  return inter / new Set([...ta, ...tb]).size;
}
const splitCombo = (combo) => {
  const [company, cost_center, account, project] = combo.split("-");
  return { company, cost_center, account, project };
};

export function deriveLine(c, t, desc, prefix) {
  const gl = rule(c.db, "gl_rules");
  const proj = gl.default_project ?? "0000";
  const vd = gl.vendor_defaults?.[t.vendor_id ?? ""];
  let out = null;
  if (t.invoice_type === "PREPAYMENT") {
    out = { account: gl.prepayment_account ?? "13100", cost_center: vd?.cost_center ?? "1000", source: "ATTRIBUTE", confidence: 0.95,
      rule: "Prepayment invoice - prepaid expenses" };
  } else if (vd) {
    out = { account: vd.account, cost_center: vd.cost_center, source: "VENDOR_DEFAULT", confidence: 0.98, rule: vd.label };
  }
  if (!out) { // line description first, then the whole invoice
    for (const scope of [desc, `${desc}\n${t.doc_text ?? ""}`]) {
      for (const r of gl.keyword_rules ?? []) {
        const hits = r.keywords.filter((k) => new RegExp(`\\b${escapeRe(k)}s?\\b`, "i").test(scope || ""));
        if (hits.length) {
          out = { account: r.account, cost_center: r.cost_center, source: "ATTRIBUTE", confidence: 0.9,
            rule: `${r.label} (${hits.join(", ")})`, fixed_asset: r.fixed_asset ?? false };
          break;
        }
      }
      if (out) break;
    }
  }
  const withCombo = refHistory(c.db).filter((h) => h.combo);
  if (!out && t.vendor_id) {
    const hist = withCombo.filter((h) => h.vendor_id === t.vendor_id);
    if (hist.length) {
      // stable sort by similarity, as Python's sorted(..., reverse=True)
      const top = hist.map((h, i) => [h, i]).sort((a, b) => sim(desc, b[0].description) - sim(desc, a[0].description) || a[1] - b[1])[0][0];
      const combo = sim(desc, top.description) > 0 ? top.combo : mostCommon(hist.map((h) => h.combo));
      const s = splitCombo(combo);
      out = { account: s.account, cost_center: s.cost_center, project: s.project, source: "HISTORY", confidence: 0.85,
        rule: `${hist.length} prior postings for vendor` };
    }
  }
  if (!out) {
    let best = null, score = 0;
    for (const h of withCombo) {
      const sc = sim(`${desc} ${t.vendor_name}`, h.description);
      if (sc > score) { best = h; score = sc; }
    }
    if (best && score >= 0.2) {
      const s = splitCombo(best.combo);
      out = { account: s.account, cost_center: s.cost_center, project: s.project, source: "AI_SUGGESTION",
        confidence: pyRound(0.5 + score / 2, 2), rule: `similar to '${best.description}'` };
    }
  }
  if (!out) return { source: "NONE", confidence: 0, company: prefix, cost_center: null, account: null, project: proj, combo: null };
  const loc = t.fields?.service_location?.value ?? "";
  for (const lr of gl.location_rules ?? []) {
    if (loc.toLowerCase().includes(lr.match.toLowerCase())) {
      out.cost_center = lr.cost_center;
      out.rule = `${out.rule}; location ${lr.match}`;
    }
  }
  out.project = out.project ?? proj;
  out.company = prefix;
  out.combo = `${prefix}-${out.cost_center}-${out.account}-${out.project}`;
  return out;
}

export function deriveCoding(c, t) {
  const prefix = entity(c.db, t.entity)?.gl_prefix ?? "21";
  let lines = (t.lines ?? []).filter((ln) => CODED_TYPES.has(ln.line_type ?? "ITEM"));
  if (!lines.length) lines = [{ line_no: 1, description: t.invoice_type ?? "Invoice", amount: t.amount ?? 0, line_type: "ITEM" }];
  const allocations = t.extraction_meta?.allocations ?? [];
  const dists = [];
  for (const ln of lines) {
    const base = deriveLine(c, t, ln.description ?? "", prefix);
    if (allocations.length) {
      const total = Number(ln.amount ?? 0);
      let remaining = total;
      allocations.forEach((a, i) => {
        const e = entity(c.db, a.entity) ?? {};
        const amt = i < allocations.length - 1 ? pyRound(total * a.pct / 100, 2) : pyRound(remaining, 2);
        remaining -= amt;
        const d = { ...base, company: e.gl_prefix ?? "??" };
        d.combo = d.account ? `${d.company}-${d.cost_center}-${d.account}-${d.project}` : null;
        dists.push({ ...d, line_no: ln.line_no, description: ln.description, amount: amt, entity: a.entity, allocation_pct: a.pct });
      });
    } else {
      dists.push({ ...base, line_no: ln.line_no, description: ln.description, amount: Number(ln.amount ?? 0), entity: t.entity });
    }
  }
  return dists;
}

export function validateCoding(c, dists) {
  const issues = [];
  const combos = new Set(c.db.ebs.gl_combinations);
  const segs = segmentValues(c.db);
  for (const d of dists) {
    if (!d.account || !d.combo) {
      issues.push({ code: "GL_MISSING", message: `Line ${d.line_no}: no GL coding could be derived` });
      continue;
    }
    const ent = entityByPrefix(c.db, d.company);
    if (!ent) {
      issues.push({ code: "GL_ENTITY_INVALID", message: `Line ${d.line_no}: company ${d.company} is not an AP Automation entity` });
      continue;
    }
    d.entity = ent.code;
    if (combos.has(d.combo)) continue;
    if (!segs.cost_center.has(d.cost_center)) issues.push({ code: "INVALID_COST_CENTER", message: `Line ${d.line_no}: cost centre ${d.cost_center} is not valid` });
    else if (!segs.account.has(d.account)) issues.push({ code: "INVALID_GL", message: `Line ${d.line_no}: GL account ${d.account} is not valid` });
    else if (!segs.project.has(d.project)) issues.push({ code: "INVALID_PROJECT", message: `Line ${d.line_no}: project ${d.project} is not valid` });
    else issues.push({ code: "INVALID_GL", message: `Line ${d.line_no}: combination ${d.combo} is not enabled in EBS` });
  }
  return issues;
}
