import { useState } from "react";
import { api } from "../lib/api";
import { fmtMoney, humanize } from "../lib/format";
import { Badge, Err } from "../components/ui";
import { useLoad } from "../hooks/useLoad";
import { useToast } from "../hooks/useToast";

export default function Simulator() {
  const { tick, show, bump } = useToast();
  const samples = useLoad(() => api.get("/sim/samples"), []);
  const ebs = useLoad(() => api.get("/sim/ebs"), [tick]);
  const clock = useLoad(() => api.get("/clock"), [tick]);
  const [sel, setSel] = useState([]);
  const [tab, setTab] = useState("pos");
  const [rcv, setRcv] = useState({});
  const [vendor, setVendor] = useState({ vendor_name: "", remit_to: "", ou_id: "101" });
  const [busy, setBusy] = useState(false);

  const run = async (fn, msg) => {
    setBusy(true);
    try { const r = await fn(); show(msg(r)); bump(); } catch (e) { show(e.message); } finally { setBusy(false); }
  };
  const loadAndPoll = (names) => run(async () => {
    await api.post("/sim/samples/load", { names });
    return api.post("/jobs/poll");
  }, (r) => `Mailbox processed: ${r.result.emails} email(s) → ${r.result.tickets.length} ticket(s)`);

  const upload = async (e) => {
    e.preventDefault();
    const form = e.currentTarget; // kept before awaiting: React clears currentTarget once the handler yields
    const fd = new FormData(form);
    const files = await Promise.all(fd.getAll("files").filter((f) => f && f.name).map(readUpload));
    const msg = { sender: fd.get("sender"), subject: fd.get("subject"), body: fd.get("body"), files };
    await run(async () => { await api.post("/sim/mailbox/send", msg); return api.post("/jobs/poll"); },
      (r) => `Email received → ${r.result.tickets.join(", ") || "no ticket"}`);
    form.reset();
  };
  const resetDemo = () => {
    if (!window.confirm("Reset all demo data to the 70 sample tickets? Every change made in this browser is discarded.")) return;
    run(() => api.post("/sim/reset"), (r) => `Demo data reset · ${r.tickets} tickets`);
  };
  const d = ebs.data;

  return (
    <>
      <div className="pagehead"><div><h1>EBS & mailbox simulator</h1>
        <p>Demo and test only (disabled in production). Stands in for vendors emailing the AP mailbox, Zeus users working in EBS, and the passage of time.</p></div></div>
      <div className="grid g3" style={{ marginBottom: 16 }}>
        <div className="card">
          <h2>1 · Vendor emails into the AP mailbox</h2>
          <div className="row" style={{ marginBottom: 8 }}>
            <button className="btn primary" disabled={busy} onClick={() => loadAndPoll(null)}>Load all {samples.data?.length ?? ""} samples & process</button>
            <button className="btn" disabled={busy || !sel.length} onClick={() => loadAndPoll(sel)}>Load {sel.length || ""} selected</button>
            <span className="spacer" />
            <button className="btn danger sm" disabled={busy} onClick={resetDemo} title="Restore the original 70 demo tickets">Reset demo data</button>
          </div>
          <div style={{ maxHeight: 230, overflow: "auto", border: "1px solid var(--line)", borderRadius: 6, padding: 6 }}>
            {(samples.data ?? []).map((s) => (
              <label key={s} className="row small" style={{ gap: 6 }}><input type="checkbox" checked={sel.includes(s)} onChange={(e) => setSel(e.target.checked ? [...sel, s] : sel.filter((x) => x !== s))} />{s.replace(".eml", "").replace(/_/g, " ")}</label>
            ))}
          </div>
        </div>
        <div className="card">
          <h2>Send your own email</h2>
          <form onSubmit={upload} className="grid" style={{ gap: 6 }}>
            <input name="sender" placeholder="From" defaultValue="billing@vendor.example" />
            <input name="subject" placeholder="Subject" defaultValue="Invoice attached" />
            <textarea name="body" rows={2} placeholder="Body" defaultValue="Please find our invoice attached." />
            <input type="file" name="files" multiple accept=".pdf,.png,.jpg,.jpeg,.xlsx" />
            <button className="btn primary" disabled={busy}>Send to AP mailbox & process</button>
          </form>
        </div>
        <div className="card">
          <h2>2 · Scheduled jobs & clock</h2>
          <div className="row" style={{ marginBottom: 10 }}>
            <button className="btn" disabled={busy} onClick={() => run(() => api.post("/jobs/poll"), (r) => `Polled: ${r.result.emails} email(s)`)}>Poll mailbox</button>
            <button className="btn" disabled={busy} onClick={() => run(() => api.post("/jobs/sync"), (r) => `EBS synced · ${JSON.stringify(r.result.after)}`)}>Sync EBS reference data</button>
            <button className="btn" disabled={busy} onClick={() => run(() => api.post("/jobs/retries"), (r) => `${r.result} posting retr(ies) run`)}>Run posting retries</button>
            <button className="btn" disabled={busy} onClick={() => run(() => api.post("/jobs/reminders"), (r) => `Approvals: ${JSON.stringify(r.result)}`)}>Approval reminders</button>
          </div>
          <div className="small muted">App clock: <b>{clock.data?.now?.replace("T", " ")}</b> {clock.data?.offset_days > 0 && `(+${clock.data.offset_days} days)`}</div>
          <div className="row" style={{ marginTop: 6 }}>
            <button className="btn sm" onClick={() => run(() => api.post("/sim/clock/advance", { hours: 1 }), () => "Clock +1 hour")}>+1 hour</button>
            <button className="btn sm" onClick={() => run(() => api.post("/sim/clock/advance", { days: 1 }), () => "Clock +1 day")}>+1 day</button>
            <button className="btn sm" onClick={() => run(async () => { await api.post("/sim/clock/advance", { days: 5.1 }); return api.post("/jobs/sync"); }, () => "Clock +5 days, receipts re-checked")}>+5 days & re-check receipts</button>
            <button className="btn sm" onClick={() => run(() => api.post("/sim/clock/reset"), () => "Clock reset")}>Reset</button>
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            <span className="small">EBS/OIC outage: fail next</span>
            {[0, 1, 4].map((n) => <button key={n} className="btn sm" onClick={() => run(() => api.post("/sim/ebs/fail-next", { n }), () => (n ? `Next ${n} posting call(s) will fail` : "Outage cleared"))}>{n}</button>)}
            <span className="small muted">posts {d?.sim?.fail_next_posts ? `(${d.sim.fail_next_posts} pending)` : ""}</span>
          </div>
        </div>
      </div>

      <div className="card">
        <h2>3 · Oracle EBS (mock instance)</h2>
        <div className="tabs">{[["pos", "Purchase orders & receipts"], ["vendors", "Suppliers"], ["invoices", "Payables invoices"], ["batches", "Invoice batches"], ["periods", "GL periods"]].map(([k, l]) =>
          <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}</div>
        <Err e={ebs.error} />
        {d && tab === "pos" && (
          <div className="tablewrap"><table className="t">
            <thead><tr><th>PO</th><th>OU</th><th>Vendor</th><th>Type / status</th><th>Line</th><th className="num">Ordered</th><th className="num">Received</th><th className="num">Billed</th><th className="num">Price</th><th>Match</th><th>Post receipt</th></tr></thead>
            <tbody>{d.pos.flatMap((po) => po.lines.map((l, i) => {
              const key = `${po.po_number}-${l.line_num}`;
              return (<tr key={key}>
                <td>{i === 0 && <b className="mono">{po.po_number}</b>}</td><td>{i === 0 && po.ou_id}</td><td className="small">{i === 0 && po.vendor_id}</td>
                <td className="small">{i === 0 && <>{humanize(po.type)} · <Badge s={po.status === "OPEN" ? "ACTIVE" : "INACTIVE"} label={po.status} /></>}</td>
                <td className="small">{l.line_num} · {l.description}</td><td className="num">{l.quantity}</td><td className="num">{l.quantity_received}</td><td className="num">{l.quantity_billed}</td>
                <td className="num">{fmtMoney(l.unit_price)}</td><td className="small">{l.match_option}</td>
                <td><div className="row" style={{ flexWrap: "nowrap" }}><input style={{ width: 70 }} placeholder="qty" value={rcv[key] ?? ""} onChange={(e) => setRcv({ ...rcv, [key]: e.target.value })} />
                  <button className="btn sm" disabled={!rcv[key]} onClick={() => run(() => api.post("/sim/ebs/receipt", { po_number: po.po_number, line_num: l.line_num, quantity: parseFloat(rcv[key]) }), (r) => `Receipt ${r.receipt_num} posted - run "Sync EBS" to release waiting invoices`)}>Receive</button></div></td>
              </tr>);
            }))}</tbody>
          </table></div>
        )}
        {d && tab === "vendors" && (
          <>
            <div className="row" style={{ marginBottom: 10 }}>
              <input placeholder="New supplier name" value={vendor.vendor_name} onChange={(e) => setVendor({ ...vendor, vendor_name: e.target.value })} />
              <input placeholder="Remit-to" value={vendor.remit_to} onChange={(e) => setVendor({ ...vendor, remit_to: e.target.value })} style={{ width: 280 }} />
              <select value={vendor.ou_id} onChange={(e) => setVendor({ ...vendor, ou_id: e.target.value })}>{d.operating_units.map((o) => <option key={o.ou_id} value={o.ou_id}>{o.entity}</option>)}</select>
              <button className="btn primary" disabled={!vendor.vendor_name} onClick={() => run(() => api.post("/sim/ebs/vendor", vendor), (r) => `Supplier ${r.vendor_id} created - run "Sync EBS" to release held invoices`)}>Create supplier</button>
            </div>
            <div className="tablewrap"><table className="t"><thead><tr><th>ID</th><th>Name</th><th>Type</th><th>Status</th><th>Sites</th></tr></thead>
              <tbody>{d.vendors.map((v) => (
                <tr key={v.vendor_id}><td className="mono">{v.vendor_id}</td><td>{v.vendor_name}</td><td className="small">{humanize(v.vendor_type)}</td>
                  <td><select value={v.status} onChange={(e) => run(() => api.post("/sim/ebs/vendor-status", { vendor_id: v.vendor_id, status: e.target.value }), () => `${v.vendor_name} set to ${e.target.value}`)}>{["ACTIVE", "INACTIVE", "PENDING"].map((s) => <option key={s}>{s}</option>)}</select></td>
                  <td className="small">{d.vendor_sites.filter((s) => s.vendor_id === v.vendor_id).map((s) => `${s.ou_id} ${s.payment_method} ${s.payment_terms}`).join(" | ")}</td></tr>
              ))}</tbody></table></div>
          </>
        )}
        {d && tab === "invoices" && (
          <div className="tablewrap"><table className="t"><thead><tr><th>ID</th><th>Invoice #</th><th>Vendor</th><th>OU</th><th className="num">Amount</th><th>Source / batch</th><th>Status</th><th>Holds</th><th>Payment</th><th /></tr></thead>
            <tbody>{[...d.invoices].reverse().map((i) => (
              <tr key={i.invoice_id}><td className="mono">{i.invoice_id}</td><td>{i.invoice_num}<div className="small muted">{i.external_ref}</div></td><td className="small">{i.vendor_id}</td><td>{i.ou_id}</td>
                <td className="num">{fmtMoney(i.amount, i.currency)}</td><td className="small">{i.source}<div className="muted">{i.batch_name}</div></td><td className="small">{i.status}</td>
                <td className="small">{i.holds.map((h, k) => <div key={k}>{h.hold_code}{h.released ? " (released)" : ""}</div>)}</td>
                <td><Badge s={i.payment_status === "PAID" ? "CLOSED" : "PENDING"} label={i.payment_status} /></td>
                <td><div className="row" style={{ flexWrap: "nowrap" }}>
                  <button className="btn sm" onClick={() => run(() => api.post("/sim/ebs/hold", { invoice_id: i.invoice_id, hold_code: "COMPLIANCE", reason: "Compliance review" }), () => "Hold placed - sync to see it in AP Automation")}>Hold</button>
                  <button className="btn sm" onClick={() => run(() => api.post(`/sim/ebs/release-holds/${i.invoice_id}`), () => "Holds released")}>Release</button>
                  <button className="btn sm" disabled={i.payment_status === "PAID"} onClick={() => run(() => api.post(`/sim/ebs/pay/${i.invoice_id}`), () => "Paid in EBS payment run")}>Pay</button></div></td></tr>
            ))}</tbody></table></div>
        )}
        {d && tab === "batches" && (
          <table className="t"><thead><tr><th>Batch</th><th>Group</th><th>OUs</th><th className="num">Invoices</th><th className="num">Control total</th></tr></thead>
            <tbody>{d.batches.map((b) => <tr key={b.batch_id}><td className="mono">{b.batch_name}</td><td>{b.batch_group}</td><td>{b.ou_ids.join(", ")}</td><td className="num">{b.invoice_count}</td><td className="num">{fmtMoney(b.control_total)}</td></tr>)}</tbody></table>
        )}
        {d && tab === "periods" && (
          <table className="t"><thead><tr><th>Period</th><th>From</th><th>To</th><th>Status</th></tr></thead>
            <tbody>{d.gl_periods.map((p) => <tr key={p.period}><td>{p.period}</td><td>{p.start}</td><td>{p.end}</td><td><Badge s={p.status === "OPEN" ? "ACTIVE" : "INACTIVE"} label={p.status} /></td></tr>)}</tbody></table>
        )}
      </div>
    </>
  );
}

// Largest upload kept with its content (browser storage is limited); bigger files keep only their name and size.
const MAX_STORED_BYTES = 1.5 * 1024 * 1024;

/** Reads an uploaded file for the mock mailbox: name, type, size and, when small enough, a data URL to view it. */
function readUpload(file) {
  const meta = { name: file.name, type: file.type, size: file.size, data_url: null };
  if (file.size > MAX_STORED_BYTES) return Promise.resolve(meta);
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ ...meta, data_url: reader.result });
    reader.onerror = () => resolve(meta);
    reader.readAsDataURL(file);
  });
}
