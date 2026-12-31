// Supplier invoice verification and Finance handover, end to end through
// requisition, purchase order, delivery, goods receipt and invoice.
const { randomUUID } = require("node:crypto");
const { signIn, call, check, summary } = require("./lib-session.cjs");

const PASSWORD = process.env.TEST_PASSWORD || "DevPass-12345";
const u = (handle) => `${handle}@fv.test`;
const run = Date.now().toString(36).toUpperCase();

async function main() {
  for (const handle of ["proc", "coo", "cfo"]) await signIn(u(handle), PASSWORD);
  const departments = (await call(u("proc"), "GET", "/api/departments")).data.departments;
  const procurement = departments.find((d) => d.name === "Procurement").id;

  const supplier = await call(u("proc"), "POST", "/api/suppliers", { departmentId: procurement, name: `Dangote Cement ${run}`, contactName: "Sales desk", contactEmail: "sales@dangote.example", contactPhone: "", notes: "" });
  check("Supplier created", supplier.status === 201, JSON.stringify(supplier.data));
  const requisition = await call(u("proc"), "POST", "/api/workflows?module=PROCUREMENT", { departmentId: procurement, title: "Cement for Lekki block B", description: "Phase 2", amount: 100000, currency: "NGN", dueDate: "2026-12-20", details: { urgency: "NORMAL", quantity: 5, unit: "bags" } });
  const reqId = requisition.data.workflow?.id;
  await call(u("proc"), "PATCH", `/api/workflows/${reqId}?module=PROCUREMENT`, { status: "SUBMITTED" });
  const reqApproved = await call(u("coo"), "PATCH", `/api/workflows/${reqId}?module=PROCUREMENT`, { status: "APPROVED" });
  check("Requisition approved", reqApproved.status === 200, JSON.stringify(reqApproved.data));

  const order = await call(u("proc"), "POST", "/api/purchase-orders", { requestKey: randomUUID(), departmentId: procurement, supplierId: supplier.data.supplier.id, requisitionId: reqId, currency: "NGN", terms: "Pay after verification", lines: [{ description: "Cement 50kg", unit: "bag", quantity: 5, unitPrice: "9500.00" }] });
  check("Purchase order created", order.status === 201, JSON.stringify(order.data).slice(0, 300));
  const orderId = order.data.order.id;
  const lineId = order.data.order.lines[0].id;
  await call(u("proc"), "PATCH", `/api/purchase-orders/${orderId}`, { status: "SUBMITTED" });
  const poApproved = await call(u("coo"), "PATCH", `/api/purchase-orders/${orderId}`, { status: "APPROVED" });
  check("Purchase order approved", poApproved.status === 200, JSON.stringify(poApproved.data).slice(0, 300));

  const delivery = await call(u("proc"), "POST", `/api/purchase-orders/${orderId}/deliveries`, { requestKey: randomUUID(), reference: `DN-${run}`, expectedDate: "2026-12-10" });
  const deliveryId = delivery.data.delivery?.id;
  const arrived = await call(u("proc"), "PATCH", `/api/purchase-orders/${orderId}/deliveries/${deliveryId}`, { version: 1, status: "ARRIVED", actualDate: "2026-12-10" });
  check("Delivery arrived", arrived.status === 200, JSON.stringify(arrived.data).slice(0, 300));
  const receipt = await call(u("proc"), "POST", `/api/purchase-orders/${orderId}/receipts`, { requestKey: randomUUID(), reference: `GRN-${run}`, deliveryId, receivedDate: "2026-12-10", lines: [{ orderLineId: lineId, accepted: 3, rejected: 0 }] });
  check("Goods receipt for 3 of 5 bags", receipt.status === 201, JSON.stringify(receipt.data).slice(0, 300));
  const receiptId = receipt.data.receipt?.id;

  const invoiceA = await call(u("proc"), "POST", `/api/purchase-orders/${orderId}/invoices`, { requestKey: randomUUID(), invoiceNumber: `INV-A-${run}`, invoiceDate: "2026-12-11", currency: "NGN", amount: "47500.00", lines: [{ orderLineId: lineId, quantity: 5, unitPrice: "9500.00" }] });
  check("Over-invoice goes on hold", invoiceA.status === 201 && invoiceA.data.invoice.status === "ON_HOLD", JSON.stringify(invoiceA.data).slice(0, 300));
  const A = invoiceA.data.invoice.id;
  const verifyHold = await call(u("coo"), "PATCH", `/api/purchase-orders/${orderId}/invoices/${A}`, { action: "verify" });
  check("Invoices on hold cannot be verified", verifyHold.status === 409 && /on hold/.test(verifyHold.data.error), JSON.stringify(verifyHold.data));
  const procVerify = await call(u("proc"), "PATCH", `/api/purchase-orders/${orderId}/invoices/${A}`, { action: "reject", note: "x" });
  check("Officers without approval rights cannot decide", procVerify.status === 403, procVerify.status);
  const noNote = await call(u("coo"), "PATCH", `/api/purchase-orders/${orderId}/invoices/${A}`, { action: "reject" });
  check("Rejecting needs a reason", noNote.status === 400, noNote.data.error);
  const reject = await call(u("coo"), "PATCH", `/api/purchase-orders/${orderId}/invoices/${A}`, { action: "reject", note: "Billed for 5 bags, only 3 received" });
  check("Approver rejects the invoice", reject.status === 200 && reject.data.status === "REJECTED", JSON.stringify(reject.data));

  const invoiceB = await call(u("proc"), "POST", `/api/purchase-orders/${orderId}/invoices`, { requestKey: randomUUID(), invoiceNumber: `INV-B-${run}`, invoiceDate: "2026-12-12", currency: "NGN", amount: "28500.00", lines: [{ orderLineId: lineId, quantity: 3, unitPrice: "9500.00" }] });
  check("Rejected invoices no longer count against the order", invoiceB.status === 201 && invoiceB.data.invoice.status === "AWAITING_REVIEW", JSON.stringify(invoiceB.data).slice(0, 300));
  const B = invoiceB.data.invoice.id;
  const cooWork = await call(u("coo"), "GET", "/api/my-work");
  const toVerify = cooWork.data.items.find((item) => item.title === `Verify invoice ${invoiceB.data.invoice.invoiceNumber}`);
  check("The invoice waits in the verifier's My work and opens its order", toVerify && toVerify.recordId === orderId, JSON.stringify(toVerify));
  const verify = await call(u("coo"), "PATCH", `/api/purchase-orders/${orderId}/invoices/${B}`, { action: "verify", note: "Matches GRN" });
  check("Approver verifies and hands over to Finance", verify.status === 200 && verify.data.status === "VERIFIED" && /^PAY-/.test(verify.data.paymentReference), JSON.stringify(verify.data));
  const again = await call(u("coo"), "PATCH", `/api/purchase-orders/${orderId}/invoices/${B}`, { action: "verify" });
  check("An invoice is verified only once", again.status === 409, again.status);

  const finance = await call(u("cfo"), "GET", "/api/workflows?module=FINANCE");
  const payment = (finance.data.workflows ?? []).find((w) => w.reference === verify.data.paymentReference);
  check("Finance sees the payment request", Boolean(payment) && payment.status === "SUBMITTED" && Number(payment.amount) === 28500, JSON.stringify(payment));
  check("Payment carries supplier and invoice", payment?.counterparty?.startsWith("Dangote") && payment?.details?.invoiceReference === `INV-B-${run}`, JSON.stringify(payment?.details));
  const pay = await call(u("cfo"), "PATCH", `/api/workflows/${payment.id}?module=FINANCE`, { status: "APPROVED", decisionNote: "Within budget" });
  check("Finance approves the payment", pay.status === 200, JSON.stringify(pay.data).slice(0, 200));

  const orderDetail = await call(u("proc"), "GET", `/api/purchase-orders/${orderId}`);
  const saved = orderDetail.data.order.invoices.find((i) => i.id === B);
  check("Order shows the payment link and decider", saved.paymentWorkflow?.reference === verify.data.paymentReference && saved.decidedBy?.name === "Goksel Korkut", JSON.stringify(saved).slice(0, 300));

  const reversal = await call(u("coo"), "PATCH", `/api/purchase-orders/${orderId}/receipts/${receiptId}`, { version: 1, reason: "Wrong delivery recorded", reverse: true });
  check("Receipt can still be reversed", reversal.status === 200, JSON.stringify(reversal.data).slice(0, 200));
  const afterReversal = (await call(u("proc"), "GET", `/api/purchase-orders/${orderId}`)).data.order.invoices.find((i) => i.id === B);
  check("A verified invoice keeps its decision after later receipt changes", afterReversal.status === "VERIFIED", afterReversal.status);

  const audit = orderDetail.data.auditEvents.map((e) => e.action);
  check("Audit trail records rejection and verification", audit.includes("SUPPLIER_INVOICE_REJECT") && audit.includes("SUPPLIER_INVOICE_VERIFY"), audit.join(","));

  summary();
}

main().catch((error) => {
  console.error("Invoice suite could not run:", error.message);
  process.exitCode = 1;
});
