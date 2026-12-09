require("dotenv/config");
const { Client } = require("pg");
const fs = require("node:fs");

const manifestPath = require("node:path").join(process.cwd(), "prisma", "fv-test-accounts.local.json");
const credentialsPath = require("node:path").join(process.cwd(), "fv-test-accounts.local.txt");

async function main() {
  if (!fs.existsSync(manifestPath) || !fs.existsSync(credentialsPath)) {
    throw new Error("Expected local manifest or credentials file is missing.");
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const accounts = manifest.accounts;

  if (!Array.isArray(accounts) || accounts.length !== 13) {
    throw new Error("Manifest does not contain exactly 13 accounts.");
  }

  const client = new Client({
    connectionString: process.env.DATABASE_URL
  });

  await client.connect();

  try {
    const ids = accounts.map(a => a.id);

    const result = await client.query(`
      SELECT
        u.id,
        u.email,
        u."emailVerified",
        COUNT(DISTINCT ur."roleId")::int AS role_count,
        MIN(r.code) AS role_code,
        COUNT(DISTINCT a.id) FILTER (
          WHERE a."providerId" = 'credential'
            AND a.password IS NOT NULL
        )::int AS credential_count
      FROM "user" u
      LEFT JOIN "UserRole" ur ON ur."userId" = u.id
      LEFT JOIN "Role" r ON r.id = ur."roleId"
      LEFT JOIN "account" a ON a."userId" = u.id
      WHERE u.id = ANY($1::text[])
      GROUP BY u.id, u.email, u."emailVerified"
      ORDER BY u.email
    `, [ids]);

    console.log(`\nTest users found: ${result.rows.length}/13`);

    let failures = [];

    for (const row of result.rows) {
      const expected = accounts.find(a => a.id === row.id);

      const ok =
        expected &&
        expected.email === row.email &&
        expected.roleCode === row.role_code &&
        row.role_count === 1 &&
        row.credential_count === 1 &&
        row.emailVerified === true;

      console.log(
        `${ok ? "PASS" : "FAIL"} | ${row.email} | role=${row.role_code} | roles=${row.role_count} | credential=${row.credential_count}`
      );

      if (!ok) failures.push(row.email);
    }

    if (result.rows.length !== 13) failures.push("user count");
    if (new Set(result.rows.map(r => r.id)).size !== 13) {
      failures.push("duplicate user IDs");
    }

    const admin = await client.query(
      `SELECT id, email FROM "user" WHERE lower(email) = lower($1)`,
      ["bubbasadiq@gmail.com"]
    );

    console.log(
      `\nExisting administrator account: ${admin.rows.length === 1 ? "PRESENT" : "CHECK REQUIRED"}`
    );

    if (admin.rows.length !== 1) failures.push("existing administrator account");

    if (failures.length) {
      console.log("\nVERIFICATION FAILED:", failures.join(", "));
      process.exitCode = 1;
    } else {
      console.log("\nVERIFICATION PASSED: all 13 test accounts have one expected role and a credential login record.");
    }
  } finally {
    await client.end();
  }
}

main().catch(error => {
  console.error("Verification failed:", error.message);
  process.exitCode = 1;
});
