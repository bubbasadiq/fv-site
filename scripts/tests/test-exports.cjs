// Downloads and shared documents: Excel lists, Word records, company-wide
// forms, Office attachments. Needs the dev seed accounts and a running app.
const ExcelJS = require("exceljs");
const JSZip = require("jszip");
const { Document, Packer, Paragraph } = require("docx");
const { signIn, call, check, summary, BASE_URL } = require("./lib-session.cjs");

const PASSWORD = process.env.TEST_PASSWORD || "DevPass-12345";
const u = (handle) => `${handle}@fv.test`;
const tag = Date.now().toString(36).toUpperCase().slice(-5);
const isZip = (data) => data instanceof ArrayBuffer && Buffer.from(data).subarray(0, 2).toString() === "PK";

async function sheet(handle, query) {
  const result = await call(u(handle), "GET", `/api/exports?format=xlsx&${query}`);
  if (result.status !== 200 || !isZip(result.data)) return { status: result.status, error: result.data?.error };
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(result.data));
  const first = workbook.worksheets[0];
  return { status: 200, name: first.name, header: first.getRow(1).values.slice(1), rows: first.rowCount - 1, sheets: workbook.worksheets.map((ws) => ws.name) };
}

async function word(handle, query) {
  const result = await call(u(handle), "GET", `/api/exports?format=docx&${query}`);
  if (result.status !== 200 || !isZip(result.data)) return { status: result.status, error: result.data?.error };
  const zip = await JSZip.loadAsync(Buffer.from(result.data));
  const xml = await zip.file("word/document.xml").async("string");
  return { status: 200, text: xml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ") };
}

function upload(file, name, type) {
  const data = new FormData();
  data.set("file", new Blob([file], { type }), name);
  return data;
}

async function main() {
  const handles = ["hr", "proc", "store", "coo", "finasst"];
  for (const handle of handles) await signIn(u(handle), PASSWORD);

  // Who maintains forms, and who in another department reads them.
  const mes = Object.fromEntries(await Promise.all(handles.map(async (handle) => [handle, (await call(u(handle), "GET", "/api/me")).data])));
  const owner = handles.find((handle) => mes[handle].creatable.find((kind) => kind.page === "Forms")?.allowed);
  check("Someone can publish forms", Boolean(owner), JSON.stringify(handles.map((h) => [h, mes[h].creatable.find((k) => k.page === "Forms")])));
  const ownerDepartments = new Set(mes[owner].departments.map((department) => department.id));
  const other = handles.find((handle) => handle !== owner && mes[handle].departments.length && mes[handle].departments.every((department) => !ownerDepartments.has(department.id)));
  check("A reader in another department exists", Boolean(other), other);

  const form = await call(u(owner), "POST", "/api/registers/docs.forms", {
    departmentId: mes[owner].departments[0].id, title: `Leave application form ${tag}`,
    data: { formCode: `HR-LV-${tag}`, purpose: "Request annual, sick or compassionate leave.", owner: "Human Resources", formVersion: "3" },
  });
  check("Form is published", form.status === 201, JSON.stringify(form.data));
  const formId = form.data.entry.id;

  const docxBytes = await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph("Leave application form")] }] }));
  const attach = await call(u(owner), "POST", `/api/registers/docs.forms/${formId}/attachments`, upload(docxBytes, "Leave form.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"));
  check("Word file can be attached", attach.status === 201, JSON.stringify(attach.data));
  const attachmentId = attach.data.attachment?.id ?? attach.data.id;

  const workbook = new ExcelJS.Workbook(); workbook.addWorksheet("Claim").addRow(["Item", "Amount"]);
  const xlsxAttach = await call(u(owner), "POST", `/api/registers/docs.forms/${formId}/attachments`, upload(Buffer.from(await workbook.xlsx.writeBuffer()), "Expense claim.xlsx", "application/octet-stream"));
  check("Excel file can be attached", xlsxAttach.status === 201, JSON.stringify(xlsxAttach.data));

  const macro = new JSZip();
  macro.file("[Content_Types].xml", "<Types/>"); macro.file("word/document.xml", "<w:document/>"); macro.file("word/vbaProject.bin", "macro");
  const macroUpload = await call(u(owner), "POST", `/api/registers/docs.forms/${formId}/attachments`, upload(await macro.generateAsync({ type: "nodebuffer" }), "Form.docm", "application/vnd.ms-word.document.macroEnabled.12"));
  check("Macro-enabled file is refused", macroUpload.status === 415, macroUpload.status);
  const fake = await call(u(owner), "POST", `/api/registers/docs.forms/${formId}/attachments`, upload(Buffer.from("MZ not a document"), "form.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"));
  check("A file pretending to be Word is refused", fake.status === 415, fake.status);

  const list = await call(u(other), "GET", "/api/registers/docs.forms");
  check("Active form is visible to another department", list.status === 200 && list.data.entries.some((entry) => entry.id === formId), list.status);
  const detail = await call(u(other), "GET", `/api/registers/docs.forms/${formId}`);
  check("Another department can open the form", detail.status === 200 && detail.data.attachments.length === 2, detail.status);
  const download = await call(u(other), "GET", `/api/registers/docs.forms/${formId}/attachments/${attachmentId}`);
  check("Another department can download the form file", download.status === 200 && Buffer.from(download.data).equals(docxBytes), download.status);
  const edit = await call(u(other), "PATCH", `/api/registers/docs.forms/${formId}`, { action: "update", version: form.data.entry.version, title: "Changed", data: form.data.entry.data });
  check("Another department cannot edit the form", edit.status === 403, edit.status);
  const otherAttach = await call(u(other), "POST", `/api/registers/docs.forms/${formId}/attachments`, upload(docxBytes, "x.docx", "application/octet-stream"));
  check("Another department cannot add files to the form", otherAttach.status === 403 || otherAttach.status === 404, otherAttach.status);

  const draftDoc = await call(u(owner), "POST", "/api/registers/docs.register", {
    departmentId: mes[owner].departments[0].id, title: `Disciplinary procedure ${tag}`,
    data: { documentNumber: `HR-PR-${tag}`, category: "PROCEDURE", owner: "HR", confidentiality: "CONFIDENTIAL" },
  });
  check("Confidential document is recorded", draftDoc.status === 201, JSON.stringify(draftDoc.data));
  const hidden = await call(u(other), "GET", `/api/registers/docs.register/${draftDoc.data.entry.id}`);
  check("Confidential document stays within its department", hidden.status === 404, hidden.status);

  const retire = await call(u(owner), "PATCH", `/api/registers/docs.forms/${formId}`, { action: "transition", status: "RETIRED", note: "Replaced by version 4", version: form.data.entry.version });
  check("Form can be retired", retire.status === 200, JSON.stringify(retire.data));
  const gone = await call(u(other), "GET", `/api/registers/docs.forms/${formId}`);
  check("Retired form is no longer shared", gone.status === 404, gone.status);

  // Excel downloads of each list, as people who can see them.
  const reg = await sheet(other, "source=register&key=docs.forms");
  check("Register list downloads as Excel", reg.status === 200 && reg.header.includes("Form code") && reg.header[0] === "Reference", JSON.stringify(reg));
  const wf = await sheet("proc", "source=workflow&module=PROCUREMENT&page=Purchase Requests");
  check("Purchase requests download as Excel", wf.status === 200 && wf.name === "Purchase Requests" && wf.header.includes("Amount"), JSON.stringify(wf));
  const po = await sheet("proc", "source=purchase-orders");
  check("Purchase orders download with a lines sheet", po.status === 200 && po.sheets.includes("Order lines") && po.header.includes("Total"), JSON.stringify(po));
  const projects = await sheet("coo", "source=projects");
  check("Projects download as Excel", projects.status === 200 && projects.header.includes("Planned end"), JSON.stringify(projects));
  const suppliers = await sheet("proc", "source=suppliers");
  check("Suppliers download as Excel", suppliers.status === 200 && suppliers.rows >= 1, JSON.stringify(suppliers));
  const records = await sheet("coo", "source=records");
  check("Operational records download as Excel", records.status === 200, JSON.stringify(records));
  const stock = await sheet("store", "source=stock");
  check("Stock on hand downloads with a column per store", stock.status === 200 && stock.header.includes("On hand") && stock.header.length > 10, JSON.stringify(stock).slice(0, 300));
  const issues = await sheet("store", "source=movements&type=ISSUE");
  check("Stock issues download as Excel", issues.status === 200 && issues.name === "Stock issues", JSON.stringify(issues));
  const requests = await sheet("store", "source=material-requests");
  check("Material requests download with lines", requests.status === 200 && requests.sheets.includes("Request lines"), JSON.stringify(requests));
  const projectList = (await call(u("coo"), "GET", "/api/projects")).data.projects;
  if (projectList.length) {
    const work = await sheet("coo", `source=project-work&projectId=${projectList[0].id}&type=SITE_DIARY`);
    check("Project work items download as Excel", work.status === 200, JSON.stringify(work));
  }

  // Word documents for single records.
  const formDoc = await word(owner, `source=register&key=docs.forms&id=${formId}`);
  check("Register record downloads as Word", formDoc.status === 200 && formDoc.text.includes(`HR-LV-${tag}`) && formDoc.text.includes("History"), JSON.stringify(formDoc).slice(0, 200));
  const wfId = (await call(u("proc"), "GET", "/api/workflows?module=PROCUREMENT")).data.workflows[0]?.id;
  const wfDoc = await word("proc", `source=workflow&module=PROCUREMENT&id=${wfId}`);
  check("Purchase request downloads as Word", wfDoc.status === 200 && wfDoc.text.includes("Raised by"), JSON.stringify(wfDoc).slice(0, 200));
  const order = (await call(u("proc"), "GET", "/api/purchase-orders")).data.orders[0];
  const poDoc = await word("proc", `source=purchase-order&id=${order.id}`);
  check("Purchase order downloads as Word with lines and total", poDoc.status === 200 && poDoc.text.includes("Order lines") && poDoc.text.includes("Total") && poDoc.text.includes(order.reference), JSON.stringify(poDoc).slice(0, 200));
  const mr = (await call(u("store"), "GET", "/api/inventory/requests")).data.requests[0];
  const mrDoc = await word("store", `source=material-request&id=${mr.id}`);
  check("Material request downloads as Word", mrDoc.status === 200 && mrDoc.text.includes(mr.reference), JSON.stringify(mrDoc).slice(0, 200));
  const ownerView = await call(u(owner), "GET", `/api/registers/docs.forms/${formId}`);
  check("Word download is recorded in the history", ownerView.data.auditEvents?.some((event) => event.action === "DOWNLOAD_DOCUMENT"), JSON.stringify(ownerView.data.auditEvents?.map((e) => e.action)));

  // Access rules carry through.
  const hrOrders = await sheet("hr", "source=purchase-orders");
  check("Staff without procurement access cannot download orders", hrOrders.status === 403, JSON.stringify(hrOrders));
  const finStock = await sheet("finasst", "source=stock");
  check("Staff without inventory access cannot download stock", finStock.status === 403, JSON.stringify(finStock));
  const hrPo = await word("hr", `source=purchase-order&id=${order.id}`);
  check("Staff without procurement access cannot download a purchase order", hrPo.status === 403 || hrPo.status === 404, JSON.stringify(hrPo));
  const unknown = await call(u("coo"), "GET", "/api/exports?format=xlsx&source=everything");
  check("Unknown download is refused", unknown.status === 400, unknown.status);
  const badId = await call(u("coo"), "GET", "/api/exports?format=docx&source=purchase-order&id=../../etc");
  check("Malformed record ID is refused", badId.status === 400, badId.status);
  const anon = await fetch(`${BASE_URL}/api/exports?format=xlsx&source=stock`);
  check("Downloads need sign-in", anon.status === 401, anon.status);

  summary();
}

main().catch((error) => { console.error(error); process.exit(1); });
