// Runtime smoke test: mounts the full app (providers, router, shell, pages) for every route and user in a
// headless DOM and reports console errors, uncaught exceptions and empty renders. Run by scripts/run-smoke.mjs
// after the DOM globals are installed; see that file for the build command.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import App from "../src/App";
import ToastProvider from "../src/components/ToastProvider";
import MockDataProvider from "../src/mock/MockDataProvider";
import users from "../src/mock/data/users.json";
import { setUser } from "../src/lib/session";
import { clearDb } from "../src/mock/storage";
import { api } from "../src/lib/api";

export const ROUTES = ["/", "/queue", "/mywork", "/tickets/1", "/tickets/31", "/exceptions", "/approvals", "/emails", "/admin",
  "/simulator", "/outbox", "/audit", "/no-such-page"];

const flush = async () => {
  for (let i = 0; i < 5; i++) await act(() => new Promise((r) => setTimeout(r, 0)));
};

export async function mount(route, username, extra = [], fresh = false) {
  if (fresh) clearDb();
  setUser(username);
  const el = document.createElement("div");
  document.body.replaceChildren(el);
  const root = createRoot(el);
  await act(async () => {
    root.render(
      <MockDataProvider>
        <MemoryRouter initialEntries={[route]}>
          <ToastProvider><App /></ToastProvider>
        </MemoryRouter>
      </MockDataProvider>,
    );
  });
  await flush();
  for (const step of extra) {
    await act(async () => step(el));
    await flush();
  }
  return { el, unmount: () => act(() => root.unmount()) };
}

export { users };

// ---- interaction helpers -----------------------------------------------------------------------------
export async function click(el) {
  await act(async () => { el.dispatchEvent(new window.MouseEvent("click", { bubbles: true })); });
  await flush();
}
/** Sets a controlled input/select value the way a user would (native setter + input/change events). */
export async function setValue(el, value) {
  const proto = el.tagName === "SELECT" ? window.HTMLSelectElement.prototype
    : el.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    el.dispatchEvent(new window.Event("input", { bubbles: true }));
    el.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  await flush();
}
const rowsOf = (el) => [...el.querySelectorAll("table.t tbody tr")];
export const byText = (root, sel, text) => [...root.querySelectorAll(sel)].find((x) => x.textContent.trim().startsWith(text));

/** Per-page checks: each returns a list of problems (empty = pass). Runs for one user per page. */
export const PAGE_CHECKS = {
  "/": async (el) => {
    const out = [];
    if (el.querySelector("h1")?.textContent !== "AP operations dashboard") out.push("dashboard heading missing");
    const kpis = el.querySelectorAll(".card.kpi");
    if (kpis.length !== 6) out.push(`expected 6 KPI cards, got ${kpis.length}`);
    if (kpis[0]?.querySelector(".value")?.textContent !== "66") // 70 tickets = 66 invoices + 4 tracked emails, as in the original
      out.push(`invoices received = ${kpis[0]?.querySelector(".value")?.textContent}`);
    const charts = el.querySelectorAll(".grid.g3 .card h3");
    if (charts.length < 13) out.push(`expected 13 chart/list cards, got ${charts.length}`);
    if (!el.querySelector(".bars, .bar")) out.push("no bar charts rendered");
    const btn = byText(el, "button", "Run daily reconciliation");
    if (!btn) return [...out, "reconciliation button missing"];
    await click(btn);
    const h2 = el.querySelector("h2");
    if (!h2?.textContent.startsWith("Daily reconciliation")) out.push("reconciliation card did not appear");
    if (!el.textContent.includes("Daily reconciliation emailed to the AP team")) out.push("reconciliation toast missing");
    return out;
  },
  "/queue": async (el, username) => {
    const out = [];
    if (el.querySelector("h1")?.textContent !== "Invoices") out.push("queue heading missing");
    const open = rowsOf(el).length;
    if (!open) return [...out, "no open invoices listed"];
    await click(byText(el, ".tabs button", "Everything"));
    const all = rowsOf(el).length;
    if (all <= open) out.push(`Everything (${all}) should list more than All open (${open})`);
    if (!byText(el, ".tabs button.on", "Everything")) out.push("Everything tab not highlighted");
    await setValue(el.querySelector('input[placeholder^="Search"]'), "AP-000031");
    if (rowsOf(el).length !== 1) out.push(`search AP-000031 gave ${rowsOf(el).length} rows`);
    await setValue(el.querySelector('input[placeholder^="Search"]'), "");
    await setValue(el.querySelectorAll(".pagehead select")[0], "ZCL");
    if (rowsOf(el).some((r) => r.children[5].textContent !== "ZCL")) out.push("entity filter let other entities through");
    await setValue(el.querySelectorAll(".pagehead select")[0], "");
    const first = rowsOf(el)[0];
    const num = first.querySelector(".mono").textContent;
    await click(first.querySelector('input[type="checkbox"]'));
    if (!el.textContent.includes("1 selected")) return [...out, "bulk bar did not appear"];
    const bar = byText(el, ".card.row", "1 selected");
    await setValue(bar.querySelector("select"), "jsmith");
    await click(byText(bar, "button", "Assign"));
    if (username === "psharma" || username === "sgarcia") {
      const row = rowsOf(el).find((r) => r.querySelector(".mono").textContent === num);
      const toast = el.textContent;
      if (!toast.includes("1 ticket(s) assigned to jsmith") && !toast.includes("Only supervisors can assign")) out.push("assign gave no toast");
      if (toast.includes("assigned to jsmith") && row?.children[9].textContent !== "jsmith") out.push("assigned column not updated");
    }
    await click(rowsOf(el)[0]);
    if (!el.querySelector("h1")?.textContent.match(/Ticket|AP-/)) out.push("row click did not open the ticket");
    return out;
  },
  "/mywork": async (el, username) => {
    const out = [];
    if (el.querySelector("h1")?.textContent !== "My work") out.push("my work heading missing");
    if (!el.textContent.includes(`Tickets assigned to ${username}`)) out.push("my work subtitle wrong");
    if (rowsOf(el).some((r) => r.children[9].textContent !== username)) out.push("my work lists tickets of other users");
    return out;
  },
};

// ---- end-to-end flows: [name, route, user, check]; each starts from fresh demo data ----------------------
const toast = (el) => el.querySelector(".toast")?.textContent ?? "";
const tabs = (el) => [...el.querySelectorAll(".card > .tabs button")].map((b) => b.textContent);
const badge = (el) => el.querySelector(".pagehead .badge")?.textContent;
const expectToast = (el, text, out, what) => { if (!toast(el).includes(text)) out.push(`${what}: toast "${toast(el)}" (wanted "${text}")`); };

export const FLOWS = [
  ["document pages render", "/tickets/1", "psharma", async (el) => {
    const imgs = [...el.querySelectorAll(".docview .pages img")];
    return imgs.length && imgs[0].getAttribute("src").startsWith("/documents/1/") ? [] : [`pages: ${imgs.length}`];
  }],
  ["spreadsheet offers download", "/tickets/43", "psharma", async (el) =>
    (byText(el, ".docview a.btn", "Download original") ? [] : ["no download link for the xlsx invoice"])],
  ["missing document", "/tickets/58", "psharma", async (el) =>
    (el.querySelector(".docview .nodoc")?.textContent === "No readable document attached" ? [] : [el.querySelector(".docview")?.textContent])],
  ["email ticket has no document", "/tickets/63", "psharma", async (el) =>
    (el.querySelector(".docview .nodoc")?.textContent === "Tracked email - see the Email tab" ? [] : ["email doc text wrong"])],
  ["PO ticket tabs all open", "/tickets/6", "psharma", async (el) => {
    const out = [];
    const want = ["Invoice data", "PO matching", "Exceptions", "EBS", "Email", "History"];
    if (tabs(el).join("|") !== want.join("|")) out.push(`tabs: ${tabs(el).join("|")}`);
    for (const name of want) {
      await click(byText(el, ".card > .tabs button", name));
      if (!byText(el, ".card > .tabs button.on", name)) out.push(`${name} tab did not activate`);
    }
    if (!el.querySelectorAll(".timeline li").length) out.push("history timeline empty");
    if (el.querySelectorAll(".statusbar .st.done").length !== 7) out.push("closed PO ticket should show all 7 stages done");
    return out;
  }],
  ["validate a PO invoice", "/tickets/1", "psharma", async (el) => {
    const out = [];
    if (badge(el) !== "Validation pending") out.push(`start status ${badge(el)}`);
    await click(byText(el, "button", "Confirm & continue"));
    expectToast(el, "Validated - invoice continues to the next step", out, "validate");
    if (badge(el) === "Validation pending") out.push("status did not change after validation");
    return out;
  }],
  ["field edit is logged as a correction", "/tickets/48", "psharma", async (el) => {
    const out = [];
    const row = [...el.querySelectorAll(".fieldrow")].find((r) => r.querySelector(".name")?.textContent.startsWith("Invoice number"));
    await setValue(row.querySelector("input"), "PRF-2026-0240");
    await click(byText(el, "button", "Confirm & continue"));
    expectToast(el, "Validated", out, "validate edited");
    await click(byText(el, ".card > .tabs button", "History"));
    if (!el.textContent.includes("Field corrections (learning loop)")) out.push("correction not listed in history");
    return out;
  }],
  ["confirm a split", "/tickets/31", "psharma", async (el) => {
    const out = [];
    if (!el.textContent.includes("Confirm document split")) return ["split review card missing"];
    await click(byText(el, "button", "Confirm split into"));
    expectToast(el, "Split confirmed", out, "split");
    if (!el.textContent.match(/Split into \d+ invoices/)) out.push("children card missing after split");
    return out;
  }],
  ["approve", "/tickets/33", "mreyes", async (el) => {
    const out = [];
    if (!byText(el, ".card > .tabs button.on", "Approvals")) out.push("approvals tab should open by default");
    await click(byText(el, "button", "Approve"));
    expectToast(el, "Approved", out, "approve");
    return out;
  }],
  ["reject needs a reason", "/tickets/34", "mreyes", async (el) => {
    const out = [];
    await click(byText(el, "button", "Reject"));
    expectToast(el, "A rejection reason is required", out, "reject without reason");
    await setValue(el.querySelector("textarea"), "Wrong cost centre");
    await click(byText(el, "button", "Reject"));
    expectToast(el, "Rejected - returned to AP", out, "reject");
    return out;
  }],
  ["delegate", "/tickets/36", "mreyes", async (el) => {
    const out = [];
    const sel = byText(el, ".card .row", "Approve").querySelector("select");
    await setValue(sel, "lgrant");
    await click(byText(el, "button", "Delegate"));
    expectToast(el, "Delegated to lgrant", out, "delegate");
    return out;
  }],
  ["non-approver cannot decide", "/tickets/33", "dchen", async (el) =>
    (!el.textContent.includes("Your decision") && el.textContent.includes("Switch to the pending approver") ? [] : ["decision panel shown to non-approver"])],
  ["GL date override", "/tickets/33", "psharma", async (el) => {
    const out = [];
    await click(byText(el, ".card > .tabs button", "Invoice data"));
    await setValue(el.querySelector('input[type="date"]'), "2026-12-05");
    const btn = byText(el, "button", "Override");
    if (!btn) return ["override button did not appear"];
    await click(btn);
    if (!toast(el)) out.push("override gave no feedback");
    return out;
  }],
  ["resolve an exception", "/tickets/2", "sgarcia", async (el) => {
    const out = [];
    if (!byText(el, ".card > .tabs button.on", "Exceptions")) out.push("exceptions tab should open by default");
    const card = el.querySelector(".excard");
    await setValue(card.querySelector("input"), "Checked with buyer");
    await click(byText(card, "button", "Fixed outside the app"));
    expectToast(el, "Fixed outside done", out, "fixed outside");
    return out;
  }],
  ["save changes on an exception", "/tickets/5", "psharma", async (el) => {
    const out = [];
    await click(byText(el, ".card > .tabs button", "Invoice data"));
    await click(byText(el, "button", "Save changes"));
    expectToast(el, "Changes saved", out, "save");
    return out;
  }],
  ["confirm coding", "/tickets/61", "psharma", async (el) => {
    const out = [];
    if (!byText(el, ".card > .tabs button.on", "GL coding")) out.push("coding tab should open by default");
    await click(byText(el, "button", "Confirm coding"));
    expectToast(el, "Coding confirmed", out, "coding");
    return out;
  }],
  ["close a tracked email", "/tickets/63", "psharma", async (el) => {
    const out = [];
    await click(byText(el, ".card > .tabs button", "Email"));
    await click(byText(el, "button", "Mark actioned"));
    expectToast(el, "Tracked email closed", out, "close tracked");
    return out;
  }],
  ["reclassify a tracked email", "/tickets/64", "psharma", async (el) => {
    const out = [];
    await click(byText(el, ".card > .tabs button", "Email"));
    await click(byText(el, "button", "This is an invoice"));
    expectToast(el, "Re-processed as an invoice", out, "reclassify");
    if (el.querySelector("h1")?.textContent !== "Invoices") out.push("did not return to the queue");
    return out;
  }],
  ["viewer cannot edit", "/tickets/1", "mreyes", async (el) =>
    (el.querySelector(".fieldrow input") || byText(el, "button", "Confirm & continue") ? ["approver sees edit controls"] : [])],
  ["exception hub filters by category", "/exceptions", "psharma", async (el) => {
    const out = [];
    const all = rowsOf(el).length;
    const card = [...el.querySelectorAll(".catcard")].find((c) => Number(c.querySelector(".value").textContent) > 0 && Number(c.querySelector(".value").textContent) < all);
    if (!all || !card) return [`rows ${all}, no partial category card`];
    const n = Number(card.querySelector(".value").textContent);
    await click(card);
    if (rowsOf(el).length !== n) out.push(`category filter: ${rowsOf(el).length} rows, card says ${n}`);
    if (!el.querySelector(".catcard.sel")) out.push("selected category not highlighted");
    await click(el.querySelector(".catcard.sel"));
    if (rowsOf(el).length !== all) out.push("clicking again did not clear the filter");
    await click(rowsOf(el)[0]);
    if (!el.querySelector(".statusbar")) out.push("row did not open the ticket");
    return out;
  }],
  ["my approvals: approve and reject", "/approvals", "mreyes", async (el) => {
    const out = [];
    const pending = () => Number(el.querySelector("h2").textContent.match(/\((\d+)\)/)?.[1]);
    const before = pending();
    if (!before) return ["no pending approvals for mreyes"];
    const cards = () => [...el.querySelectorAll(".card")].filter((c) => byText(c, "button", "Approve"));
    await click(byText(cards()[0], "button", "Approve"));
    expectToast(el, "Approved", out, "approve from list");
    if (pending() !== before - 1) out.push(`pending ${before} -> ${pending()}`);
    await click(byText(cards()[0], "button", "Reject"));
    expectToast(el, "A rejection reason is required", out, "reject without reason");
    await setValue(cards()[0].querySelector("input"), "Duplicate of an earlier bill");
    await click(byText(cards()[0], "button", "Reject"));
    expectToast(el, "Rejected", out, "reject from list");
    if (rowsOf(el).length < 2) out.push("decided table should list the two decisions");
    return out;
  }],
  ["out of office", "/approvals", "mreyes", async (el) => {
    const out = [];
    const box = el.querySelector('.pagehead input[type="checkbox"]');
    if (!box) return ["out-of-office toggle missing for an approver"];
    await click(box);
    expectToast(el, "Out of office on", out, "ooo on");
    await click(el.querySelector('.pagehead input[type="checkbox"]'));
    expectToast(el, "Out of office off", out, "ooo off");
    return out;
  }],
  ["approvals note for non-approvers", "/approvals", "psharma", async (el) =>
    (el.textContent.includes("Switch to an approver") && !el.querySelector('.pagehead input[type="checkbox"]') ? [] : ["non-approver view wrong"])],
  ["tracked emails list opens a ticket", "/emails", "psharma", async (el) => {
    const n = rowsOf(el).length;
    if (!n) return ["no tracked emails"];
    await click(rowsOf(el)[0]);
    return el.textContent.includes("Tracked email ·") ? [] : ["email row did not open the tracked email"];
  }],
  ["notifications expand", "/outbox", "psharma", async (el) => {
    const n = rowsOf(el).length;
    if (!n) return ["no notifications"];
    await click(rowsOf(el)[0]);
    return el.querySelector("table.t .pre") ? [] : ["notification body did not expand"];
  }],
  ["audit trail lists events", "/audit", "sgarcia", async (el) =>
    (rowsOf(el).length === 394 ? [] : [`audit rows ${rowsOf(el).length}, want 394 (every seed event; the original returns the same)`])],
  ["rules are read-only for non-admins", "/admin", "psharma", async (el) => {
    const out = [];
    if (!el.textContent.includes("Read-only. Switch to Alex Morgan or Ravi Patel")) out.push("read-only note missing");
    if (!el.querySelector("textarea")?.readOnly) out.push("editor should be read-only");
    if (byText(el, "button", "Save as draft")) out.push("save shown to non-admin");
    return out;
  }],
  ["admin drafts a rule change (maker)", "/admin", "aadmin", async (el) => {
    const out = [];
    await click(byText(el, ".card button.btn", "tolerances"));
    if (!el.textContent.includes("Price ≤")) out.push("tolerance chips missing");
    const good = el.querySelector("textarea").value;
    await setValue(el.querySelector("textarea"), "{ not json");
    await click(byText(el, "button", "Save as draft"));
    if (!el.querySelector(".err")?.textContent.startsWith("Invalid JSON")) out.push("invalid JSON not reported");
    await setValue(el.querySelector("textarea"), good.replace(/"price_pct": [\d.]+/, '"price_pct": 3'));
    await setValue(el.querySelector('input[placeholder="Change reason"]'), "Tighter price tolerance");
    await click(byText(el, "button", "Save as draft"));
    expectToast(el, "Draft saved - a second admin must publish it", out, "save draft");
    const pub = byText(el, "button", "Publish");
    if (!pub) return [...out, "draft card missing"];
    if (!pub.disabled) out.push("maker can publish their own change");
    return out;
  }],
  ["second admin publishes (checker)", "/admin", "rpatel", async (el) => {
    const out = [];
    await click(byText(el, ".card button.btn", "tolerances"));
    const pub = byText(el, "button", "Publish");
    if (!pub || pub.disabled) return ["checker cannot publish the draft"];
    await click(pub);
    expectToast(el, "Published - now active", out, "publish");
    if (!el.textContent.includes("v2 active")) out.push("new version not active");
    if (!el.textContent.includes("Price ≤ 3%")) out.push("tolerance view not updated");
    return out;
  }, { fresh: false }],
  ["simulator: samples, jobs, clock and outage", "/simulator", "sgarcia", async (el) => {
    const out = [];
    const boxes = el.querySelectorAll('.card input[type="checkbox"]');
    if (boxes.length !== 60) out.push(`sample list has ${boxes.length} entries, want 60`);
    await click(byText(el, "button", "Load all 60 samples"));
    expectToast(el, "Mailbox processed: 60 email(s) → 0 ticket(s)", out, "reload samples (already ingested)");
    await click(boxes[0]);
    await click(byText(el, "button", "Load 1 selected"));
    expectToast(el, "Mailbox processed: 1 email(s) → 0 ticket(s)", out, "load selected");
    for (const [label, text] of [["Poll mailbox", "Polled: 0 email(s)"], ["Sync EBS reference data", "EBS synced"],
      ["Run posting retries", "posting retr(ies) run"], ["Approval reminders", "Approvals:"]]) {
      await click(byText(el, "button", label));
      expectToast(el, text, out, label);
    }
    await click(byText(el, "button", "+1 day"));
    expectToast(el, "Clock +1 day", out, "+1 day");
    if (!el.querySelector(".top")?.textContent.includes("Simulated clock +1 days")) out.push("topbar clock badge missing");
    await click(byText(el, "button", "+5 days & re-check receipts"));
    expectToast(el, "Clock +5 days, receipts re-checked", out, "+5 days");
    await click([...el.querySelectorAll("button")].find((b) => b.textContent === "Reset"));
    expectToast(el, "Clock reset", out, "clock reset");
    const fail1 = [...el.querySelectorAll("button.btn.sm")].find((b) => b.textContent === "1");
    await click(fail1);
    expectToast(el, "Next 1 posting call(s) will fail", out, "outage");
    if (!el.textContent.includes("(1 pending)")) out.push("pending outage count not shown");
    return out;
  }],
  ["simulator: EBS screens", "/simulator", "sgarcia", async (el) => {
    const out = [];
    const tabNames = ["Purchase orders & receipts", "Suppliers", "Payables invoices", "Invoice batches", "GL periods"];
    for (const n of tabNames) {
      await click(byText(el, ".tabs button", n));
      if (!rowsOf(el).length) out.push(`${n}: empty`);
    }
    await click(byText(el, ".tabs button", "Purchase orders & receipts"));
    const qty = el.querySelector('input[placeholder="qty"]');
    await setValue(qty, "1");
    await click(byText(qty.closest("td"), "button", "Receive"));
    expectToast(el, "posted - run \"Sync EBS\" to release waiting invoices", out, "receipt");
    await click(byText(el, ".tabs button", "Suppliers"));
    await setValue(el.querySelector('input[placeholder="New supplier name"]'), "Acme Test Supplies");
    await click(byText(el, "button", "Create supplier"));
    expectToast(el, "created - run \"Sync EBS\" to release held invoices", out, "create supplier");
    if (!el.textContent.includes("Acme Test Supplies")) out.push("new supplier not listed");
    await click(byText(el, ".tabs button", "Payables invoices"));
    const row = rowsOf(el).find((r) => byText(r, "button", "Pay") && !byText(r, "button", "Pay").disabled);
    await click(byText(row, "button", "Hold"));
    expectToast(el, "Hold placed", out, "hold");
    await click(byText(row, "button", "Release"));
    expectToast(el, "Holds released", out, "release");
    const id = row.querySelector(".mono").textContent;
    await click(byText(row, "button", "Pay"));
    expectToast(el, "Paid in EBS payment run", out, "pay");
    const paid = rowsOf(el).find((r) => r.querySelector(".mono").textContent === id);
    if (!byText(paid, "button", "Pay").disabled) out.push("paid invoice can be paid again");
    return out;
  }],
  ["simulator: email without attachment", "/simulator", "psharma", async (el) => {
    const out = [];
    await click(byText(el, "button", "Send to AP mailbox & process"));
    expectToast(el, "Email received → AP-000071", out, "send");
    return out;
  }],
  ["simulator: uploaded image is viewable", "/simulator", "psharma", async (el) => {
    const out = [];
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
    await act(async () => {
      await api.post("/sim/mailbox/send", { sender: "a@b.c", subject: "Invoice", body: "", files: [{ name: "inv.png", type: "image/png", size: 68, data_url: png }] });
      await api.post("/jobs/poll");
    });
    const { el: t, unmount } = await mount("/tickets/71", "psharma");
    const img = t.querySelector(".docview .pages img");
    if (img?.getAttribute("src") !== png) out.push(`uploaded image not shown (${t.querySelector(".docview")?.textContent})`);
    if (t.querySelector(".pagehead .badge")?.textContent !== "Validation pending") out.push("upload should wait for validation");
    await unmount();
    void el;
    return out;
  }],
  ["simulator: reset demo data", "/simulator", "psharma", async (el) => {
    const out = [];
    await act(async () => { await api.post("/sim/clock/advance", { days: 2 }); });
    window.confirm = () => true;
    await click(byText(el, "button", "Reset demo data"));
    expectToast(el, "Demo data reset · 70 tickets", out, "reset");
    const clk = await api.get("/clock");
    if (clk.offset_days) out.push("clock not reset with the demo data");
    return out;
  }, { fresh: false }],
];
