// Display formatters - ported unchanged from the original frontend/src/api.ts.

export const fmtMoney = (v, cur) =>
  v === null || v === undefined
    ? "—"
    : `${cur && cur !== "USD" ? cur + " " : "$"}${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const fmtDate = (s) =>
  s ? new Date(s.length === 10 ? s + "T00:00:00" : s + "Z").toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" }) : "—";

export const fmtDateTime = (s) =>
  s ? new Date(s + "Z").toLocaleString(undefined, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";

const KEEP = new Set(["ZIP", "ZCL", "CATHX", "IRL", "AP", "PO", "EBS", "PRF", "USD", "EUR", "ACH", "OIC", "GL", "SLA"]);

export const humanize = (s) => {
  if (!s) return "—";
  if (KEEP.has(s)) return s === "CATHX" ? "Cathx" : s;
  if (/[a-z]/.test(s)) return s;
  const w = s.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
  return w.replace(/\b(po|prf|ebs|gl|sla|pdf|ap|oic|ach)\b/gi, (m) => m.toUpperCase()).replace(/\bnon po\b/i, "Non-PO");
};

export const ageText = (h) => (h === null || h === undefined ? "—" : h < 24 ? `${Math.round(h)}h` : `${Math.round(h / 24)}d`);
