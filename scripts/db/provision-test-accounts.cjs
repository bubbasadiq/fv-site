require("dotenv/config");

const { Client } = require("pg");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const roles = [
  ["SYSTEM_ADMIN", "System Administrator"],
  ["BOARD_EXECUTIVE", "Board Executive"],
  ["COO", "Chief Operating Officer"],
  ["CFO", "Chief Financial Officer"],
  ["OPS_BD_LEAD", "Operations and Business Development Lead"],
  ["PROJECT_MANAGER", "Project Manager"],
  ["FINANCE_LEAD", "Finance Lead"],
  ["FINANCE_ASSISTANT", "Finance Assistant"],
  ["HR_OFFICER", "HR Officer"],
  ["PROCUREMENT_OFFICER", "Procurement Officer"],
  ["HSE_OFFICER", "HSE Officer"],
  ["LOGISTICS_STOREKEEPER", "Logistics Storekeeper"],
  ["GENERAL_SITE_STAFF", "General Site Staff"]
];

const createMode = process.argv.includes("--create");
const emails = roles.map(
  ([code]) => `fv-test-${code.toLowerCase().replaceAll("_", "-")}@example.com`
);

const root = process.cwd();
const credentialsPath = path.join(root, "fv-test-accounts.local.txt");
const manifestPath = path.join(root, "prisma", "fv-test-accounts.local.json");

async function main() {
  const { hashPassword } = await import("better-auth/crypto");
  const client = new Client({
    connectionString: process.env.DATABASE_URL
  });

  await client.connect();

  try {
    const existing = await client.query(
      'SELECT email FROM "user" WHERE email = ANY($1::text[])',
      [emails]
    );

    if (existing.rows.length) {
      throw new Error(
        "Refusing to overwrite existing accounts: " +
        existing.rows.map(row => row.email).join(", ")
      );
    }

    const roleResult = await client.query(
      'SELECT id, code FROM "Role" WHERE code = ANY($1::text[])',
      [roles.map(([code]) => code)]
    );

    const roleIds = new Map(roleResult.rows.map(row => [row.code, row.id]));
    const missing = roles
      .map(([code]) => code)
      .filter(code => !roleIds.has(code));

    if (missing.length || roleResult.rows.length !== roles.length) {
      throw new Error("Role verification failed. Missing: " + missing.join(", "));
    }

    console.log(createMode
      ? "MODE: CREATE (database changes will be made)"
      : "MODE: DRY RUN (no database changes)");

    console.log(`Verified ${roles.length} roles and ${emails.length} available email addresses.`);
    roles.forEach(([code], index) => console.log(`${code}: ${emails[index]}`));

    if (!createMode) {
      console.log("\nDRY RUN COMPLETE. No accounts were created.");
      console.log("To create them, rerun with the explicit --create flag.");
      return;
    }

    for (const file of [credentialsPath, manifestPath]) {
      if (fs.existsSync(file)) {
        throw new Error(
          `Refusing to overwrite existing local file: ${file}. Inspect it first.`
        );
      }
    }

    // Check that both destination folders are writable before touching the DB.
    const probes = [
      path.join(root, ".fv-test-write-probe.tmp"),
      path.join(root, "prisma", ".fv-test-write-probe.tmp")
    ];

    try {
      for (const file of probes) {
        fs.writeFileSync(file, "write test", { flag: "wx" });
      }
    } finally {
      for (const file of probes) {
        if (fs.existsSync(file)) fs.unlinkSync(file);
      }
    }

    const accounts = [];

    for (let i = 0; i < roles.length; i++) {
      const [code, label] = roles[i];
      const password = crypto.randomBytes(24).toString("base64url");

      accounts.push({
        id: crypto.randomUUID(),
        accountId: null,
        accountRowId: crypto.randomUUID(),
        roleCode: code,
        roleName: label,
        email: emails[i],
        name: `[TEST] ${label}`,
        password,
        passwordHash: await hashPassword(password)
      });

      accounts[i].accountId = accounts[i].id;
    }

    const credentialText = [
      "FRONTERA VERDE NIGERIA - TEMPORARY RBAC TEST ACCOUNTS",
      "LOCAL TEST USE ONLY. Do not commit or share this file.",
      "Delete these accounts and this file after testing.",
      "",
      ...accounts.flatMap(account => [
        `Role: ${account.roleCode} (${account.roleName})`,
        `Email: ${account.email}`,
        `Password: ${account.password}`,
        ""
      ])
    ].join("\n");

    const manifest = {
      purpose: "Temporary RBAC test accounts",
      createdAt: new Date().toISOString(),
      accounts: accounts.map(({ id, accountId, accountRowId, roleCode, email }) => ({
        id, accountId, accountRowId, roleCode, email
      }))
    };

    await client.query("BEGIN");

    try {
      for (const account of accounts) {
        await client.query(
          `INSERT INTO "user"
            ("id", "name", "email", "emailVerified", "createdAt", "updatedAt")
           VALUES ($1, $2, $3, TRUE, NOW(), NOW())`,
          [account.id, account.name, account.email]
        );

        await client.query(
          `INSERT INTO "account"
            ("id", "accountId", "providerId", "userId", "password", "createdAt", "updatedAt")
           VALUES ($1, $2, 'credential', $3, $4, NOW(), NOW())`,
          [account.accountRowId, account.accountId, account.id, account.passwordHash]
        );

        await client.query(
          `INSERT INTO "UserRole" ("id", "userId", "roleId")
           VALUES ($1, $2, $3)`,
          [crypto.randomUUID(), account.id, roleIds.get(account.roleCode)]
        );
      }

      // Persist the local credentials before committing, so a write failure
      // causes the database transaction to roll back.
      fs.writeFileSync(credentialsPath, credentialText, {
        encoding: "utf8",
        flag: "wx",
        mode: 0o600
      });

      try {
        fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), {
          encoding: "utf8",
          flag: "wx",
          mode: 0o600
        });
      } catch (error) {
        if (fs.existsSync(credentialsPath)) fs.unlinkSync(credentialsPath);
        throw error;
      }

      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      if (fs.existsSync(credentialsPath)) fs.unlinkSync(credentialsPath);
      if (fs.existsSync(manifestPath)) fs.unlinkSync(manifestPath);
      throw error;
    }

    console.log(`\nSUCCESS: created ${accounts.length} temporary accounts.`);
    console.log("Local credentials saved to fv-test-accounts.local.txt");
    console.log("Cleanup manifest saved to prisma/fv-test-accounts.local.json");
    console.log("Passwords were not printed to the terminal.");
    console.log("Do not use these test accounts for real operational records.");
  } finally {
    await client.end();
  }
}

main().catch(error => {
  console.error("\nPROVISIONING FAILED:", error.message);
  process.exitCode = 1;
});
