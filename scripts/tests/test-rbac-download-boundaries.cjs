const fs = require("node:fs");

const BASE_URL = process.env.BASE_URL || "http://localhost:3000";
const LOGIN_DELAY_MS = Number(process.env.AUTH_TEST_LOGIN_DELAY_MS ?? 10500);
const CREDENTIALS_PATH = require("node:path").join(process.cwd(), "fv-test-accounts.local.txt");
const MANIFEST_PATH = require("node:path").join(process.cwd(), "prisma", "fv-test-accounts.local.json");
const REPORT_PATH = require("node:path").join(process.cwd(), "prisma", "rbac-download-boundaries-results.local.json");

const documentReadAllowed = new Set([
  "COO",
  "OPS_BD_LEAD",
  "PROJECT_MANAGER",
  "LOGISTICS_STOREKEEPER",
]);

function readAccounts() {
  const content = fs.readFileSync(CREDENTIALS_PATH, "utf8");
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  const entries = Array.isArray(manifest) ? manifest : manifest.accounts;

  if (!Array.isArray(entries) || entries.length !== 13) {
    throw new Error("Test account manifest must contain 13 accounts.");
  }

  const roleByEmail = new Map(
    entries.map(item => [
      item.email.trim().toLowerCase(),
      item.roleCode || item.role,
    ]),
  );

  const credentialsByEmail = new Map();

  for (const block of content.split(/\r?\n\s*\r?\n/)) {
    const email = block.match(/^\s*Email\s*[:=]\s*(.+)\s*$/im)?.[1]?.trim().toLowerCase();
    const password = block.match(/^\s*Password\s*[:=]\s*(.+)\s*$/im)?.[1]?.trim();
    if (email && password) credentialsByEmail.set(email, { email, password });
  }

  const accounts = [];

  for (const [email, role] of roleByEmail) {
    const credentials = credentialsByEmail.get(email);
    if (!credentials) throw new Error("A test account has no matching credentials.");
    accounts.push({ role, ...credentials });
  }

  if (accounts.length !== 13 || new Set(accounts.map(a => a.role)).size !== 13) {
    throw new Error("Expected 13 unique test roles.");
  }

  return accounts;
}

function cookieHeaderFrom(response) {
  if (typeof response.headers.getSetCookie !== "function") {
    throw new Error("Node.js 24 is required to enumerate Set-Cookie headers.");
  }

  return response.headers.getSetCookie()
    .map(value => value.split(";", 1)[0])
    .filter(Boolean)
    .join("; ");
}

async function main() {
  if (!fs.existsSync(CREDENTIALS_PATH) || !fs.existsSync(MANIFEST_PATH)) {
    throw new Error("Test credentials or manifest file is missing.");
  }

  const accounts = readAccounts();
  const results = [];

  for (const account of accounts) {
    if (results.length > 0) {
      await new Promise(resolve => setTimeout(resolve, LOGIN_DELAY_MS));
    }

    let loginStatus = 0;
    let downloadStatus = 0;
    let passed = false;

    try {
      const login = await fetch(`${BASE_URL}/api/auth/sign-in/email`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: BASE_URL,
        },
        body: JSON.stringify({
          email: account.email,
          password: account.password,
        }),
        signal: AbortSignal.timeout(15000),
        cache: "no-store",
      });

      loginStatus = login.status;
      const cookies = cookieHeaderFrom(login);
      await login.body?.cancel();

      if (login.ok && cookies) {
        const response = await fetch(
          `${BASE_URL}/api/vehicle-documents/not-a-uuid/download`,
          {
            method: "GET",
            headers: { Cookie: cookies },
            signal: AbortSignal.timeout(15000),
            cache: "no-store",
          },
        );

        downloadStatus = response.status;
        await response.body?.cancel();

        const expectedStatus = documentReadAllowed.has(account.role) ? 400 : 403;
        passed = downloadStatus === expectedStatus;
      }
    } catch {
      // Do not print passwords, cookies, or response bodies.
    }

    results.push({
      role: account.role,
      loginStatus,
      invalidUuidDownloadStatus: downloadStatus,
      passed,
    });

    console.log(
      `${passed ? "PASS" : "FAIL"} | ${account.role}` +
      ` | login=${loginStatus || "NO RESPONSE"}` +
      ` | invalid UUID download=${downloadStatus || "NOT TESTED"}`
    );
  }

  const report = {
    testedAt: new Date().toISOString(),
    description: "Download permission boundary tested using an invalid UUID; no document was downloaded.",
    results,
    passed: results.filter(r => r.passed).length,
    failed: results.filter(r => !r.passed).length,
  };

  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), "utf8");

  console.log(`\nResults: ${report.passed}/13 roles passed.`);
  console.log("Status-only results saved locally.");

  if (report.failed > 0) process.exitCode = 1;
}

main().catch(error => {
  console.error(`Test could not run: ${error.message}`);
  process.exitCode = 1;
});
