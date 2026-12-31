// Security (guards, roster, gate log, security incidents) and subcontractors
// (register, claims to Finance, ratings). Needs the dev seed accounts and a
// running app at BASE_URL.
const { signIn, call, check, summary } = require("./lib-session.cjs");

const PASSWORD = process.env.TEST_PASSWORD || "DevPass-12345";
const u = (handle) => `${handle}@fv.test`;
const tag = Date.now().toString(36).toUpperCase().slice(-5);
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const move = async (handle, key, entry, status, note) => {
  const result = await call(u(handle), "PATCH", `/api/registers/${key}/${entry.id}`, { action: "transition", status, note, version: entry.version });
  return result;
};
const fresh = async (handle, key, id) => (await call(u(handle), "GET", `/api/registers/${key}/${id}`)).data.entry;

async function main() {
  for (const handle of ["secsup", "guard", "store", "coo", "hse", "proc", "pm", "finlead", "hr"]) await signIn(u(handle), PASSWORD);
  const deptOf = async (handle, name) => (await call(u(handle), "GET", "/api/me")).data.departments.find((d) => d.name === name);
  const security = await deptOf("secsup", "Security");
  check("Supervisor is in the Security department", Boolean(security));

  // Guard register
  const guardBody = { departmentId: security.id, title: `Sule Ahmed ${tag}`, data: { badgeNumber: `B-${tag}`, employment: "AGENCY", post: "Kuje site, main gate", phone: "+234 803 000 1111", licenceExpiry: day(20) } };
  const noAgency = await call(u("secsup"), "POST", "/api/registers/security.guards", guardBody);
  check("Agency guards need the agency name", noAgency.status === 400 && /agency name/.test(noAgency.data.error), JSON.stringify(noAgency.data));
  const guardByGuard = await call(u("guard"), "POST", "/api/registers/security.guards", { ...guardBody, data: { ...guardBody.data, agency: "Halogen" } });
  check("Guards cannot add guards to the register", guardByGuard.status === 403, guardByGuard.status);
  const guard = await call(u("secsup"), "POST", "/api/registers/security.guards", { ...guardBody, data: { ...guardBody.data, agency: "Halogen Security" } });
  check("Supervisor registers a guard", guard.status === 201, JSON.stringify(guard.data));

  // Shift roster with clock in, clock out and absence
  const shift = await call(u("secsup"), "POST", "/api/registers/security.roster", { departmentId: security.id, title: "Kuje site, main gate", data: { guard: guard.data.entry.id, shiftDate: day(0), shift: "NIGHT" } });
  check("Supervisor schedules a shift", shift.status === 201, JSON.stringify(shift.data));
  const forged = await call(u("secsup"), "POST", "/api/registers/security.roster", { departmentId: security.id, title: "Gate", data: { guard: guard.data.entry.id, shiftDate: day(0), shift: "DAY", clockInAt: "2020-01-01T00:00:00Z" } });
  check("Clock-in time cannot be typed in", forged.status === 400, forged.status);
  const clockIn = await move("guard", "security.roster", shift.data.entry, "ON_DUTY");
  check("Guard clocks in", clockIn.status === 200 && /^\d{4}-\d{2}-\d{2}T/.test(clockIn.data.entry.data.clockInAt ?? ""), JSON.stringify(clockIn.data));
  const clockOut = await move("guard", "security.roster", clockIn.data.entry, "COMPLETED");
  check("Guard clocks out and both times are kept", clockOut.status === 200 && clockOut.data.entry.data.clockInAt && clockOut.data.entry.data.clockOutAt, JSON.stringify(clockOut.data.entry?.data));
  const absentShift = await call(u("secsup"), "POST", "/api/registers/security.roster", { departmentId: security.id, title: "Kuje site, rear gate", data: { guard: guard.data.entry.id, shiftDate: day(1), shift: "DAY" } });
  const noReason = await move("secsup", "security.roster", absentShift.data.entry, "ABSENT");
  check("Absence needs a reason", noReason.status === 400, noReason.status);
  const absent = await move("secsup", "security.roster", absentShift.data.entry, "ABSENT", "Called in sick at 6am");
  check("Absence reason is recorded", absent.status === 200 && absent.data.entry.data.absenceReason === "Called in sick at 6am", JSON.stringify(absent.data.entry?.data));

  // Gate log
  const gateBody = { departmentId: security.id, title: `Tipper truck ${tag}`, data: { gate: "Kuje site, main gate", category: "MATERIALS_OUT", purpose: "Return of unused blocks", vehiclePlate: "ABJ-123-XY", items: "300 blocks" } };
  const noPass = await call(u("guard"), "POST", "/api/registers/security.gate", gateBody);
  check("Materials going out need a gate pass reference", noPass.status === 400 && /gate pass/.test(noPass.data.error), JSON.stringify(noPass.data));
  const gate = await call(u("guard"), "POST", "/api/registers/security.gate", { ...gateBody, data: { ...gateBody.data, authorisation: "ISS-2612-AB12CD34" } });
  check("Guard logs a vehicle at the gate", gate.status === 201 && gate.data.entry.status === "ON_SITE", JSON.stringify(gate.data));
  const signedOut = await move("guard2", "security.gate", gate.data.entry, "LEFT").catch(() => ({ status: 0 }));
  const signOut = signedOut.status === 200 ? signedOut : await move("guard", "security.gate", gate.data.entry, "LEFT");
  check("Gate entry is signed out with the time", signOut.status === 200 && /T/.test(signOut.data.entry?.data.signedOutAt ?? ""), JSON.stringify(signOut.data));

  // Access
  const storeRead = await call(u("store"), "GET", "/api/registers/security.gate");
  check("Other departments cannot see security records", storeRead.status === 403, storeRead.status);
  const cooRead = await call(u("coo"), "GET", "/api/registers/security.gate");
  check("COO can see security records company-wide", cooRead.status === 200 && cooRead.data.entries.some((entry) => entry.id === gate.data.entry.id), cooRead.status);

  // Security incident through HSE
  const incident = await call(u("secsup"), "POST", "/api/workflows?module=HSE", {
    departmentId: security.id, title: `Cable theft at store ${tag}`, description: "Fence cut overnight", counterparty: null, amount: null, currency: null, dueDate: null,
    details: { category: "SECURITY", incidentDate: day(0), severity: "HIGH", location: "Kuje site store", correctiveAction: "Extra patrol, fence repaired", policeReport: "FCT/KJ/1234", itemsAffected: "40m of 16mm cable", estimatedLoss: 380000 },
  });
  check("Supervisor reports a security incident", incident.status === 201, JSON.stringify(incident.data).slice(0, 300));
  const hseList = await call(u("hse"), "GET", "/api/workflows?module=HSE");
  const seen = hseList.data.workflows?.find((item) => item.id === incident.data.workflow?.id);
  check("HSE sees the security incident with its details", seen && seen.details.category === "SECURITY" && seen.details.policeReport === "FCT/KJ/1234" && seen.details.estimatedLoss === 380000, JSON.stringify(seen?.details));
  const badCategory = await call(u("secsup"), "POST", "/api/workflows?module=HSE", { departmentId: security.id, title: "x", description: null, counterparty: null, amount: null, currency: null, dueDate: null, details: { category: "ALIENS", incidentDate: day(0), severity: "LOW", location: "x", correctiveAction: "x" } });
  check("Unknown incident category is refused", badCategory.status === 400, badCategory.status);
  const storeHse = await call(u("store"), "GET", "/api/workflows?module=HSE");
  check("Staff without HSE access cannot see incidents", storeHse.status === 403, storeHse.status);
  // Management reads incidents company-wide but does not change them.
  const cooHse = await call(u("coo"), "GET", "/api/workflows?module=HSE");
  check("COO can read incidents across departments", cooHse.status === 200 && cooHse.data.workflows.some((w) => w.id === incident.data.workflow.id), cooHse.status);
  const cooEdit = await call(u("coo"), "PATCH", `/api/workflows/${incident.data.workflow.id}?module=HSE`, { status: "UNDER_REVIEW" });
  check("but cannot change them", [403, 404].includes(cooEdit.status), cooEdit.status);
  const cooNav = (await call(u("coo"), "GET", "/api/me")).data.navigation;
  check("and has the incidents page in the sidebar", cooNav.some((n) => n.module === "HSE & Incidents" && n.pages.includes("Incidents and Hazards")), JSON.stringify(cooNav.map((n) => n.module)));

  // Subcontractor register
  const procurement = await deptOf("proc", "Procurement");
  const projects = await deptOf("pm", "Projects and Construction");
  const subBody = { departmentId: procurement.id, title: `Okafor Electrical ${tag}`, data: { trade: "ELECTRICAL", contactName: "Emeka Okafor", phone: "+234 803 222 3333", cacNumber: `RC${tag}` } };
  const sub = await call(u("proc"), "POST", "/api/registers/subcontract.register", subBody);
  check("Procurement registers a subcontractor", sub.status === 201 && sub.data.entry.status === "PROSPECTIVE", JSON.stringify(sub.data));
  // Approval happens inside the owning department: the COO is a Procurement member.
  const early = await move("coo", "subcontract.register", sub.data.entry, "APPROVED");
  check("Approval needs current insurance", early.status === 400 && /insurance/.test(early.data.error), JSON.stringify(early.data));
  const edited = await call(u("proc"), "PATCH", `/api/registers/subcontract.register/${sub.data.entry.id}`, { action: "update", version: sub.data.entry.version, title: subBody.title, data: { ...subBody.data, insuranceExpiry: day(12), hseCertExpiry: day(200) } });
  check("Insurance date is added", edited.status === 200, JSON.stringify(edited.data));
  const procApprove = await move("proc", "subcontract.register", edited.data.entry, "APPROVED");
  check("Procurement cannot approve subcontractors", procApprove.status === 403, procApprove.status);
  const pmApprove = await move("pm", "subcontract.register", edited.data.entry, "APPROVED");
  check("Approvers outside the owning department cannot approve", pmApprove.status === 403 || pmApprove.status === 404, pmApprove.status);
  const approved = await move("coo", "subcontract.register", edited.data.entry, "APPROVED");
  check("COO approves the subcontractor", approved.status === 200, JSON.stringify(approved.data));
  const pmSees = await call(u("pm"), "GET", `/api/registers/subcontract.register/${sub.data.entry.id}`);
  check("Once approved, Projects can see the subcontractor", pmSees.status === 200, pmSees.status);

  // Claims across departments, certified to Finance
  const claimBody = { departmentId: projects.id, title: `Electrical first fix, block C ${tag}`, data: { subcontractor: sub.data.entry.id, project: "KUJ-01", claimNumber: 1, periodEnd: day(0), currency: "NGN", amountClaimed: 2500000, retentionPercent: 5, workDone: "Conduits and boxes for 12 units" } };
  const prospective = await call(u("proc"), "POST", "/api/registers/subcontract.register", { ...subBody, title: `Unvetted Ltd ${tag}`, data: { ...subBody.data, cacNumber: `RC9${tag}` } });
  const badRef = await call(u("pm"), "POST", "/api/registers/subcontract.claims", { ...claimBody, data: { ...claimBody.data, subcontractor: prospective.data.entry.id } });
  check("Claims cannot use an unapproved subcontractor from another department", badRef.status === 400, JSON.stringify(badRef.data));
  const claim = await call(u("pm"), "POST", "/api/registers/subcontract.claims", claimBody);
  check("Projects raises a claim against an approved subcontractor from Procurement", claim.status === 201, JSON.stringify(claim.data));
  const submitted = await move("pm", "subcontract.claims", claim.data.entry, "SUBMITTED");
  check("Claim is submitted", submitted.status === 200, JSON.stringify(submitted.data));
  const selfCertify = await move("pm", "subcontract.claims", submitted.data.entry, "CERTIFIED");
  check("The person who raised a claim cannot certify it", selfCertify.status === 403, selfCertify.status);
  const cooWork = await call(u("coo"), "GET", "/api/my-work");
  check("Claim waits in the COO's My Work", cooWork.data.items.some((item) => item.recordId === claim.data.entry.id && item.kind === "approval"), JSON.stringify(cooWork.data.items?.slice(0, 2)));
  const certified = await move("coo", "subcontract.claims", submitted.data.entry, "CERTIFIED");
  const data = certified.data.entry?.data ?? {};
  check("COO certifies and the amount after 5% retention is recorded", certified.status === 200 && data.amountCertified === 2375000 && /^PAY-/.test(data.paymentReference ?? ""), JSON.stringify(certified.data));
  const finance = await call(u("finlead"), "GET", "/api/workflows?module=FINANCE");
  const payment = finance.data.workflows?.find((item) => item.reference === data.paymentReference);
  check("Finance receives a payment request for the certified amount", payment && Number(payment.amount) === 2375000 && payment.status === "SUBMITTED" && payment.counterparty === subBody.title, JSON.stringify(payment));
  const editCertified = await call(u("pm"), "PATCH", `/api/registers/subcontract.claims/${claim.data.entry.id}`, { action: "update", version: certified.data.entry.version, title: "x", data: claimBody.data });
  check("Certified claims cannot be edited", editCertified.status === 403 || editCertified.status === 409, editCertified.status);

  const claim2 = await call(u("pm"), "POST", "/api/registers/subcontract.claims", { ...claimBody, data: { ...claimBody.data, claimNumber: 2 } });
  const sub2 = await move("pm", "subcontract.claims", claim2.data.entry, "SUBMITTED");
  // Checked while the subcontractor is approved: suspended ones are not counted as expiring.
  const dash = await call(u("proc"), "GET", "/api/dashboard");
  const card = dash.data.cards?.find((item) => item.key === "reg:subcontract.register");
  check("Dashboard counts insurance expiring within 30 days", card && card.attention >= 1 && /expiring/.test(card.attentionLabel), JSON.stringify(card));
  const suspended = await move("coo", "subcontract.register", await fresh("coo", "subcontract.register", sub.data.entry.id), "SUSPENDED", "Insurance lapsed");
  check("Subcontractor can be suspended", suspended.status === 200, JSON.stringify(suspended.data));
  const blocked = await move("coo", "subcontract.claims", sub2.data.entry, "CERTIFIED");
  check("Claims for a suspended subcontractor cannot be certified", blocked.status === 409 && /not an approved/.test(blocked.data.error), JSON.stringify(blocked.data));
  const stillSubmitted = await fresh("pm", "subcontract.claims", claim2.data.entry.id);
  check("A refused certification changes nothing", stillSubmitted.status === "SUBMITTED" && !stillSubmitted.data.paymentReference, JSON.stringify(stillSubmitted.data));

  // Ratings
  const rating = await call(u("pm"), "POST", "/api/registers/subcontract.ratings", { departmentId: projects.id, title: "Block C electrical", data: { subcontractor: sub.data.entry.id, project: "KUJ-01", quality: "4", safety: "5", timeliness: "3", useAgain: "YES", comments: "Neat work, two days late." } });
  check("Project manager rates the subcontractor", rating.status === 201, JSON.stringify(rating.data));
  const final = await move("pm", "subcontract.ratings", rating.data.entry, "FINAL");
  check("Rating is finalised", final.status === 200, final.status);
  const badScore = await call(u("pm"), "POST", "/api/registers/subcontract.ratings", { departmentId: projects.id, title: "x", data: { subcontractor: sub.data.entry.id, project: "x", quality: "9", safety: "5", timeliness: "3", useAgain: "YES" } });
  check("Scores must be 1 to 5", badScore.status === 400, badScore.status);
  const hrSub = await call(u("hr"), "GET", "/api/registers/subcontract.register");
  check("Staff without subcontractor access cannot see the register", hrSub.status === 403, hrSub.status);

  // Dashboard and search
  const secDash = await call(u("secsup"), "GET", "/api/dashboard");
  const guardCard = secDash.data.cards?.find((item) => item.key === "reg:security.guards");
  check("Dashboard counts guard licences expiring within 30 days", guardCard && guardCard.attention >= 1, JSON.stringify(guardCard));
  const found = (await call(u("pm"), "GET", `/api/search?q=${encodeURIComponent(`Okafor Electrical ${tag}`)}`)).data.results ?? [];
  check("Search finds the subcontractor", found.some((hit) => hit.id === sub.data.entry.id), JSON.stringify(found));
  const me = (await call(u("guard"), "GET", "/api/me")).data;
  check("A guard's sidebar shows Security and nothing to manage", me.navigation.some((n) => n.module === "Security" && n.pages.includes("Gate Log")) && !me.navigation.some((n) => ["Procurement", "Finance & Approvals", "Inventory & Stores", "Projects & Construction", "HSE & Incidents"].includes(n.module)), JSON.stringify(me.navigation));

  summary();
}

main().catch((error) => { console.error(error); process.exit(1); });
