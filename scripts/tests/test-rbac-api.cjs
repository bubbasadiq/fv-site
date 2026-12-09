const fs = require("node:fs");

const BASE_URL = process.env.BASE_URL || "http://localhost:3000";
const LOGIN_DELAY_MS = Number(process.env.AUTH_TEST_LOGIN_DELAY_MS ?? 10500);
const CREDENTIALS_PATH = require("node:path").join(process.cwd(), "fv-test-accounts.local.txt");
const REPORT_PATH = require("node:path").join(process.cwd(), "prisma", "rbac-test-results.local.json");

const expected = {
  SYSTEM_ADMIN: 403,
  BOARD_EXECUTIVE: 403,
  COO: 200,
  CFO: 403,
  OPS_BD_LEAD: 200,
  PROJECT_MANAGER: 200,
  FINANCE_LEAD: 403,
  FINANCE_ASSISTANT: 403,
  HR_OFFICER: 403,
  PROCUREMENT_OFFICER: 403,
  HSE_OFFICER: 403,
  LOGISTICS_STOREKEEPER: 200,
  GENERAL_SITE_STAFF: 403,
};

const roleAliases = {
  "SYSTEM ADMINISTRATOR": "SYSTEM_ADMIN",
  "SYSTEM ADMIN": "SYSTEM_ADMIN",
  "BOARD EXECUTIVE": "BOARD_EXECUTIVE",
  "CHIEF OPERATING OFFICER": "COO",
  "COO": "COO",
  "CHIEF FINANCIAL OFFICER": "CFO",
  "CFO": "CFO",
  "OPERATIONS AND BUSINESS DEVELOPMENT LEAD": "OPS_BD_LEAD",
  "OPERATIONS & BD LEAD": "OPS_BD_LEAD",
  "OPS & BD LEAD": "OPS_BD_LEAD",
  "PROJECT MANAGER": "PROJECT_MANAGER",
  "FINANCE LEAD": "FINANCE_LEAD",
  "FINANCE ASSISTANT": "FINANCE_ASSISTANT",
  "HR OFFICER": "HR_OFFICER",
  "PROCUREMENT OFFICER": "PROCUREMENT_OFFICER",
  "HSE OFFICER": "HSE_OFFICER",
  "LOGISTICS STOREKEEPER": "LOGISTICS_STOREKEEPER",
  "GENERAL SITE STAFF": "GENERAL_SITE_STAFF",
};

function readCredentials() {
  const manifestPath = require("node:path").join(process.cwd(), "prisma", "fv-test-accounts.local.json");
  const content = fs.readFileSync(CREDENTIALS_PATH, "utf8");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const manifestAccounts = Array.isArray(manifest) ? manifest : manifest.accounts;

  if (!Array.isArray(manifestAccounts) || manifestAccounts.length !== 13) {
    throw new Error("The test-account manifest is missing or has an unexpected structure.");
  }

  const roleByEmail = new Map();

  for (const item of manifestAccounts) {
    const email = item.email?.trim().toLowerCase();
    const role = item.roleCode || item.role;

    if (!email || !role || !Object.hasOwn(expected, role)) {
      throw new Error("The test-account manifest contains an invalid account mapping.");
    }

    if (roleByEmail.has(email)) {
      throw new Error("Duplicate email in test-account manifest.");
    }

    roleByEmail.set(email, role);
  }

  const credentialsByEmail = new Map();
  const blocks = content.split(/\r?\n\s*\r?\n/);

  for (const block of blocks) {
    const email = block.match(/^\s*Email\s*[:=]\s*(.+)\s*$/im)?.[1]?.trim().toLowerCase();
    const password = block.match(/^\s*Password\s*[:=]\s*(.+)\s*$/im)?.[1]?.trim();

    if (!email || !password) continue;

    if (credentialsByEmail.has(email)) {
      throw new Error("Duplicate credential entry detected.");
    }

    credentialsByEmail.set(email, { email, password });
  }

  if (credentialsByEmail.size !== 13) {
    throw new Error(`Expected 13 credential entries; found ${credentialsByEmail.size}.`);
  }

  const accounts = [];

  for (const [email, role] of roleByEmail) {
    const credentials = credentialsByEmail.get(email);

    if (!credentials) {
      throw new Error("A manifest account has no matching credentials entry.");
    }

    accounts.push({ role, ...credentials });
  }

  if (new Set(accounts.map(account => account.role)).size !== 13) {
    throw new Error("Duplicate or missing role assignments detected.");
  }

  return accounts;
}

function cookieHeaderFrom(response) {
  if (typeof response.headers.getSetCookie !== "function") {
    throw new Error("Node.js 24 is required to safely enumerate Set-Cookie headers.");
  }

  return response.headers.getSetCookie()
    .map(value => value.split(";", 1)[0])
    .filter(Boolean)
    .join("; ");
}

async function main() {
  if (!fs.existsSync(CREDENTIALS_PATH)) {
    throw new Error("Local credentials file is missing.");
  }

  const accounts = readCredentials();
  const results = [];

  console.log("\nRBAC API TEST");
  console.log("Endpoint: GET /api/vehicle-documents?vehicleRef=FV-04");
  console.log("Read-only; no uploads, downloads, or record changes\n");

  for (const account of accounts) {
    if (results.length > 0) {
      await new Promise(resolve => setTimeout(resolve, LOGIN_DELAY_MS));
    }

    let loginStatus = 0;
    let apiStatus = 0;
    let passed = false;

    try {
      const login = await fetch(`${BASE_URL}/api/auth/sign-in/email`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Origin": BASE_URL,
        },
        body: JSON.stringify({
          email: account.email,
          password: account.password,
          callbackURL: "/",
        }),
        signal: AbortSignal.timeout(15000),
      });

      loginStatus = login.status;
      const cookies = cookieHeaderFrom(login);
      await login.body?.cancel();

      if (login.ok && cookies) {
        const response = await fetch(
          `${BASE_URL}/api/vehicle-documents?vehicleRef=FV-04`,
          {
            method: "GET",
            headers: { Cookie: cookies },
            signal: AbortSignal.timeout(15000),
            cache: "no-store",
          }
        );

        apiStatus = response.status;
        await response.body?.cancel();
        passed = apiStatus === expected[account.role];
      }
    } catch {
      // Do not expose credentials, cookies, or response bodies.
    }

    results.push({
      role: account.role,
      loginStatus,
      apiStatus,
      expectedStatus: expected[account.role],
      passed,
    });

    console.log(
      `${passed ? "PASS" : "FAIL"} | ${account.role} | login=${loginStatus || "NO RESPONSE"} | API=${apiStatus || "NOT TESTED"} | expected=${expected[account.role]}`
    );
  }

  const report = {
    testedAt: new Date().toISOString(),
    endpoint: "GET /api/vehicle-documents?vehicleRef=FV-04",
    results,
    passed: results.filter(result => result.passed).length,
    failed: results.filter(result => !result.passed).length,
  };

  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), {
    encoding: "utf8",
    mode: 0o600,
  });

  console.log(`\nResults: ${report.passed}/13 passed; ${report.failed}/13 failed.`);
  console.log("A status-only report was saved locally.");

  if (report.failed > 0) process.exitCode = 1;
}

main().catch(error => {
  console.error("RBAC test could not run:", error.message);
  process.exitCode = 1;
});
