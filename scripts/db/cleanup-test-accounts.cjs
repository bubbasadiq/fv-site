require("dotenv/config");

const { Client } = require("pg");
const fs = require("node:fs");
const path = require("node:path");

const root = process.cwd();
const manifestPath = path.join(root, "prisma", "fv-test-accounts.local.json");
const credentialsPath = path.join(root, "fv-test-accounts.local.txt");
const confirmDelete = process.argv.includes("--confirm-delete");

const expectedRoles = new Set([
  "SYSTEM_ADMIN",
  "BOARD_EXECUTIVE",
  "COO",
  "CFO",
  "OPS_BD_LEAD",
  "PROJECT_MANAGER",
  "FINANCE_LEAD",
  "FINANCE_ASSISTANT",
  "HR_OFFICER",
  "PROCUREMENT_OFFICER",
  "HSE_OFFICER",
  "LOGISTICS_STOREKEEPER",
  "GENERAL_SITE_STAFF"
]);

async function main() {
  if (!fs.existsSync(manifestPath)) {
    throw new Error("Manifest not found. No action taken.");
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const accounts = manifest.accounts;

  if (!Array.isArray(accounts) || accounts.length !== 13) {
    throw new Error("Expected exactly 13 manifest accounts. No action taken.");
  }

  const seenEmails = new Set();
  const seenIds = new Set();

  for (const account of accounts) {
    const expectedEmail =
      `fv-test-${account.roleCode.toLowerCase().replaceAll("_", "-")}@example.com`;

    if (
      !expectedRoles.has(account.roleCode) ||
      account.email !== expectedEmail ||
      !/^[0-9a-f-]{36}$/i.test(account.id) ||
      !/^[0-9a-f-]{36}$/i.test(account.accountRowId) ||
      account.accountId !== account.id ||
      seenEmails.has(account.email) ||
      seenIds.has(account.id)
    ) {
      throw new Error("Manifest validation failed. No action taken.");
    }

    seenEmails.add(account.email);
    seenIds.add(account.id);
  }

  if (seenEmails.size !== 13 ||
      new Set(accounts.map(a => a.roleCode)).size !== 13) {
    throw new Error("Duplicate email or role detected. No action taken.");
  }

  const client = new Client({
    connectionString: process.env.DATABASE_URL
  });

  await client.connect();

  try {
    const ids = accounts.map(a => a.id);
    const users = await client.query(
      'SELECT id, email FROM "user" WHERE id = ANY($1::text[]) ORDER BY email',
      [ids]
    );

    if (users.rows.length !== 13) {
      throw new Error(
        `Expected 13 matching test users, found ${users.rows.length}. No deletion performed.`
      );
    }

    const expectedById = new Map(accounts.map(a => [a.id, a.email]));
    for (const user of users.rows) {
      if (expectedById.get(user.id) !== user.email) {
        throw new Error("User ID/email mismatch. No deletion performed.");
      }
    }

    const roleCheck = await client.query(
      `SELECT u.email, r.code
       FROM "UserRole" ur
       JOIN "user" u ON u.id = ur."userId"
       JOIN "Role" r ON r.id = ur."roleId"
       WHERE u.id = ANY($1::text[])
       ORDER BY u.email`,
      [ids]
    );

    if (
      roleCheck.rows.length !== 13 ||
      roleCheck.rows.some(row =>
        accounts.find(a => a.email === row.email)?.roleCode !== row.code
      )
    ) {
      throw new Error("Role assignments differ from manifest. No deletion performed.");
    }

    const records = await client.query(
      `SELECT "createdByUserId" AS user_id, COUNT(*)::int AS count
       FROM "OperationalRecord"
       WHERE "createdByUserId" = ANY($1::text[])
       GROUP BY "createdByUserId"`,
      [ids]
    );

    const documents = await client.query(
      `SELECT "uploadedByUserId" AS user_id, COUNT(*)::int AS count
       FROM "VehicleDocument"
       WHERE "uploadedByUserId" = ANY($1::text[])
       GROUP BY "uploadedByUserId"`,
      [ids]
    );

    const linkedRecords = records.rows.reduce((sum, row) => sum + row.count, 0);
    const linkedDocuments = documents.rows.reduce((sum, row) => sum + row.count, 0);

    console.log(confirmDelete
      ? "MODE: DELETE (explicit confirmation flag supplied)"
      : "MODE: DRY RUN (no deletion)");
    console.log(`Validated test users: ${users.rows.length}`);
    console.log(`Operational records created by test users: ${linkedRecords}`);
    console.log(`Vehicle documents uploaded by test users: ${linkedDocuments}`);

    if (linkedRecords || linkedDocuments) {
      throw new Error(
        "Cleanup blocked because test users have linked operational data. " +
        "Review and handle the data deliberately before cleanup."
      );
    }

    console.log("\nAccounts selected for cleanup:");
    for (const user of users.rows) console.log(user.email);

    if (!confirmDelete) {
      console.log("\nDRY RUN COMPLETE. Nothing was deleted.");
      console.log("After testing, rerun with --confirm-delete to remove these exact accounts.");
      return;
    }

    await client.query("BEGIN");

    try {
      // Recheck linked business data inside the transaction.
      const recordCheck = await client.query(
        `SELECT COUNT(*)::int AS count FROM "OperationalRecord"
         WHERE "createdByUserId" = ANY($1::text[])`,
        [ids]
      );

      const documentCheck = await client.query(
        `SELECT COUNT(*)::int AS count FROM "VehicleDocument"
         WHERE "uploadedByUserId" = ANY($1::text[])`,
        [ids]
      );

      if (recordCheck.rows[0].count || documentCheck.rows[0].count) {
        throw new Error("Linked data appeared during cleanup. Aborting.");
      }

      const deleted = await client.query(
        'DELETE FROM "user" WHERE id = ANY($1::text[]) RETURNING email',
        [ids]
      );

      if (deleted.rows.length !== 13) {
        throw new Error(`Expected to delete 13 users, deleted ${deleted.rows.length}.`);
      }

      await client.query("COMMIT");

      if (fs.existsSync(credentialsPath)) fs.unlinkSync(credentialsPath);
      fs.unlinkSync(manifestPath);

      console.log("\nSUCCESS: deleted 13 temporary test accounts.");
      console.log("Local test credentials and manifest have been removed.");
      console.log("Audit history, if any, is retained according to the database relations.");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    }
  } finally {
    await client.end();
  }
}

main().catch(error => {
  console.error("\nCLEANUP STOPPED:", error.message);
  process.exitCode = 1;
});
