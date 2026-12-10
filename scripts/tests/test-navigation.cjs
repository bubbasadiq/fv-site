// Sidebar access: each person sees only modules their roles and departments
// allow, and changes made by an administrator apply on the next load.
const { signIn, call, check, summary } = require("./lib-session.cjs");

const PASSWORD = process.env.TEST_PASSWORD || "DevPass-12345";
const ADMIN = process.env.TEST_ADMIN_EMAIL || "bubbasadiq@gmail.com";
const ADMIN_PASSWORD = process.env.TEST_ADMIN_PASSWORD || "AdminPass-12345";
const u = (handle) => `${handle}@fv.test`;
const modulesOf = (me) => new Map((me.data.navigation ?? []).map((entry) => [entry.module, entry.pages]));

async function main() {
  for (const handle of ["store", "hr", "finasst"]) await signIn(u(handle), PASSWORD);
  await signIn(ADMIN, ADMIN_PASSWORD);

  const store = modulesOf(await call(u("store"), "GET", "/api/me"));
  check("Storekeeper sees Inventory and Stores", store.get("Inventory & Stores")?.includes("Stock Overview"));
  check("Storekeeper does not see Procurement, Finance or HSE", !store.has("Procurement") && !store.has("Finance & Approvals") && !store.has("HSE & Incidents"), [...store.keys()].join(", "));
  check("Storekeeper does not see the employee directory", !(store.get("HR") ?? []).includes("Employee Directory"));
  check("Every visible module starts with its dashboard", [...store.values()].every((pages) => pages[0] === "Dashboard" && pages.length > 1));

  const hr = modulesOf(await call(u("hr"), "GET", "/api/me"));
  check("HR lead sees the employee directory", hr.get("HR")?.includes("Employee Directory"));
  check("HR lead does not see Inventory or Procurement", !hr.has("Inventory & Stores") && !hr.has("Procurement"), [...hr.keys()].join(", "));

  const fin = modulesOf(await call(u("finasst"), "GET", "/api/me"));
  check("Finance assistant sees Finance and Approvals", fin.get("Finance & Approvals")?.includes("Payment Requests"));
  check("Finance assistant does not see Projects or Inventory", !fin.has("Projects & Construction") && !fin.has("Inventory & Stores"), [...fin.keys()].join(", "));

  const anon = await fetch(`${require("./lib-session.cjs").BASE_URL}/api/me`);
  check("Navigation needs sign-in", anon.status === 401, anon.status);

  // An administrator removes the storekeeper from every department.
  const users = await call(ADMIN, "GET", "/api/admin/users");
  const storeUser = users.data.users.find((user) => user.email === u("store"));
  const original = storeUser.departments.map((department) => department.id ?? department.departmentId ?? department);
  check("Storekeeper starts in a department", original.length > 0, JSON.stringify(storeUser.departments));
  const removed = await call(ADMIN, "PATCH", `/api/admin/users/${storeUser.id}`, { action: "setDepartments", departmentIds: [] });
  check("Administrator removes the storekeeper's departments", removed.status === 200, JSON.stringify(removed.data));
  try {
    const without = await call(u("store"), "GET", "/api/me");
    const withoutModules = modulesOf(without);
    check("Without a department the modules disappear", withoutModules.size === 0, [...withoutModules.keys()].join(", "));
    check("Without a department nothing can be created", without.data.creatable.every((kind) => !kind.allowed));
  } finally {
    const restored = await call(ADMIN, "PATCH", `/api/admin/users/${storeUser.id}`, { action: "setDepartments", departmentIds: original });
    check("Administrator restores the departments", restored.status === 200, JSON.stringify(restored.data));
  }
  const back = modulesOf(await call(u("store"), "GET", "/api/me"));
  check("Modules return once the department is restored", back.get("Inventory & Stores")?.includes("Stock Overview"));

  summary();
}

main().catch((error) => { console.error(error); process.exit(1); });
