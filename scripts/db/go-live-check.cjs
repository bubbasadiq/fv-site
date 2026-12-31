// Read-only check of the live database before staff start using it.
// Changes nothing. Run on the server:
//   sudo -u fvsite -H bash -c 'cd /opt/fv-site/app; set -a; . /etc/fv-site/env; set +a; node scripts/db/go-live-check.cjs'
require("dotenv/config");
const { Client } = require("pg");

const TEST_EMAIL = /(@fv\.test$|@example\.|^test[.@_-]|\+test@|qa[.-].*@|new\.starter\.)/i;
const TEST_NAME = /(^qa[ _-]|audit \d|\btest\b|dummy| (?=[a-z0-9]{5,8}$)[a-z]*\d)/i;

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set. Load /etc/fv-site/env first.");
  const db = new Client({ connectionString: url });
  await db.connect();
  const rows = async (sql, params = []) => (await db.query(sql, params)).rows;
  let attention = 0;
  const flag = (line) => { attention += 1; console.log(`  NEEDS ATTENTION  ${line}`); };
  const fine = (line) => console.log(`  ok               ${line}`);

  console.log("\nAddress");
  const authUrl = process.env.BETTER_AUTH_URL || "";
  if (authUrl.startsWith("https://")) fine(`App address is ${authUrl}`);
  else flag(`App address is ${authUrl || "not set"}. Staff need an https address; run scripts/server/go-live.sh.`);

  console.log("\nAccounts");
  const users = await rows(`
    SELECT u.id, u.name, u.email, u.active,
      COALESCE(array_agg(DISTINCT r.code) FILTER (WHERE r.code IS NOT NULL), '{}') AS roles,
      COUNT(DISTINCT ud."departmentId") AS departments
    FROM "user" u
    LEFT JOIN "UserRole" ur ON ur."userId" = u.id LEFT JOIN "Role" r ON r.id = ur."roleId"
    LEFT JOIN "UserDepartment" ud ON ud."userId" = u.id
    GROUP BY u.id ORDER BY u.name`);
  const active = users.filter((u) => u.active);
  fine(`${active.length} active accounts, ${users.length - active.length} deactivated`);
  const admins = active.filter((u) => u.roles.includes("SYSTEM_ADMIN"));
  if (admins.length === 0) flag("No active administrator.");
  else fine(`Administrators: ${admins.map((u) => u.email).join(", ")}`);
  const testUsers = active.filter((u) => TEST_EMAIL.test(u.email) || TEST_NAME.test(u.name));
  if (testUsers.length) {
    flag(`${testUsers.length} active test accounts. Deactivate them in Administration, Users:`);
    for (const u of testUsers) console.log(`                     ${u.email}  (${u.name})`);
  } else fine("No test accounts are active");
  const noRole = active.filter((u) => u.roles.length === 0);
  if (noRole.length) flag(`Accounts with no role, so they see nothing: ${noRole.map((u) => u.email).join(", ")}`);
  else fine("Every active account has a role");
  const noDept = active.filter((u) => Number(u.departments) === 0 && !u.roles.every((r) => ["SYSTEM_ADMIN", "BOARD_EXECUTIVE"].includes(r)));
  if (noDept.length) flag(`Accounts with no department, so their lists are empty: ${noDept.map((u) => u.email).join(", ")}`);
  else fine("Every active account that needs a department has one");

  console.log("\nDepartments");
  const departments = await rows(`SELECT d.id, d.code, d.name, COUNT(ud.id) AS members FROM "Department" d LEFT JOIN "UserDepartment" ud ON ud."departmentId" = d.id GROUP BY d.id ORDER BY d.name`);
  fine(`${departments.length} departments: ${departments.map((d) => `${d.name} (${d.members})`).join(", ")}`);
  const testDepts = departments.filter((d) => /^QA_|_(?=[A-Z0-9]*\d)[A-Z0-9]{6,}$/.test(d.code) || TEST_NAME.test(d.name));
  if (testDepts.length) flag(`Test departments: ${testDepts.map((d) => `${d.name} [${d.code}]`).join(", ")}. Remove their members in Administration.`);
  const names = new Map();
  for (const d of departments) names.set(d.name.toLowerCase(), (names.get(d.name.toLowerCase()) || 0) + 1);
  const dupes = [...names].filter(([, count]) => count > 1).map(([name]) => name);
  if (dupes.length) flag(`Departments with the same name, which confuses staff: ${dupes.join(", ")}`);
  const stores = await rows(`SELECT d.name FROM "Department" d WHERE EXISTS (SELECT 1 FROM "InventoryItem" i WHERE i."departmentId" = d.id AND i.active)`);
  if (stores.length) fine(`Departments that hold stock: ${stores.map((d) => d.name).join(", ")}. Staff who request materials must be members of one.`);

  console.log("\nRecords left from testing");
  const tests = [
    ["Purchase requests and other workflows", `SELECT COUNT(*) AS n FROM "DepartmentWorkflow" WHERE title ~* $1`],
    ["Register records", `SELECT COUNT(*) AS n FROM "RegisterEntry" WHERE title ~* $1`],
    ["Suppliers", `SELECT COUNT(*) AS n FROM "Supplier" WHERE name ~* $1`],
    ["Stock items", `SELECT COUNT(*) AS n FROM "InventoryItem" WHERE name ~* $1`],
    ["Projects", `SELECT COUNT(*) AS n FROM "Project" WHERE name ~* $1 OR code ~* $1`],
  ];
  // Test runs end names with a short random tag such as "13504" or "F79P4".
  const pattern = "(audit [0-9]|\\mtest\\M|dummy| (?=[a-z0-9]{5,8}$)[a-z]*[0-9])";
  for (const [label, sql] of tests) {
    const [{ n }] = await rows(sql, [pattern]);
    if (Number(n)) flag(`${label}: ${n} look like test data`);
    else fine(`${label}: none look like test data`);
  }
  const [{ n: byTestUsers }] = await rows(`SELECT COUNT(*) AS n FROM "AuditEvent" a JOIN "user" u ON u.id = a."actorUserId" WHERE u.email ~* $1`, ["@fv\\.test$"]);
  if (Number(byTestUsers)) flag(`${byTestUsers} actions were made by @fv.test accounts on this database. Test data was created here; review it before go-live.`);

  console.log("\nRoles and permissions");
  const roles = await rows(`SELECT r.code, COUNT(rp.id) AS n FROM "Role" r LEFT JOIN "RolePermission" rp ON rp."roleId" = r.id GROUP BY r.code ORDER BY r.code`);
  const empty = roles.filter((r) => Number(r.n) === 0);
  if (empty.length) flag(`Roles with no permissions: ${empty.map((r) => r.code).join(", ")}. Run db:seed-rbac.`);
  else fine(`${roles.length} roles, each with permissions`);
  const [{ n: messaging }] = await rows(`SELECT COUNT(*) AS n FROM "RolePermission" rp JOIN "Permission" p ON p.id = rp."permissionId" WHERE p.code = 'messages.use'`);
  if (Number(messaging)) fine(`Messages is granted to ${messaging} office roles`);
  else flag("Messages is not granted to any role. Run db:migrate.");

  console.log(attention ? `\n${attention} item(s) need attention before staff start.` : "\nReady for staff.");
  await db.end();
}

main().catch((error) => {
  console.error(`Check could not run: ${error.message}`);
  process.exit(1);
});
