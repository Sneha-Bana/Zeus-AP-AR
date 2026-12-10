import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { fmtDateTime, fmtMoney, humanize } from "../lib/format";
import { Badge, Empty, Err } from "../components/ui";
import { useLoad } from "../hooks/useLoad";
import { useToast } from "../hooks/useToast";

export default function Approvals({ user }) {
  const { tick, show, bump } = useToast();
  const { data, error } = useLoad(() => api.get("/approvals/mine"), [tick]);
  const [comments, setComments] = useState({});
  const [ooo, setOoo] = useState(false);
  const isApprover = user?.roles.includes("approver");
  if (error) return <Err e={error} />;
  const pending = (data ?? []).filter((a) => a.approval.status === "PENDING");
  const done = (data ?? []).filter((a) => a.approval.status !== "PENDING" && a.approval.status !== "WAITING");
  const decide = async (tid, decision) => {
    try { await api.post(`/tickets/${tid}/approve`, { decision, comment: comments[tid] }); show(decision === "APPROVE" ? "Approved" : "Rejected"); bump(); }
    catch (e) { show(e.message); }
  };
  const setOutOfOffice = async (v) => {
    await api.post("/me/out-of-office", { out_of_office: v, delegate_to: user?.delegate_to ?? (user?.username === "mreyes" ? "dchen" : "mreyes") });
    setOoo(v); show(v ? "Out of office on - new approvals go to your delegate" : "Out of office off");
  };
  return (
    <>
      <div className="pagehead">
        <div><h1>My approvals</h1><p>Non-PO invoices routed to you by the approval matrix. PO invoices within tolerance need no approval.</p></div>
        {isApprover && <label className="row small"><input type="checkbox" checked={ooo || !!user?.out_of_office} onChange={(e) => setOutOfOffice(e.target.checked)} /> Out of office (delegate to {user?.delegate_to ?? "—"})</label>}
      </div>
      {!isApprover && <div className="note" style={{ marginBottom: 12 }}>Switch to an approver (Maria Reyes, David Chen or Laura Grant) in the top bar to approve invoices.</div>}
      <h2>Pending ({pending.length})</h2>
      {pending.map(({ approval: a, ticket: t }) => (
        <div key={a.id} className="card" style={{ marginBottom: 12 }}>
          <div className="row"><Link to={`/tickets/${t.id}`} className="mono"><b>{t.number}</b></Link><b>{t.vendor_name}</b><span>{t.invoice_number}</span>
            <span className="spacer" /><span style={{ fontSize: 18, fontWeight: 700 }}>{fmtMoney(t.amount, t.currency)}</span></div>
          <div className="small muted" style={{ margin: "4px 0 8px" }}>{humanize(t.invoice_type)} · {t.entity} · level {a.level}{a.delegated_from ? ` (delegated from ${a.delegated_from})` : ""} · requested {fmtDateTime(a.requested_at)}{a.reminders_sent ? ` · ${a.reminders_sent} reminder(s)` : ""}</div>
          <table className="t small"><tbody>{(t.coding ?? []).map((d, i) => <tr key={i}><td>{d.description}</td><td className="mono">{d.combo}</td><td>{d.entity}</td><td className="num">{fmtMoney(d.amount, t.currency)}</td></tr>)}</tbody></table>
          <div className="row" style={{ marginTop: 10 }}>
            <input placeholder="Comment (required to reject)" style={{ flex: 1 }} value={comments[t.id] ?? ""} onChange={(e) => setComments({ ...comments, [t.id]: e.target.value })} />
            <button className="btn ok" onClick={() => decide(t.id, "APPROVE")}>Approve</button>
            <button className="btn danger" onClick={() => decide(t.id, "REJECT")}>Reject</button>
          </div>
        </div>
      ))}
      {!pending.length && <div className="card"><Empty>Nothing waiting for you.</Empty></div>}
      <h2 style={{ marginTop: 20 }}>Decided</h2>
      <div className="tablewrap"><table className="t"><thead><tr><th>Ticket</th><th>Vendor</th><th className="num">Amount</th><th>Decision</th><th>When</th><th>Comment</th></tr></thead>
        <tbody>{done.map(({ approval: a, ticket: t }) => <tr key={a.id}><td><Link to={`/tickets/${t.id}`} className="mono">{t.number}</Link></td><td>{t.vendor_name}</td><td className="num">{fmtMoney(t.amount, t.currency)}</td><td><Badge s={a.status} /></td><td className="small">{fmtDateTime(a.decided_at)}</td><td className="small">{a.comment}</td></tr>)}</tbody></table>
        {!done.length && <Empty>No decisions yet.</Empty>}</div>
    </>
  );
}
