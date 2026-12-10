import { Fragment, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { fmtDateTime, humanize } from "../lib/format";
import { Empty, Err } from "../components/ui";
import { useLoad } from "../hooks/useLoad";
import { useToast } from "../hooks/useToast";

export function Outbox() {
  const { tick } = useToast();
  const { data, error } = useLoad(() => api.get("/outbox"), [tick]);
  const [open, setOpen] = useState(null);
  return (
    <>
      <div className="pagehead"><div><h1>Notifications</h1><p>Every email the app sends: approval requests, reminders and escalations, buyer and receiver alerts, vendor master requests, support alerts and the daily reconciliation.</p></div></div>
      <Err e={error} />
      <div className="tablewrap"><table className="t">
        <thead><tr><th>When</th><th>Type</th><th>To</th><th>Subject</th><th>Ticket</th></tr></thead>
        <tbody>{(data ?? []).map((o) => (<Fragment key={o.id}>
          <tr className="click" onClick={() => setOpen(open === o.id ? null : o.id)}>
            <td className="small">{fmtDateTime(o.created_at)}</td><td><span className="chip">{humanize(o.kind)}</span></td><td className="small">{o.to}</td><td>{o.subject}</td>
            <td>{o.ticket_id ? <Link to={`/tickets/${o.ticket_id}`} onClick={(e) => e.stopPropagation()}>open</Link> : "—"}</td>
          </tr>
          {open === o.id && <tr><td colSpan={5}><div className="pre">{o.body}</div></td></tr>}
        </Fragment>))}</tbody>
      </table>{data && !data.length && <Empty>No notifications yet.</Empty>}</div>
    </>
  );
}

export function Audit() {
  const { tick } = useToast();
  const { data, error } = useLoad(() => api.get("/audit?limit=400"), [tick]);
  return (
    <>
      <div className="pagehead"><div><h1>Audit trail</h1><p>Write-once log of every user and system action, time-stamped and attributed.</p></div></div>
      <Err e={error} />
      <div className="tablewrap"><table className="t">
        <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Object</th><th>Details</th></tr></thead>
        <tbody>{(data ?? []).map((a) => (
          <tr key={a.id}><td className="small">{fmtDateTime(a.at)}</td><td>{a.actor}</td><td><b>{humanize(a.action)}</b></td>
            <td className="small">{a.ticket_id ? <Link to={`/tickets/${a.ticket_id}`} className="mono">{a.object_id}</Link> : `${a.object_type} ${a.object_id}`}</td>
            <td className="small mono" style={{ maxWidth: 520, overflow: "hidden", textOverflow: "ellipsis" }}>{JSON.stringify(a.details).slice(0, 200)}</td></tr>
        ))}</tbody>
      </table></div>
    </>
  );
}
