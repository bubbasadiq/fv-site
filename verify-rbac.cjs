const { PrismaPg } = require("@prisma/adapter-pg");
const { Client } = require("pg");
require("dotenv/config");

async function main() {
  const client = new Client({
    connectionString: process.env.DATABASE_URL
  });

  await client.connect();

  try {
    console.log("\n=== TABLE COUNTS ===");
    const counts = await client.query(`
      SELECT 'Role' AS table_name, COUNT(*)::int AS row_count FROM "Role"
      UNION ALL
      SELECT 'Permission', COUNT(*)::int FROM "Permission"
      UNION ALL
      SELECT 'UserRole', COUNT(*)::int FROM "UserRole"
      UNION ALL
      SELECT 'RolePermission', COUNT(*)::int FROM "RolePermission"
      UNION ALL
      SELECT 'user', COUNT(*)::int FROM "user"
    `);
    console.table(counts.rows);

    console.log("\n=== USER REFERENCE COLUMN TYPES ===");
    const columns = await client.query(`
      SELECT table_name, column_name, data_type, is_nullable
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND (
          (table_name = 'OperationalRecord' AND column_name = 'createdByUserId')
          OR (table_name = 'AuditEvent' AND column_name = 'actorUserId')
        )
      ORDER BY table_name, column_name
    `);
    console.table(columns.rows);

    console.log("\n=== EXISTING USERS ===");
    const users = await client.query(`
      SELECT id, name, email, "emailVerified"
      FROM "user"
    `);
    console.table(users.rows);
  } finally {
    await client.end();
  }
}

main().catch(error => {
  console.error("Read-only verification failed:", error.message);
  process.exitCode = 1;
});
