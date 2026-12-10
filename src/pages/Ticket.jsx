import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Badge, Conf, Err } from "../components/ui";
import { useLoad } from "../hooks/useLoad";
import { useToast } from "../hooks/useToast";
import { api } from "../lib/api";
import { fmtDate, fmtDateTime, fmtMoney, humanize } from "../lib/format";

const FIELD_LABELS = [
  ["vendor_name", "Vendor name"], ["remit_to", "Remit-to address"], ["invoice_number", "Invoice number"],
  ["invoice_date", "Invoice date"], ["due_date", "Payment due date"], ["amount", "Invoice amount"], ["currency", "Currency"],
  ["po_number", "PO number"], ["payment_terms", "Payment terms"], ["tax_amount", "Tax"], ["freight_amount", "Freight"],
  ["account_number", "Account number"], ["service_location", "Service location"], ["bill_to", "Bill to"],
  ["original_invoice", "Original invoice (credit)"],
];
const EDITABLE = ["VALIDATION_PENDING", "EXCEPTION", "VENDOR_HOLD", "CODING_REVIEW"];
const INVOICE_TYPES = ["STANDARD", "UTILITY", "FREIGHT", "RENT", "LEGAL", "AUDIT_CONSULTING", "MARKETING", "PRF", "SUBSCRIPTION_GYM",
  "GOVERNMENT_FEE", "INTERCOMPANY", "CONTRACT", "INSURANCE", "PREPAYMENT", "WIRE", "CHECK_REQUEST"];

export default function TicketPage({ user }) {
  const { id } = useParams();
  const { tick, show, bump } = useToast();
  const { data: t, error, reload } = useLoad(() => api.get(`/tickets/${id}`), [id, tick]);
  const [tab, setTab] = useState("data");
  // open the tab that matches the ticket's state whenever another ticket opens or its status changes
  const tabKey = t ? `${t.id}:${t.status}` : null;
  const [tabFor, setTabFor] = useState(null);
  if (t && tabFor !== tabKey) {
    setTabFor(tabKey);
    setTab(defaultTab(t));
  }

  if (error) return <Err e={error} />;
  if (!t) return <div className="muted">Loading…</div>;

  const act = async (fn, msg) => {
    try { await fn(); show(msg); bump(); reload(); } catch (e) { show(e.message); }
  };
  const roles = user?.roles ?? [];

  const tabs = [["data", "Invoice data"]];
  if (t.po_type === "PO") tabs.push(["matching", "PO matching"]);
  if (t.po_type === "NON_PO") tabs.push(["coding", "GL coding"], ["approvals", `Approvals${t.approvals.length ? ` (${t.approvals.length})` : ""}`]);
  tabs.push(["exceptions", `Exceptions${t.open_exceptions ? ` (${t.open_exceptions})` : ""}`], ["ebs", "EBS"], ["email", "Email"], ["history", "History"]);

  return (
    <>
      <div className="row small muted" style={{ marginBottom: 6 }}><Link to="/queue">← Invoices</Link>{t.parent_id && <> · split from <Link to={`/tickets/${t.parent_id}`}>parent ticket</Link></>}</div>
      <div className="pagehead">
        <div>
          <div className="row"><h1 className="mono">{t.number}</h1><Badge s={t.status} />
            {t.priority_vendor && <span className="chip flag">Priority vendor</span>}
            {t.flags.filter((f) => f !== "PRIORITY_VENDOR").map((f) => <span key={f} className="chip flag">{humanize(f)}</span>)}
          </div>
          <p>{t.kind === "EMAIL" ? `Tracked email · ${humanize(t.intent)}` : <>
            <b>{t.vendor_name ?? "Unknown vendor"}</b> · {t.invoice_number ?? "no invoice #"} · {fmtMoney(t.amount, t.currency)} ·{" "}
            {t.po_type === "PO" ? `PO ${t.po_number}` : t.po_type ? "Non-PO" : "type pending"} · {humanize(t.invoice_type)}{t.doc_type !== "INVOICE" && ` · ${humanize(t.doc_type)}`} · {t.entity ?? "entity ?"} · queue {humanize(t.queue)}
          </>}</p>
        </div>
        <div className="row small muted">Assigned to <b>{t.assigned_to ?? "—"}</b> · received {fmtDateTime(t.received_at)} · SLA {fmtDateTime(t.sla_due_at)}{t.sla_breached && <span className="badge bad">SLA breached</span>}</div>
      </div>
      {t.kind === "INVOICE" && <StageBar t={t} />}
      {t.extraction_meta?.review_reason && t.status === "VALIDATION_PENDING" && <div className="warnbox" style={{ marginBottom: 12 }}>Review needed: {t.extraction_meta.review_reason}</div>}
      {t.status === "CODING_REVIEW" && <div className="warnbox" style={{ marginBottom: 12 }}>{t.extraction_meta?.review_reason}</div>}
      {t.status === "RECEIPT_WAIT" && <div className="note" style={{ marginBottom: 12 }}>Waiting for the goods receipt in EBS until {fmtDateTime(t.receipt_wait_until)}. The receiver and buyer were notified; after that the invoice moves to the "receipt missing" queue.</div>}

      <div className="split">
        <DocView t={t} />
        <div>
          {t.status === "SPLIT_REVIEW" ? <SplitReview t={t} act={act} /> : (
            <div className="card">
              <div className="tabs">{tabs.map(([k, l]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}</div>
              {tab === "data" && <DataTab t={t} act={act} roles={roles} />}
              {tab === "matching" && <MatchTab t={t} />}
              {tab === "coding" && <CodingTab t={t} act={act} roles={roles} />}
              {tab === "approvals" && <ApprovalsTab t={t} act={act} user={user} />}
              {tab === "exceptions" && <ExceptionsTab t={t} act={act} roles={roles} />}
              {tab === "ebs" && <EbsTab t={t} act={act} />}
              {tab === "email" && <EmailTab t={t} act={act} />}
              {tab === "history" && <HistoryTab t={t} />}
            </div>
          )}
          {t.children.length > 0 && (
            <div className="card" style={{ marginTop: 12 }}><h2>Split into {t.children.length} invoices</h2>
              <table className="t"><tbody>{t.children.map((c) => <tr key={c.id}><td><Link to={`/tickets/${c.id}`} className="mono">{c.number}</Link></td><td>{c.invoice_number}</td><td>{c.entity}</td><td className="num">{fmtMoney(c.amount, c.currency)}</td><td><Badge s={c.status} /></td></tr>)}</tbody></table>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function defaultTab(t) {
  if (t.status === "EXCEPTION" || t.status === "VENDOR_HOLD" || t.status === "POSTED_ON_HOLD") return "exceptions";
  if (t.status === "APPROVAL_PENDING") return "approvals";
  if (t.status === "CODING_REVIEW") return "coding";
  if (t.status === "RECEIPT_WAIT") return "matching";
  return "data";
}

function StageBar({ t }) {
  const stages = t.po_type === "PO"
    ? ["ENRICH", "VALIDATION", "VENDOR", "DUPLICATE", "MATCH", "PRE_POST", "POST"]
    : ["ENRICH", "VALIDATION", "VENDOR", "DUPLICATE", "CODING", "APPROVAL", "PRE_POST", "POST"];
  const labels = { ENRICH: "Extract", VALIDATION: "Validate", VENDOR: "Vendor", DUPLICATE: "Duplicates", MATCH: "PO match", CODING: "GL coding", APPROVAL: "Approval", PRE_POST: "Pre-posting", POST: "Post to EBS" };
  const idx = stages.indexOf(t.stage);
  const done = ["CLOSED", "POSTED_ON_HOLD"].includes(t.status);
  const failed = ["EXCEPTION", "VENDOR_HOLD", "REJECTED"].includes(t.status);
  return (
    <div className="statusbar">
      {stages.map((s, i) => {
        const cls = done || i < idx ? "done" : i === idx ? (failed ? "fail" : "cur") : "";
        return <span key={s} className={`st ${cls}`}>{labels[s]}</span>;
      })}
    </div>
  );
}

function DocView({ t }) {
  // Pre-rendered page images and the original file stand in for the original server-side preview endpoints.
  const hasDoc = Boolean(t.document_name) && t.kind !== "EMAIL";
  const { data: doc, error } = useLoad(() => (hasDoc ? api.get(`/tickets/${t.id}/document`) : Promise.resolve(null)), [t.id, t.document_name, t.kind]);
  const want = doc && (t.document_pages?.length ? t.document_pages : doc.pages.map((_, i) => i));
  const pages = want ? want.map((p) => doc.pages[p]).filter(Boolean) : [];
  const state = !hasDoc || error ? "none" : !doc ? "loading" : pages.length ? "ok" : doc.file ? "file" : "none";
  const file = doc?.file ? { url: doc.file, type: doc.type } : null;
  const open = () => { if (file) window.open(file.url, "_blank"); };
  return (
    <div className="docview">
      {state !== "none" && <div className="dtool"><span>{t.document_name}</span><a href="#" onClick={(e) => { e.preventDefault(); open(); }}>Open original ↗</a></div>}
      {state === "loading" && <div className="nodoc">Loading document…</div>}
      {state === "none" && <div className="nodoc">{t.kind === "EMAIL" ? "Tracked email - see the Email tab" : "No readable document attached"}</div>}
      {state === "ok" && <div className="pages">{pages.map((u, i) => <img key={i} src={u} alt={`page ${i + 1}`} />)}</div>}
      {state === "file" && file && (
        <div className="nodoc"><div>{t.document_name}<br /><br /><a className="btn" href={file.url} download={t.document_name}>Download original</a>
          <p className="small">Spreadsheet invoices are read cell by cell; extracted values are on the right.</p></div></div>
      )}
    </div>
  );
}

function DataTab({ t, act, roles }) {
  const editable = EDITABLE.includes(t.status) && (roles.includes("processor") || roles.includes("supervisor"));
  const [vals, setVals] = useState({});
  const [lines, setLines] = useState(t.lines);
  const [header, setHeader] = useState({});
  const [glDate, setGlDate] = useState(t.gl_date ?? "");
  // a reloaded ticket discards unsaved edits
  const [shown, setShown] = useState(t);
  if (shown !== t) { setShown(t); setVals({}); setLines(t.lines); setHeader({}); setGlDate(t.gl_date ?? ""); }
  const changedFields = Object.fromEntries(Object.entries(vals).filter(([k, v]) => String(t.fields[k]?.value ?? "") !== String(v)));
  const linesChanged = JSON.stringify(lines) !== JSON.stringify(t.lines);
  const payload = { fields: changedFields, lines: linesChanged ? lines : null, header };
  const setLine = (i, k, v) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));

  return (
    <>
      {editable && (
        <div className="row" style={{ marginBottom: 10 }}>
          {t.status === "VALIDATION_PENDING"
            ? <button className="btn ok" onClick={() => act(() => api.post(`/tickets/${t.id}/validate`, payload), "Validated - invoice continues to the next step")}>Confirm & continue</button>
            : <button className="btn primary" onClick={() => act(() => api.patch(`/tickets/${t.id}`, payload), "Changes saved")}>Save changes</button>}
          <span className="small muted">Corrections are logged and reviewed monthly to improve extraction.</span>
        </div>
      )}
      <div className="row small" style={{ marginBottom: 8 }}>
        <span className="muted">Source:</span> <span className="chip">{({ pdf_native: "Native PDF", image: "Scanned image", handwritten: "Handwritten", excel: "Excel" })[t.extraction_meta?.source_type] ?? t.extraction_meta?.source_type}</span>
        {t.extraction_meta?.ocr_confidence != null && <span className="badge warn">Read by OCR · {Math.round(t.extraction_meta.ocr_confidence * 100)}% confidence - check every field</span>}
        {t.auto_passed && <span className="badge ok">Auto-validated (P1)</span>}
        {t.validated_by && !t.auto_passed && <span className="badge info">Validated by {t.validated_by}</span>}
        {t.supporting_docs.map((s) => <span key={s} className="chip">{humanize(s)}</span>)}
      </div>
      <div>
        {FIELD_LABELS.map(([k, label]) => {
          const f = t.fields[k];
          if (!f && !editable) return null;
          const flagged = f && f.passed === false;
          return (
            <div key={k} className={`fieldrow ${flagged ? "flagged" : ""}`}>
              <span className="name">{label}{k === "vendor_name" && f?.ebs_match !== undefined && <div className="small muted">EBS match {Math.round((f.ebs_match ?? 0) * 100)}% {t.vendor_id && `· ${t.vendor_id}`}</div>}</span>
              {editable ? <input value={vals[k] ?? f?.value ?? ""} onChange={(e) => setVals({ ...vals, [k]: e.target.value })} />
                : <span>{k === "amount" ? fmtMoney(f?.value, t.currency) : (f?.value ?? <span className="muted">—</span>)}</span>}
              <span>{f?.source === "USER" ? <span className="conf hi">keyed</span> : (f?.value === null || f?.value === undefined || f?.value === "") ? <span className="conf muted">—</span> : <Conf c={f?.confidence} />}</span>
            </div>
          );
        })}
      </div>
      <h3 style={{ marginTop: 16 }}>Classification</h3>
      <div className="grid g3">
        <label className="fld">Invoice type
          {editable ? <select value={header.invoice_type ?? t.invoice_type ?? ""} onChange={(e) => setHeader({ ...header, invoice_type: e.target.value })}>{INVOICE_TYPES.map((x) => <option key={x} value={x}>{humanize(x)}</option>)}</select>
            : <b>{humanize(t.invoice_type)}</b>}</label>
        <label className="fld">Entity (operating unit)
          {editable ? <select value={header.entity ?? t.entity ?? ""} onChange={(e) => setHeader({ ...header, entity: e.target.value })}><option value="">—</option>{["ZIP", "ZCL", "CATHX", "IRL"].map((x) => <option key={x}>{x}</option>)}</select>
            : <b>{t.entity ?? "—"}</b>}</label>
        <label className="fld">Document type
          {editable ? <select value={header.doc_type ?? t.doc_type} onChange={(e) => setHeader({ ...header, doc_type: e.target.value })}>{["INVOICE", "CREDIT_MEMO", "DEBIT_MEMO"].map((x) => <option key={x} value={x}>{humanize(x)}</option>)}</select>
            : <b>{humanize(t.doc_type)}</b>}</label>
        <div className="fld"><span>Payment method (EBS site)</span><b>{humanize(t.payment_method)}</b></div>
        <div className="fld"><span>Terms / due date</span><b>{t.payment_terms ?? "—"} · {fmtDate(t.due_date)}</b></div>
        <div className="fld"><span>GL (posting) date</span>
          <div className="row"><input type="date" value={glDate} onChange={(e) => setGlDate(e.target.value)} disabled={!editable && !["APPROVAL_PENDING", "RECEIPT_WAIT"].includes(t.status)} style={{ width: 150 }} />
            {glDate !== t.gl_date && <button className="btn sm" onClick={() => act(() => api.post(`/tickets/${t.id}/gl-date`, { gl_date: glDate }), "GL date overridden")}>Override</button>}</div></div>
      </div>
      <h3 style={{ marginTop: 16 }}>Lines</h3>
      <div className="tablewrap">
        <table className="t">
          <thead><tr><th>#</th><th>Description</th><th>Type</th><th className="num">Qty</th><th className="num">Unit price</th><th className="num">Amount</th><th>PO line</th>{editable && <th />}</tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td>{l.line_no}</td>
                <td>{editable ? <input value={l.description ?? ""} onChange={(e) => setLine(i, "description", e.target.value)} style={{ width: "100%" }} /> : l.description}</td>
                <td className="small">{editable ? <select value={l.line_type} onChange={(e) => setLine(i, "line_type", e.target.value)}>{["ITEM", "FREIGHT", "TAX", "MISCELLANEOUS"].map((x) => <option key={x}>{x}</option>)}</select> : humanize(l.line_type)}</td>
                <td className="num">{editable ? <input value={l.quantity ?? ""} onChange={(e) => setLine(i, "quantity", parseFloat(e.target.value) || 0)} style={{ width: 70 }} /> : l.quantity}</td>
                <td className="num">{editable ? <input value={l.unit_price ?? ""} onChange={(e) => setLine(i, "unit_price", parseFloat(e.target.value) || 0)} style={{ width: 90 }} /> : fmtMoney(l.unit_price)}</td>
                <td className="num">{editable ? <input value={l.amount ?? ""} onChange={(e) => setLine(i, "amount", parseFloat(e.target.value) || 0)} style={{ width: 100 }} /> : fmtMoney(l.amount)}</td>
                <td>{editable ? <input value={l.po_line ?? ""} onChange={(e) => setLine(i, "po_line", e.target.value ? parseInt(e.target.value) : null)} style={{ width: 50 }} /> : (l.po_line ?? "—")}</td>
                {editable && <td><button className="btn sm danger" onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button></td>}
              </tr>
            ))}
            {!lines.length && <tr><td colSpan={8} className="muted small">No lines extracted - header amount is used.</td></tr>}
          </tbody>
        </table>
      </div>
      {editable && <button className="btn sm" style={{ marginTop: 8 }} onClick={() => setLines([...lines, { line_no: lines.length + 1, description: "", line_type: "ITEM", quantity: 1, unit_price: 0, amount: 0 }])}>+ Add line</button>}
    </>
  );
}

function MatchTab({ t }) {
  const m = t.match_result;
  if (!m || !m.lines) return <div className="muted">Matching runs after vendor and duplicate checks.</div>;
  return (
    <>
      <div className="row small" style={{ marginBottom: 10 }}>
        <span>PO <b>{m.po_number}</b></span><span className="chip">{humanize(m.po_type)}</span>{m.release && <span className="chip">Release {m.release}</span>}
        <span className="chip">{m.match_type ?? "—"} match</span><span>Buyer {m.buyer}</span><Badge s={m.status === "MATCHED" ? "CLOSED" : m.status === "RECEIPT_WAIT" ? "RECEIPT_WAIT" : "EXCEPTION"} label={humanize(m.status)} />
      </div>
      <div className="tablewrap"><table className="t">
        <thead><tr><th>Inv line</th><th>PO line</th><th className="num">Qty</th><th className="num">Price</th><th className="num">PO price</th><th className="num">Ordered</th><th className="num">Received</th><th className="num">Billed</th><th>Ship-to</th><th>Result</th></tr></thead>
        <tbody>{m.lines.map((l) => (
          <tr key={l.invoice_line}><td>{l.invoice_line}<div className="small muted">{l.description}</div></td><td>{l.po_line ?? "—"}<div className="small muted">{l.match_option}</div></td>
            <td className="num">{l.quantity}</td><td className="num">{fmtMoney(l.unit_price)}</td><td className="num">{fmtMoney(l.po_price)}</td>
            <td className="num">{l.ordered ?? "—"}</td><td className="num">{l.received ?? "—"}</td><td className="num">{l.billed ?? "—"}</td><td className="small">{l.ship_to ?? "—"}</td>
            <td><Badge s={l.status === "OK" ? "CLOSED" : "EXCEPTION"} label={humanize(l.status)} />{l.notes?.map((n) => <div key={n} className="small muted">{n}</div>)}</td></tr>
        ))}</tbody>
      </table></div>
      {m.tax && <p className="small">Cathx tax check: invoiced {fmtMoney(m.tax.invoiced)} vs expected {fmtMoney(m.tax.expected)}</p>}
      {m.issues?.length > 0 && <div className="err" style={{ marginTop: 10 }}>{m.issues.map((i) => <div key={i.code + i.line}>{i.message}</div>)}</div>}
    </>
  );
}

function CodingTab({ t, act, roles }) {
  const [rows, setRows] = useState(t.coding);
  const [shown, setShown] = useState(t);
  if (shown !== t) { setShown(t); setRows(t.coding); }
  const editable = ["CODING_REVIEW", "EXCEPTION", "VALIDATION_PENDING"].includes(t.status) && (roles.includes("processor") || roles.includes("supervisor"));
  const set = (i, k, v) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  if (!rows.length) return <div className="muted">GL coding is derived after vendor and duplicate checks.</div>;
  return (
    <>
      <p className="small muted" style={{ marginTop: 0 }}>Layered derivation: vendor default → invoice attributes → EBS history → AI suggestion (user confirms). Entity follows the company segment (21 ZIP, 01 ZCL, 20 Cathx, 30 Ireland).</p>
      <div className="tablewrap"><table className="t">
        <thead><tr><th>Line</th><th>Entity</th><th>Company</th><th>Cost centre</th><th>Account</th><th>Project</th><th className="num">Amount</th><th>Source</th></tr></thead>
        <tbody>{rows.map((r, i) => (
          <tr key={i}><td>{r.line_no}<div className="small muted">{r.description}</div></td><td>{r.entity}{r.allocation_pct && <div className="small muted">{r.allocation_pct}%</div>}</td>
            {["company", "cost_center", "account", "project"].map((k) => <td key={k}>{editable ? <input value={r[k] ?? ""} onChange={(e) => set(i, k, e.target.value)} style={{ width: 70 }} className="mono" /> : <span className="mono">{r[k] ?? "—"}</span>}</td>)}
            <td className="num">{fmtMoney(r.amount, t.currency)}</td>
            <td><span className={`badge ${r.source === "AI_SUGGESTION" ? "warn" : r.source === "NONE" ? "bad" : "ok"}`}>{humanize(r.source)}</span>{r.fixed_asset && <span className="chip flag">Fixed asset</span>}<div className="small muted">{r.rule} {r.confidence ? `· ${Math.round(r.confidence * 100)}%` : ""}</div></td></tr>
        ))}</tbody>
      </table></div>
      {editable && <div className="row" style={{ marginTop: 10 }}><button className="btn ok" onClick={() => act(() => api.post(`/tickets/${t.id}/coding`, { distributions: rows }), "Coding confirmed")}>Confirm coding</button></div>}
    </>
  );
}

function ApprovalsTab({ t, act, user }) {
  const [comment, setComment] = useState("");
  const [to, setTo] = useState("dchen");
  const r = t.approval_route ?? {};
  return (
    <>
      {r.status === "AUTO" && <div className="note">Auto-approved: {r.reason}</div>}
      {r.matrix_row && <p className="small muted">Matrix row: entity {r.matrix_row.entity}, type {r.matrix_row.invoice_type}, {fmtMoney(r.matrix_row.min)}–{r.matrix_row.max ? fmtMoney(r.matrix_row.max) : "∞"} → {r.matrix_row.approvers.join(" → ")}</p>}
      <div className="tablewrap"><table className="t">
        <thead><tr><th>Round</th><th>Level</th><th>Approver</th><th>Status</th><th>Requested</th><th>Decided</th><th>Comment</th></tr></thead>
        <tbody>{t.approvals.map((a) => (
          <tr key={a.id}><td>{a.round}</td><td>{a.level}</td><td>{a.approver}{a.delegated_from && <div className="small muted">delegated from {a.delegated_from}</div>}</td>
            <td><Badge s={a.status} />{a.escalated && <span className="badge bad">escalated</span>}{a.reminders_sent > 0 && <div className="small muted">{a.reminders_sent} reminder(s)</div>}</td>
            <td className="small">{fmtDateTime(a.requested_at)}</td><td className="small">{fmtDateTime(a.decided_at)}</td><td className="small">{a.comment}</td></tr>
        ))}{!t.approvals.length && <tr><td colSpan={7} className="muted small">No approval steps.</td></tr>}</tbody>
      </table></div>
      {t.permissions.can_approve && (
        <div className="card" style={{ marginTop: 12, background: "#fbfcfe" }}>
          <h2>Your decision</h2>
          <textarea rows={2} placeholder="Comment (required to reject)" value={comment} onChange={(e) => setComment(e.target.value)} />
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn ok" onClick={() => act(() => api.post(`/tickets/${t.id}/approve`, { decision: "APPROVE", comment }), "Approved")}>Approve</button>
            <button className="btn danger" onClick={() => act(() => api.post(`/tickets/${t.id}/approve`, { decision: "REJECT", comment }), "Rejected - returned to AP")}>Reject</button>
            <span className="spacer" />
            <select value={to} onChange={(e) => setTo(e.target.value)}>{["mreyes", "dchen", "lgrant"].filter((u) => u !== user?.username).map((u) => <option key={u}>{u}</option>)}</select>
            <button className="btn" onClick={() => act(() => api.post(`/tickets/${t.id}/delegate`, { to }), `Delegated to ${to}`)}>Delegate</button>
          </div>
        </div>
      )}
      {t.status === "APPROVAL_PENDING" && !t.permissions.can_approve && <p className="small muted">Switch to the pending approver to act. The person who validated the invoice ({t.validated_by}) cannot approve it.</p>}
    </>
  );
}

function ExceptionsTab({ t, act, roles }) {
  const [notes, setNotes] = useState({});
  const resolve = (e, action) => act(() => api.post(`/tickets/${t.id}/resolve`, { exception_id: e.id, action, note: notes[e.id] }), `${humanize(action)} done`);
  if (!t.exceptions.length) return <div className="muted">No exceptions raised on this ticket.</div>;
  return (
    <>
      {t.exceptions.map((e) => (
        <div key={e.id} className={`excard ${e.status !== "OPEN" ? "resolved" : ""}`}>
          <div className="row"><Badge s={e.status} /><b>{humanize(e.category)}</b><span className="chip mono">{e.code}</span><span className="spacer" />
            <span className="small muted">stage {humanize(e.stage)} · owner {e.owner_role} · SLA {fmtDateTime(e.sla_due_at)}{e.overdue && <span className="badge bad">overdue</span>}</span></div>
          <div style={{ margin: "8px 0" }}>{e.message}</div>
          {e.status === "OPEN" ? (
            <>
              <input placeholder="Reason / note (required for override, fixed outside, reject)" style={{ width: "100%" }} value={notes[e.id] ?? ""} onChange={(ev) => setNotes({ ...notes, [e.id]: ev.target.value })} />
              <div className="row" style={{ marginTop: 8 }}>
                {e.code === "MISSING_INVOICE_NUMBER" && t.extraction_meta?.suggested_invoice_number && <button className="btn ok sm" onClick={() => resolve(e, "USE_SUGGESTED_NUMBER")}>Use {t.extraction_meta.suggested_invoice_number}</button>}
                {e.code === "APPROVAL_REJECTED" ? <button className="btn ok sm" onClick={() => resolve(e, "RESUBMIT")}>Resubmit for approval</button>
                  : <button className="btn primary sm" onClick={() => resolve(e, "RETRY")} title="Re-run the failed step after correcting data here or in EBS">Fixed - re-run step</button>}
                <button className="btn sm" onClick={() => resolve(e, "FIXED_OUTSIDE")}>Fixed outside the app</button>
                {!["APPROVAL_REJECTED", "VENDOR_NOT_FOUND"].includes(e.code) && <button className="btn sm" onClick={() => resolve(e, "OVERRIDE")} title="Accept and continue (role-controlled)">Override / accept</button>}
                <span className="spacer" />
                {(roles.includes("processor") || roles.includes("supervisor")) && <button className="btn danger sm" onClick={() => resolve(e, "REJECT")}>Reject invoice</button>}
              </div>
            </>
          ) : <div className="small muted">Resolved by {e.resolved_by}: {e.resolution}</div>}
        </div>
      ))}
    </>
  );
}

function EbsTab({ t, act }) {
  return (
    <>
      <div className="grid g3" style={{ marginBottom: 12 }}>
        <div className="fld"><span className="small muted">EBS invoice</span><b>{t.ebs_invoice_num ?? "—"}</b><span className="small muted">id {t.ebs_invoice_id ?? "—"}</span></div>
        <div className="fld"><span className="small muted">Batch</span><b>{t.ebs_batch ?? "—"}</b></div>
        <div className="fld"><span className="small muted">EBS status / payment</span><b>{t.ebs_status ?? "—"} · {t.payment_status ?? "—"}</b></div>
      </div>
      {t.ebs_invoice_id && <button className="btn sm" onClick={() => act(() => api.post(`/tickets/${t.id}/refresh-ebs`), "Refreshed from EBS")}>Refresh holds & payment status</button>}
      <h3 style={{ marginTop: 14 }}>Holds</h3>
      {t.ebs_holds.length ? t.ebs_holds.map((h, i) => <div key={i} className="row small"><Badge s={h.released ? "RESOLVED" : "OPEN"} label={h.released ? "Released" : "Active"} /><b>{h.hold_code}</b> {h.reason}</div>) : <div className="muted small">None</div>}
      <h3 style={{ marginTop: 14 }}>Posting attempts (OIC → staging → Payables Open Interface)</h3>
      <div className="tablewrap"><table className="t"><thead><tr><th>#</th><th>At</th><th>Status</th><th>Detail</th></tr></thead>
        <tbody>{t.postings.map((p, i) => <tr key={i}><td>{p.attempt}</td><td className="small">{fmtDateTime(p.at)}</td><td><Badge s={p.status} />{p.error_type && <div className="small muted">{p.error_type}</div>}</td>
          <td className="small">{p.response?.invoice_num ? `${p.response.invoice_num} in ${p.response.batch_name}` : (p.response?.errors ?? [p.response?.error]).join("; ")}{p.next_retry_at && ` · retry at ${fmtDateTime(p.next_retry_at)}`}</td></tr>)}
          {!t.postings.length && <tr><td colSpan={4} className="muted small">Not posted yet.</td></tr>}</tbody></table></div>
    </>
  );
}

function EmailTab({ t, act }) {
  const nav = useNavigate();
  const e = t.email;
  if (!e) return <div className="muted">No email.</div>;
  return (
    <>
      <div className="small"><b>From</b> {e.sender}<br /><b>Subject</b> {e.subject}<br /><b>Received</b> {fmtDateTime(e.received_at)} · classified <Badge s={e.intent} /> ({Math.round(e.intent_confidence * 100)}%)</div>
      <div className="pre" style={{ marginTop: 10 }}>{e.body}</div>
      <h3 style={{ marginTop: 12 }}>Attachments</h3>
      {e.attachments.map((a) => <div key={a.index} className="small">{a.name} · {a.content_type} · {(a.size / 1024).toFixed(1)} KB</div>)}
      {!e.attachments.length && <div className="small muted">None</div>}
      {t.kind === "EMAIL" && t.status === "TRACKED" && (
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn ok" onClick={() => act(() => api.post(`/tickets/${t.id}/close-tracked`, { note: "Actioned" }), "Tracked email closed")}>Mark actioned</button>
          <button className="btn" onClick={() => act(async () => { await api.post(`/tickets/${t.id}/reclassify`); nav("/queue"); }, "Re-processed as an invoice")}>This is an invoice - process it</button>
        </div>
      )}
    </>
  );
}

function HistoryTab({ t }) {
  return (
    <>
      <h3>Audit trail (write-once)</h3>
      <ul className="timeline">{t.audit.map((a) => (
        <li key={a.id}><span className="small muted">{fmtDateTime(a.at)}<br />{a.actor}</span>
          <span><b>{humanize(a.action)}</b> <span className="small muted">{summarize(a.details)}</span></span></li>
      ))}</ul>
      {t.corrections.length > 0 && <>
        <h3 style={{ marginTop: 14 }}>Field corrections (learning loop)</h3>
        {t.corrections.map((c, i) => <div key={i} className="small">{c.field}: <s className="muted">{c.old ?? "∅"}</s> → <b>{c.new}</b> by {c.user}</div>)}
      </>}
    </>
  );
}

function summarize(d) {
  if (!d) return "";
  const parts = Object.entries(d).filter(([k]) => k !== "fields").map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`);
  const s = parts.join(" · ");
  return s.length > 220 ? s.slice(0, 220) + "…" : s;
}

function SplitReview({ t, act }) {
  const [merge, setMerge] = useState(false);
  return (
    <div className="card">
      <h2>Confirm document split</h2>
      <p className="small muted">The AI found {t.split_proposal?.length} invoices in this PDF. Check the boundaries against the document; each confirmed invoice becomes its own ticket.</p>
      <table className="t"><thead><tr><th>#</th><th>Pages</th><th>Vendor</th><th>Invoice #</th><th className="num">Amount</th></tr></thead>
        <tbody>{t.split_proposal?.map((p, i) => <tr key={i}><td>{i + 1}</td><td>{p.pages.map((x) => x + 1).join(", ")}</td><td>{p.vendor_name}</td><td>{p.invoice_number}</td><td className="num">{fmtMoney(p.amount)}</td></tr>)}</tbody></table>
      <label className="row small" style={{ marginTop: 10 }}><input type="checkbox" checked={merge} onChange={(e) => setMerge(e.target.checked)} /> These pages are one invoice (do not split)</label>
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn ok" onClick={() => act(() => api.post(`/tickets/${t.id}/split`, merge ? { groups: [t.split_proposal.map((_, i) => i)] } : {}), "Split confirmed")}>Confirm {merge ? "as one invoice" : `split into ${t.split_proposal?.length}`}</button>
      </div>
    </div>
  );
}
