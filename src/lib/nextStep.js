// What a ticket is waiting on, shown in the queue when there is no open exception (from pages/Queue.tsx).
import { humanize } from "./format";

export function nextStep(t) {
  switch (t.status) {
    case "VALIDATION_PENDING": return "Confirm extracted data on the validation screen";
    case "CODING_REVIEW": return "Confirm the suggested GL coding";
    case "SPLIT_REVIEW": return "Confirm how the PDF splits into invoices";
    case "APPROVAL_PENDING": return "Waiting for approver";
    case "RECEIPT_WAIT": return "Waiting for goods receipt in EBS";
    case "POSTING_RETRY": return "EBS unavailable - automatic retry scheduled";
    case "CLOSED": return t.ebs_invoice_num ? `EBS ${t.ebs_invoice_num} · ${t.ebs_batch}` : "Closed";
    case "REJECTED": return "Rejected";
    default: return humanize(t.stage);
  }
}
