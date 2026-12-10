import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { fmtDateTime, humanize } from "../lib/format";
import { Badge, Empty, Err } from "../components/ui";
import { useLoad } from "../hooks/useLoad";
import { useToast } from "../hooks/useToast";

export default function Emails() {
  const { tick } = useToast();
  const { data, error } = useLoad(() => api.get("/tickets?kind=EMAIL"), [tick]);
  const nav = useNavigate();
  return (
    <>
      <div className="pagehead"><div><h1>Tracked emails</h1><p>Non-invoice emails (vendor queries, reconciliations, vendor master requests, unassigned) get a tracked ticket and are actioned manually.</p></div></div>
      <Err e={error} />
      <div className="tablewrap"><table className="t">
        <thead><tr><th>Ticket</th><th>Intent</th><th>From</th><th>Subject</th><th>Received</th><th>Assigned</th><th>Status</th></tr></thead>
        <tbody>{(data ?? []).map((t) => (
          <tr key={t.id} className="click" onClick={() => nav(`/tickets/${t.id}`)}>
            <td className="mono"><b>{t.number}</b></td><td><span className="badge info">{humanize(t.intent)}</span></td>
            <td className="small">{t.vendor_name}</td><td>{t.document_name}</td><td className="small">{fmtDateTime(t.received_at)}</td>
            <td className="small">{t.assigned_to ?? "—"}</td><td><Badge s={t.status} /></td>
          </tr>
        ))}</tbody>
      </table>{data && !data.length && <Empty>No tracked emails.</Empty>}</div>
    </>
  );
}
