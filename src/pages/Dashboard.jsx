import { useState } from "react";
import { Link } from "react-router-dom";
import { Bars, Err } from "../components/ui";
import { useLoad } from "../hooks/useLoad";
import { useToast } from "../hooks/useToast";
import { api } from "../lib/api";
import { fmtMoney } from "../lib/format";

export default function Dashboard() {
  const { tick, show } = useToast();
  const { data: d, error } = useLoad(() => api.get("/dashboard"), [tick]);
  const [recon, setRecon] = useState(null);
  if (error) return <Err e={error} />;
  if (!d) return <div className="muted">Loading…</div>;
  const runRecon = async () => {
    try { setRecon(await api.post("/reports/reconciliation", { send: true })); show("Daily reconciliation emailed to the AP team"); }
    catch (e) { show(e.message); }
  };
  const k = d.totals;
  return (
    <>
      <div className="pagehead">
        <div><h1>AP operations dashboard</h1><p>Live status from AP tickets and EBS posting results · as of {d.as_of.replace("T", " ")}</p></div>
        <div className="row"><button className="btn" onClick={runRecon}>Run daily reconciliation</button></div>
      </div>
      <div className="grid g6" style={{ marginBottom: 16 }}>
        <div className="card kpi"><div className="label">Invoices received</div><div className="value">{k.invoices}</div><div className="sub">{k.open} open · {k.rejected} rejected</div></div>
        <div className="card kpi"><div className="label">Posted to EBS</div><div className="value">{k.posted}</div><div className="sub">{fmtMoney(k.amount_posted)}</div></div>
        <div className="card kpi"><div className="label">Touchless rate</div><div className="value">{d.touchless_rate ?? "—"}{d.touchless_rate !== null && "%"}</div><div className="sub">{d.touchless_count} posted with no manual touch</div></div>
        <div className="card kpi"><div className="label">Open exceptions</div><div className="value">{Object.values(d.exceptions_open).reduce((a, b) => a + b, 0)}</div><div className="sub"><Link to="/exceptions">Exception hub →</Link></div></div>
        <div className="card kpi"><div className="label">SLA breached (open)</div><div className="value" style={{ color: d.sla.open_breached ? "var(--bad)" : undefined }}>{d.sla.open_breached}</div><div className="sub">Adherence {d.sla.adherence_pct ?? "—"}{d.sla.adherence_pct !== null && "%"} on closed</div></div>
        <div className="card kpi"><div className="label">Avg cycle time</div><div className="value">{d.avg_cycle_hours ?? "—"}<span style={{ fontSize: 14 }}> h</span></div><div className="sub">Email receipt → EBS invoice</div></div>
      </div>

      {recon && (
        <div className="card" style={{ marginBottom: 16 }}>
          <h2>Daily reconciliation · {recon.date} <span className={`badge ${recon.reconciliation.status === "BALANCED" ? "ok" : "bad"}`}>{recon.reconciliation.status}</span></h2>
          <div className="row small">
            <span>Received {recon.received}</span>·<span>Posted {recon.posted} (touchless {recon.touchless_today})</span>·
            <span>Batches: {recon.batches.join(", ") || "none"}</span>·<span>EBS rejections today {recon.ebs_rejections_today}</span>
          </div>
        </div>
      )}

      <div className="grid g3">
        <div className="card"><h3>Invoices by status</h3><Bars data={d.by_status} /></div>
        <div className="card"><h3>Open exceptions by category</h3><Bars data={d.exceptions_open} tone="bad" /></div>
        <div className="card"><h3>Ageing of open invoices</h3><Bars data={d.ageing} /></div>
        <div className="card"><h3>By operating unit</h3><Bars data={d.by_entity} /></div>
        <div className="card"><h3>By invoice type</h3><Bars data={d.by_type} /></div>
        <div className="card"><h3>By channel / document source</h3><Bars data={d.by_channel} />
          <h3 style={{ marginTop: 14 }}>Non-invoice emails tracked</h3><Bars data={d.emails_by_intent} /></div>
        <div className="card"><h3>Approvals</h3>
          <div className="small muted" style={{ marginBottom: 6 }}>{d.approvals.pending} pending · avg turnaround {d.approvals.avg_turnaround_hours ?? "—"} h</div>
          <Bars data={d.approvals.pending_by_approver} />
        </div>
        <div className="card"><h3>Extraction quality</h3>
          <div className="small" style={{ marginBottom: 6 }}>{d.extraction.auto_passed} invoices auto-validated · {d.extraction.corrections} field corrections logged for the monthly review</div>
          <Bars data={d.extraction.by_field} tone="ok" />
        </div>
        <div className="card"><h3>Exception trend by vendor</h3><Bars data={d.exceptions_top_vendors} tone="bad" /></div>
      </div>

      <div className="grid g3" style={{ marginTop: 16 }}>
        <PayList title="Discount opportunities" rows={d.payments.discount_opportunities} extra={(r) => `${fmtMoney(r.discount)} if paid by ${r.discount_by}`} />
        <PayList title="Due in the next 7 days" rows={d.payments.due_7_days} />
        <PayList title="Overdue and unpaid (late-fee risk)" rows={d.payments.overdue_unpaid} />
      </div>
    </>
  );
}

function PayList({ title, rows, extra }) {
  return (
    <div className="card">
      <h3>{title}</h3>
      {!rows.length ? <div className="muted small">None</div> : (
        <table className="t"><tbody>
          {rows.slice(0, 8).map((r) => (
            <tr key={r.ticket}><td><b>{r.vendor}</b><div className="small muted">{r.ticket} · due {r.due_date}{extra ? ` · ${extra(r)}` : ""}</div></td>
              <td className="num">{fmtMoney(r.amount, r.currency)}</td></tr>
          ))}
        </tbody></table>
      )}
    </div>
  );
}
