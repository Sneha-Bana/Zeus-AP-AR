// Shared presentational components - ported from the original frontend/src/components/ui.tsx.
import { humanize } from "../lib/format";

const STATUS_TONE = {
  CLOSED: "ok", POSTED: "ok", DONE: "ok", SPLIT: "ok",
  EXCEPTION: "bad", VENDOR_HOLD: "bad", REJECTED: "bad", POSTED_ON_HOLD: "bad",
  VALIDATION_PENDING: "warn", CODING_REVIEW: "warn", SPLIT_REVIEW: "warn", RECEIPT_WAIT: "warn", POSTING_RETRY: "warn",
  APPROVAL_PENDING: "info", READY_TO_POST: "info", POSTING: "info", TRACKED: "info", NEW: "",
  OPEN: "bad", RESOLVED: "ok", PENDING: "info", APPROVED: "ok", WAITING: "", CANCELLED: "",
  ACTIVE: "ok", DRAFT: "warn", RETIRED: "", INACTIVE: "bad", SUCCESS: "ok", ERROR: "bad",
};

export function Badge({ s, label }) {
  if (!s) return <span className="muted">—</span>;
  return <span className={`badge ${STATUS_TONE[s] ?? ""}`}>{label ?? humanize(s)}</span>;
}

export function Bars({ data, tone, max }) {
  const rows = (Array.isArray(data) ? [...data] : Object.entries(data)).sort((a, b) => b[1] - a[1]);
  const m = max ?? Math.max(1, ...rows.map((r) => r[1]));
  if (!rows.length) return <div className="muted small">No data</div>;
  return (
    <div className="bars">
      {rows.map(([k, v]) => (
        <div className="bar" key={k}>
          <span title={k}>{humanize(k)}</span>
          <div className="track"><div className={`fill ${tone ?? ""}`} style={{ width: `${(v / m) * 100}%` }} /></div>
          <span className="num" style={{ textAlign: "right" }}>{v}</span>
        </div>
      ))}
    </div>
  );
}

export function Conf({ c }) {
  if (c === undefined || c === null) return <span className="conf" />;
  const cls = c >= 0.9 ? "hi" : c >= 0.75 ? "mid" : "lo";
  return <span className={`conf ${cls}`}>{Math.round(c * 100)}%</span>;
}

export function Err({ e }) {
  return e ? <div className="err">{e}</div> : null;
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>;
}
