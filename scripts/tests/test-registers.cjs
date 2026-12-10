// Register engine suite. Needs the dev seed accounts (see docs/TESTING.md)
// and a running app at BASE_URL.
const { signIn, call, check, summary, BASE_URL } = require("./lib-session.cjs");

const PASSWORD = process.env.TEST_PASSWORD || "DevPass-12345";
const u = (handle) => `${handle}@fv.test`;
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c63000100000500010d0a2db40000000049454e44ae426082", "hex");

async function main() {
  const anon = await fetch(`${BASE_URL}/api/registers/logistics.vehicles`);
  check("Unauthenticated list is rejected", anon.status === 401, anon.status);

  for (const handle of ["store", "store2", "site", "hr", "pm", "ops", "finasst", "coo"]) await signIn(u(handle), PASSWORD);

  const missing = await call(u("store"), "GET", "/api/registers/not.a.register");
  check("Unknown register returns 404", missing.status === 404, missing.status);

  const list = await call(u("store"), "GET", "/api/registers/logistics.vehicles");
  check("Storekeeper can list vehicles", list.status === 200, list.status);
  const logistics = list.data.departments.find((d) => d.name === "Logistics and Stores");
  check("Storekeeper sees their department", Boolean(logistics));

  const vehicleBody = {
    departmentId: logistics.id,
    title: "FV-04",
    data: { plateNumber: `LND-${Date.now().toString(36).toUpperCase()}`, vehicleType: "PICKUP", make: "Toyota", model: "Hilux", year: 2021, odometerKm: 68420, insuranceExpiry: "2027-01-31" },
  };
  const vehicle = await call(u("store"), "POST", "/api/registers/logistics.vehicles", vehicleBody);
  check("Create vehicle", vehicle.status === 201, JSON.stringify(vehicle.data));
  check("Reference uses the register prefix", /^VEH-\d{4}-[0-9A-F]{8}$/.test(vehicle.data.entry?.reference ?? ""), vehicle.data.entry?.reference);

  const dupPlate = await call(u("store"), "POST", "/api/registers/logistics.vehicles", { ...vehicleBody, title: "FV-05", data: { ...vehicleBody.data, plateNumber: vehicleBody.data.plateNumber.toLowerCase() } });
  check("Unique fields are enforced across the register", dupPlate.status === 409 && /already used/.test(dupPlate.data.error), JSON.stringify(dupPlate.data));
  const noPlate = await call(u("store"), "POST", "/api/registers/logistics.vehicles", { ...vehicleBody, data: { ...vehicleBody.data, plateNumber: "" } });
  check("Required field is enforced", noPlate.status === 400, noPlate.data.error);
  const extra = await call(u("store"), "POST", "/api/registers/logistics.vehicles", { ...vehicleBody, data: { ...vehicleBody.data, colour: "white" } });
  check("Unknown field is rejected", extra.status === 400, extra.data.error);
  const badYear = await call(u("store"), "POST", "/api/registers/logistics.vehicles", { ...vehicleBody, data: { ...vehicleBody.data, year: 1800 } });
  check("Integer range is enforced", badYear.status === 400, badYear.data.error);
  const badSelect = await call(u("store"), "POST", "/api/registers/logistics.vehicles", { ...vehicleBody, data: { ...vehicleBody.data, vehicleType: "BOAT" } });
  check("Select options are enforced", badSelect.status === 400, badSelect.data.error);

  const hrView = await call(u("hr"), "GET", "/api/registers/logistics.vehicles");
  check("HR without logistics permission cannot read vehicles", hrView.status === 403, hrView.status);
  const opsView = await call(u("ops"), "GET", "/api/registers/logistics.vehicles");
  check("Ops lead in Logistics can read vehicles", opsView.status === 200 && opsView.data.entries.some((e) => e.id === vehicle.data.entry.id));
  const opsCreate = await call(u("ops"), "POST", "/api/registers/logistics.vehicles", vehicleBody);
  check("Read-only role cannot create vehicles", opsCreate.status === 403, opsCreate.status);

  const projects = (await call(u("pm"), "GET", "/api/registers/logistics.trip-requests")).data.departments?.find((d) => d.name === "Projects and Construction");
  const wrongDept = await call(u("store"), "POST", "/api/registers/logistics.vehicles", { ...vehicleBody, departmentId: projects?.id ?? "00000000-0000-4000-8000-000000000000" });
  check("Cannot create in a department you are not in", wrongDept.status === 403, wrongDept.status);

  const driver = await call(u("store"), "POST", "/api/registers/logistics.drivers", {
    departmentId: logistics.id, title: "Emeka Nwosu",
    data: { phone: "+234 803 555 0101", licenceNumber: `LAG-${Date.now().toString(36).toUpperCase()}`, licenceExpiry: "2028-05-01", employmentType: "STAFF", assignedVehicle: vehicle.data.entry.id },
  });
  check("Create driver linked to a vehicle", driver.status === 201, JSON.stringify(driver.data));
  const badRef = await call(u("store"), "POST", "/api/registers/logistics.drivers", {
    departmentId: logistics.id, title: "Ghost Driver",
    data: { phone: "+2348035550102", licenceNumber: "LAG-99999", licenceExpiry: "2028-05-01", employmentType: "STAFF", assignedVehicle: "00000000-0000-4000-8000-000000000000" },
  });
  check("Reference to a missing record is rejected", badRef.status === 400, badRef.data.error);

  const driverList = await call(u("store"), "GET", "/api/registers/logistics.drivers");
  check("Reference labels resolve", driverList.data.refLabels?.[vehicle.data.entry.id]?.startsWith("VEH-"), JSON.stringify(driverList.data.refLabels));

  // Request lifecycle with separation of duties
  const tripBody = { departmentId: logistics.id, title: "Deliver cement to Lekki site", data: { origin: "Ikeja yard", destination: "Lekki Residence", departureDate: "2026-12-20", returnDate: "2026-12-19" } };
  const badDates = await call(u("site"), "POST", "/api/registers/logistics.trip-requests", tripBody);
  check("Cross-field date rule is enforced", badDates.status === 400, badDates.data.error);
  const trip = await call(u("site"), "POST", "/api/registers/logistics.trip-requests", { ...tripBody, data: { ...tripBody.data, returnDate: "2026-12-20" } });
  check("Site staff can raise a trip request", trip.status === 201, JSON.stringify(trip.data));
  const tripId = trip.data.entry.id;

  const edit = await call(u("site"), "PATCH", `/api/registers/logistics.trip-requests/${tripId}`, { action: "update", version: 1, title: "Deliver cement and blocks to Lekki site", data: { ...tripBody.data, returnDate: "2026-12-21" } });
  check("Creator can edit while draft", edit.status === 200 && edit.data.entry.version === 2, JSON.stringify(edit.data));
  const stale = await call(u("site"), "PATCH", `/api/registers/logistics.trip-requests/${tripId}`, { action: "update", version: 1, title: "Stale", data: { ...tripBody.data, returnDate: "2026-12-22" } });
  check("Stale version is rejected", stale.status === 409, stale.status);
  const earlyApprove = await call(u("store"), "PATCH", `/api/registers/logistics.trip-requests/${tripId}`, { action: "transition", version: 2, status: "APPROVED" });
  check("Cannot skip straight to approval", earlyApprove.status === 400, earlyApprove.data.error);
  const submit = await call(u("site"), "PATCH", `/api/registers/logistics.trip-requests/${tripId}`, { action: "transition", version: 2, status: "SUBMITTED" });
  check("Creator submits", submit.status === 200 && submit.data.entry.status === "SUBMITTED", JSON.stringify(submit.data));
  const editAfter = await call(u("site"), "PATCH", `/api/registers/logistics.trip-requests/${tripId}`, { action: "update", version: 3, title: "Changed", data: tripBody.data });
  check("No edits after submission", editAfter.status === 403, editAfter.status);
  const siteApprove = await call(u("site"), "PATCH", `/api/registers/logistics.trip-requests/${tripId}`, { action: "transition", version: 3, status: "APPROVED" });
  check("Requester cannot approve", siteApprove.status === 403, siteApprove.status);
  const rejectNoNote = await call(u("store"), "PATCH", `/api/registers/logistics.trip-requests/${tripId}`, { action: "transition", version: 3, status: "REJECTED" });
  check("Rejection requires a note", rejectNoNote.status === 400, rejectNoNote.data.error);
  const approve = await call(u("store"), "PATCH", `/api/registers/logistics.trip-requests/${tripId}`, { action: "transition", version: 3, status: "APPROVED", note: "Truck available" });
  check("Storekeeper approves", approve.status === 200 && approve.data.entry.status === "APPROVED", JSON.stringify(approve.data));

  const ownTrip = await call(u("store"), "POST", "/api/registers/logistics.trip-requests", { ...tripBody, data: { ...tripBody.data, returnDate: "2026-12-20" } });
  await call(u("store"), "PATCH", `/api/registers/logistics.trip-requests/${ownTrip.data.entry.id}`, { action: "transition", version: 1, status: "SUBMITTED" });
  const selfApprove = await call(u("store"), "PATCH", `/api/registers/logistics.trip-requests/${ownTrip.data.entry.id}`, { action: "transition", version: 2, status: "APPROVED" });
  check("Self-approval is blocked", selfApprove.status === 403 && /created/.test(selfApprove.data.error), JSON.stringify(selfApprove.data));
  const otherApprove = await call(u("store2"), "PATCH", `/api/registers/logistics.trip-requests/${ownTrip.data.entry.id}`, { action: "transition", version: 2, status: "APPROVED" });
  check("A second storekeeper can approve", otherApprove.status === 200, otherApprove.status);

  const detail = await call(u("site"), "GET", `/api/registers/logistics.trip-requests/${tripId}`);
  const actions = detail.data.auditEvents?.map((e) => e.action) ?? [];
  check("Audit history records create, update and status changes", ["CREATE", "UPDATE", "STATUS_CHANGE"].every((a) => actions.includes(a)) && actions.length === 4, actions.join(","));

  // Guards
  const hrDept = (await call(u("hr"), "GET", "/api/registers/hr.employees")).data.departments.find((d) => d.name === "Human Resources");
  const employee = await call(u("hr"), "POST", "/api/registers/hr.employees", { departmentId: hrDept.id, title: "Ada Obi", data: { staffId: `FV-${Date.now().toString(36).toUpperCase()}`, jobTitle: "Site Engineer", employmentType: "PERMANENT", startDate: "2027-01-05", email: "Ada.Obi@frontera.example" } });
  check("Create employee", employee.status === 201 && employee.data.entry.data.email === "ada.obi@frontera.example", JSON.stringify(employee.data));
  const onboarding = await call(u("hr"), "POST", "/api/registers/hr.onboarding", { departmentId: hrDept.id, title: "Ada Obi onboarding", data: { employee: employee.data.entry.id, startDate: "2027-01-05", offerSigned: "YES", documentsCollected: "NO", systemAccess: "NO", ppeIssued: "NO", inductionDone: "NO" } });
  await call(u("hr"), "PATCH", `/api/registers/hr.onboarding/${onboarding.data.entry.id}`, { action: "transition", version: 1, status: "IN_PROGRESS" });
  const tooEarly = await call(u("hr"), "PATCH", `/api/registers/hr.onboarding/${onboarding.data.entry.id}`, { action: "transition", version: 2, status: "COMPLETED" });
  check("Checklist guard blocks completion", tooEarly.status === 400 && /checklist/.test(tooEarly.data.error), JSON.stringify(tooEarly.data));

  // Attachments
  const files = await call(u("hr"), "POST", "/api/registers/docs.files", { departmentId: hrDept.id, title: "Staff handbook scan", data: { folder: "Policies", sharing: "DEPARTMENT" } });
  check("Create file record", files.status === 201, JSON.stringify(files.data));
  const fileId = files.data.entry.id;
  const form = new FormData();
  form.append("file", new Blob([PNG], { type: "image/png" }), "handbook.png");
  const upload = await call(u("hr"), "POST", `/api/registers/docs.files/${fileId}/attachments`, form);
  check("Upload a PNG attachment", upload.status === 201, JSON.stringify(upload.data));
  const fake = new FormData();
  fake.append("file", new Blob([Buffer.from("not really a pdf")], { type: "application/pdf" }), "fake.pdf");
  const spoof = await call(u("hr"), "POST", `/api/registers/docs.files/${fileId}/attachments`, fake);
  check("File content is verified, not the extension", spoof.status === 415, spoof.status);
  const foreign = new FormData();
  foreign.append("file", new Blob([PNG], { type: "image/png" }), "x.png");
  const crossOrigin = await call(u("hr"), "POST", `/api/registers/docs.files/${fileId}/attachments`, foreign, { Origin: "https://evil.example" });
  check("Cross-origin upload is refused", crossOrigin.status === 403, crossOrigin.status);
  const download = await call(u("hr"), "GET", `/api/registers/docs.files/${fileId}/attachments/${upload.data.attachment.id}`);
  check("Download returns the same bytes", download.status === 200 && Buffer.from(download.data).equals(PNG), download.status);
  const outsider = await call(u("finasst"), "GET", `/api/registers/docs.files/${fileId}/attachments/${upload.data.attachment.id}`);
  check("User outside the department cannot download", outsider.status === 404, outsider.status);
  const shared = await call(u("hr"), "POST", "/api/registers/docs.files", { departmentId: hrDept.id, title: "Company holiday calendar", data: { folder: "General", sharing: "COMPANY" } });
  const sharedForm = new FormData();
  sharedForm.set("file", new Blob([PNG], { type: "image/png" }), "calendar.png");
  const sharedUpload = await call(u("hr"), "POST", `/api/registers/docs.files/${shared.data.entry.id}/attachments`, sharedForm);
  const sharedDownload = await call(u("finasst"), "GET", `/api/registers/docs.files/${shared.data.entry.id}/attachments/${sharedUpload.data.attachment.id}`);
  check("A company-wide file can be downloaded by any department", sharedDownload.status === 200, sharedDownload.status);
  const noAttach = await call(u("store"), "POST", `/api/registers/logistics.vehicles/${vehicle.data.entry.id}/attachments`, form);
  check("Attachments only where the register allows them", noAttach.status === 404, noAttach.status);

  summary();
}

main().catch((error) => {
  console.error("Register suite could not run:", error.message);
  process.exitCode = 1;
});
