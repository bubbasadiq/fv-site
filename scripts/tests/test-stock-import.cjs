// Stock import suite: messy sheets, cleaning, preview, apply, idempotency and
// access. Needs the dev seed accounts and a running app at BASE_URL.
const ExcelJS = require("exceljs");
const { signIn, call, check, summary } = require("./lib-session.cjs");

const PASSWORD = process.env.TEST_PASSWORD || "DevPass-12345";
const u = (handle) => `${handle}@fv.test`;
const tag = Date.now().toString(36).toUpperCase().slice(-5);

async function xlsx(build) {
  const workbook = new ExcelJS.Workbook();
  build(workbook);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function form(locationId, buffer, name = "store-count.xlsx", type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") {
  const data = new FormData();
  data.set("locationId", locationId);
  data.set("file", new Blob([buffer], { type }), name);
  return data;
}

const toRows = (rows) => rows.map((row) => ({ row: row.row, ...row.input }));

async function main() {
  for (const handle of ["store", "hr", "board", "pm"]) await signIn(u(handle), PASSWORD);

  const overview = await call(u("store"), "GET", "/api/inventory");
  const logistics = overview.data.departments.find((department) => department.name === "Logistics and Stores");
  check("Storekeeper is in Logistics and Stores", Boolean(logistics));
  const location = await call(u("store"), "POST", "/api/inventory/locations", { departmentId: logistics.id, code: `IMP${tag}`, name: `Import Yard ${tag}`, site: "Kuje" });
  check("Create a fresh store for the test", location.status === 201, JSON.stringify(location.data));
  const storeId = location.data.location?.id ?? location.data.id;

  // A sheet as people keep it: a title, odd headings, thousands separators,
  // units in the quantity cell, a duplicate, a blank row and a total line.
  const messy = await xlsx((workbook) => {
    const sheet = workbook.addWorksheet("Store");
    sheet.addRow([`KUJE SITE STORE, STOCK AS AT 10 DEC`]);
    sheet.addRow([]);
    sheet.addRow(["S/N", "Description", "UOM", "Qty", "Remarks"]);
    sheet.addRow([1, `  Dangote Cement 50kg ${tag} `, "Bags", "1,200", ""]);
    sheet.addRow([2, `Y16 Iron Rod ${tag}`, "lengths", "340 lengths", ""]);
    sheet.addRow([3, `Safety Helmet ${tag}`, "nos", 45, "yellow"]);
    sheet.addRow([4, `Diesel AGO ${tag}`, "ltrs", 12.5, ""]);
    sheet.addRow([5, `dangote cement 50KG ${tag}`, "bag", 30, "second bay"]);
    sheet.addRow([6, `Binding Wire ${tag}`, "", "", "not counted"]);
    sheet.addRow([]);
    sheet.addRow([7, "", "pcs", 9, ""]);
    sheet.addRow(["", "TOTAL", "", 1624, ""]);
  });

  const preview = await call(u("store"), "POST", "/api/inventory/import/preview", form(storeId, messy));
  check("Messy sheet is read", preview.status === 200, JSON.stringify(preview.data).slice(0, 300));
  const rows = preview.data.rows ?? [];
  const byRow = new Map(rows.map((row) => [row.row, row]));
  check("Heading row found below the title", preview.data.columns?.some((column) => column.heading === "Description" && column.field === "name") && preview.data.columns?.some((column) => column.heading === "Qty" && column.field === "quantity"), JSON.stringify(preview.data.columns));
  check("Total line is ignored", !rows.some((row) => /total/i.test(row.name)));
  check("Thousands separator cleaned: 1,200 becomes 1200", byRow.get(4)?.quantity === 1200 && byRow.get(4)?.unit === "bag" && byRow.get(4)?.name === `Dangote Cement 50kg ${tag}`, JSON.stringify(byRow.get(4)));
  check("Unit inside quantity is read with a warning", byRow.get(5)?.quantity === 340 && byRow.get(5)?.status === "warning" && byRow.get(5)?.unit === "length", JSON.stringify(byRow.get(5)));
  check("Unit synonyms normalised (nos to pcs) and category inferred", byRow.get(6)?.unit === "pcs" && byRow.get(6)?.category === "PPE", JSON.stringify(byRow.get(6)));
  check("Decimal quantity must be fixed", byRow.get(7)?.status === "error" && /whole number/.test(byRow.get(7)?.issues[0]), JSON.stringify(byRow.get(7)));
  check("Duplicate item is caught", byRow.get(8)?.status === "error" && /Same item as row 4/.test(byRow.get(8)?.issues.join(" ")), JSON.stringify(byRow.get(8)));
  check("Row with no quantity is skipped", byRow.get(9)?.status === "skip", JSON.stringify(byRow.get(9)));
  check("Row with no name must be fixed", byRow.get(11)?.status === "error" && /name is missing/.test(byRow.get(11)?.issues.join(" ")), JSON.stringify(byRow.get(11)));
  check("New items get generated codes", /^ITM-\d{4}$/.test(byRow.get(4)?.code ?? ""), byRow.get(4)?.code);
  check("Summary counts problems", preview.data.summary?.errors === 3 && preview.data.summary?.newItems === 3, JSON.stringify(preview.data.summary));

  const blocked = await call(u("store"), "POST", "/api/inventory/import/apply", { locationId: storeId, fileName: "store-count.xlsx", rows: toRows(rows) });
  check("Apply refuses while rows need fixing", blocked.status === 409 && /Row 7/.test(blocked.data.error), JSON.stringify(blocked.data));

  // Fix the decimal by recording litres as 13, drop the duplicate and the nameless row.
  const fixed = toRows(rows).filter((row) => row.row !== 8 && row.row !== 11).map((row) => row.row === 7 ? { ...row, quantity: "13" } : row);
  const recheck = await call(u("store"), "POST", "/api/inventory/import/preview", { locationId: storeId, rows: fixed });
  check("Edited rows check clean", recheck.status === 200 && recheck.data.summary.errors === 0 && recheck.data.summary.newItems === 4, JSON.stringify(recheck.data.summary));

  const applied = await call(u("store"), "POST", "/api/inventory/import/apply", { locationId: storeId, fileName: "store-count.xlsx", rows: fixed });
  check("Import applies", applied.status === 200 && applied.data.created === 4 && applied.data.adjusted === 4, JSON.stringify(applied.data));
  check("Import has an IMP reference", /^IMP-/.test(applied.data.reference ?? ""), applied.data.reference);

  const after = await call(u("store"), "GET", "/api/inventory");
  const cement = after.data.items.find((item) => item.name === `Dangote Cement 50kg ${tag}`);
  const cementHere = cement?.stock.find((entry) => entry.locationId === storeId)?.quantity;
  check("Stock overview shows the imported balance", cementHere === 1200, JSON.stringify(cement?.stock));

  const again = await call(u("store"), "POST", "/api/inventory/import/apply", { locationId: storeId, fileName: "store-count.xlsx", rows: fixed });
  check("Importing the same sheet again changes nothing", again.status === 200 && again.data.adjusted === 0 && again.data.created === 0, JSON.stringify(again.data));

  // Round trip: download the store's sheet, change counts, upload it back.
  const template = await call(u("store"), "GET", `/api/inventory/import/template?locationId=${storeId}`);
  check("Store sheet downloads as a workbook", template.status === 200 && template.data.byteLength > 1000, template.status);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(template.data));
  const sheet = workbook.getWorksheet("Stock");
  check("Store sheet lists the imported items with balances", sheet && sheet.getRow(1).getCell(5).value === "Quantity in store" && sheet.rowCount >= 5);
  let edited = 0;
  sheet.eachRow((row, number) => {
    if (number === 1) return;
    if (row.getCell(2).value === `Dangote Cement 50kg ${tag}`) { row.getCell(5).value = 1150; row.getCell(6).value = 200; edited += 1; }
  });
  sheet.addRow(["", `Wheelbarrow ${tag}`, "pcs", "", 6, 2, "45,000"]);
  const roundTrip = await call(u("store"), "POST", "/api/inventory/import/preview", form(storeId, Buffer.from(await workbook.xlsx.writeBuffer()), "Stock.xlsx"));
  const cementRow = roundTrip.data.rows?.find((row) => row.name === `Dangote Cement 50kg ${tag}`);
  const barrow = roundTrip.data.rows?.find((row) => row.name === `Wheelbarrow ${tag}`);
  check("Round trip matches existing items by code", edited === 1 && cementRow?.itemId === cement.id && cementRow?.change === -50, JSON.stringify(cementRow));
  check("Round trip shows the reorder change", cementRow?.updates.some((update) => /Reorder level 0 to 200/.test(update)), JSON.stringify(cementRow?.updates));
  check("Round trip adds a new item with cost and inferred category", barrow && !barrow.itemId && barrow.category === "TOOLS" && barrow.unitCost === "45000", JSON.stringify(barrow));
  const unchanged = roundTrip.data.rows?.filter((row) => row.itemId && row.change === 0).length;
  check("Untouched rows show no change", unchanged >= 3 && roundTrip.data.summary.changes === 2, `${unchanged} unchanged, ${roundTrip.data.summary.changes} changes`);
  const roundApply = await call(u("store"), "POST", "/api/inventory/import/apply", { locationId: storeId, fileName: "Stock.xlsx", rows: toRows(roundTrip.data.rows) });
  check("Round trip applies only the differences", roundApply.status === 200 && roundApply.data.adjusted === 2 && roundApply.data.created === 1 && roundApply.data.updated === 1, JSON.stringify(roundApply.data));

  const final = await call(u("store"), "GET", "/api/inventory");
  const cementFinal = final.data.items.find((item) => item.id === cement.id);
  check("Balance and reorder level updated", cementFinal.stock.find((entry) => entry.locationId === storeId)?.quantity === 1150 && cementFinal.reorderLevel === 200, JSON.stringify(cementFinal));

  // Day-to-day work after the import uses the normal stock screens.
  const issue = await call(u("store"), "POST", "/api/inventory/movements", { kind: "ISSUE", locationId: storeId, project: "Kuje Block C", counterparty: "Site foreman", lines: [{ itemId: cement.id, quantity: 100 }] });
  check("Imported stock can be issued normally", issue.status === 201, JSON.stringify(issue.data));
  const csv = `Item name,Quantity\nDangote Cement 50kg ${tag},1050\n`;
  const csvPreview = await call(u("store"), "POST", "/api/inventory/import/preview", form(storeId, Buffer.from(csv), "count.csv", "text/csv"));
  const csvRow = csvPreview.data.rows?.[0];
  check("CSV upload works and sees the issue", csvPreview.status === 200 && csvRow?.onHand === 1050 && csvRow?.change === 0, JSON.stringify(csvRow));

  const xls = await call(u("store"), "POST", "/api/inventory/import/preview", form(storeId, Buffer.from("not excel"), "old.xls", "application/vnd.ms-excel"));
  check("Old .xls is refused with advice", xls.status === 400 && /\.xlsx/.test(xls.data.error), JSON.stringify(xls.data));
  const noHeadings = await xlsx((workbook) => { const s = workbook.addWorksheet("x"); s.addRow(["a", "b"]); s.addRow([1, 2]); });
  const bad = await call(u("store"), "POST", "/api/inventory/import/preview", form(storeId, noHeadings));
  check("Sheet without item and quantity columns is explained", bad.status === 400 && /heading row/.test(bad.data.error), JSON.stringify(bad.data));

  const hr = await call(u("hr"), "POST", "/api/inventory/import/preview", form(storeId, messy));
  check("Staff without inventory access cannot import", hr.status === 403, hr.status);
  const pmApply = await call(u("pm"), "POST", "/api/inventory/import/apply", { locationId: storeId, rows: fixed });
  check("Requesters cannot apply an import", pmApply.status === 403, pmApply.status);
  const board = await call(u("board"), "POST", "/api/inventory/import/apply", { locationId: storeId, rows: fixed });
  check("Read-only board cannot apply an import", board.status === 403, board.status);
  const anon = await fetch(`${require("./lib-session.cjs").BASE_URL}/api/inventory/import/template?locationId=${storeId}`);
  check("Sheet download needs sign-in", anon.status === 401, anon.status);

  summary();
}

main().catch((error) => { console.error(error); process.exit(1); });
