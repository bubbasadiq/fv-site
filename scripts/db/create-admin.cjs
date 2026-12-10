// Creates the first administrator account. Run once on a new database,
// before prisma/seed-rbac.cjs, which assigns the SYSTEM_ADMIN role.
//
//   ADMIN_EMAIL=you@company.com ADMIN_NAME="Your Name" node scripts/db/create-admin.cjs
//
// Set ADMIN_PASSWORD (12+ characters) to choose the password; otherwise a
// random one is generated and printed once. Change it after first sign-in.
require("dotenv/config");
const crypto = require("node:crypto");
const { Client } = require("pg");

async function main() {
  const email = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const name = (process.env.ADMIN_NAME || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Set ADMIN_EMAIL to a valid email address.");
  if (!name) throw new Error("Set ADMIN_NAME.");
  const provided = process.env.ADMIN_PASSWORD;
  if (provided !== undefined && provided.length < 12) throw new Error("ADMIN_PASSWORD must be at least 12 characters.");
  const password = provided || crypto.randomBytes(18).toString("base64url");

  const { hashPassword } = await import("better-auth/crypto");
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query("BEGIN");
    const existing = await client.query('SELECT 1 FROM "user" WHERE email = $1', [email]);
    if (existing.rowCount) throw new Error(`An account for ${email} already exists. Nothing was changed.`);
    const userId = crypto.randomUUID();
    await client.query(
      `INSERT INTO "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, TRUE, NOW(), NOW())`,
      [userId, name, email],
    );
    await client.query(
      `INSERT INTO "account" ("id", "accountId", "providerId", "userId", "password", "createdAt", "updatedAt")
       VALUES ($1, $2, 'credential', $2, $3, NOW(), NOW())`,
      [crypto.randomUUID(), userId, await hashPassword(password)],
    );
    await client.query("COMMIT");
    console.log(`Administrator account created for ${email}.`);
    if (!provided) console.log(`Temporary password (shown once): ${password}`);
    console.log("Next: ADMIN_EMAIL=" + email + " node prisma/seed-rbac.cjs");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error("Admin creation failed:", error.message);
  process.exitCode = 1;
});
