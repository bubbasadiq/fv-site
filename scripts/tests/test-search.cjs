// Company-wide search: finds records across areas and never shows a person
// anything their role or department does not allow.
const { signIn, call, check, summary, BASE_URL } = require("./lib-session.cjs");

const PASSWORD = process.env.TEST_PASSWORD || "DevPass-12345";
const u = (handle) => `${handle}@fv.test`;
const find = async (handle, q) => (await call(u(handle), "GET", `/api/search?q=${encodeURIComponent(q)}`)).data.results ?? [];

async function main() {
  for (const handle of ["proc", "hr", "store", "finasst"]) await signIn(u(handle), PASSWORD);

  const anon = await fetch(`${BASE_URL}/api/search?q=cement`);
  check("Search needs sign-in", anon.status === 401, anon.status);
  const short = await call(u("proc"), "GET", "/api/search?q=a");
  check("One-letter searches return nothing", short.status === 200 && short.data.results.length === 0, JSON.stringify(short.data));

  const order = (await call(u("proc"), "GET", "/api/purchase-orders")).data.orders[0];
  const byRef = await find("proc", order.reference);
  check("Exact reference comes first", byRef[0]?.id === order.id && byRef[0]?.page === "Purchase Orders", JSON.stringify(byRef[0]));
  const lower = await find("proc", order.reference.toLowerCase());
  check("Search ignores letter case", lower.some((hit) => hit.id === order.id));

  const cement = await find("proc", "cement");
  const pages = new Set(cement.map((hit) => hit.page));
  check("One search covers several areas", pages.size >= 2, [...pages].join(", "));
  check("Every result says where it lives", cement.every((hit) => hit.module && hit.page && hit.id && hit.title));

  const hrOrders = await find("hr", order.reference);
  check("Staff without procurement access do not see orders", !hrOrders.some((hit) => hit.page === "Purchase Orders"), JSON.stringify(hrOrders));
  const finStock = await find("finasst", "cement");
  check("Finance staff do not see stores or procurement records", !finStock.some((hit) => ["Material Requests", "Purchase Orders", "Purchase Requests", "Vendor Register"].includes(hit.page)), JSON.stringify(finStock.map((hit) => hit.page)));

  const employee = (await call(u("hr"), "GET", "/api/registers/hr.employees")).data.entries?.[0];
  if (employee) {
    const hrSees = await find("hr", employee.title);
    check("HR finds an employee by name", hrSees.some((hit) => hit.id === employee.id && hit.page === "Employee Directory"));
    const storeSees = await find("store", employee.title);
    check("Other departments do not find HR's employee records", !storeSees.some((hit) => hit.id === employee.id), JSON.stringify(storeSees));
  }

  summary();
}

main().catch((error) => { console.error(error); process.exit(1); });
