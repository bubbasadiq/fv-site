// Administration suite: accounts, roles, departments, password resets and
// deactivation. Needs the dev seed accounts and a running app at BASE_URL.
const { signIn, call, check, summary, BASE_URL } = require("./lib-session.cjs");

const PASSWORD = process.env.TEST_PASSWORD || "DevPass-12345";
const ADMIN = process.env.ADMIN_TEST_EMAIL || "bubbasadiq@gmail.com";
const ADMIN_PASSWORD = process.env.ADMIN_TEST_PASSWORD || "AdminPass-12345";
const LOGIN_DELAY = Number(process.env.AUTH_TEST_LOGIN_DELAY_MS || 10500);
const pause = () => new Promise((resolve) => setTimeout(resolve, LOGIN_DELAY));

async function rawSignIn(email, password) {
  await pause();
  const response = await fetch(`${BASE_URL}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: BASE_URL },
    body: JSON.stringify({ email, password }),
  });
  return { status: response.status, cookie: response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ") };
}

async function main() {
  await signIn(ADMIN, ADMIN_PASSWORD);
  await signIn("coo@fv.test", PASSWORD);

  const denied = await call("coo@fv.test", "GET", "/api/admin/users");
  check("Non-admin cannot list users", denied.status === 403, denied.status);
  const list = await call(ADMIN, "GET", "/api/admin/users");
  check("Admin lists users, roles and departments", list.status === 200 && list.data.roles.length === 13 && list.data.departments.length >= 8, list.status);
  const hr = list.data.departments.find((d) => d.code === "HR");
  const admin = list.data.users.find((u) => u.email === ADMIN);

  const email = `new.starter.${Date.now()}@fv.test`;
  const noRole = await call(ADMIN, "POST", "/api/admin/users", { name: "No Role", email, roleCodes: [], departmentIds: [] });
  check("A role is required", noRole.status === 400, noRole.data.error);
  const badRole = await call(ADMIN, "POST", "/api/admin/users", { name: "Bad Role", email, roleCodes: ["WIZARD"], departmentIds: [] });
  check("Unknown roles are rejected", badRole.status === 400, badRole.data.error);
  const created = await call(ADMIN, "POST", "/api/admin/users", { name: "New Starter", email, roleCodes: ["HR_OFFICER"], departmentIds: [hr.id] });
  check("Admin creates an account", created.status === 201 && typeof created.data.temporaryPassword === "string" && created.data.temporaryPassword.length >= 16, JSON.stringify(created.data));
  const duplicate = await call(ADMIN, "POST", "/api/admin/users", { name: "Again", email, roleCodes: ["HR_OFFICER"], departmentIds: [] });
  check("Duplicate email is rejected", duplicate.status === 409, duplicate.status);
  const userId = created.data.user.id;

  const first = await rawSignIn(email, created.data.temporaryPassword);
  check("New user signs in with the temporary password", first.status === 200, first.status);
  const hrList = await fetch(`${BASE_URL}/api/registers/hr.employees`, { headers: { Cookie: first.cookie } });
  check("New user gets their role's access", hrList.status === 200, hrList.status);

  const roles = await call(ADMIN, "PATCH", `/api/admin/users/${userId}`, { action: "setRoles", roleCodes: ["HR_OFFICER", "HSE_OFFICER"] });
  check("Admin changes roles", roles.status === 200, JSON.stringify(roles.data));
  const depts = await call(ADMIN, "PATCH", `/api/admin/users/${userId}`, { action: "setDepartments", departmentIds: list.data.departments.filter((d) => ["HR", "HSE"].includes(d.code)).map((d) => d.id) });
  check("Admin changes departments", depts.status === 200, JSON.stringify(depts.data));
  const after = (await call(ADMIN, "GET", "/api/admin/users")).data.users.find((u) => u.id === userId);
  check("Role and department changes are saved", after.roles.length === 2 && after.departments.length === 2, JSON.stringify(after));

  const reset = await call(ADMIN, "PATCH", `/api/admin/users/${userId}`, { action: "resetPassword" });
  check("Admin resets a password", reset.status === 200 && typeof reset.data.temporaryPassword === "string", JSON.stringify(reset.data));
  const oldSession = await fetch(`${BASE_URL}/api/registers/hr.employees`, { headers: { Cookie: first.cookie } });
  check("Reset signs the user out everywhere", oldSession.status === 401, oldSession.status);
  const oldPassword = await rawSignIn(email, created.data.temporaryPassword);
  check("Old password no longer works", oldPassword.status !== 200, oldPassword.status);
  const second = await rawSignIn(email, reset.data.temporaryPassword);
  check("New password works", second.status === 200, second.status);

  const deactivate = await call(ADMIN, "PATCH", `/api/admin/users/${userId}`, { action: "deactivate" });
  check("Admin deactivates an account", deactivate.status === 200, JSON.stringify(deactivate.data));
  const killed = await fetch(`${BASE_URL}/api/registers/hr.employees`, { headers: { Cookie: second.cookie } });
  check("Deactivation ends open sessions", killed.status === 401, killed.status);
  const blocked = await rawSignIn(email, reset.data.temporaryPassword);
  check("Deactivated account cannot sign in", blocked.status !== 200, blocked.status);
  await call(ADMIN, "PATCH", `/api/admin/users/${userId}`, { action: "reactivate" });
  const back = await rawSignIn(email, reset.data.temporaryPassword);
  check("Reactivated account can sign in", back.status === 200, back.status);

  const selfDeactivate = await call(ADMIN, "PATCH", `/api/admin/users/${admin.id}`, { action: "deactivate" });
  check("Admin cannot deactivate themselves", selfDeactivate.status === 400, selfDeactivate.data.error);
  const selfDemote = await call(ADMIN, "PATCH", `/api/admin/users/${admin.id}`, { action: "setRoles", roleCodes: ["COO"] });
  check("Admin cannot remove their own admin role", selfDemote.status === 400, selfDemote.data.error);
  const cooRoles = await call("coo@fv.test", "PATCH", `/api/admin/users/${userId}`, { action: "setRoles", roleCodes: ["SYSTEM_ADMIN"] });
  check("Non-admin cannot grant roles", cooRoles.status === 403, cooRoles.status);

  const code = `QA_${Date.now().toString(36).toUpperCase()}`;
  const badCode = await call(ADMIN, "POST", "/api/admin/departments", { code: "1bad", name: "Bad" });
  check("Department codes are validated", badCode.status === 400, badCode.data.error);
  const dept = await call(ADMIN, "POST", "/api/admin/departments", { code, name: "Quality Assurance" });
  check("Admin creates a department", dept.status === 201, JSON.stringify(dept.data));
  const dupDept = await call(ADMIN, "POST", "/api/admin/departments", { code, name: "Again" });
  check("Duplicate department code is rejected", dupDept.status === 409, dupDept.status);
  const rename = await call(ADMIN, "PATCH", `/api/admin/departments/${dept.data.department.id}`, { name: "Quality and Compliance" });
  check("Admin renames a department", rename.status === 200, rename.status);
  const cooDept = await call("coo@fv.test", "POST", "/api/admin/departments", { code: `${code}X`, name: "Nope" });
  check("Non-admin cannot create departments", cooDept.status === 403, cooDept.status);

  const rolesView = await call(ADMIN, "GET", "/api/admin/roles");
  const sysAdmin = rolesView.data.roles?.find((role) => role.code === "SYSTEM_ADMIN");
  check("Roles view lists permissions", rolesView.status === 200 && sysAdmin?.permissions.some((p) => p.code === "system.users.manage"), rolesView.status);
  const noFinance = sysAdmin?.permissions.every((p) => !p.code.startsWith("finance."));
  check("System Administrator holds no finance approval", noFinance);

  summary();
}

main().catch((error) => {
  console.error("Admin suite could not run:", error.message);
  process.exitCode = 1;
});
