"""One-off export of the original DLPM demo state into static mock JSON + document previews.

Runs against a COPY of the original backend and data folder (scratchpad), never the original.
Usage: python export_mock.py <copied_root> <target_react_project>
"""
import json
import os
import shutil
import sys
from pathlib import Path

sys.dont_write_bytecode = True
root = Path(sys.argv[1]).resolve()
target = Path(sys.argv[2]).resolve()
os.environ["DLPM_DATA_DIR"] = str(root / "data")
sys.path.insert(0, str(root / "backend"))

from sqlalchemy import select  # noqa: E402

from app.api.serializers import approval_dict, audit_dict, dt, email_dict, exception_dict  # noqa: E402
from app.db import SessionLocal  # noqa: E402
from app.models import (Approval, AuditLog, Batch, Correction, Email, ExceptionItem, Outbox, PostingAttempt,  # noqa: E402
                        RefRecord, RuleVersion, Ticket, User)
from app.services.workflow import CATEGORIES  # noqa: E402

SEED_NOW = "2026-12-04T12:30:00"
data_out = target / "src" / "mock" / "data"
docs_out = target / "public" / "documents"
data_out.mkdir(parents=True, exist_ok=True)
if docs_out.exists():
    shutil.rmtree(docs_out)
docs_out.mkdir(parents=True)

db = SessionLocal()


def dump(name, obj):
    (data_out / f"{name}.json").write_text(json.dumps(obj, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"{name}: {len(obj) if hasattr(obj, '__len__') else ''}")


users = [{"username": u.username, "name": u.name, "roles": u.roles, "entities": u.entities, "email": u.email,
          "out_of_office": u.out_of_office, "delegate_to": u.delegate_to}
         for u in db.execute(select(User).where(User.active.is_(True)).order_by(User.id)).scalars()]

TICKET_COLS = ["id", "number", "kind", "email_id", "parent_id", "intent", "document_name", "document_pages", "supporting_docs",
               "status", "stage", "failed_stage", "queue", "exception_category", "po_type", "doc_type", "invoice_type", "entity",
               "priority_vendor", "fields", "lines", "vendor_id", "vendor_site_id", "vendor_name", "invoice_number",
               "invoice_date", "gl_date", "amount", "currency", "po_number", "payment_terms", "due_date", "payment_method",
               "flags", "extraction_meta", "split_proposal", "duplicate_result", "match_result", "coding", "approval_route",
               "assigned_to", "validated_by", "auto_passed", "touch_count", "ebs_invoice_id", "ebs_invoice_num", "ebs_batch",
               "ebs_status", "ebs_holds", "payment_status"]
DT_COLS = ["received_at", "sla_due_at", "receipt_wait_until", "validated_at", "posted_at", "closed_at", "created_at", "updated_at"]

tickets, documents = [], {}
for t in db.execute(select(Ticket).order_by(Ticket.id)).scalars():
    d = {c: getattr(t, c) for c in TICKET_COLS}
    d.update({c: dt(getattr(t, c)) for c in DT_COLS})
    meta = dict(d["extraction_meta"] or {})
    d["doc_text"] = meta.pop("text", None)  # used only by the coding keyword rules, never shown
    d["extraction_meta"] = meta
    if d["split_proposal"]:
        # keep each proposed invoice's extraction (minus raw text) so the split can be confirmed offline
        d["split_docs"] = [dict(p.get("_doc") or {}) for p in d["split_proposal"]]
        d["split_proposal"] = [{k: v for k, v in p.items() if k != "_doc"} for p in d["split_proposal"]]
    d["flags"] = d["flags"] or []
    tickets.append(d)

    # documents: copy the original file and pre-render the preview pages the viewer shows
    if t.document_path and t.kind != "EMAIL":
        src = root / "data" / "documents" / t.document_path
        if not src.exists():
            continue
        folder = docs_out / str(t.id)
        folder.mkdir(parents=True, exist_ok=True)
        shutil.copy(src, folder / src.name)
        entry = {"file": f"/documents/{t.id}/{src.name}", "name": src.name, "size": src.stat().st_size, "pages": []}
        suffix = src.suffix.lower()
        if suffix in (".png", ".jpg", ".jpeg"):
            entry["pages"] = [entry["file"]]
        elif suffix == ".pdf":
            import pypdfium2 as pdfium
            try:
                pdf = pdfium.PdfDocument(str(src))
                want = t.document_pages or list(range(len(pdf)))
                for p in want:
                    img = pdf[min(p, len(pdf) - 1)].render(scale=1.6).to_pil()
                    out = folder / f"page-{p}.png"
                    img.save(out, "PNG", optimize=True)
                    entry["pages"].append(f"/documents/{t.id}/page-{p}.png")
                pdf.close()
            except Exception as e:  # unreadable/corrupt PDF: viewer falls back to the download panel
                print("no preview", t.id, src.name, e)
        documents[t.id] = entry

samples_all = sorted(p.name for p in (root / "backend" / "seed" / "samples").glob("*.eml"))
import re  # noqa: E402


def _sample_for(raw_path: str):
    folder = re.split(r"[\\/]", raw_path or "")[0]
    core = folder.removesuffix("vendorexample")
    slug = lambda s: re.sub(r"[^a-z0-9]", "", s[:-4].split("_", 1)[1].lower())  # noqa: E731
    hits = [s for s in samples_all if slug(s) in folder or (len(core) > 12 and slug(s).endswith(core))]
    return max(hits, key=len) if hits else None


emails = [email_dict(e) | {"sample": _sample_for(e.raw_path), "status": e.status}
          for e in db.execute(select(Email).order_by(Email.id)).scalars()]
print("emails without sample:", [e["id"] for e in emails if not e["sample"]])

# attachments of tracked (non-invoice) emails: needed when the user reclassifies one as an invoice
import pypdfium2 as pdfium  # noqa: E402
for t in db.execute(select(Ticket).where(Ticket.kind == "EMAIL")).scalars():
    em = db.get(Email, t.email_id)
    for idx, a in enumerate(em.attachments or []):
        src = root / "data" / "documents" / a["path"]
        if not src.exists():
            continue
        key = f"e{em.id}-{idx}"
        folder = docs_out / key
        folder.mkdir(parents=True, exist_ok=True)
        shutil.copy(src, folder / src.name)
        entry = {"file": f"/documents/{key}/{src.name}", "name": src.name, "size": src.stat().st_size, "pages": []}
        if src.suffix.lower() == ".pdf":
            try:
                pdf = pdfium.PdfDocument(str(src))
                for p in range(len(pdf)):
                    pdf[p].render(scale=1.6).to_pil().save(folder / f"page-{p}.png", "PNG", optimize=True)
                    entry["pages"].append(f"/documents/{key}/page-{p}.png")
                pdf.close()
            except Exception as e:
                print("no preview", key, e)
        elif src.suffix.lower() in (".png", ".jpg", ".jpeg"):
            entry["pages"] = [entry["file"]]
        documents[key] = entry
exceptions = [exception_dict(e) for e in db.execute(select(ExceptionItem).order_by(ExceptionItem.id)).scalars()]
for e in exceptions:
    e.pop("overdue", None)
approvals = [approval_dict(a) | {"ticket_id": a.ticket_id} for a in db.execute(select(Approval).order_by(Approval.id)).scalars()]
audit = [audit_dict(a) for a in db.execute(select(AuditLog).order_by(AuditLog.id)).scalars()]
outbox = [{"id": o.id, "to": o.to, "subject": o.subject, "body": o.body, "kind": o.kind, "ticket_id": o.ticket_id,
           "created_at": dt(o.created_at)} for o in db.execute(select(Outbox).order_by(Outbox.id)).scalars()]
postings = [{"id": p.id, "ticket_id": p.ticket_id, "attempt": p.attempt, "at": dt(p.at), "status": p.status,
             "error_type": p.error_type, "response": p.response, "resolution_status": p.resolution_status,
             "next_retry_at": dt(p.next_retry_at)} for p in db.execute(select(PostingAttempt).order_by(PostingAttempt.id)).scalars()]
corrections = [{"id": c.id, "ticket_id": c.ticket_id, "field": c.field, "old": c.old_value, "new": c.new_value,
                "confidence": c.old_confidence, "invoice_type": c.invoice_type, "vendor_id": c.vendor_id, "user": c.user,
                "at": dt(c.at)} for c in db.execute(select(Correction).order_by(Correction.id)).scalars()]
rules = [{"id": r.id, "rule_type": r.rule_type, "version": r.version, "data": r.data, "status": r.status, "comment": r.comment,
          "created_by": r.created_by, "created_at": dt(r.created_at), "approved_by": r.approved_by, "approved_at": dt(r.approved_at)}
         for r in db.execute(select(RuleVersion).order_by(RuleVersion.id)).scalars()]
batches = [{"id": b.id, "name": b.name, "group": b.batch_group, "date": b.batch_date, "count": b.invoice_count,
            "total": b.control_total} for b in db.execute(select(Batch).order_by(Batch.id)).scalars()]
payment_terms = [r.data for r in db.execute(select(RefRecord).where(RefRecord.kind == "payment_terms")).scalars()]
samples = sorted(p.name for p in (root / "backend" / "seed" / "samples").glob("*.eml"))

dump("meta", {"seed_now": SEED_NOW, "mailbox": "accountspayableus@zeusinc.com",
              "categories": {k: {"label": v[0], "owner_role": v[1]} for k, v in CATEGORIES.items()}})
dump("users", users)
dump("tickets", tickets)
dump("emails", emails)
dump("exceptions", exceptions)
dump("approvals", approvals)
dump("audit", audit)
dump("outbox", outbox)
dump("postings", postings)
dump("corrections", corrections)
dump("rules", rules)
dump("batches", batches)
dump("payment_terms", payment_terms)
dump("samples", samples)
ebs_raw = json.loads((root / "data" / "ebs" / "mock_ebs.json").read_text())
ebs_raw["gl_combinations"] = [c["combo"] for c in ebs_raw.get("gl_combinations", []) if c.get("enabled", True)]
dump("ebs", ebs_raw)
dump("documents", documents)
db.close()
