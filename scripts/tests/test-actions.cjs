// Action tracker and My Work suite. Needs the dev seed accounts (see docs/TESTING.md)
// and a running app at BASE_URL.
const { signIn, call, check, summary } = require("./lib-session.cjs");

const PASSWORD = process.env.TEST_PASSWORD || "DevPass-12345";
const u = (handle) => `${handle}@fv.test`;
const PATH = "/api/registers/ops.actions";

async function transition(handle, entry, status, note) {
  const result = await call(u(handle), "PATCH", `${PATH}/${entry.id}`, { action: "transition", status, note, version: entry.version });
  return result;
}

async function main() {
  for (const handle of ["coo", "hr", "store", "board"]) await signIn(u(handle), PASSWORD);

  const cooMe = await call(u("coo"), "GET", "/api/me");
  const cooKind = cooMe.data.creatable.find((kind) => kind.page === "Action Tracker");
  check("COO can create actions as a manager", cooKind?.allowed === true, JSON.stringify(cooKind));
  const boardMe = await call(u("board"), "GET", "/api/me");
  const boardKind = boardMe.data.creatable.find((kind) => kind.page === "Action Tracker");
  check("Board member sees why they cannot create actions", boardKind?.allowed === false && Boolean(boardKind.reason), JSON.stringify(boardKind));

  const list = await call(u("coo"), "GET", PATH);
  check("COO list reports create access", list.status === 200 && list.data.canCreate === true, JSON.stringify({ canCreate: list.data.canCreate, reason: list.data.createReason }));
  const operations = list.data.departments.find((department) => department.name === "Operations");
  check("Operations department is available", Boolean(operations));

  const people = await call(u("coo"), "GET", `${PATH}/people`);
  check("People list loads", people.status === 200 && Array.isArray(people.data.people), people.status);
  const hrMe = await call(u("hr"), "GET", "/api/me");
  const storeMe = await call(u("store"), "GET", "/api/me");
  check("HR lead is listed as an Operations member", people.data.people.some((person) => person.id === hrMe.data.user.id));

  const base = { departmentId: operations.id, title: "Renew site insurance cover", data: { assignee: hrMe.data.user.id, dueDate: "2027-01-15", priority: "HIGH", details: "Collect quotes from two brokers and renew before expiry." } };
  const noAssignee = await call(u("coo"), "POST", PATH, { ...base, data: { ...base.data, assignee: undefined } });
  check("Assignee is required", noAssignee.status === 400, noAssignee.data.error);
  const outsider = await call(u("coo"), "POST", PATH, { ...base, data: { ...base.data, assignee: storeMe.data.user.id } });
  check("Assignee must belong to the action's department", outsider.status === 400 || outsider.status === 403, JSON.stringify(outsider.data));
  const boardCreate = await call(u("board"), "POST", PATH, base);
  check("Read-only role cannot create actions", boardCreate.status === 403, boardCreate.status);

  const created = await call(u("coo"), "POST", PATH, base);
  check("COO assigns an action", created.status === 201 && created.data.entry.status === "OPEN", JSON.stringify(created.data));
  check("Action reference uses ACT prefix", /^ACT-/.test(created.data.entry?.reference ?? ""), created.data.entry?.reference);
  let entry = created.data.entry;

  const hrWork = await call(u("hr"), "GET", "/api/my-work");
  check("Action appears in the assignee's My Work", hrWork.status === 200 && hrWork.data.items.some((item) => item.kind === "action" && item.recordId === entry.id), JSON.stringify(hrWork.data.items?.slice(0, 3)));
  const cooWork = await call(u("coo"), "GET", "/api/my-work");
  check("Action does not appear as the creator's own action", !cooWork.data.items.some((item) => item.kind === "action" && item.recordId === entry.id));

  const hrDetail = await call(u("hr"), "GET", `${PATH}/${entry.id}`);
  const offered = hrDetail.data.entry?.transitions ?? [];
  check("Assignee is offered Start and Mark done", ["IN_PROGRESS", "DONE"].every((to) => offered.some((item) => item.to === to && item.allowed)), JSON.stringify(offered));
  const cancelOffer = offered.find((item) => item.to === "CANCELLED");
  check("Cancel is shown to the assignee with a reason when blocked", cancelOffer && (cancelOffer.allowed || Boolean(cancelOffer.reason)), JSON.stringify(cancelOffer));

  const started = await transition("hr", entry, "IN_PROGRESS");
  check("Assignee starts the action", started.status === 200, JSON.stringify(started.data));
  entry = started.data.entry ?? { ...entry, version: entry.version + 1 };

  const noOutcome = await transition("hr", entry, "DONE");
  check("Mark done needs an outcome", noOutcome.status === 400, noOutcome.data.error);
  const done = await transition("hr", entry, "DONE", "Renewed with Leadway, certificate uploaded.");
  check("Assignee marks the action done", done.status === 200, JSON.stringify(done.data));
  const afterDone = await call(u("coo"), "GET", `${PATH}/${entry.id}`);
  entry = afterDone.data.entry;
  check("Outcome is saved on the action", entry.status === "DONE" && entry.data.outcome === "Renewed with Leadway, certificate uploaded.", JSON.stringify(entry.data));

  const hrReopen = await transition("hr", entry, "OPEN", "Not finished");
  check("Assignee who is not the owner cannot reopen", hrReopen.status === 403, hrReopen.status);
  const reopenNoNote = await transition("coo", entry, "OPEN");
  check("Reopen needs a note", reopenNoNote.status === 400, reopenNoNote.data.error);
  const reopened = await transition("coo", entry, "OPEN", "Certificate is for the wrong site.");
  check("Owner reopens the action", reopened.status === 200, JSON.stringify(reopened.data));
  entry = (await call(u("coo"), "GET", `${PATH}/${entry.id}`)).data.entry;

  const cancelled = await transition("coo", entry, "CANCELLED", "Replaced by group insurance policy.");
  check("Owner cancels the action", cancelled.status === 200, JSON.stringify(cancelled.data));
  const hrWorkAfter = await call(u("hr"), "GET", "/api/my-work");
  check("Cancelled action leaves My Work", !hrWorkAfter.data.items.some((item) => item.recordId === entry.id));

  const storeView = await call(u("store"), "GET", `${PATH}/${entry.id}`);
  check("Staff outside Operations cannot open the action", storeView.status === 403 || storeView.status === 404, storeView.status);
  summary();
}

main().catch((error) => { console.error(error); process.exit(1); });
