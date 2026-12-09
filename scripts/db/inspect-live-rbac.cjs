require("dotenv").config();

const { Client } = require("pg");

async function main() {
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
  });

  await client.connect();

  try {
    await client.query("BEGIN READ ONLY");

    console.log("\n=== LIVE ROLE PERMISSIONS ===");

    const roles = await client.query(`
      SELECT
        r.code AS role_code,
        COUNT(DISTINCT p.id)::int AS assigned_permission_count,
        COALESCE(BOOL_OR(p.code = 'records.read'), FALSE)
          AS has_records_read
      FROM "Role" r
      LEFT JOIN "RolePermission" rp
        ON rp."roleId" = r.id
      LEFT JOIN "Permission" p
        ON p.id = rp."permissionId"
      GROUP BY r.code
      ORDER BY r.code
    `);

    console.table(roles.rows);

    console.log("\n=== TEMPORARY TEST ACCOUNT ROLE ASSIGNMENTS ===");

    const accounts = await client.query(`
      SELECT
        u.email,
        r.code AS assigned_role,
        COALESCE(
          BOOL_OR(p.code = 'records.read'),
          FALSE
        ) AS role_has_records_read
      FROM "user" u
      LEFT JOIN "UserRole" ur
        ON ur."userId" = u.id
      LEFT JOIN "Role" r
        ON r.id = ur."roleId"
      LEFT JOIN "RolePermission" rp
        ON rp."roleId" = r.id
      LEFT JOIN "Permission" p
        ON p.id = rp."permissionId"
      WHERE u.email LIKE 'fv-test-%@example.com'
      GROUP BY u.email, r.code
      ORDER BY u.email, r.code
    `);

    console.table(accounts.rows);

    console.log("\n=== PERMISSION CATALOG CHECK ===");

    const permission = await client.query(`
      SELECT id, code
      FROM "Permission"
      WHERE code = 'records.read'
    `);

    console.table(permission.rows);

    await client.query("ROLLBACK");
    console.log("\nRead-only inspection completed.");
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error("Inspection failed:", error.message);
  process.exitCode = 1;
});
