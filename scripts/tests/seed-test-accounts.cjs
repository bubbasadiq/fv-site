require("dotenv/config");
// Test and demo accounts for local databases only: nine departments and one
// account per role, all with the password in TEST_PASSWORD (default
// DevPass-12345). Refuses to run unless DATABASE_URL points at localhost.
const crypto = require("node:crypto");
const { Client } = require(process.cwd() + "/node_modules/pg");
const DEPTS = [["SECURITY","Security"],["OPERATIONS","Operations"],["PROCUREMENT","Procurement"],["FINANCE","Finance"],["HR","Human Resources"],["HSE","Health, Safety and Environment"],["LOGISTICS","Logistics and Stores"],["PROJECTS","Projects and Construction"],["BUSINESS_DEVELOPMENT","Business Development"]];
const USERS = [
 ["coo","COO","Goksel Korkut",["OPERATIONS","PROJECTS","LOGISTICS","HR","PROCUREMENT"]],
 ["cfo","CFO","Funke Adeyemi",["FINANCE"]],
 ["ops","OPS_BD_LEAD","Bubba Ops",["OPERATIONS","BUSINESS_DEVELOPMENT","LOGISTICS"]],
 ["pm","PROJECT_MANAGER","Amina Okafor",["PROJECTS","LOGISTICS"]],
 ["finlead","FINANCE_LEAD","Tunde Bello",["FINANCE"]],
 ["finasst","FINANCE_ASSISTANT","Grace Eze",["FINANCE"]],
 ["hr","HR_OFFICER","Chinedu Eze",["HR","OPERATIONS"]],
 ["proc","PROCUREMENT_OFFICER","Bola Yusuf",["PROCUREMENT"]],
 ["proc2","PROCUREMENT_OFFICER","Sade Lawal",["PROCUREMENT"]],
 ["hse","HSE_OFFICER","Ibrahim Musa",["HSE"]],
 ["store","LOGISTICS_STOREKEEPER","Kelechi Obi",["LOGISTICS"]],
 ["store2","LOGISTICS_STOREKEEPER","Yemi Ade",["LOGISTICS"]],
 ["site","GENERAL_SITE_STAFF","Musa Danladi",["PROJECTS","LOGISTICS"]],
 ["board","BOARD_EXECUTIVE","Board Member",[]],
 ["secsup","SECURITY_SUPERVISOR","Danjuma Bako",["SECURITY"]],
 ["guard","SECURITY_GUARD","Sule Ahmed",["SECURITY"]],
 ["guard2","SECURITY_GUARD","Peter Okon",["SECURITY"]],
];
const target = new URL(process.env.DATABASE_URL || "postgresql://invalid");
if (!["127.0.0.1", "localhost", "::1"].includes(target.hostname) || process.env.NODE_ENV === "production") {
  console.error("Refusing to create test accounts: DATABASE_URL must point at a local database.");
  process.exit(1);
}
const PASSWORD = process.env.TEST_PASSWORD || "DevPass-12345";

(async () => {
  const { hashPassword } = await import(require.resolve("better-auth/crypto", { paths: [process.cwd()] }));
  const hash = await hashPassword(PASSWORD);
  const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect();
  for (const [code,name] of DEPTS) await c.query(`INSERT INTO "Department"(id,code,name,"createdAt","updatedAt") VALUES (gen_random_uuid(),$1,$2,NOW(),NOW()) ON CONFLICT (code) DO UPDATE SET name=EXCLUDED.name`,[code,name]);
  for (const [handle,role,name,depts] of USERS) {
    const email = `${handle}@fv.test`;
    const ex = await c.query(`SELECT id FROM "user" WHERE email=$1`,[email]);
    let id = ex.rows[0]?.id;
    if (!id) {
      id = crypto.randomUUID();
      await c.query(`INSERT INTO "user"(id,name,email,"emailVerified","createdAt","updatedAt") VALUES ($1,$2,$3,TRUE,NOW(),NOW())`,[id,name,email]);
      await c.query(`INSERT INTO "account"(id,"accountId","providerId","userId",password,"createdAt","updatedAt") VALUES ($1,$2,'credential',$2,$3,NOW(),NOW())`,[crypto.randomUUID(),id,hash]);
    }
    // Fill in anything missing, so running this before or after the role seed both end in the same state.
    await c.query(`INSERT INTO "UserRole"(id,"userId","roleId","assignedAt") SELECT gen_random_uuid(),$1,r.id,NOW() FROM "Role" r WHERE r.code=$2 AND NOT EXISTS (SELECT 1 FROM "UserRole" x WHERE x."userId"=$1 AND x."roleId"=r.id)`,[id,role]);
    for (const d of depts) await c.query(`INSERT INTO "UserDepartment"(id,"userId","departmentId","assignedAt") SELECT gen_random_uuid(),$1,dp.id,NOW() FROM "Department" dp WHERE dp.code=$2 AND NOT EXISTS (SELECT 1 FROM "UserDepartment" x WHERE x."userId"=$1 AND x."departmentId"=dp.id)`,[id,d]);
  }
  console.log(`Test accounts ready: ${USERS.map(([handle]) => `${handle}@fv.test`).join(", ")}`); await c.end();
})().catch(e => { console.error(e); process.exit(1); });
