import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { fmtDateTime, fmtMoney, humanize } from "../lib/format";
import { Badge, Empty, Err } from "../components/ui";
import { useLoad } from "../hooks/useLoad";
import { useToast } from "../hooks/useToast";

export default function Exceptions() {
  const { tick } = useToast();
  const { data, error } = useLoad(() => api.get("/exceptions"), [tick]);
  const [cat, setCat] = useState(null);
  const nav = useNavigate();
  if (error) return <Err e={error} />;
  if (!data) return <div className="muted">Loading…</div>;
  const items = data.items.filter((i) => !cat || i.category === cat);
  return (
    <>
      <div className="pagehead"><div><h1>Exception hub</h1><p>Every invoice that failed a check, queued by category with its reason, owner and SLA. Fix it here or record the reason when it is fixed in EBS - the ticket then re-enters at the step that failed.</p></div></div>
      <div className="grid g6" style={{ marginBottom: 16 }}>
        {Object.entries(data.categories).map(([k, c]) => (
          <div key={k} className={`card kpi catcard ${cat === k ? "sel" : ""}`} onClick={() => setCat(cat === k ? null : k)}>
            <div className="label">{c.label}</div>
            <div className="value" style={{ color: c.count ? "var(--bad)" : "var(--ink-3)" }}>{c.count}</div>
            <div className="sub">owner: {c.owner_role}{c.overdue ? ` · ${c.overdue} overdue` : ""}</div>
          </div>
        ))}
      </div>
      <div className="tablewrap">
        <table className="t">
          <thead><tr><th>Ticket</th><th>Category</th><th>Reason</th><th>Vendor</th><th className="num">Amount</th><th>Entity</th><th>Assigned</th><th>SLA</th></tr></thead>
          <tbody>
            {items.map((e) => (
              <tr key={e.id} className="click" onClick={() => nav(`/tickets/${e.ticket_id}`)}>
                <td className="mono"><b>{e.ticket.number}</b></td>
                <td><Badge s="OPEN" label={humanize(e.category)} /><div className="small muted mono">{e.code}</div></td>
                <td className="small" style={{ maxWidth: 420 }}>{e.message}</td>
                <td>{e.ticket.vendor_name ?? "—"}<div className="small muted">{e.ticket.invoice_number}</div></td>
                <td className="num">{fmtMoney(e.ticket.amount, e.ticket.currency)}</td>
                <td>{e.ticket.entity ?? "—"}</td>
                <td className="small">{e.ticket.assigned_to ?? "—"}</td>
                <td className="small" style={{ color: e.overdue ? "var(--bad)" : undefined }}>{fmtDateTime(e.sla_due_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!items.length && <Empty>No open exceptions{cat ? " in this category" : ""}.</Empty>}
      </div>
    </>
  );
}
