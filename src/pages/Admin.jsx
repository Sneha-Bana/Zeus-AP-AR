import { useState } from "react";
import { api } from "../lib/api";
import { fmtDateTime, fmtMoney, humanize } from "../lib/format";
import { Badge, Err } from "../components/ui";
import { useLoad } from "../hooks/useLoad";
import { useToast } from "../hooks/useToast";

export default function Admin({ user }) {
  const { tick, show, bump } = useToast();
  const { data, error, reload } = useLoad(() => api.get("/rules"), [tick]);
  const [sel, setSel] = useState("approval_matrix");
  const [text, setText] = useState("");
  const [comment, setComment] = useState("");
  const [parseErr, setParseErr] = useState(null);
  const isAdmin = user?.roles.includes("admin");
  const r = data?.[sel];
  // load the selected rule's active version into the editor when the rule or its active version changes
  const shownKey = `${sel}:${r?.active?.id}`;
  const [shown, setShown] = useState(null);
  if (shown !== shownKey) {
    setShown(shownKey);
    if (r?.active) setText(JSON.stringify(r.active.data, null, 2));
    setParseErr(null);
  }

  const saveDraft = async () => {
    let parsed;
    try { parsed = JSON.parse(text); } catch (e) { setParseErr(`Invalid JSON: ${e.message}`); return; }
    try { await api.post(`/rules/${sel}`, { data: parsed, comment }); show("Draft saved - a second admin must publish it"); setComment(""); bump(); reload(); }
    catch (e) { show(e.message); }
  };
  const decide = async (vid, action) => {
    try { await api.post(`/rules/versions/${vid}/${action}`); show(action === "publish" ? "Published - now active" : "Draft rejected"); bump(); reload(); }
    catch (e) { show(e.message); }
  };
  if (error) return <Err e={error} />;
  if (!data) return <div className="muted">Loading…</div>;

  return (
    <>
      <div className="pagehead"><div><h1>Rules & configuration</h1><p>Zeus business rules held as versioned configuration - maintained by AP Ops admins without code changes. Changes need a second admin to publish (maker/checker).</p></div></div>
      {!isAdmin && <div className="note" style={{ marginBottom: 12 }}>Read-only. Switch to Alex Morgan or Ravi Patel (admins) to change rules.</div>}
      <div className="grid" style={{ gridTemplateColumns: "250px 1fr" }}>
        <div className="card" style={{ padding: 8 }}>
          {Object.keys(data).sort().map((k) => (
            <button key={k} className="btn" style={{ width: "100%", justifyContent: "space-between", marginBottom: 4, border: sel === k ? "1px solid var(--brand-2)" : undefined }} onClick={() => setSel(k)}>
              <span>{humanize(k)}</span>{data[k].drafts.length > 0 && <span className="badge warn">{data[k].drafts.length} draft</span>}
            </button>
          ))}
        </div>
        <div className="grid">
          <div className="card">
            <div className="row"><h2 style={{ margin: 0 }}>{humanize(sel)}</h2><Badge s="ACTIVE" label={`v${r?.active?.version} active`} /><span className="small muted">by {r?.active?.created_by}, approved by {r?.active?.approved_by} · {fmtDateTime(r?.active?.approved_at)}</span></div>
            <p className="small muted">{r?.active?.data?.description}</p>
            {sel === "approval_matrix" && <MatrixView rows={r.active.data.rows} />}
            {sel === "tolerances" && <TolView d={r.active.data} />}
            <textarea rows={16} className="mono" value={text} onChange={(e) => setText(e.target.value)} readOnly={!isAdmin} />
            {parseErr && <div className="err" style={{ marginTop: 8 }}>{parseErr}</div>}
            {isAdmin && <div className="row" style={{ marginTop: 8 }}><input placeholder="Change reason" value={comment} onChange={(e) => setComment(e.target.value)} style={{ flex: 1 }} /><button className="btn primary" onClick={saveDraft}>Save as draft</button></div>}
          </div>
          {r?.drafts.length > 0 && (
            <div className="card"><h2>Drafts awaiting a second admin</h2>
              {r.drafts.map((d) => (
                <div key={d.id} className="excard" style={{ background: "#fffdf6", borderColor: "#f1dfb4" }}>
                  <div className="row"><b>v{d.version}</b><span className="small muted">by {d.created_by} · {fmtDateTime(d.created_at)} · {d.comment}</span><span className="spacer" />
                    {isAdmin && <><button className="btn ok sm" onClick={() => decide(d.id, "publish")} disabled={d.created_by === user?.username} title={d.created_by === user?.username ? "Maker cannot publish their own change" : ""}>Publish</button>
                      <button className="btn danger sm" onClick={() => decide(d.id, "reject")}>Reject</button></>}</div>
                  <details><summary className="small">View change</summary><div className="pre">{JSON.stringify(d.data, null, 2)}</div></details>
                </div>
              ))}
            </div>
          )}
          <div className="card"><h2>Change history</h2>
            <table className="t"><thead><tr><th>Version</th><th>Status</th><th>Maker</th><th>Checker</th><th>Comment</th></tr></thead>
              <tbody>{r?.history.map((h) => <tr key={h.id}><td>v{h.version}</td><td><Badge s={h.status} /></td><td className="small">{h.created_by} · {fmtDateTime(h.created_at)}</td><td className="small">{h.approved_by ?? "—"}</td><td className="small">{h.comment}</td></tr>)}</tbody></table>
          </div>
        </div>
      </div>
    </>
  );
}

function MatrixView({ rows }) {
  return (
    <table className="t" style={{ marginBottom: 12 }}><thead><tr><th>#</th><th>Entity</th><th>Invoice type</th><th>Vendor</th><th className="num">From</th><th className="num">To</th><th>Approvers (in order)</th></tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}><td>{i + 1}</td><td>{r.entity}</td><td>{humanize(r.invoice_type === "*" ? "any" : r.invoice_type)}</td><td>{r.vendor_id}</td><td className="num">{fmtMoney(r.min)}</td><td className="num">{r.max ? fmtMoney(r.max) : "∞"}</td><td>{r.approvers.join(" → ")}</td></tr>)}</tbody></table>
  );
}

function TolView({ d }) {
  return (
    <div className="row small" style={{ marginBottom: 12 }}>
      <span className="chip">Price ≤ {d.price_pct}% and ≤ {fmtMoney(d.price_abs)} per line</span>
      <span className="chip">Quantity +{d.qty_pct}% / +{d.qty_abs}</span>
      <span className="chip">Cathx tax ≤ {d.tax_pct}% or {fmtMoney(d.tax_abs)}</span>
    </div>
  );
}
