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
    const record = await client.query(
      `SELECT
         r.id,
         r."moduleKey",
         r.title,
         r.status,
         r."createdByUserId",
         u.email AS creator_email,
         r."createdAt"
       FROM "OperationalRecord" r
       LEFT JOIN "user" u ON u.id = r."createdByUserId"
       WHERE r.title = $1
       ORDER BY r."createdAt" DESC
       LIMIT 5`,
      ["RBAC and audit verification test"],
    );

    console.log("\n=== TEST RECORD ===");
    console.table(record.rows);

    if (record.rowCount === 0) {
      console.log("No matching test record found.");
      return;
    }

    const audit = await client.query(
      `SELECT
         a."entityType",
         a."entityId",
         a.action,
         a."actorUserId",
         a."actorLabel",
         u.email AS actor_email,
         a.summary,
         a."createdAt"
       FROM "AuditEvent" a
       LEFT JOIN "user" u ON u.id = a."actorUserId"
       WHERE a."entityType" = 'OperationalRecord'
         AND a."entityId" = $1
       ORDER BY a."createdAt" DESC`,
      [record.rows[0].id],
    );

    console.log("\n=== MATCHING AUDIT EVENTS ===");
    console.table(audit.rows);

    const creatorCorrect =
      record.rows[0].creator_email === "bubbasadiq@gmail.com";

    const auditCorrect = audit.rows.some(
      event =>
        event.action === "CREATE" &&
        event.actor_email === "bubbasadiq@gmail.com",
    );

    console.log("\n=== VERIFICATION ===");
    console.log("Creator attribution correct:", creatorCorrect);
    console.log("CREATE audit event correct:", auditCorrect);
  } finally {
    await client.end();
  }
}

main().catch(error => {
  console.error("Verification failed:", error.message);
  process.exitCode = 1;
});
