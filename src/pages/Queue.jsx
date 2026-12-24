import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Badge, Empty, Err } from "../components/ui";
import { useLoad } from "../hooks/useLoad";
import { useToast } from "../hooks/useToast";
import { api } from "../lib/api";
import { ageText, fmtDate, fmtMoney, humanize } from "../lib/format";
import { nextStep } from "../lib/nextStep";
import { getUser } from "../lib/session";

const VIEWS = [
  ["open", "All open"], ["VALIDATION_PENDING,CODING_REVIEW,SPLIT_REVIEW", "Needs review"],
  ["EXCEPTION,VENDOR_HOLD,POSTED_ON_HOLD", "Exceptions"], ["APPROVAL_PENDING", "Awaiting approval"],
  ["RECEIPT_WAIT", "Waiting for receipt"], ["POSTING_RETRY,READY_TO_POST", "Posting"], ["CLOSED", "Posted & closed"],
  ["REJECTED", "Rejected"], ["", "Everything"],
];

export default function Queue({ mine = false }) {
  const [sp, setSp] = useSearchParams();
  const view = sp.get("view") ?? "open";
  const [entity, setEntity] = useState("");
  const [queue, setQueue] = useState("");
  const [q, setQ] = useState("");
  const [priority, setPriority] = useState(false);
  const [sel, setSel] = useState([]);
  const [assignTo, setAssignTo] = useState("");
  const { tick, show, bump } = useToast();
  const nav = useNavigate();
  const users = useLoad(() => api.get("/users"), []);

  const path = useMemo(() => {
    const p = new URLSearchParams({ kind: "INVOICE" });
    if (view === "open") p.set("open_only", "true");
    else if (view) p.set("status", view);
    if (entity) p.set("entity", entity);
    if (queue) p.set("queue", queue);
    if (q) p.set("q", q);
    if (mine) p.set("assigned_to", "me");
    if (priority) p.set("priority", "true");
    return `/tickets?${p}`;
  }, [view, entity, queue, q, mine, priority]);
  const { data, error } = useLoad(() => api.get(path), [path, tick]);
  // clear the selection whenever the view or filters change (adjusting state during render, not in an effect)
  const [selPath, setSelPath] = useState(path);
  if (selPath !== path) { setSelPath(path); setSel([]); }

  const assign = async () => {
    try {
      await api.post("/tickets/assign", { ticket_ids: sel, to: assignTo || null });
      show(`${sel.length} ticket(s) assigned${assignTo ? ` to ${assignTo}` : " (unassigned)"}`);
      setSel([]); bump();
    } catch (e) { show(e.message); }
  };
  const rows = data ?? [];
  const processors = (users.data ?? []).filter((u) => u.roles.includes("processor") || u.roles.includes("supervisor"));

  return (
    <>
      <div className="pagehead">
        <div><h1>{mine ? "My work" : "Invoices"}</h1><p>{mine ? `Tickets assigned to ${getUser()}` : "Every invoice ticket, searchable by ticket, invoice, PO or EBS number"}</p></div>
        <div className="row">
          <input placeholder="Search ticket / invoice / vendor / PO" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 280 }} />
          <select value={entity} onChange={(e) => setEntity(e.target.value)}><option value="">All entities</option>{["ZIP", "ZCL", "CATHX", "IRL"].map((x) => <option key={x}>{x}</option>)}</select>
          <select value={queue} onChange={(e) => setQueue(e.target.value)}><option value="">All queues</option>{["AP", "CATHX", "VENDOR_MASTER"].map((x) => <option key={x} value={x}>{humanize(x)}</option>)}</select>
          <label className="row small"><input type="checkbox" checked={priority} onChange={(e) => setPriority(e.target.checked)} /> Priority vendors</label>
        </div>
      </div>
      <div className="tabs">
        {VIEWS.map(([v, l]) => <button key={l} className={view === v ? "on" : ""} onClick={() => { sp.set("view", v); setSp(sp); }}>{l}</button>)}
      </div>
      {sel.length > 0 && (
        <div className="card row" style={{ marginBottom: 12, padding: 10 }}>
          <b>{sel.length} selected</b>
          <select value={assignTo} onChange={(e) => setAssignTo(e.target.value)}>
            <option value="">— Unassign —</option>{processors.map((u) => <option key={u.username} value={u.username}>{u.name}</option>)}
          </select>
          <button className="btn primary sm" onClick={assign}>Assign</button>
          <span className="muted small">Bulk assign and reassign is a supervisor action</span>
        </div>
      )}
      <Err e={error} />
      <div className="tablewrap">
        <table className="t">
          <thead><tr>
            <th style={{ width: 28 }}><input type="checkbox" checked={sel.length > 0 && sel.length === rows.length} onChange={(e) => setSel(e.target.checked ? rows.slice(1).map((r) => r.id) : [])} /></th>
            <th>Ticket</th><th>Vendor</th><th>Invoice</th><th className="num">Amount</th><th>Entity</th><th>Type</th><th>Status</th><th>Reason / next step</th><th>Assigned</th><th>Age</th>
          </tr></thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id} className="click" onClick={() => nav(`/tickets/${t.id}`)}>
                <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={sel.includes(t.id)} onChange={(e) => setSel(e.target.checked ? [...sel, t.id] : sel.filter((x) => x !== t.id))} /></td>
                <td style={{ whiteSpace: "nowrap" }}><b className="mono">{t.number}</b>{t.priority_vendor && <div><span className="chip flag">Priority</span></div>}</td>
                <td>{t.vendor_name ?? <span className="muted">Unknown</span>}<div className="small muted">{t.vendor_id ?? "not in EBS"}</div></td>
                <td style={{ whiteSpace: "nowrap" }}>{t.invoice_number ?? "—"}<div className="small muted">{fmtDate(t.invoice_date)}{t.po_number ? ` · PO ${t.po_number}` : ""}</div></td>
                <td className="num">{fmtMoney(t.amount, t.currency)}</td>
                <td>{t.entity ?? "—"}</td>
                <td className="small">{t.po_type === "PO" ? "PO" : t.po_type ? "Non-PO" : "—"}<div className="muted">{humanize(t.invoice_type)}{t.doc_type !== "INVOICE" ? ` · ${humanize(t.doc_type)}` : ""}</div></td>
                <td><Badge s={t.status} />{t.auto_passed && t.status === "CLOSED" && t.touch_count === 0 && <div className="small" style={{ color: "var(--accent)" }}>touchless</div>}</td>
                <td className="small" style={{ maxWidth: 320 }}>{t.exception_reason ?? nextStep(t)}</td>
                <td className="small">{t.assigned_to ?? "—"}</td>
                <td className="small" style={{ color: t.sla_breached ? "var(--bad)" : undefined }}>{ageText(t.age_hours)}{t.sla_breached && " · SLA"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <Empty>No tickets in this view.</Empty>}
      </div>
    </>
  );
}
