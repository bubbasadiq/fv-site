const { Client } = require("pg");
require("dotenv/config");

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not configured.");
  }

  const client = new Client({
    connectionString: process.env.DATABASE_URL,
  });

  await client.connect();

  try {
    await client.query("BEGIN");

    const userResult = await client.query(
      'SELECT id FROM "user" WHERE email = $1',
      ["bubbasadiq@gmail.com"],
    );

    if (userResult.rowCount !== 1) {
      throw new Error("Expected exactly one matching account.");
    }

    const roleResult = await client.query(
      'SELECT id FROM "Role" WHERE code = $1',
      ["OPS_BD_LEAD"],
    );

    if (roleResult.rowCount !== 1) {
      throw new Error("OPS_BD_LEAD role was not found. Run the RBAC seed first.");
    }

    await client.query(
      `INSERT INTO "UserRole" (id, "userId", "roleId", "assignedAt")
       VALUES (gen_random_uuid(), $1, $2, NOW())
       ON CONFLICT ("userId", "roleId") DO NOTHING`,
      [userResult.rows[0].id, roleResult.rows[0].id],
    );

    await client.query("COMMIT");

    const verification = await client.query(
      `SELECT r.code, r.name
       FROM "UserRole" ur
       JOIN "Role" r ON r.id = ur."roleId"
       JOIN "user" u ON u.id = ur."userId"
       WHERE u.email = $1
       ORDER BY r.code`,
      ["bubbasadiq@gmail.com"],
    );

    console.log("\n=== ACCOUNT ROLE ASSIGNMENTS ===");
    console.table(verification.rows);

    const permissions = await client.query(
      `SELECT DISTINCT p.code
       FROM "UserRole" ur
       JOIN "RolePermission" rp ON rp."roleId" = ur."roleId"
       JOIN "Permission" p ON p.id = rp."permissionId"
       JOIN "user" u ON u.id = ur."userId"
       WHERE u.email = $1
       ORDER BY p.code`,
      ["bubbasadiq@gmail.com"],
    );

    console.log("\n=== EFFECTIVE PERMISSIONS ===");
    console.table(permissions.rows);

    const hasRead = permissions.rows.some(
      row => row.code === "records.read",
    );
    const hasCreate = permissions.rows.some(
      row => row.code === "records.create",
    );
    const hasFinancialApproval = permissions.rows.some(
      row => row.code === "finance.payment.approve",
    );

    console.log("\n=== CHECKS ===");
    console.log("Can read records:", hasRead);
    console.log("Can create records:", hasCreate);
    console.log("Has financial approval permission:", hasFinancialApproval);

    if (!hasRead || !hasCreate || hasFinancialApproval) {
      throw new Error("Permission verification did not match expectations.");
    }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

main().catch(error => {
  console.error("Role assignment failed:", error.message);
  process.exitCode = 1;
});
