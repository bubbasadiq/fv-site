const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { Client } = require("pg");
require("dotenv/config");

const manifestPath = path.join(process.cwd(), "prisma", "department-memberships.local.json");

function readMemberships() {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const memberships = Array.isArray(manifest) ? manifest : manifest.memberships;

  if (!Array.isArray(memberships) || memberships.length === 0) {
    throw new Error("The manifest must contain a non-empty memberships array.");
  }

  const uniqueMappings = new Set();
  return memberships.map((mapping) => {
    if (typeof mapping !== "object" || mapping === null) {
      throw new Error("Each mapping must be an object with an email and departmentCode.");
    }

    const email = mapping.email?.trim().toLowerCase();
    const departmentCode = mapping.departmentCode?.trim().toUpperCase();

    if (!email || !departmentCode) {
      throw new Error("Each mapping needs an email and departmentCode.");
    }

    const key = `${email}\0${departmentCode}`;
    if (uniqueMappings.has(key)) {
      throw new Error(`Duplicate mapping for ${email} and ${departmentCode}.`);
    }
    uniqueMappings.add(key);

    return { email, departmentCode };
  });
}

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not configured.");

  const memberships = readMemberships();
  const emails = [...new Set(memberships.map(({ email }) => email))];
  const departmentCodes = [
    ...new Set(memberships.map(({ departmentCode }) => departmentCode)),
  ];
  const client = new Client({ connectionString });
  await client.connect();

  try {
    await client.query("BEGIN");

    const [usersResult, departmentsResult] = await Promise.all([
      client.query(
        'SELECT id, lower(email) AS email FROM "user" WHERE lower(email) = ANY($1::text[])',
        [emails],
      ),
      client.query(
        'SELECT id, code FROM "Department" WHERE code = ANY($1::text[])',
        [departmentCodes],
      ),
    ]);

    const userIds = new Map(
      usersResult.rows.map((user) => [user.email, user.id]),
    );
    const departmentIds = new Map(
      departmentsResult.rows.map((department) => [
        department.code,
        department.id,
      ]),
    );
    const missingEmails = emails.filter((email) => !userIds.has(email));
    const missingDepartments = departmentCodes.filter(
      (code) => !departmentIds.has(code),
    );

    if (missingEmails.length > 0 || missingDepartments.length > 0) {
      throw new Error(
        [
          missingEmails.length > 0
            ? `Unknown account email(s): ${missingEmails.join(", ")}`
            : null,
          missingDepartments.length > 0
            ? `Unknown department code(s): ${missingDepartments.join(", ")}`
            : null,
        ]
          .filter(Boolean)
          .join("; "),
      );
    }

    for (const { email, departmentCode } of memberships) {
      await client.query(
        `INSERT INTO "UserDepartment" ("id", "userId", "departmentId")
         VALUES ($1, $2, $3)
         ON CONFLICT ("userId", "departmentId") DO NOTHING`,
        [
          randomUUID(),
          userIds.get(email),
          departmentIds.get(departmentCode),
        ],
      );
    }

    await client.query("COMMIT");
    console.log(`Applied ${memberships.length} explicit department mapping(s).`);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error("Department assignment failed:", error.message);
  process.exitCode = 1;
});
