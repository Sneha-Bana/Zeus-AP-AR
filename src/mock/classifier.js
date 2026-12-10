// Invoice-type keyword classifier (port of adapters/classifier.py classify_invoice_type, AP-FR-08).
const TYPE_KEYWORDS = [
  ["PRF", ["payment request form", "board member", "board fee", "one-time payee"]],
  ["CHECK_REQUEST", ["check request"]],
  ["PREPAYMENT", ["prepayment", "advance payment", "deposit invoice", "installment 1 of"]],
  ["INTERCOMPANY", ["intercompany", "inter-company"]],
  ["UTILITY", ["kwh", "electric service", "electricity", "water service", "sewer", "natural gas", "meter reading", "utility"]],
  ["FREIGHT", ["freight", "tracking no", "tracking number", "shipment", "waybill", "fedex", "ups ground", "carrier"]],
  ["RENT", ["rent", "lease payment", "premises"]],
  ["LEGAL", ["legal services", "attorney", "counsel", "litigation", "law firm"]],
  ["AUDIT_CONSULTING", ["audit", "consulting", "advisory"]],
  ["MARKETING", ["marketing", "campaign", "advertising", "trade show"]],
  ["SUBSCRIPTION_GYM", ["gym", "fitness", "subscription", "membership"]],
  ["GOVERNMENT_FEE", ["department of", "permit fee", "filing fee", "license fee", "county of", "state of"]],
  ["INSURANCE", ["insurance premium", "policy number", "premium"]],
  ["CONTRACT", ["contract no", "per agreement", "contract period", "rental period"]],
  ["WIRE", ["wire transfer", "swift", "iban"]],
];
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function classifyInvoiceType(text) {
  const t = (text ?? "").toLowerCase();
  for (const [label, kws] of TYPE_KEYWORDS) {
    if (kws.some((k) => new RegExp(`\\b${escapeRe(k)}\\b`).test(t))) return label;
  }
  return "STANDARD";
}
