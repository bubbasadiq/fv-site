// Inventory suite: stores, items, receipts, issues, transfers, material
// requests, stock counts, concurrency and scoping. Needs the dev seed accounts
// and a running app at BASE_URL.
const { signIn, call, check, summary } = require("./lib-session.cjs");

const PASSWORD = process.env.TEST_PASSWORD || "DevPass-12345";
const u = (handle) => `${handle}@fv.test`;
const run = Date.now().toString(36).toUpperCase();

async function onHand(user, itemId, locationId) {
  const data = (await call(user, "GET", "/api/inventory")).data;
  const item = data.items.find((entry) => entry.id === itemId);
  if (!locationId) return item?.onHand ?? 0;
  return item?.stock.find((entry) => entry.locationId === locationId)?.quantity ?? 0;
}

async function main() {
  for (const handle of ["store", "store2", "pm", "site", "coo", "proc"]) await signIn(u(handle), PASSWORD);

  const overview = await call(u("store"), "GET", "/api/inventory");
  check("Storekeeper loads inventory", overview.status === 200 && overview.data.capabilities.canManage, overview.status);
  const logistics = overview.data.departments.find((d) => d.name === "Logistics and Stores");

  const central = await call(u("store"), "POST", "/api/inventory/locations", { departmentId: logistics.id, code: `CTL${run}`, name: "Central yard store", site: "Ikeja" });
  const lekki = await call(u("store"), "POST", "/api/inventory/locations", { departmentId: logistics.id, code: `LKI${run}`, name: "Lekki site store" });
  check("Create stores", central.status === 201 && lekki.status === 201, JSON.stringify(central.data));
  const CTL = central.data.location.id;
  const LKI = lekki.data.location.id;

  const cement = await call(u("store"), "POST", "/api/inventory/items", { departmentId: logistics.id, code: `CEM-${run}`, name: "Portland cement 50kg", category: "CEMENT_AGGREGATES", unit: "Bag", reorderLevel: 100, unitCost: "9500.00", currency: "NGN" });
  const helmet = await call(u("store"), "POST", "/api/inventory/items", { departmentId: logistics.id, code: `HLM-${run}`, name: "Safety helmet", category: "PPE", unit: "piece", reorderLevel: 20 });
  check("Create items", cement.status === 201 && helmet.status === 201 && cement.data.item.unit === "bag", JSON.stringify(cement.data));
  const CEM = cement.data.item.id;
  const HLM = helmet.data.item.id;
  const dup = await call(u("store"), "POST", "/api/inventory/items", { departmentId: logistics.id, code: `cem-${run}`, name: "Dup", category: "OTHER", unit: "bag" });
  check("Item codes are unique per department, case-insensitive", dup.status === 409, dup.status);
  const pmItem = await call(u("pm"), "POST", "/api/inventory/items", { departmentId: logistics.id, code: `X-${run}`, name: "X", category: "OTHER", unit: "bag" });
  check("Non-stores staff cannot create items", pmItem.status === 403, pmItem.status);

  const receipt = await call(u("store"), "POST", "/api/inventory/movements", { kind: "RECEIPT", locationId: CTL, counterparty: "Dangote Cement, PO-0109", lines: [{ itemId: CEM, quantity: 500 }, { itemId: HLM, quantity: 40 }] });
  check("Receive stock", receipt.status === 201 && /^RCV-/.test(receipt.data.reference), JSON.stringify(receipt.data));
  check("Balance reflects receipt", (await onHand(u("store"), CEM, CTL)) === 500);
  const noSupplier = await call(u("store"), "POST", "/api/inventory/movements", { kind: "RECEIPT", locationId: CTL, lines: [{ itemId: CEM, quantity: 1 }] });
  check("Receipts must name the supplier or PO", noSupplier.status === 400, noSupplier.data.error);

  const overIssue = await call(u("store"), "POST", "/api/inventory/movements", { kind: "ISSUE", locationId: CTL, counterparty: "Lekki site", lines: [{ itemId: CEM, quantity: 600 }] });
  check("Cannot issue more than is in stock", overIssue.status === 409 && /only 500/.test(overIssue.data.error), JSON.stringify(overIssue.data));
  const sameStore = await call(u("store"), "POST", "/api/inventory/movements", { kind: "TRANSFER", locationId: CTL, toLocationId: CTL, lines: [{ itemId: CEM, quantity: 1 }] });
  check("Transfer needs two different stores", sameStore.status === 400, sameStore.data.error);
  const transfer = await call(u("store"), "POST", "/api/inventory/movements", { kind: "TRANSFER", locationId: CTL, toLocationId: LKI, lines: [{ itemId: CEM, quantity: 200 }] });
  check("Transfer between stores", transfer.status === 201, JSON.stringify(transfer.data));
  check("Transfer moves stock from source to destination", (await onHand(u("store"), CEM, CTL)) === 300 && (await onHand(u("store"), CEM, LKI)) === 200);

  const racers = await Promise.all(Array.from({ length: 5 }, () =>
    call(u("store"), "POST", "/api/inventory/movements", { kind: "ISSUE", locationId: LKI, counterparty: "Lekki site crew", project: "Lekki Residence", lines: [{ itemId: CEM, quantity: 100 }] })));
  const ok = racers.filter((r) => r.status === 201).length;
  const refused = racers.filter((r) => r.status === 409).length;
  check("Concurrent issues never overdraw stock", ok === 2 && refused === 3, racers.map((r) => r.status).join(","));
  check("Store balance ends at zero, not negative", (await onHand(u("store"), CEM, LKI)) === 0);

  // Material requests
  const mr = await call(u("site"), "POST", "/api/inventory/requests", { departmentId: logistics.id, project: "Lekki Residence block B", requiredBy: "2026-12-20", lines: [{ itemId: CEM, quantity: 50 }], submit: true });
  check("Site staff raise a material request", mr.status === 201 && mr.data.request.status === "SUBMITTED", JSON.stringify(mr.data));
  const MR = mr.data.request.id;
  const siteApprove = await call(u("site"), "PATCH", `/api/inventory/requests/${MR}`, { action: "approve", version: 1 });
  check("Requester cannot approve", siteApprove.status === 403, siteApprove.status);
  const early = await call(u("store"), "POST", "/api/inventory/movements", { kind: "ISSUE", locationId: CTL, counterparty: "Site", materialRequestId: MR, lines: [{ itemId: CEM, quantity: 10 }] });
  check("Cannot issue against an unapproved request", early.status === 409, early.data.error);
  const approve = await call(u("pm"), "PATCH", `/api/inventory/requests/${MR}`, { action: "approve", version: 1 });
  check("Project manager approves", approve.status === 200, JSON.stringify(approve.data));
  const partial = await call(u("store"), "POST", "/api/inventory/movements", { kind: "ISSUE", locationId: CTL, counterparty: "Musa Danladi", materialRequestId: MR, lines: [{ itemId: CEM, quantity: 30 }] });
  check("Partial issue against request", partial.status === 201, JSON.stringify(partial.data));
  let detail = (await call(u("store"), "GET", `/api/inventory/requests/${MR}`)).data.request;
  check("Request shows partially issued", detail.status === "PARTIALLY_ISSUED" && detail.lines[0].issuedQuantity === 30, detail.status);
  const tooMuch = await call(u("store"), "POST", "/api/inventory/movements", { kind: "ISSUE", locationId: CTL, counterparty: "Musa Danladi", materialRequestId: MR, lines: [{ itemId: CEM, quantity: 30 }] });
  check("Cannot issue beyond what was requested", tooMuch.status === 409 && /only 20 remain/.test(tooMuch.data.error), JSON.stringify(tooMuch.data));
  const offList = await call(u("store"), "POST", "/api/inventory/movements", { kind: "ISSUE", locationId: CTL, counterparty: "Musa Danladi", materialRequestId: MR, lines: [{ itemId: HLM, quantity: 1 }] });
  check("Cannot issue items not on the request", offList.status === 409, offList.data.error);
  await call(u("store"), "POST", "/api/inventory/movements", { kind: "ISSUE", locationId: CTL, counterparty: "Musa Danladi", materialRequestId: MR, lines: [{ itemId: CEM, quantity: 20 }] });
  detail = (await call(u("store"), "GET", `/api/inventory/requests/${MR}`)).data.request;
  check("Request closes as issued when complete", detail.status === "ISSUED", detail.status);
  check("Central store balance is 250", (await onHand(u("store"), CEM, CTL)) === 250);

  const own = await call(u("pm"), "POST", "/api/inventory/requests", { departmentId: logistics.id, project: "Own request", lines: [{ itemId: HLM, quantity: 2 }], submit: true });
  const selfApprove = await call(u("pm"), "PATCH", `/api/inventory/requests/${own.data.request.id}`, { action: "approve", version: 1 });
  check("Approvers cannot approve their own request", selfApprove.status === 403 && /own request/.test(selfApprove.data.error), JSON.stringify(selfApprove.data));
  const rejectNoNote = await call(u("coo"), "PATCH", `/api/inventory/requests/${own.data.request.id}`, { action: "reject", version: 1 });
  check("Rejection needs a note", rejectNoNote.status === 400, rejectNoNote.data.error);

  // Stock count
  const count = await call(u("store"), "POST", "/api/inventory/counts", { locationId: CTL, countDate: "2026-12-31" });
  check("Start a stock count", count.status === 201, JSON.stringify(count.data));
  const COUNT = count.data.count.id;
  const second = await call(u("store"), "POST", "/api/inventory/counts", { locationId: CTL, countDate: "2026-12-31" });
  check("Only one open count per store", second.status === 409, second.status);
  let c = (await call(u("store"), "GET", `/api/inventory/counts/${COUNT}`)).data.count;
  const cemLine = c.lines.find((line) => line.itemId === CEM);
  check("Count captures system quantity", cemLine.systemQuantity === 250, cemLine.systemQuantity);
  const notCounted = await call(u("store"), "PATCH", `/api/inventory/counts/${COUNT}`, { action: "submit", version: c.version });
  check("Cannot submit until every line is counted", notCounted.status === 400, notCounted.data.error);
  const lines = c.lines.map((line) => ({ itemId: line.itemId, countedQuantity: line.itemId === CEM ? 245 : line.systemQuantity }));
  await call(u("store"), "PATCH", `/api/inventory/counts/${COUNT}`, { action: "saveCounts", version: c.version, lines });
  c = (await call(u("store"), "GET", `/api/inventory/counts/${COUNT}`)).data.count;
  const submit = await call(u("store"), "PATCH", `/api/inventory/counts/${COUNT}`, { action: "submit", version: c.version });
  check("Submit the count", submit.status === 200, JSON.stringify(submit.data));
  c = (await call(u("store"), "GET", `/api/inventory/counts/${COUNT}`)).data.count;
  const selfPost = await call(u("store"), "PATCH", `/api/inventory/counts/${COUNT}`, { action: "post", version: c.version });
  check("The counter cannot post", selfPost.status === 403, selfPost.status);
  const post = await call(u("coo"), "PATCH", `/api/inventory/counts/${COUNT}`, { action: "post", version: c.version, note: "Five bags damaged by rain" });
  check("A second person posts the adjustment", post.status === 200 && post.data.adjustments === 1, JSON.stringify(post.data));
  check("Adjustment reduces stock by the variance", (await onHand(u("store"), CEM, CTL)) === 245);
  const adjustments = (await call(u("store"), "GET", "/api/inventory/movements?type=ADJUSTMENT")).data.movements;
  check("Adjustment appears in the ledger", adjustments.some((m) => m.stockCount?.reference === c.reference && m.quantity === -5));

  const close = await call(u("store"), "PATCH", `/api/inventory/locations/${CTL}`, { active: false });
  check("Cannot close a store that still holds stock", close.status === 409, close.data.error);

  const outsider = (await call(u("proc"), "GET", "/api/inventory")).data;
  check("Other departments cannot see these items", !outsider.items.some((item) => item.id === CEM), outsider.items.length);

  summary();
}

main().catch((error) => {
  console.error("Inventory suite could not run:", error.message);
  process.exitCode = 1;
});
