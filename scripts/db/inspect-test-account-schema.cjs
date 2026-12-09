require("dotenv/config");
const { Client } = require("pg");

(async () => {
  const client = new Client({
    connectionString: process.env.DATABASE_URL
  });

  try {
    await client.connect();

    console.log("\n=== RBAC ROLE CODES ===");
    const roles = await client.query(
      'SELECT code FROM "Role" ORDER BY code'
    );
    for (const row of roles.rows) console.log(row.code);

    console.log("\n=== AUTH TABLE COLUMNS ===");
    const columns = await client.query(`
      SELECT table_name, column_name, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name IN ('user', 'account', 'UserRole')
      ORDER BY table_name, ordinal_position
    `);

    for (const row of columns.rows) {
      console.log(
        `${row.table_name}.${row.column_name} | nullable=${row.is_nullable} | default=${row.column_default ?? "none"}`
      );
    }
  } finally {
    await client.end();
  }
})().catch(error => {
  console.error("Inspection failed:", error.message);
  process.exitCode = 1;
});
