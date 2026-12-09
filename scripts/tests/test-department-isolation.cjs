require("dotenv/config");

const { Client } = require("pg");
const { randomUUID, randomBytes } = require("node:crypto");
const { constants: fsConstants } = require("node:fs");
const fs = require("node:fs/promises");
const path = require("node:path");

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const LIVE_DATABASE_URL = process.env.DATABASE_URL;
const TEST_STORAGE_PATH = process.env.TEST_DOCUMENT_STORAGE_PATH;
const TEST_ORIGIN = process.env.BASE_URL;
const LOGIN_DELAY_MS = Number(process.env.AUTH_TEST_LOGIN_DELAY_MS ?? 10500);
const TEST_DEPARTMENTS = [
  ["PROJECTS", "Projects & Construction"],
  ["PROCUREMENT", "Procurement"],
  ["FINANCE", "Finance"],
  ["LOGISTICS", "Logistics & Assets"],
  ["HR", "Human Resources"],
  ["HSE", "HSE"],
];
const TEST_ROLES = {
  TEST_OPS_WRITER: [
    "records.read",
    "records.create",
    "records.update",
    "business.leads.read",
    "business.leads.manage",
    "projects.read",
    "projects.manage",
    "hse.records.manage",
    "logistics.documents.read",
    "logistics.documents.manage",
  ],
  TEST_READ_ONLY: ["records.read", "logistics.documents.read", "business.leads.read"],
  TEST_PROJECT_READER: ["projects.read"],
  TEST_DOCUMENT_ONLY: [
    "logistics.documents.read",
    "logistics.documents.manage",
  ],
  TEST_BOARD_EXECUTIVE: [
    "records.read",
    "records.read.all",
    "projects.read",
    "projects.read.all",
  ],
  TEST_COO: [
    "records.read",
    "records.read.all",
    "projects.read",
    "projects.manage",
    "projects.read.all",
    "logistics.documents.read",
    "logistics.documents.read.all",
  ],
  TEST_CFO: [
    "records.read",
    "projects.read",
    "finance.records.read",
    "finance.records.read.all",
    "finance.records.create",
    "finance.records.update",
    "finance.payment.approve",
    "finance.reconcile",
  ],
  TEST_WORKFLOW_WRITER: [
    "procurement.read",
    "procurement.manage",
    "finance.records.read",
    "finance.records.create",
    "finance.records.update",
    "logistics.records.read",
    "logistics.records.manage",
    "hr.records.read",
    "hr.records.manage",
    "hse.records.manage",
  ],
  TEST_WORKFLOW_APPROVER: [
    "procurement.read",
    "procurement.approve",
    "finance.records.read",
    "finance.payment.approve",
    "finance.reconcile",
    "hr.records.read",
    "hr.records.manage",
  ],
  TEST_FINANCE_EXECUTIVE: [
    "finance.records.read",
    "finance.records.read.all",
  ],
};

function assertEnvironment() {
  if (!TEST_DATABASE_URL || !LIVE_DATABASE_URL || !TEST_STORAGE_PATH) {
    throw new Error(
      "TEST_DATABASE_URL, DATABASE_URL, and TEST_DOCUMENT_STORAGE_PATH are required.",
    );
  }
  if (!TEST_ORIGIN || !/^https?:\/\/127\.0\.0\.1:\d+$/.test(TEST_ORIGIN)) {
    throw new Error("BASE_URL must point to a local loopback test server.");
  }
  if (!path.isAbsolute(TEST_STORAGE_PATH)) {
    throw new Error("TEST_DOCUMENT_STORAGE_PATH must be absolute.");
  }

  const testUrl = new URL(TEST_DATABASE_URL);
  const liveUrl = new URL(LIVE_DATABASE_URL);
  const testDatabaseName = testUrl.pathname.slice(1);
  if (
    !/^fv_operations_test(?:_[a-z0-9]+)*$/i.test(testDatabaseName) ||
    !["127.0.0.1", "localhost"].includes(testUrl.hostname) ||
    !["55432", "55433"].includes(testUrl.port) ||
    testUrl.href === liveUrl.href
  ) {
    throw new Error("Refusing to use a database other than the isolated test database.");
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function recordResult(results, name, condition, evidence) {
  results.push({ name, passed: condition });
  console.log(
    `${condition ? "PASS" : "FAIL"} | ${name}${evidence ? ` | ${evidence}` : ""}`,
  );
}

async function createDepartments(client) {
  const departments = new Map();
  const operations = await client.query(
    'SELECT id FROM "Department" WHERE code = $1',
    ["OPERATIONS"],
  );
  assert(operations.rowCount === 1, "Operations department is missing in test DB.");
  departments.set("OPERATIONS", operations.rows[0].id);

  for (const [code, name] of TEST_DEPARTMENTS) {
    const existing = await client.query(
      'SELECT id, name FROM "Department" WHERE code = $1',
      [code],
    );
    if (existing.rowCount) {
      assert(
        existing.rows[0].name === name,
        `Department ${code} already exists with an unexpected name.`,
      );
      departments.set(code, existing.rows[0].id);
    } else {
      const result = await client.query(
        `INSERT INTO "Department" ("id", "code", "name", "createdAt", "updatedAt")
         VALUES ($1, $2, $3, NOW(), NOW())
         RETURNING id`,
        [randomUUID(), code, name],
      );
      departments.set(code, result.rows[0].id);
    }
  }

  return departments;
}

async function createRoles(client) {
  const codes = Object.keys(TEST_ROLES);
  const permissions = [...new Set(Object.values(TEST_ROLES).flat())];
  const permissionIds = new Map();
  const roleIds = new Map();

  for (const code of permissions) {
    const result = await client.query(
      `INSERT INTO "Permission" ("id", "code", "description", "createdAt")
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT ("code") DO UPDATE SET "description" = EXCLUDED."description"
       RETURNING id`,
      [randomUUID(), code, `Isolated department test permission: ${code}`],
    );
    permissionIds.set(code, result.rows[0].id);
  }

  for (const code of codes) {
    const result = await client.query(
      `INSERT INTO "Role" ("id", "code", "name", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, NOW(), NOW())
       ON CONFLICT ("code") DO UPDATE SET
         "name" = EXCLUDED."name",
         "updatedAt" = NOW()
       RETURNING id`,
      [randomUUID(), code, code.replaceAll("_", " ")],
    );
    roleIds.set(code, result.rows[0].id);

    for (const permission of TEST_ROLES[code]) {
      await client.query(
        `INSERT INTO "RolePermission" ("id", "roleId", "permissionId")
         VALUES ($1, $2, $3)
         ON CONFLICT ("roleId", "permissionId") DO NOTHING`,
        [randomUUID(), result.rows[0].id, permissionIds.get(permission)],
      );
    }
  }

  return roleIds;
}

async function createAccount(client, roleIds, departments, options) {
  const id = randomUUID();
  const email = `dept-test-${options.key.toLowerCase()}-${randomUUID()}@example.test`;
  const password = randomBytes(24).toString("base64url");
  const { hashPassword } = await import("better-auth/crypto");
  const passwordHash = await hashPassword(password);

  await client.query(
    `INSERT INTO "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt")
     VALUES ($1, $2, $3, TRUE, NOW(), NOW())`,
    [id, `[ISOLATED TEST] ${options.key}`, email],
  );
  await client.query(
    `INSERT INTO "account"
      ("id", "accountId", "providerId", "userId", "password", "createdAt", "updatedAt")
     VALUES ($1, $2, 'credential', $3, $4, NOW(), NOW())`,
    [randomUUID(), id, id, passwordHash],
  );
  await client.query(
    `INSERT INTO "UserRole" ("id", "userId", "roleId", "assignedAt")
     VALUES ($1, $2, $3, NOW())`,
    [randomUUID(), id, roleIds.get(options.role)],
  );

  for (const code of options.departments) {
    await client.query(
      `INSERT INTO "UserDepartment" ("id", "userId", "departmentId", "assignedAt")
       VALUES ($1, $2, $3, NOW())`,
      [randomUUID(), id, departments.get(code)],
    );
  }

  return { id, email, password, departments: options.departments };
}

async function copyOperationsFixtures(source, target, departments, testStoragePath) {
  const sourceDepartment = await source.query(
    'SELECT id FROM "Department" WHERE code = $1',
    ["OPERATIONS"],
  );
  assert(sourceDepartment.rowCount === 1, "Source Operations department is missing.");

  const records = await source.query(
    `SELECT id, "moduleKey", title, description, status, "ownerName", "createdAt", "updatedAt"
     FROM "OperationalRecord" WHERE "departmentId" = $1`,
    [sourceDepartment.rows[0].id],
  );
  for (const record of records.rows) {
    await target.query(
      `INSERT INTO "OperationalRecord"
        (id, "moduleKey", title, description, status, "ownerName", "departmentId",
         "createdByUserId", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, $8, $9)`,
      [
        record.id,
        record.moduleKey,
        record.title,
        record.description,
        record.status,
        record.ownerName,
        departments.get("OPERATIONS"),
        record.createdAt,
        record.updatedAt,
      ],
    );
  }

  const documents = await source.query(
    `SELECT id, "vehicleRef", "documentType", "originalFilename", "storageKey",
            "contentType", "sizeBytes", "expiryDate", "uploadedAt", "createdAt", "updatedAt"
     FROM "VehicleDocument" WHERE "departmentId" = $1`,
    [sourceDepartment.rows[0].id],
  );

  const sourceStoragePath = process.env.FV_DOCUMENT_STORAGE_PATH;
  assert(
    sourceStoragePath && path.isAbsolute(sourceStoragePath),
    "The source private document directory is unavailable.",
  );
  for (const document of documents.rows) {
    if (document.storageKey) {
      assert(
        /^[0-9a-f-]{36}\.(pdf|jpg|png|webp)$/i.test(document.storageKey),
        "A source document has an invalid storage key.",
      );
      await fs.copyFile(
        path.join(sourceStoragePath, document.storageKey),
        path.join(testStoragePath, document.storageKey),
        fsConstants.COPYFILE_EXCL,
      );
    }

    await target.query(
      `INSERT INTO "VehicleDocument"
        (id, "vehicleRef", "documentType", "departmentId", "originalFilename",
         "storageKey", "contentType", "sizeBytes", "expiryDate", "uploadedAt",
         "uploadedByUserId", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NULL, $11, $12)`,
      [
        document.id,
        document.vehicleRef,
        document.documentType,
        departments.get("OPERATIONS"),
        document.originalFilename,
        document.storageKey,
        document.contentType,
        document.sizeBytes,
        document.expiryDate,
        document.uploadedAt,
        document.createdAt,
        document.updatedAt,
      ],
    );
  }

  return { records: records.rows, documents: documents.rows };
}

function cookieHeader(response) {
  if (typeof response.headers.getSetCookie !== "function") {
    throw new Error("Node.js 24 is required to safely read auth cookies.");
  }

  return response.headers
    .getSetCookie()
    .map((value) => value.split(";", 1)[0])
    .filter(Boolean)
    .join("; ");
}

async function login(account) {
  const response = await fetch(`${TEST_ORIGIN}/api/auth/sign-in/email`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: TEST_ORIGIN,
    },
    body: JSON.stringify({ email: account.email, password: account.password }),
    signal: AbortSignal.timeout(15000),
    cache: "no-store",
  });
  const cookies = cookieHeader(response);
  await response.body?.cancel();
  assert(response.ok && cookies, `Isolated test login failed for ${account.key}.`);
  return cookies;
}

async function request(account, cookies, route, options = {}) {
  const headers = new Headers(options.headers);
  headers.set("Cookie", cookies);
  if (options.body instanceof FormData && !headers.has("Origin")) {
    headers.set("Origin", TEST_ORIGIN);
  }
  return fetch(`${TEST_ORIGIN}${route}`, {
    ...options,
    headers,
    signal: AbortSignal.timeout(30000),
    cache: "no-store",
  });
}

function jsonHeaders() {
  return { "Content-Type": "application/json" };
}

async function runWorkflowTests(accounts, sessions, departments, fixtures) {
  const results = [];
  const writerCookies = sessions.get("workflowWriter");
  const approverCookies = sessions.get("workflowApprover");
  const financeExecutiveCookies = sessions.get("financeExecutive");
  const cfoCookies = sessions.get("finance");
  const moduleUrl = (module) => `/api/workflows?module=${module}`;
  const detailUrl = (id, module) =>
    `/api/workflows/${encodeURIComponent(id)}?module=${module}`;
  const create = (module, body) =>
    request(accounts.workflowWriter, writerCookies, moduleUrl(module), {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify(body),
    });
  const transition = (account, cookies, id, module, status, decisionNote) =>
    request(account, cookies, detailUrl(id, module), {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ status, ...(decisionNote !== undefined ? { decisionNote } : {}) }),
    });
  const json = (response) => response.json();

  const supplierUrl = "/api/suppliers";
  const supplierBody = { departmentId: departments.get("PROCUREMENT"), name: "Isolated supplier", contactName: "Test contact", contactEmail: "supplier@example.test", contactPhone: "", notes: "Initial note" };
  const createSupplier = (account, cookies, body) => request(account, cookies, supplierUrl, { method: "POST", headers: jsonHeaders(), body: JSON.stringify(body) });
  let supplierResponse = await createSupplier(accounts.workflowWriter, writerCookies, supplierBody);
  let supplierPayload = await json(supplierResponse);
  const supplierId = supplierPayload.supplier?.id;
  assert(supplierResponse.status === 201 && supplierId, "Supplier fixture creation failed.");
  recordResult(results, "Supplier is created in assigned department", supplierPayload.supplier.version === 1 && supplierPayload.supplier.active === true);
  supplierResponse = await createSupplier(accounts.workflowWriter, writerCookies, { ...supplierBody, contactEmail: "", contactPhone: "" });
  recordResult(results, "Supplier requires valid contact details", supplierResponse.status === 400);
  supplierResponse = await createSupplier(accounts.workflowWriter, writerCookies, { ...supplierBody, departmentId: departments.get("OPERATIONS") });
  recordResult(results, "Supplier creation requires department membership", supplierResponse.status === 403);
  supplierResponse = await createSupplier(accounts.workflowApprover, approverCookies, supplierBody);
  recordResult(results, "Supplier creation requires manage permission", supplierResponse.status === 403);
  supplierResponse = await request(accounts.ops, sessions.get("ops"), supplierUrl);
  recordResult(results, "Supplier read requires procurement permission", supplierResponse.status === 403);
  supplierResponse = await request(accounts.workflowWriter, writerCookies, `${supplierUrl}/${supplierId}`);
  supplierPayload = await json(supplierResponse);
  recordResult(results, "Supplier creation appears in audit history", supplierResponse.status === 200 && supplierPayload.auditEvents.some((event) => event.action === "CREATE"));
  const supplierUpdate = { name: "Updated supplier", contactName: null, contactEmail: "supplier@example.test", contactPhone: null, notes: "Revised", active: false, version: 1 };
  const updateSupplier = (account, cookies, body) => request(account, cookies, `${supplierUrl}/${supplierId}`, { method: "PATCH", headers: jsonHeaders(), body: JSON.stringify(body) });
  supplierResponse = await updateSupplier(accounts.workflowWriter, writerCookies, supplierUpdate);
  supplierPayload = await json(supplierResponse);
  recordResult(results, "Supplier edit and deactivation persist", supplierResponse.status === 200 && supplierPayload.supplier.version === 2 && supplierPayload.supplier.active === false);
  supplierResponse = await updateSupplier(accounts.workflowWriter, writerCookies, supplierUpdate);
  recordResult(results, "Stale supplier update is rejected", supplierResponse.status === 409);
  supplierResponse = await request(accounts.workflowWriter, writerCookies, `${supplierUrl}/${supplierId}`);
  supplierPayload = await json(supplierResponse);
  recordResult(results, "Supplier update audit contains before and after values", supplierPayload.auditEvents.some((event) => event.changes?.values?.name?.from === "Isolated supplier" && event.changes?.values?.name?.to === "Updated supplier" && event.changes?.values?.active?.to === false));
  supplierResponse = await request(accounts.workflowApprover, approverCookies, `${supplierUrl}/${supplierId}`, { method: "PATCH", headers: jsonHeaders(), body: JSON.stringify({ ...supplierUpdate, version: 2 }) });
  recordResult(results, "Supplier updates require manage permission", supplierResponse.status === 403);
  const otherSupplier = await createSupplier(accounts.workflowWriter, writerCookies, { ...supplierBody, departmentId: departments.get("LOGISTICS") });
  const otherSupplierPayload = await json(otherSupplier);
  assert(otherSupplier.status === 201, "Cross-department supplier fixture creation failed.");
  supplierResponse = await request(accounts.workflowApprover, approverCookies, supplierUrl);
  supplierPayload = await json(supplierResponse);
  recordResult(results, "Supplier list contains only assigned department records", supplierResponse.status === 200 && supplierPayload.suppliers.every((item) => item.departmentId !== departments.get("LOGISTICS")));
  supplierResponse = await request(accounts.workflowApprover, approverCookies, `${supplierUrl}/${otherSupplierPayload.supplier.id}`);
  recordResult(results, "Cross-department supplier detail is concealed", supplierResponse.status === 404);
  supplierResponse = await request(accounts.ops, sessions.get("ops"), `${supplierUrl}/${supplierId}`);
  recordResult(results, "Supplier details reject users without procurement read", supplierResponse.status === 403);
  supplierResponse = await request(accounts.workflowWriter, writerCookies, `${supplierUrl}/${supplierId}`, { method: "PATCH", headers: jsonHeaders(), body: JSON.stringify({ ...supplierUpdate, version: 2, unexpected: true }) });
  recordResult(results, "Supplier updates reject unsupported fields", supplierResponse.status === 400);

  let response = await request(
    accounts.workflowWriter,
    writerCookies,
    moduleUrl("PROCUREMENT"),
  );
  let payload = await json(response);
  recordResult(
    results,
    "Procurement register excludes requests from unassigned departments",
    response.status === 200 &&
      payload.workflows.every(
        (workflow) => workflow.departmentId === departments.get("PROCUREMENT"),
      ) &&
      !payload.workflows.some(
        (workflow) => workflow.id === fixtures.operationsProcurementWorkflowId,
      ),
  );

  const procurementBody = {
    departmentId: departments.get("PROCUREMENT"),
    title: "Test safety equipment",
    description: "Isolated end-to-end procurement workflow.",
    amount: 125000,
    currency: "NGN",
    dueDate: "2026-12-01",
    details: { urgency: "NORMAL", quantity: 5, unit: "units" },
  };
  response = await create("PROCUREMENT", procurementBody);
  payload = await json(response);
  const procurementId = payload.workflow?.id;
  recordResult(
    results,
    "Procurement request validates and creates a draft",
    response.status === 201 &&
      payload.workflow?.workflowType === "PROCUREMENT_REQUEST" &&
      payload.workflow?.status === "DRAFT",
    `status=${response.status}`,
  );
  for (const amount of [0.29, 1.1, 999999999999.99]) {
    response = await create("PROCUREMENT", { ...procurementBody, amount });
    payload = await json(response);
    recordResult(
      results,
      `Procurement stores valid decimal amount ${amount} exactly`,
      response.status === 201 && payload.workflow?.amount === String(amount),
      `status=${response.status}`,
    );
  }
  for (const amount of [0.001, 1.234, 1000000000000]) {
    response = await create("PROCUREMENT", { ...procurementBody, amount });
    recordResult(
      results,
      `Procurement rejects out-of-range or over-precise amount ${amount}`,
      response.status === 400,
      `status=${response.status}`,
    );
  }
  response = await transition(
    accounts.workflowWriter,
    writerCookies,
    procurementId,
    "PROCUREMENT",
    "RECEIVED",
  );
  recordResult(
    results,
    "Procurement lifecycle rejects skipping approval and ordering",
    response.status === 409,
    `status=${response.status}`,
  );
  response = await create("PROCUREMENT", {
    ...procurementBody,
    details: { urgency: "NORMAL", quantity: 0, unit: "units" },
  });
  recordResult(
    results,
    "Procurement validation rejects invalid quantities",
    response.status === 400,
    `status=${response.status}`,
  );
  response = await create("PROCUREMENT", {
    ...procurementBody,
    departmentId: departments.get("OPERATIONS"),
  });
  recordResult(
    results,
    "Procurement creation requires selected-department membership",
    response.status === 403,
    `status=${response.status}`,
  );

  response = await transition(
    accounts.workflowWriter,
    writerCookies,
    procurementId,
    "PROCUREMENT",
    "SUBMITTED",
    "Not an approval",
  );
  recordResult(results, "Non-approval transitions reject decision notes", response.status === 400);
  response = await transition(
    accounts.workflowWriter,
    writerCookies,
    procurementId,
    "PROCUREMENT",
    "SUBMITTED",
  );
  recordResult(results, "Procurement requester can submit a request", response.status === 200);
  response = await transition(
    accounts.workflowWriter,
    writerCookies,
    procurementId,
    "PROCUREMENT",
    "APPROVED",
  );
  recordResult(
    results,
    "Procurement requester cannot approve their own request",
    response.status === 409,
    `status=${response.status}`,
  );
  response = await transition(
    accounts.workflowApprover, approverCookies, procurementId, "PROCUREMENT", "APPROVED", "x".repeat(1001),
  );
  recordResult(results, "Procurement rejects an oversized decision note", response.status === 400);
  response = await transition(
    accounts.workflowApprover,
    approverCookies,
    procurementId,
    "PROCUREMENT",
    "APPROVED",
    "Approved within budget",
  );
  recordResult(
    results,
    "Procurement approval requires an authorized separate member",
    response.status === 200,
    `status=${response.status}`,
  );
  supplierResponse = await createSupplier(accounts.workflowWriter, writerCookies, { ...supplierBody, name: "Order supplier" });
  supplierPayload = await json(supplierResponse);
  assert(supplierResponse.status === 201, "Order supplier fixture creation failed.");
  const orderBody = {
    requestKey: randomUUID(), departmentId: departments.get("PROCUREMENT"),
    supplierId: supplierPayload.supplier.id, requisitionId: procurementId, currency: "NGN", terms: "Payment after verification",
    lines: [{ description: "Test safety equipment", unit: "units", quantity: 5, unitPrice: "12.35" }, { description: "Delivery", unit: "service", quantity: 1, unitPrice: "0.29" }],
  };
  const orderUrl = "/api/purchase-orders";
  const createOrder = (body) => request(accounts.workflowWriter, writerCookies, orderUrl, { method: "POST", headers: jsonHeaders(), body: JSON.stringify(body) });
  response = await createOrder(orderBody);
  payload = await json(response);
  const orderId = payload.order?.id;
  assert(response.status === 201 && orderId, "Purchase order fixture creation failed.");
  const orderBodyLineId = payload.order.lines[0].id;
  const secondOrderLineId = payload.order.lines[1].id;
  recordResult(results, "Order links approved requisition and active supplier and persists exact line prices", payload.order.status === "DRAFT" && payload.order.lines.length === 2 && payload.order.lines[1].unitPrice === "0.29");
  response = await createOrder(orderBody);
  recordResult(results, "Duplicate purchase order submission is rejected", response.status === 409);
  response = await createOrder({ ...orderBody, requestKey: randomUUID(), supplierId: supplierId });
  recordResult(results, "Inactive supplier cannot be used for an order", response.status === 409);
  response = await createOrder({ ...orderBody, requestKey: randomUUID(), supplierId: otherSupplierPayload.supplier.id });
  recordResult(results, "Cross-department supplier cannot be used for an order", response.status === 409);
  response = await createOrder({ ...orderBody, requestKey: randomUUID(), lines: [{ ...orderBody.lines[0], unitPrice: "1.001" }] });
  recordResult(results, "Purchase order rejects excessive price precision", response.status === 400);
  response = await createOrder({ ...orderBody, requestKey: randomUUID(), lines: [{ ...orderBody.lines[0], quantity: 0 }] });
  recordResult(results, "Purchase order rejects invalid quantities", response.status === 400);
  response = await createOrder({ ...orderBody, requestKey: randomUUID(), currency: "USD" });
  recordResult(results, "Purchase order rejects mismatched requisition currency", response.status === 409);
  response = await createOrder({ ...orderBody, requestKey: randomUUID(), lines: [{ description: "Exact estimate", unit: "unit", quantity: 1, unitPrice: "124937.96" }] });
  payload = await json(response);
  const exactOrderId = payload.order?.id;
  recordResult(results, "Cumulative order amount exactly at estimate needs no justification", response.status === 201 && Boolean(exactOrderId));
  assert(exactOrderId, "Exact-estimate order fixture creation failed.");
  const legacyFixtureDb = new Client({ connectionString: TEST_DATABASE_URL });
  await legacyFixtureDb.connect();
  try {
    const changed = await legacyFixtureDb.query(
      `UPDATE "AuditEvent" SET changes = changes::jsonb - 'estimate' - 'cumulativeTotal'
       WHERE "entityType" = 'PurchaseOrder' AND "entityId" = $1 AND action = 'CREATE'`,
      [exactOrderId],
    );
    assert(changed.rowCount === 1, "Could not simulate pre-variance creation audit.");
  } finally {
    await legacyFixtureDb.end();
  }
  const legacyCompetingBody = { ...orderBody, requestKey: randomUUID(), varianceReason: "Additional approved scope", lines: [{ description: "Additional scope", unit: "unit", quantity: 1, unitPrice: "0.01" }] };
  response = await createOrder(legacyCompetingBody);
  payload = await json(response);
  const legacyCompetingId = payload.order?.id;
  assert(response.status === 201 && legacyCompetingId, "Legacy competing order fixture failed.");
  response = await request(accounts.workflowWriter, writerCookies, `${orderUrl}/${exactOrderId}`, { method: "PATCH", headers: jsonHeaders(), body: JSON.stringify({ status: "SUBMITTED" }) });
  recordResult(results, "Legacy order cannot submit when active commitments exceed estimate", response.status === 409);
  response = await request(accounts.workflowWriter, writerCookies, `${orderUrl}/${legacyCompetingId}`, { method: "PATCH", headers: jsonHeaders(), body: JSON.stringify({ status: "CANCELLED" }) });
  assert(response.status === 200, "Legacy competing order cancellation failed.");
  response = await request(accounts.workflowWriter, writerCookies, `${orderUrl}/${exactOrderId}`, { method: "PATCH", headers: jsonHeaders(), body: JSON.stringify({ status: "SUBMITTED" }) });
  recordResult(results, "Legacy order can submit after excess commitment is cancelled", response.status === 200);
  response = await createOrder({ ...legacyCompetingBody, requestKey: randomUUID() });
  payload = await json(response);
  const secondLegacyCompetingId = payload.order?.id;
  assert(response.status === 201 && secondLegacyCompetingId, "Second legacy competing order fixture failed.");
  response = await request(accounts.workflowApprover, approverCookies, `${orderUrl}/${exactOrderId}`, { method: "PATCH", headers: jsonHeaders(), body: JSON.stringify({ status: "APPROVED" }) });
  recordResult(results, "Legacy order cannot be approved when commitments again exceed estimate", response.status === 409);
  response = await request(accounts.workflowWriter, writerCookies, `${orderUrl}/${secondLegacyCompetingId}`, { method: "PATCH", headers: jsonHeaders(), body: JSON.stringify({ status: "CANCELLED" }) });
  assert(response.status === 200, "Second legacy competing order cancellation failed.");
  response = await request(accounts.workflowApprover, approverCookies, `${orderUrl}/${exactOrderId}`, { method: "PATCH", headers: jsonHeaders(), body: JSON.stringify({ status: "APPROVED" }) });
  recordResult(results, "Legacy order can be approved after excess commitment is cancelled", response.status === 200);
  // Use a separate draft to check that cancellation releases its estimate commitment.
  response = await createOrder({ ...orderBody, requestKey: randomUUID(), varianceReason: "Temporary additional scope", lines: [{ description: "Temporary", unit: "unit", quantity: 1, unitPrice: "0.01" }] });
  payload = await json(response);
  const temporaryOrderId = payload.order?.id;
  assert(response.status === 201 && temporaryOrderId, "Temporary order fixture failed.");
  response = await request(accounts.workflowWriter, writerCookies, `${orderUrl}/${temporaryOrderId}`, { method: "PATCH", headers: jsonHeaders(), body: JSON.stringify({ status: "CANCELLED" }) });
  recordResult(results, "Cancelled order releases its estimate commitment", response.status === 200);
  // The legacy order was approved for the boundary test; reject its fixture directly only
  // in this isolated database so the remaining independent cases retain their original budget.
  const resetFixtureDb = new Client({ connectionString: TEST_DATABASE_URL });
  await resetFixtureDb.connect();
  try {
    await resetFixtureDb.query(`UPDATE "PurchaseOrder" SET status = 'REJECTED' WHERE id = $1`, [exactOrderId]);
  } finally {
    await resetFixtureDb.end();
  }
  const varianceOrderBody = { ...orderBody, requestKey: randomUUID(), lines: [{ description: "Variance", unit: "unit", quantity: 1, unitPrice: "125000.00" }] };
  response = await createOrder(varianceOrderBody);
  recordResult(results, "Cumulative order amount above estimate requires justification", response.status === 409);
  response = await createOrder({ ...varianceOrderBody, varianceReason: "  Urgent additional work  " });
  payload = await json(response);
  const varianceOrderId = payload.order?.id;
  recordResult(results, "Justified over-estimate order can be created as a draft", response.status === 201 && payload.order?.varianceReason === "Urgent additional work");
  assert(varianceOrderId, "Justified order fixture creation failed.");
  response = await request(accounts.workflowWriter, writerCookies, `${orderUrl}/${varianceOrderId}`);
  payload = await json(response);
  recordResult(results, "Variance audit records estimate, cumulative total and justification", payload.order?.requisition?.amount === "125000" && payload.auditEvents?.some((event) => event.changes?.varianceReason === "Urgent additional work" && event.changes?.cumulativeTotal === "125062.04"));
  response = await request(accounts.workflowWriter, writerCookies, `${orderUrl}/${varianceOrderId}`, { method: "PATCH", headers: jsonHeaders(), body: JSON.stringify({ status: "SUBMITTED" }) });
  recordResult(results, "Justified variance still requires separate order approval", response.status === 200);
  response = await request(accounts.workflowWriter, writerCookies, `${orderUrl}/${varianceOrderId}`, { method: "PATCH", headers: jsonHeaders(), body: JSON.stringify({ status: "APPROVED" }) });
  recordResult(results, "Requester cannot self-approve a variance", response.status === 409);
  response = await request(accounts.workflowApprover, approverCookies, `${orderUrl}/${varianceOrderId}`, { method: "PATCH", headers: jsonHeaders(), body: JSON.stringify({ status: "REJECTED", decisionNote: "Not approved" }) });
  recordResult(results, "Independent approver can reject a variance", response.status === 200);
  const competingBodies = [0, 1].map(() => ({ ...orderBody, requestKey: randomUUID(), lines: [{ description: "Concurrent order", unit: "unit", quantity: 1, unitPrice: "100000.00" }] }));
  const competingOrders = await Promise.all(competingBodies.map(createOrder));
  recordResult(results, "Concurrent orders cannot both exceed estimate without justification", competingOrders.map((item) => item.status).sort().join(",") === "201,409");
  response = await createOrder({ ...varianceOrderBody, requestKey: randomUUID(), varianceReason: "Approved emergency procurement" });
  payload = await json(response);
  const approvedVarianceId = payload.order?.id;
  assert(approvedVarianceId, "Approved variance fixture creation failed.");
  response = await request(accounts.workflowWriter, writerCookies, `${orderUrl}/${approvedVarianceId}`, { method: "PATCH", headers: jsonHeaders(), body: JSON.stringify({ status: "SUBMITTED" }) });
  assert(response.status === 200, "Approved variance fixture submission failed.");
  response = await request(accounts.workflowApprover, approverCookies, `${orderUrl}/${approvedVarianceId}`, { method: "PATCH", headers: jsonHeaders(), body: JSON.stringify({ status: "APPROVED", decisionNote: "Reviewed variance" }) });
  recordResult(results, "Independent approver can approve a justified variance", response.status === 200);
  const orderDetail = `${orderUrl}/${orderId}`;
  const orderTransition = (account, cookies, status, decisionNote) => request(account, cookies, orderDetail, { method: "PATCH", headers: jsonHeaders(), body: JSON.stringify({ status, ...(decisionNote ? { decisionNote } : {}) }) });
  const deliveriesUrl = `${orderDetail}/deliveries`;
  const deliveryBody = { requestKey: randomUUID(), reference: " supplier-note-1 ", expectedDate: "2026-12-01" };
  const deliveryCreate = (account, cookies, body) => request(account, cookies, deliveriesUrl, { method: "POST", headers: jsonHeaders(), body: JSON.stringify(body) });
  response = await deliveryCreate(accounts.workflowWriter, writerCookies, deliveryBody);
  recordResult(results, "Delivery scheduling requires an approved order", response.status === 409);
  response = await orderTransition(accounts.workflowWriter, writerCookies, "APPROVED");
  recordResult(results, "Purchase order cannot skip submission", response.status === 409);
  response = await orderTransition(accounts.workflowWriter, writerCookies, "SUBMITTED");
  recordResult(results, "Purchase order creator can submit", response.status === 200);
  response = await orderTransition(accounts.workflowWriter, writerCookies, "APPROVED");
  recordResult(results, "Purchase order creator cannot approve own order", response.status === 409);
  response = await orderTransition(accounts.workflowApprover, approverCookies, "APPROVED", "Approved order");
  recordResult(results, "Separate authorized member approves purchase order", response.status === 200);
  response = await orderTransition(accounts.workflowApprover, approverCookies, "APPROVED");
  recordResult(results, "Duplicate purchase order approval is rejected", response.status === 409);
  response = await deliveryCreate(accounts.workflowApprover, approverCookies, deliveryBody);
  recordResult(results, "Delivery scheduling requires procurement management", response.status === 403);
  response = await deliveryCreate(accounts.workflowWriter, writerCookies, { ...deliveryBody, expectedDate: "2026-02-30" });
  recordResult(results, "Delivery rejects invalid calendar dates", response.status === 400);
  const concurrentDelivery = await Promise.all([deliveryCreate(accounts.workflowWriter, writerCookies, deliveryBody), deliveryCreate(accounts.workflowWriter, writerCookies, deliveryBody)]);
  recordResult(results, "Concurrent duplicate delivery scheduling creates only one record", concurrentDelivery.map((item) => item.status).sort().join(",") === "201,409");
  payload = await json(concurrentDelivery.find((item) => item.status === 201));
  const deliveryId = payload.delivery?.id;
  assert(deliveryId && payload.delivery.reference === "SUPPLIER-NOTE-1", "Delivery fixture creation failed.");
  response = await deliveryCreate(accounts.workflowWriter, writerCookies, { ...deliveryBody, requestKey: randomUUID(), reference: "Supplier-Note-1" });
  recordResult(results, "Duplicate supplier delivery reference is rejected ignoring case", response.status === 409);
  const deliveryUpdate = (body) => request(accounts.workflowWriter, writerCookies, `${deliveriesUrl}/${deliveryId}`, { method: "PATCH", headers: jsonHeaders(), body: JSON.stringify(body) });
  response = await deliveryUpdate({ version: 1, status: "ARRIVED" });
  recordResult(results, "Delivery arrival requires an actual date", response.status === 400);
  response = await deliveryUpdate({ version: 1, status: "EXPECTED", expectedDate: "2026-12-02" });
  recordResult(results, "Expected delivery can be rescheduled", response.status === 200);
  response = await deliveryUpdate({ version: 1, status: "ARRIVED", actualDate: "2026-12-03" });
  recordResult(results, "Stale delivery update is rejected", response.status === 409);
  response = await deliveryUpdate({ version: 2, status: "ARRIVED", actualDate: "2026-12-03" });
  recordResult(results, "Delivery arrival persists its actual date", response.status === 200);
  response = await deliveryUpdate({ version: 3, status: "CANCELLED" });
  recordResult(results, "Arrived deliveries cannot be cancelled", response.status === 409);
  const receiptsUrl = `${orderDetail}/receipts`;
  const receiptBody = { requestKey: randomUUID(), reference: "GRN-TEST-1", deliveryId, receivedDate: "2026-12-03", lines: [{ orderLineId: orderBodyLineId, accepted: 2, rejected: 1, discrepancy: "Damaged" }] };
  const receiptCreate = (account, cookies, body) => request(account, cookies, receiptsUrl, { method: "POST", headers: jsonHeaders(), body: JSON.stringify(body) });
  response = await receiptCreate(accounts.workflowApprover, approverCookies, receiptBody);
  recordResult(results, "Goods receipts require procurement management", response.status === 403);
  response = await receiptCreate(accounts.workflowWriter, writerCookies, { ...receiptBody, receivedDate: "2026-12-02" });
  recordResult(results, "Goods receipt cannot precede delivery arrival", response.status === 409);
  response = await receiptCreate(accounts.workflowWriter, writerCookies, { ...receiptBody, lines: [{ ...receiptBody.lines[0], discrepancy: "" }] });
  recordResult(results, "Rejected goods require a discrepancy reason", response.status === 400);
  response = await receiptCreate(accounts.workflowWriter, writerCookies, { ...receiptBody, lines: [{ ...receiptBody.lines[0], orderLineId: randomUUID() }] });
  recordResult(results, "Receipt lines must belong to the purchase order", response.status === 409);
  response = await receiptCreate(accounts.workflowWriter, writerCookies, receiptBody);
  payload = await json(response);
  recordResult(results, "Partial receipt stores accepted and rejected quantities", response.status === 201 && payload.receipt?.lines?.[0]?.accepted === 2 && payload.receipt?.lines?.[0]?.rejected === 1);
  const firstReceiptId = payload.receipt?.id;
  assert(firstReceiptId, "Goods receipt fixture creation failed.");
  response = await receiptCreate(accounts.workflowWriter, writerCookies, receiptBody);
  recordResult(results, "Duplicate goods receipt submission is rejected", response.status === 409);
  response = await receiptCreate(accounts.workflowWriter, writerCookies, { ...receiptBody, requestKey: randomUUID(), reference: "grn-test-1" });
  recordResult(results, "Duplicate goods receipt reference is rejected ignoring case", response.status === 409);
  const concurrentReceipts = [1, 2].map((n) => ({ ...receiptBody, requestKey: randomUUID(), reference: `GRN-CONCURRENT-${n}`, lines: [{ orderLineId: orderBodyLineId, accepted: 2, rejected: 0 }] }));
  const receiptResults = await Promise.all(concurrentReceipts.map((body) => receiptCreate(accounts.workflowWriter, writerCookies, body)));
  recordResult(results, "Concurrent receipts cannot over-receive outstanding quantities", receiptResults.map((item) => item.status).sort().join(",") === "201,409");
  const concurrentReceiptId = (await json(receiptResults.find((item) => item.status === 201))).receipt.id;
  response = await receiptCreate(accounts.workflowWriter, writerCookies, { ...receiptBody, requestKey: randomUUID(), reference: "GRN-FINAL", lines: [{ orderLineId: orderBodyLineId, accepted: 1, rejected: 0 }] });
  recordResult(results, "Rejected goods remain outstanding and may be replaced", response.status === 201);
  response = await receiptCreate(accounts.workflowWriter, writerCookies, { ...receiptBody, requestKey: randomUUID(), reference: "GRN-EXCESS", lines: [{ orderLineId: orderBodyLineId, accepted: 1, rejected: 0 }] });
  recordResult(results, "Receipt rejects quantities beyond completed order line", response.status === 409);
  const correctionUrl = `${receiptsUrl}/${firstReceiptId}`;
  const correctionBody = { version: 1, reason: "Inspection count corrected", lines: [{ orderLineId: orderBodyLineId, accepted: 1, rejected: 2, discrepancy: "Two damaged" }] };
  const correctReceipt = (account, cookies, body) => request(account, cookies, correctionUrl, { method: "PATCH", headers: jsonHeaders(), body: JSON.stringify(body) });
  response = await correctReceipt(accounts.workflowWriter, writerCookies, correctionBody);
  recordResult(results, "Receipt correction requires separate approval permission", response.status === 403);
  const creatorFixtureDb = new Client({ connectionString: TEST_DATABASE_URL });
  await creatorFixtureDb.connect();
  try {
    await creatorFixtureDb.query('UPDATE "GoodsReceipt" SET "createdByUserId" = $1 WHERE id = $2', [accounts.workflowApprover.id, firstReceiptId]);
    response = await correctReceipt(accounts.workflowApprover, approverCookies, correctionBody);
    recordResult(results, "Receipt creator cannot correct their own receipt even with approval permission", response.status === 409);
  } finally {
    await creatorFixtureDb.query('UPDATE "GoodsReceipt" SET "createdByUserId" = $1 WHERE id = $2', [accounts.workflowWriter.id, firstReceiptId]);
    await creatorFixtureDb.end();
  }
  response = await correctReceipt(accounts.workflowApprover, approverCookies, { ...correctionBody, reason: "" });
  recordResult(results, "Receipt correction requires a reason", response.status === 400);
  response = await correctReceipt(accounts.workflowApprover, approverCookies, { ...correctionBody, lines: [{ ...correctionBody.lines[0], accepted: 3 }] });
  recordResult(results, "Receipt correction cannot over-accept the order", response.status === 409);
  const concurrentCorrections = await Promise.all([correctReceipt(accounts.workflowApprover, approverCookies, correctionBody), correctReceipt(accounts.workflowApprover, approverCookies, correctionBody)]);
  recordResult(results, "Concurrent receipt corrections reject stale versions", concurrentCorrections.map((item) => item.status).sort().join(",") === "200,409");
  response = await correctReceipt(accounts.workflowApprover, approverCookies, { version: 2, reason: "Restore verified inspection count", lines: [{ orderLineId: orderBodyLineId, accepted: 2, rejected: 1, discrepancy: "Damaged" }] });
  recordResult(results, "Authorised correction restores accepted quantity", response.status === 200);
  response = await correctReceipt(accounts.workflowApprover, approverCookies, { version: 3, reason: "Add missing service line", lines: [{ orderLineId: orderBodyLineId, accepted: 2, rejected: 1, discrepancy: "Damaged" }, { orderLineId: secondOrderLineId, accepted: 1, rejected: 0 }] });
  recordResult(results, "Receipt correction can add an order line", response.status === 200);
  response = await correctReceipt(accounts.workflowApprover, approverCookies, { version: 4, reason: "Remove incorrect service line", lines: [{ orderLineId: orderBodyLineId, accepted: 2, rejected: 1, discrepancy: "Damaged" }] });
  recordResult(results, "Receipt correction can remove an order line", response.status === 200);
  response = await correctReceipt(accounts.workflowApprover, approverCookies, { version: 5, reason: "Invalid line", lines: [{ orderLineId: randomUUID(), accepted: 1, rejected: 0 }] });
  recordResult(results, "Correction cannot add a line from another order", response.status === 409);
  const concurrentReversals = await Promise.all([correctReceipt(accounts.workflowApprover, approverCookies, { version: 5, reason: "Supplier note invalid", reverse: true }), correctReceipt(accounts.workflowApprover, approverCookies, { version: 5, reason: "Supplier note invalid", reverse: true })]);
  recordResult(results, "Concurrent receipt reversals produce one reversal", concurrentReversals.map((item) => item.status).sort().join(",") === "200,409");
  response = await correctReceipt(accounts.workflowApprover, approverCookies, { version: 6, reason: "Duplicate reversal", reverse: true });
  recordResult(results, "A reversed receipt cannot be reversed twice", response.status === 409);
  response = await receiptCreate(accounts.workflowWriter, writerCookies, { ...receiptBody, requestKey: randomUUID(), reference: "GRN-REPLACEMENT", lines: [{ orderLineId: orderBodyLineId, accepted: 2, rejected: 0 }] });
  recordResult(results, "Reversal releases accepted quantities for replacement receipts", response.status === 201);
  const replacementReceiptId = (await json(response)).receipt.id;
  response = await request(accounts.workflowWriter, writerCookies, orderDetail);
  payload = await json(response);
  recordResult(results, "Purchase order history records approval decision", payload.auditEvents?.some((event) => event.action === "APPROVAL" && event.changes?.decisionNote === "Approved order"));
  recordResult(results, "Delivery detail and audit record expected and actual dates", payload.order?.deliveries?.some((item) => item.id === deliveryId && item.status === "ARRIVED" && item.expectedDate.startsWith("2026-12-02") && item.actualDate.startsWith("2026-12-03")) && payload.auditEvents?.some((event) => event.action === "DELIVERY_UPDATE" && event.changes?.after?.actualDate === "2026-12-03"));
  recordResult(results, "Goods receipts and discrepancies appear in order audit", payload.order?.receipts?.length === 4 && payload.auditEvents?.some((event) => event.action === "GOODS_RECEIPT_CREATE" && event.changes?.lines?.some((line) => line.discrepancy === "Damaged")));
  recordResult(results, "Receipt corrections retain before, after and reason in audit", payload.auditEvents?.some((event) => event.action === "GOODS_RECEIPT_CORRECTION" && event.changes?.reason === "Inspection count corrected" && event.changes?.before?.lines?.[0]?.accepted === 2 && event.changes?.after?.lines?.[0]?.accepted === 1));
  recordResult(results, "Reversal preserves original lines and audit history", payload.order?.receipts?.some((item) => item.id === firstReceiptId && item.reversedAt && item.lines.length === 1) && payload.auditEvents?.some((event) => event.action === "GOODS_RECEIPT_REVERSAL" && event.changes?.before?.lines?.[0]?.accepted === 2));
  const invoiceUrl = `${orderDetail}/invoices`;
  const invoiceBody = { requestKey: randomUUID(), invoiceNumber: " Invoice-1 ", invoiceDate: "2026-12-04", currency: "NGN", amount: "24.70", lines: [{ orderLineId: orderBodyLineId, quantity: 2, unitPrice: "12.35" }] };
  const registerInvoice = (account, cookies, body) => request(account, cookies, invoiceUrl, { method: "POST", headers: jsonHeaders(), body: JSON.stringify(body) });
  response = await registerInvoice(accounts.workflowApprover, approverCookies, invoiceBody);
  recordResult(results, "Invoice registration requires procurement management", response.status === 403);
  response = await registerInvoice(accounts.ops, sessions.get("ops"), invoiceBody);
  recordResult(results, "Invoice registration requires procurement read permission", response.status === 403);
  response = await registerInvoice(accounts.workflowWriter, writerCookies, { ...invoiceBody, amount: "24.71" });
  recordResult(results, "Invoice total must exactly match its lines", response.status === 400);
  response = await registerInvoice(accounts.workflowWriter, writerCookies, { ...invoiceBody, lines: [{ ...invoiceBody.lines[0], orderLineId: randomUUID() }] });
  recordResult(results, "Invoice lines must belong to the order", response.status === 409);
  response = await registerInvoice(accounts.workflowWriter, writerCookies, invoiceBody);
  payload = await json(response);
  recordResult(results, "Partial invoice is registered awaiting review", response.status === 201 && payload.invoice?.invoiceNumber === "INVOICE-1" && payload.invoice?.status === "AWAITING_REVIEW" && payload.invoice?.discrepancies?.length === 0);
  response = await registerInvoice(accounts.workflowWriter, writerCookies, invoiceBody);
  recordResult(results, "Repeated invoice submission is rejected", response.status === 409);
  response = await registerInvoice(accounts.workflowWriter, writerCookies, { ...invoiceBody, requestKey: randomUUID(), invoiceNumber: "invoice-1" });
  recordResult(results, "Supplier invoice number is unique ignoring case and whitespace", response.status === 409);
  for (const receiptId of [replacementReceiptId, concurrentReceiptId]) {
    response = await request(accounts.workflowApprover, approverCookies, `${receiptsUrl}/${receiptId}`, { method: "PATCH", headers: jsonHeaders(), body: JSON.stringify({ version: 1, reason: "Test invoice match recalculation", reverse: true }) });
    assert(response.status === 200, "Invoice recalculation receipt reversal fixture failed.");
  }
  response = await request(accounts.workflowWriter, writerCookies, orderDetail);
  payload = await json(response);
  recordResult(results, "Receipt reversal places an invoice with insufficient accepted goods on hold", payload.order.invoices[0]?.status === "ON_HOLD" && payload.auditEvents.some((event) => event.action === "SUPPLIER_INVOICE_MATCH_RECALCULATED" && event.changes?.after?.status === "ON_HOLD"));
  response = await receiptCreate(accounts.workflowWriter, writerCookies, { ...receiptBody, requestKey: randomUUID(), reference: "GRN-REPLACE-RECALCULATE", lines: [{ orderLineId: orderBodyLineId, accepted: 4, rejected: 0 }] });
  assert(response.status === 201, "Invoice recalculation replacement receipt fixture failed.");
  response = await request(accounts.workflowWriter, writerCookies, orderDetail);
  payload = await json(response);
  recordResult(results, "Replacement goods restore invoice to awaiting review", payload.order.invoices[0]?.status === "AWAITING_REVIEW" && payload.order.invoices[0]?.discrepancies.length === 0);
  const concurrentInvoices = await Promise.all([1, 2].map((n) => registerInvoice(accounts.workflowWriter, writerCookies, { ...invoiceBody, requestKey: randomUUID(), invoiceNumber: `CONCURRENT-${n}`, amount: "24.70" })));
  const concurrentPayloads = await Promise.all(concurrentInvoices.map(json));
  recordResult(results, "Concurrent partial invoices serialize and excess quantity is held", concurrentInvoices.every((item) => item.status === 201) && concurrentPayloads.map((item) => item.invoice?.status).sort().join(",") === "AWAITING_REVIEW,ON_HOLD");
  response = await request(accounts.workflowWriter, writerCookies, orderDetail);
  payload = await json(response);
  recordResult(results, "Cumulative over-invoicing puts all competing invoices on hold", payload.order.invoices.length === 3 && payload.order.invoices.every((item) => item.status === "ON_HOLD"));
  response = await registerInvoice(accounts.workflowWriter, writerCookies, { ...invoiceBody, requestKey: randomUUID(), invoiceNumber: "PRICE-CURRENCY", currency: "USD", amount: "25.00", lines: [{ orderLineId: orderBodyLineId, quantity: 2, unitPrice: "12.50" }] });
  payload = await json(response);
  recordResult(results, "Invoice price, currency and quantity discrepancies place it on hold", response.status === 201 && payload.invoice?.status === "ON_HOLD" && payload.invoice.discrepancies.length >= 3);
  response = await request(accounts.workflowWriter, writerCookies, orderDetail);
  payload = await json(response);
  recordResult(results, "Invoice registration and discrepancies are visible in order history", payload.order?.invoices?.length === 4 && payload.auditEvents?.some((event) => event.action === "SUPPLIER_INVOICE_REGISTER" && event.changes?.invoiceNumber === "PRICE-CURRENCY" && event.changes?.discrepancies?.length >= 3));
  response = await request(accounts.ops, sessions.get("ops"), orderUrl);
  recordResult(results, "Purchase order read requires procurement permission", response.status === 403);
  response = await createOrder({ ...orderBody, requestKey: randomUUID(), requisitionId: fixtures.operationsProcurementWorkflowId });
  recordResult(results, "Purchase order cannot use cross-department or unapproved requisition", response.status === 409);
  for (const status of ["ORDERED", "RECEIVED"]) {
    response = await transition(
      accounts.workflowWriter,
      writerCookies,
      procurementId,
      "PROCUREMENT",
      status,
    );
  }
  payload = await json(response);
  recordResult(
    results,
    "Procurement request completes the ordered and received lifecycle",
    response.status === 200 && payload.workflow?.status === "RECEIVED",
  );
  response = await request(
    accounts.workflowWriter,
    writerCookies,
    detailUrl(procurementId, "PROCUREMENT"),
  );
  payload = await json(response);
  recordResult(
    results,
    "Procurement details include creation and approval audit history",
    response.status === 200 &&
      payload.auditEvents.some((event) => event.action === "CREATE") &&
      payload.auditEvents.some((event) =>
        event.action === "APPROVAL" &&
        event.changes?.decisionNote === "Approved within budget"),
  );

  const financeBody = {
    departmentId: departments.get("FINANCE"),
    title: "Test supplier invoice",
    description: "Isolated payment approval workflow.",
    counterparty: "Test supplier",
    amount: 48500.75,
    currency: "NGN",
    dueDate: "2026-11-30",
    details: {
      invoiceReference: `INV-${randomUUID().slice(0, 8)}`,
      costCentre: "OPS-TEST",
    },
  };
  response = await create("FINANCE", financeBody);
  payload = await json(response);
  const financeId = payload.workflow?.id;
  recordResult(
    results,
    "Finance payment validates payee and invoice details",
    response.status === 201 &&
      payload.workflow?.workflowType === "FINANCE_PAYMENT" &&
      payload.workflow?.status === "DRAFT",
    `status=${response.status}`,
  );
  for (const amount of [1.15, 0.29]) {
    response = await create("FINANCE", { ...financeBody, amount });
    payload = await json(response);
    recordResult(
      results,
      `Finance stores valid decimal amount ${amount} exactly`,
      response.status === 201 && payload.workflow?.amount === String(amount),
      `status=${response.status}`,
    );
  }
  response = await create("FINANCE", { ...financeBody, amount: 1.001 });
  recordResult(
    results,
    "Finance rejects an amount with more than two decimal places",
    response.status === 400,
    `status=${response.status}`,
  );
  response = await create("FINANCE", { ...financeBody, amount: -1 });
  recordResult(
    results,
    "Finance rejects an invalid payment amount",
    response.status === 400,
    `status=${response.status}`,
  );
  response = await create("FINANCE", { ...financeBody, title: "Payment rejection test" });
  payload = await json(response);
  const rejectedFinanceId = payload.workflow?.id;
  response = await transition(accounts.workflowWriter, writerCookies, rejectedFinanceId, "FINANCE", "SUBMITTED");
  assert(response.status === 200, "Could not submit the rejection test payment.");
  response = await transition(
    accounts.workflowApprover, approverCookies, rejectedFinanceId, "FINANCE", "REJECTED",
    "  Invoice requires correction  ",
  );
  recordResult(results, "Finance approver can reject a payment with a decision note", response.status === 200);
  response = await request(accounts.workflowWriter, writerCookies, detailUrl(rejectedFinanceId, "FINANCE"));
  payload = await json(response);
  recordResult(
    results,
    "Finance rejection note is trimmed and persisted in audit history",
    response.status === 200 && payload.auditEvents.some(
      (event) => event.action === "APPROVAL" && event.changes?.decisionNote === "Invoice requires correction",
    ),
  );
  response = await transition(
    accounts.workflowWriter,
    writerCookies,
    financeId,
    "FINANCE",
    "SUBMITTED",
  );
  recordResult(results, "Finance requester can submit a payment", response.status === 200);
  response = await transition(
    accounts.workflowWriter,
    writerCookies,
    financeId,
    "FINANCE",
    "APPROVED",
  );
  recordResult(
    results,
    "Finance requester cannot approve their own payment",
    response.status === 409,
    `status=${response.status}`,
  );
  response = await transition(
    accounts.workflowApprover,
    approverCookies,
    financeId,
    "FINANCE",
    "APPROVED",
  );
  recordResult(
    results,
    "Finance approval requires delegated permission and membership",
    response.status === 200,
    `status=${response.status}`,
  );
  response = await transition(
    accounts.workflowApprover,
    approverCookies,
    financeId,
    "FINANCE",
    "PAID",
  );
  payload = await json(response);
  recordResult(
    results,
    "Finance approval releases a payment before reconciliation",
    response.status === 200 && payload.workflow?.status === "PAID",
  );
  response = await transition(
    accounts.workflowApprover,
    approverCookies,
    financeId,
    "FINANCE",
    "RECONCILED",
  );
  payload = await json(response);
  recordResult(
    results,
    "Finance payment is paid and reconciled with recorded transitions",
    response.status === 200 && payload.workflow?.status === "RECONCILED",
  );

  response = await request(
    accounts.financeExecutive,
    financeExecutiveCookies,
    moduleUrl("FINANCE"),
  );
  payload = await json(response);
  recordResult(
    results,
    "Finance read-all permission exposes only finance workflow records",
    response.status === 200 &&
      payload.workflows.some((workflow) => workflow.id === financeId) &&
      payload.workflows.every(
        (workflow) => workflow.workflowType === "FINANCE_PAYMENT",
      ) &&
      payload.canManage === false,
  );
  response = await request(
    accounts.financeExecutive,
    financeExecutiveCookies,
    detailUrl(financeId, "FINANCE"),
  );
  payload = await json(response);
  recordResult(
    results,
    "Finance oversight can read audit history without receiving write authority",
    response.status === 200 &&
      payload.auditEvents.some((event) => event.action === "APPROVAL") &&
      payload.canManage === false &&
      payload.canApprove === false,
  );
  response = await transition(
    accounts.financeExecutive,
    financeExecutiveCookies,
    financeId,
    "FINANCE",
    "PAID",
  );
  recordResult(
    results,
    "Finance read-all permission cannot update records without membership",
    response.status === 404,
    `status=${response.status}`,
  );
  response = await request(
    accounts.financeExecutive,
    financeExecutiveCookies,
    moduleUrl("PROCUREMENT"),
  );
  recordResult(
    results,
    "Finance read-all permission does not grant Procurement access",
    response.status === 403,
    `status=${response.status}`,
  );
  response = await request(
    accounts.finance,
    cfoCookies,
    moduleUrl("FINANCE"),
  );
  payload = await json(response);
  recordResult(
    results,
    "CFO read-all and finance-management roles do not imply department membership",
    response.status === 200 &&
      payload.workflows.some((workflow) => workflow.id === financeId) &&
      payload.canCreate === false &&
      payload.canManage === false &&
      payload.canApprove === false,
  );
  response = await transition(
    accounts.finance,
    cfoCookies,
    financeId,
    "FINANCE",
    "PAID",
  );
  recordResult(
    results,
    "CFO finance-wide read and approval roles cannot update without membership",
    response.status === 404,
    `status=${response.status}`,
  );
  response = await request(
    accounts.board,
    sessions.get("board"),
    moduleUrl("PROCUREMENT"),
  );
  recordResult(
    results,
    "Executive operational read grants do not grant Procurement workflow access",
    response.status === 403,
    `status=${response.status}`,
  );

  const fleetBody = {
    departmentId: departments.get("LOGISTICS"),
    title: "Test vehicle inspection",
    description: "Isolated fleet maintenance lifecycle.",
    counterparty: "FV-04",
    amount: 12000,
    currency: "NGN",
    dueDate: "2026-11-20",
    details: { maintenanceType: "INSPECTION", odometerKm: 125000 },
  };
  response = await create("FLEET", fleetBody);
  payload = await json(response);
  const fleetId = payload.workflow?.id;
  recordResult(
    results,
    "Fleet maintenance validates vehicle and service details",
    response.status === 201 &&
      payload.workflow?.workflowType === "FLEET_MAINTENANCE" &&
      payload.workflow?.status === "OPEN",
    `status=${response.status}`,
  );
  for (const status of ["IN_PROGRESS", "COMPLETED"]) {
    response = await transition(
      accounts.workflowWriter,
      writerCookies,
      fleetId,
      "FLEET",
      status,
    );
  }
  payload = await json(response);
  recordResult(
    results,
    "Fleet maintenance completes its work-order lifecycle",
    response.status === 200 && payload.workflow?.status === "COMPLETED",
  );
  response = await request(
    accounts.workflowWriter,
    writerCookies,
    detailUrl(fleetId, "FLEET"),
  );
  payload = await json(response);
  recordResult(
    results,
    "Fleet maintenance records creation and completion in its audit history",
    response.status === 200 &&
      payload.auditEvents.some((event) => event.action === "CREATE") &&
      payload.auditEvents.some((event) => event.action === "STATUS_CHANGE"),
  );

  const leaveBody = {
    departmentId: departments.get("HR"),
    title: "Annual leave request",
    description: "Isolated HR leave request.",
    details: {
      leaveType: "ANNUAL",
      startDate: "2026-12-10",
      endDate: "2026-12-15",
    },
  };
  response = await create("HR", leaveBody);
  payload = await json(response);
  const leaveId = payload.workflow?.id;
  recordResult(
    results,
    "HR leave request validates date range and records its requester",
    response.status === 201 && payload.workflow?.status === "SUBMITTED",
    `status=${response.status}`,
  );
  response = await create("HR", {
    ...leaveBody,
    details: { ...leaveBody.details, endDate: "2026-12-09" },
  });
  recordResult(
    results,
    "HR rejects leave requests ending before their start date",
    response.status === 400,
    `status=${response.status}`,
  );
  response = await transition(
    accounts.workflowWriter,
    writerCookies,
    leaveId,
    "HR",
    "APPROVED",
  );
  recordResult(
    results,
    "HR requester cannot approve their own leave request",
    response.status === 409,
    `status=${response.status}`,
  );
  response = await transition(
    accounts.workflowApprover,
    approverCookies,
    leaveId,
    "HR",
    "APPROVED",
  );
  recordResult(
    results,
    "HR leave request is approved by a separate authorized member",
    response.status === 200,
    `status=${response.status}`,
  );
  response = await request(
    accounts.workflowWriter,
    writerCookies,
    detailUrl(leaveId, "HR"),
  );
  payload = await json(response);
  recordResult(
    results,
    "HR leave approval is retained in its audit history",
    response.status === 200 &&
      payload.auditEvents.some((event) => event.action === "CREATE") &&
      payload.auditEvents.some((event) => event.action === "APPROVAL"),
  );

  const incidentBody = {
    departmentId: departments.get("HSE"),
    title: "Test equipment spill",
    description: "Isolated incident response workflow.",
    details: {
      incidentDate: "2026-11-08",
      severity: "MEDIUM",
      location: "Test yard",
      correctiveAction: "Area isolated and cleanup initiated.",
    },
  };
  response = await create("HSE", incidentBody);
  payload = await json(response);
  const incidentId = payload.workflow?.id;
  recordResult(
    results,
    "HSE incident validates severity, location, and corrective action",
    response.status === 201 &&
      payload.workflow?.workflowType === "HSE_INCIDENT" &&
      payload.workflow?.status === "OPEN",
    `status=${response.status}`,
  );
  for (const status of ["UNDER_REVIEW", "CONTAINED", "CLOSED"]) {
    response = await transition(
      accounts.workflowWriter,
      writerCookies,
      incidentId,
      "HSE",
      status,
    );
  }
  payload = await json(response);
  recordResult(
    results,
    "HSE corrective-action lifecycle closes successfully",
    response.status === 200 && payload.workflow?.status === "CLOSED",
  );
  response = await request(
    accounts.workflowWriter,
    writerCookies,
    detailUrl(incidentId, "HSE"),
  );
  payload = await json(response);
  recordResult(
    results,
    "HSE incident exposes its creation and corrective-action audit trail",
    response.status === 200 &&
      payload.auditEvents.some((event) => event.action === "CREATE") &&
      payload.auditEvents.some((event) => event.action === "STATUS_CHANGE"),
  );
  response = await request(
    accounts.ops,
    sessions.get("ops"),
    detailUrl(incidentId, "HSE"),
  );
  recordResult(
    results,
    "Cross-department HSE ID is concealed from an operations member",
    response.status === 404,
    `status=${response.status}`,
  );

  return results;
}

function uploadForm(departmentId, vehicleRef, documentType, content) {
  const form = new FormData();
  form.append("departmentId", departmentId);
  form.append("vehicleRef", vehicleRef);
  form.append("documentType", documentType);
  form.append("expiryDate", "");
  form.append(
    "file",
    new Blob([content], { type: "application/pdf" }),
    "isolation-test.pdf",
  );
  return form;
}

async function runTests(accounts, fixtures, departments) {
  const results = [];
  const sessions = new Map();
  let logins = 0;

  for (const [key, account] of Object.entries(accounts)) {
    if (logins > 0) await new Promise((resolve) => setTimeout(resolve, LOGIN_DELAY_MS));
    sessions.set(key, await login(account));
    logins += 1;
  }

  const opsCookies = sessions.get("ops");
  const unassignedCookies = sessions.get("unassigned");
  const multiCookies = sessions.get("multi");
  const boardCookies = sessions.get("board");
  const cooCookies = sessions.get("coo");
  const readerCookies = sessions.get("reader");
  const financeCookies = sessions.get("finance");
  const projectReaderCookies = sessions.get("projectReader");

  let projectResponse = await request(
    accounts.ops,
    opsCookies,
    "/api/projects",
  );
  let projectPayload = await projectResponse.json();
  recordResult(
    results,
    "Project reader sees only projects in assigned departments",
    projectResponse.status === 200 &&
      projectPayload.projects.length === 0 &&
      projectPayload.canManage === true,
    `count=${projectPayload.projects.length}`,
  );

  projectResponse = await request(
    accounts.unassigned,
    unassignedCookies,
    "/api/projects",
  );
  projectPayload = await projectResponse.json();
  recordResult(
    results,
    "Unmapped project manager receives no project data",
    projectResponse.status === 200 && projectPayload.projects.length === 0,
    `count=${projectPayload.projects.length}`,
  );

  projectResponse = await request(
    accounts.reader,
    readerCookies,
    "/api/projects",
  );
  recordResult(
    results,
    "Project access requires the projects.read permission",
    projectResponse.status === 403,
    `status=${projectResponse.status}`,
  );

  projectResponse = await request(
    accounts.board,
    boardCookies,
    "/api/projects",
  );
  projectPayload = await projectResponse.json();
  recordResult(
    results,
    "Board executive can read cross-department projects without membership",
    projectResponse.status === 200 &&
      projectPayload.projects.some(
        (project) => project.id === fixtures.financeProjectId,
      ),
  );

  projectResponse = await request(
    accounts.coo,
    cooCookies,
    `/api/projects/${fixtures.financeProjectId}`,
  );
  recordResult(
    results,
    "COO can view project details and audit history across departments",
    projectResponse.status === 200,
    `status=${projectResponse.status}`,
  );

  projectResponse = await request(
    accounts.finance,
    financeCookies,
    "/api/projects",
  );
  projectPayload = await projectResponse.json();
  recordResult(
    results,
    "Finance-wide records permission does not expose projects",
    projectResponse.status === 200 && projectPayload.projects.length === 0,
    `count=${projectPayload.projects.length}`,
  );

  let dashboardResponse = await request(
    accounts.ops,
    opsCookies,
    "/api/dashboard",
  );
  let dashboardPayload = await dashboardResponse.json();
  const operationsCards = new Map(
    dashboardPayload.cards.map((card) => [card.key, card]),
  );
  recordResult(
    results,
    "Operations dashboard reports authorized modules only",
    dashboardResponse.status === 200 &&
      operationsCards.has("records") &&
      operationsCards.has("projects") &&
      operationsCards.has("documents") &&
      operationsCards.has("hse") &&
      operationsCards.get("business-leads")?.total === 0 &&
      !operationsCards.has("finance") &&
      !operationsCards.has("procurement") &&
      operationsCards.get("records")?.total === fixtures.records.length &&
      operationsCards.get("documents")?.total === fixtures.documents.length,
    `cards=${[...operationsCards.keys()].join(",")}`,
  );

  dashboardResponse = await request(
    accounts.finance,
    financeCookies,
    "/api/dashboard",
  );
  dashboardPayload = await dashboardResponse.json();
  const financeCards = new Map(
    dashboardPayload.cards.map((card) => [card.key, card]),
  );
  recordResult(
    results,
    "Finance dashboard access does not grant other workflow visibility",
    dashboardResponse.status === 200 &&
      financeCards.has("finance") &&
      !financeCards.has("procurement") &&
      financeCards.get("records")?.total === 0 &&
      financeCards.get("projects")?.total === 0,
    `cards=${[...financeCards.keys()].join(",")}`,
  );

  dashboardResponse = await request(
    accounts.board,
    boardCookies,
    "/api/dashboard",
  );
  dashboardPayload = await dashboardResponse.json();
  const boardCards = new Map(
    dashboardPayload.cards.map((card) => [card.key, card]),
  );
  recordResult(
    results,
    "Executive dashboard scope follows explicit read-all permissions",
    dashboardResponse.status === 200 &&
      boardCards.has("records") &&
      boardCards.has("projects") &&
      !boardCards.has("finance") &&
      !boardCards.has("business-leads") &&
      boardCards.get("records")?.total === fixtures.records.length + 1 &&
      boardCards.get("projects")?.total === 1,
    `cards=${[...boardCards.keys()].join(",")}`,
  );

  dashboardResponse = await request(
    accounts.unassigned,
    unassignedCookies,
    "/api/dashboard",
  );
  dashboardPayload = await dashboardResponse.json();
  recordResult(
    results,
    "Unassigned user receives no out-of-department dashboard counts",
    dashboardResponse.status === 200 &&
      dashboardPayload.cards.every(
        (card) =>
          card.total === 0 &&
          (card.supportingTotal === undefined || card.supportingTotal === 0),
      ),
    `cards=${dashboardPayload.cards.length}`,
  );

  const leadBody = {
    departmentId: departments.get("OPERATIONS"),
    organisation: "Isolated business lead",
    contactName: "Isolated contact",
    contactEmail: "lead@example.test",
    contactPhone: "",
    notes: "Initial contact",
    followUpDate: "2026-12-01",
  };
  const createLead = (account, cookies, body) => request(account, cookies, "/api/business-leads", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify(body),
  });
  let leadResponse = await createLead(accounts.ops, opsCookies, leadBody);
  let leadPayload = await leadResponse.json();
  const leadId = leadPayload.lead?.id;
  assert(leadResponse.status === 201 && leadId, "Could not create the isolated lead fixture.");
  recordResult(results, "Business lead creates with validated contact and default status",
    leadPayload.lead.status === "NEW" && leadPayload.lead.version === 1);

  leadResponse = await createLead(accounts.ops, opsCookies, { ...leadBody, contactEmail: "", contactPhone: "" });
  recordResult(results, "Business lead requires an email or phone", leadResponse.status === 400);
  leadResponse = await createLead(accounts.ops, opsCookies, { ...leadBody, followUpDate: "2026-02-30" });
  recordResult(results, "Business lead rejects an invalid follow-up date", leadResponse.status === 400);
  leadResponse = await createLead(accounts.ops, opsCookies, { ...leadBody, departmentId: departments.get("FINANCE") });
  recordResult(results, "Business lead creation requires department membership", leadResponse.status === 403);
  leadResponse = await createLead(accounts.unassigned, unassignedCookies, leadBody);
  recordResult(results, "Unassigned user cannot create a lead", leadResponse.status === 403);
  leadResponse = await createLead(accounts.reader, readerCookies, leadBody);
  recordResult(results, "Read-only lead permission cannot create leads", leadResponse.status === 403);
  leadResponse = await request(accounts.board, boardCookies, "/api/business-leads");
  recordResult(results, "Executive oversight does not imply business lead access", leadResponse.status === 403);
  leadResponse = await request(accounts.unassigned, unassignedCookies, "/api/business-leads");
  leadPayload = await leadResponse.json();
  recordResult(results, "Unassigned lead reader receives no leads",
    leadResponse.status === 200 && leadPayload.leads.length === 0);

  leadResponse = await createLead(accounts.multi, multiCookies, { ...leadBody, departmentId: departments.get("FINANCE") });
  leadPayload = await leadResponse.json();
  const financeLeadId = leadPayload.lead?.id;
  assert(leadResponse.status === 201 && financeLeadId, "Could not create the isolated cross-department lead fixture.");
  leadResponse = await request(accounts.ops, opsCookies, "/api/business-leads");
  leadPayload = await leadResponse.json();
  recordResult(results, "Business lead list is restricted to assigned departments",
    leadResponse.status === 200 && leadPayload.leads.length === 1 && leadPayload.leads[0].id === leadId);
  leadResponse = await request(accounts.ops, opsCookies, `/api/business-leads/${financeLeadId}`);
  recordResult(results, "Cross-department business lead detail is concealed", leadResponse.status === 404);
  leadResponse = await request(accounts.reader, readerCookies, `/api/business-leads/${leadId}`);
  leadPayload = await leadResponse.json();
  recordResult(results, "Read-only lead member can view detail without write access",
    leadResponse.status === 200 && leadPayload.canManage === false);

  const { departmentId: ignoredDepartment, ...leadFields } = leadBody;
  const updateLead = (account, cookies, id, body) => request(account, cookies, `/api/business-leads/${id}`, {
    method: "PATCH",
    headers: jsonHeaders(),
    body: JSON.stringify(body),
  });
  const update = { ...leadFields, status: "CONTACTED", version: 1, notes: "Contacted the organisation" };
  leadResponse = await updateLead(accounts.reader, readerCookies, leadId, update);
  recordResult(results, "Read-only lead member cannot update", leadResponse.status === 403);
  leadResponse = await updateLead(accounts.ops, opsCookies, financeLeadId, update);
  recordResult(results, "Cross-department lead update is concealed", leadResponse.status === 404);
  leadResponse = await updateLead(accounts.ops, opsCookies, leadId, { ...update, status: "QUALIFIED" });
  recordResult(results, "Business lead rejects skipped lifecycle transitions", leadResponse.status === 409);
  leadResponse = await updateLead(accounts.ops, opsCookies, leadId, { status: "CONTACTED", version: 1 });
  recordResult(results, "Business lead update cannot silently erase omitted fields", leadResponse.status === 400);
  leadResponse = await updateLead(accounts.ops, opsCookies, leadId, update);
  leadPayload = await leadResponse.json();
  recordResult(results, "Lead contact details and status update together",
    leadResponse.status === 200 && leadPayload.lead.status === "CONTACTED" &&
      leadPayload.lead.notes === update.notes && leadPayload.lead.version === 2);
  leadResponse = await updateLead(accounts.ops, opsCookies, leadId, update);
  recordResult(results, "Stale business lead update is rejected", leadResponse.status === 409);

  const concurrentUpdate = { ...update, status: "QUALIFIED", version: 2 };
  const competing = await Promise.all([
    updateLead(accounts.ops, opsCookies, leadId, concurrentUpdate),
    updateLead(accounts.ops, opsCookies, leadId, concurrentUpdate),
  ]);
  recordResult(results, "Concurrent lead edits cannot overwrite each other",
    competing.map((response) => response.status).sort().join(",") === "200,409");
  leadResponse = await request(accounts.ops, opsCookies, `/api/business-leads/${leadId}`);
  leadPayload = await leadResponse.json();
  recordResult(results, "Lead changes and lifecycle transitions have transactional audit history",
    leadResponse.status === 200 && leadPayload.lead.status === "QUALIFIED" &&
      leadPayload.auditEvents.filter((event) => event.action === "STATUS_CHANGE").length === 2 &&
      leadPayload.auditEvents.some((event) =>
        event.changes?.values?.notes?.from === "Initial contact" &&
        event.changes?.values?.notes?.to === "Contacted the organisation") &&
      leadPayload.auditEvents.some((event) => event.action === "CREATE"));
  dashboardResponse = await request(accounts.ops, opsCookies, "/api/dashboard");
  dashboardPayload = await dashboardResponse.json();
  const leadCard = dashboardPayload.cards.find((card) => card.key === "business-leads");
  recordResult(results, "Business dashboard counts only leads in the caller's department",
    dashboardResponse.status === 200 && leadCard?.total === 1 &&
      leadCard.statuses.QUALIFIED === 1 && leadCard.attention === 0);

  projectResponse = await request(
    accounts.ops,
    opsCookies,
    `/api/projects/${fixtures.financeProjectId}`,
  );
  recordResult(
    results,
    "Cross-department project ID is concealed from an Operations member",
    projectResponse.status === 404,
    `status=${projectResponse.status}`,
  );

  const projectCode = `ISO-${randomUUID().slice(0, 8)}`;
  const projectBody = {
    departmentId: departments.get("OPERATIONS"),
    code: projectCode,
    name: "Isolated Operations project",
    description: "Created only in the isolated test database.",
    plannedStart: "2026-03-01",
    plannedEnd: "2026-06-01",
  };
  projectResponse = await request(accounts.ops, opsCookies, "/api/projects", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify(projectBody),
  });
  projectPayload = await projectResponse.json();
  const createdProjectId = projectPayload.project?.id;
  recordResult(
    results,
    "Authorized department member can create a project",
    projectResponse.status === 201 &&
      projectPayload.project?.departmentId === departments.get("OPERATIONS"),
    `status=${projectResponse.status}`,
  );

  projectResponse = await request(
    accounts.ops,
    opsCookies,
    "/api/projects",
  );
  projectPayload = await projectResponse.json();
  recordResult(
    results,
    "Project list includes the authorized project and excludes other departments",
    projectResponse.status === 200 &&
      projectPayload.projects.some(
        (project) => project.id === createdProjectId,
      ) &&
      projectPayload.projects.every(
        (project) =>
          project.departmentId === departments.get("OPERATIONS"),
      ),
  );

  projectResponse = await request(
    accounts.projectReader,
    projectReaderCookies,
    `/api/projects/${createdProjectId}`,
  );
  projectPayload = await projectResponse.json();
  recordResult(
    results,
    "Project member with read-only role can view scoped project details",
    projectResponse.status === 200 &&
      projectPayload.project?.id === createdProjectId &&
      projectPayload.canUpdate === false,
  );
  recordResult(
    results,
    "Project creation is captured in project audit history",
    projectPayload.auditEvents?.some((event) => event.action === "CREATE"),
  );

  const projectWorkItemsPath = `/api/projects/${createdProjectId}/work-items`;
  let workItemResponse = await request(
    accounts.ops,
    opsCookies,
    `${projectWorkItemsPath}?type=TASK`,
  );
  let workItemPayload = await workItemResponse.json();
  recordResult(
    results,
    "Project reader can list scoped project tasks",
    workItemResponse.status === 200 && workItemPayload.workItems.length === 0,
    `status=${workItemResponse.status}`,
  );

  const taskBody = {
    type: "TASK",
    title: "Complete foundation inspection",
    description: "Record the inspection outcome.",
    assigneeName: "Isolated test user",
    priority: "HIGH",
    dueDate: "2026-07-10",
  };
  workItemResponse = await request(
    accounts.ops,
    opsCookies,
    projectWorkItemsPath,
    {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify(taskBody),
    },
  );
  workItemPayload = await workItemResponse.json();
  const taskId = workItemPayload.workItem?.id;
  recordResult(
    results,
    "Authorized project manager can create a validated project task",
    workItemResponse.status === 201 &&
      workItemPayload.workItem?.status === "TODO" &&
      workItemPayload.workItem?.assigneeName === "Isolated test user",
    `status=${workItemResponse.status}`,
  );

  workItemResponse = await request(
    accounts.ops,
    opsCookies,
    projectWorkItemsPath,
    {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ ...taskBody, severity: "HIGH" }),
    },
  );
  recordResult(
    results,
    "Project task rejects fields from unrelated work item types",
    workItemResponse.status === 400,
    `status=${workItemResponse.status}`,
  );

  workItemResponse = await request(
    accounts.projectReader,
    projectReaderCookies,
    projectWorkItemsPath,
    {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify(taskBody),
    },
  );
  recordResult(
    results,
    "Project read-only permission does not permit task creation",
    workItemResponse.status === 403,
    `status=${workItemResponse.status}`,
  );

  workItemResponse = await request(
    accounts.reader,
    readerCookies,
    projectWorkItemsPath,
  );
  recordResult(
    results,
    "Project work item access requires projects.read permission",
    workItemResponse.status === 403,
    `status=${workItemResponse.status}`,
  );

  if (taskId) {
    workItemResponse = await request(
      accounts.projectReader,
      projectReaderCookies,
      `${projectWorkItemsPath}/${taskId}`,
    );
    workItemPayload = await workItemResponse.json();
    recordResult(
      results,
      "Project work item detail is available to scoped read-only members",
      workItemResponse.status === 200 &&
        workItemPayload.workItem?.id === taskId &&
        workItemPayload.auditEvents?.some((event) => event.action === "CREATE"),
      `status=${workItemResponse.status}`,
    );

    workItemResponse = await request(
      accounts.ops,
      opsCookies,
      `${projectWorkItemsPath}/${taskId}`,
      {
        method: "PATCH",
        headers: jsonHeaders(),
        body: JSON.stringify({ status: "IN_PROGRESS" }),
      },
    );
    recordResult(
      results,
      "Project task accepts a valid status transition",
      workItemResponse.status === 200,
      `status=${workItemResponse.status}`,
    );

    workItemResponse = await request(
      accounts.ops,
      opsCookies,
      `${projectWorkItemsPath}/${taskId}`,
      {
        method: "PATCH",
        headers: jsonHeaders(),
        body: JSON.stringify({ status: "COMPLETED" }),
      },
    );
    recordResult(
      results,
      "Project task can be completed through its lifecycle",
      workItemResponse.status === 200,
      `status=${workItemResponse.status}`,
    );

    workItemResponse = await request(
      accounts.ops,
      opsCookies,
      `${projectWorkItemsPath}/${taskId}`,
      {
        method: "PATCH",
        headers: jsonHeaders(),
        body: JSON.stringify({ description: "Late edit attempt" }),
      },
    );
    recordResult(
      results,
      "Completed project tasks are immutable",
      workItemResponse.status === 409,
      `status=${workItemResponse.status}`,
    );
  }

  const diaryBody = {
    type: "SITE_DIARY",
    title: "Daily site log",
    activityDate: "2026-07-08",
    weather: "Clear",
    workCompleted: "Excavation and setting out.",
    workforceCount: 12,
    equipment: "Excavator, survey equipment",
    safetyNotes: "No incidents reported.",
  };
  workItemResponse = await request(
    accounts.ops,
    opsCookies,
    projectWorkItemsPath,
    {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ ...diaryBody, activityDate: undefined }),
    },
  );
  recordResult(
    results,
    "Site diary requires an activity date",
    workItemResponse.status === 400,
    `status=${workItemResponse.status}`,
  );

  workItemResponse = await request(
    accounts.ops,
    opsCookies,
    projectWorkItemsPath,
    {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify(diaryBody),
    },
  );
  workItemPayload = await workItemResponse.json();
  const diaryId = workItemPayload.workItem?.id;
  recordResult(
    results,
    "Site diary stores activity, workforce, equipment, and safety details",
    workItemResponse.status === 201 &&
      workItemPayload.workItem?.status === "DRAFT" &&
      workItemPayload.workItem?.workforceCount === 12,
    `status=${workItemResponse.status}`,
  );
  if (diaryId) {
    workItemResponse = await request(
      accounts.ops,
      opsCookies,
      `${projectWorkItemsPath}/${diaryId}`,
      {
        method: "PATCH",
        headers: jsonHeaders(),
        body: JSON.stringify({ status: "SUBMITTED" }),
      },
    );
    recordResult(
      results,
      "Site diary can be submitted",
      workItemResponse.status === 200,
      `status=${workItemResponse.status}`,
    );
    workItemResponse = await request(
      accounts.ops,
      opsCookies,
      `${projectWorkItemsPath}/${diaryId}`,
      {
        method: "PATCH",
        headers: jsonHeaders(),
        body: JSON.stringify({ workCompleted: "Late edit" }),
      },
    );
    recordResult(
      results,
      "Submitted site diary is immutable",
      workItemResponse.status === 409,
      `status=${workItemResponse.status}`,
    );
  }

  const reportBody = {
    type: "SITE_REPORT",
    title: "Weekly progress report",
    description: "Structural work is progressing to plan.",
    activityDate: "2026-07-08",
    progressPercent: 45,
    risks: "Concrete delivery lead time.",
  };
  workItemResponse = await request(
    accounts.ops,
    opsCookies,
    projectWorkItemsPath,
    {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({ ...reportBody, progressPercent: 101 }),
    },
  );
  recordResult(
    results,
    "Site report rejects progress outside the 0-100 range",
    workItemResponse.status === 400,
    `status=${workItemResponse.status}`,
  );
  workItemResponse = await request(
    accounts.ops,
    opsCookies,
    projectWorkItemsPath,
    {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify(reportBody),
    },
  );
  workItemPayload = await workItemResponse.json();
  const reportId = workItemPayload.workItem?.id;
  recordResult(
    results,
    "Site report stores validated progress and risks",
    workItemResponse.status === 201 &&
      workItemPayload.workItem?.progressPercent === 45,
    `status=${workItemResponse.status}`,
  );
  if (reportId) {
    workItemResponse = await request(
      accounts.ops,
      opsCookies,
      `${projectWorkItemsPath}/${reportId}`,
      {
        method: "PATCH",
        headers: jsonHeaders(),
        body: JSON.stringify({ status: "SUBMITTED" }),
      },
    );
    recordResult(
      results,
      "Site report can be submitted",
      workItemResponse.status === 200,
      `status=${workItemResponse.status}`,
    );
  }

  const issueBody = {
    type: "ISSUE",
    title: "Reinforcement cover below specification",
    description: "Inspection found insufficient cover in the east section.",
    severity: "HIGH",
    location: "East foundation section",
    dueDate: "2026-07-12",
  };
  workItemResponse = await request(
    accounts.ops,
    opsCookies,
    projectWorkItemsPath,
    {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify(issueBody),
    },
  );
  workItemPayload = await workItemResponse.json();
  const issueId = workItemPayload.workItem?.id;
  recordResult(
    results,
    "Project issue creation records severity and location",
    workItemResponse.status === 201 &&
      workItemPayload.workItem?.status === "OPEN" &&
      workItemPayload.workItem?.severity === "HIGH",
    `status=${workItemResponse.status}`,
  );
  if (issueId) {
    workItemResponse = await request(
      accounts.ops,
      opsCookies,
      `${projectWorkItemsPath}/${issueId}`,
      {
        method: "PATCH",
        headers: jsonHeaders(),
        body: JSON.stringify({ status: "IN_PROGRESS" }),
      },
    );
    recordResult(
      results,
      "Project issue enters corrective-action workflow",
      workItemResponse.status === 200,
      `status=${workItemResponse.status}`,
    );
    workItemResponse = await request(
      accounts.ops,
      opsCookies,
      `${projectWorkItemsPath}/${issueId}`,
      {
        method: "PATCH",
        headers: jsonHeaders(),
        body: JSON.stringify({ status: "RESOLVED" }),
      },
    );
    recordResult(
      results,
      "Project issue cannot be resolved without corrective action and resolution",
      workItemResponse.status === 400,
      `status=${workItemResponse.status}`,
    );
    workItemResponse = await request(
      accounts.ops,
      opsCookies,
      `${projectWorkItemsPath}/${issueId}`,
      {
        method: "PATCH",
        headers: jsonHeaders(),
        body: JSON.stringify({
          correctiveAction: "Replace the affected spacer bars.",
          resolution: "Reinspection confirmed compliant cover.",
        }),
      },
    );
    recordResult(
      results,
      "Project issue corrective action and resolution are auditable fields",
      workItemResponse.status === 200,
      `status=${workItemResponse.status}`,
    );
    workItemResponse = await request(
      accounts.ops,
      opsCookies,
      `${projectWorkItemsPath}/${issueId}`,
      {
        method: "PATCH",
        headers: jsonHeaders(),
        body: JSON.stringify({ status: "RESOLVED" }),
      },
    );
    recordResult(
      results,
      "Project issue can be resolved after corrective action",
      workItemResponse.status === 200,
      `status=${workItemResponse.status}`,
    );
    workItemResponse = await request(
      accounts.ops,
      opsCookies,
      `${projectWorkItemsPath}/${issueId}`,
      {
        method: "PATCH",
        headers: jsonHeaders(),
        body: JSON.stringify({ status: "CLOSED" }),
      },
    );
    recordResult(
      results,
      "Resolved project issue can be closed",
      workItemResponse.status === 200,
      `status=${workItemResponse.status}`,
    );
    workItemResponse = await request(
      accounts.projectReader,
      projectReaderCookies,
      `${projectWorkItemsPath}/${issueId}`,
    );
    workItemPayload = await workItemResponse.json();
    recordResult(
      results,
      "Issue audit history records corrective action and closure",
      workItemResponse.status === 200 &&
        workItemPayload.auditEvents?.some(
          (event) => event.action === "STATUS_CHANGE",
        ) &&
        workItemPayload.auditEvents?.some(
          (event) => event.action === "UPDATE",
        ),
      `status=${workItemResponse.status}`,
    );
  }

  const financeWorkItemResponse = await request(
    accounts.multi,
    multiCookies,
    `/api/projects/${fixtures.financeProjectId}/work-items`,
    {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({
        ...taskBody,
        title: "Finance project confidential task",
      }),
    },
  );
  const financeWorkItemPayload = await financeWorkItemResponse.json();
  const financeWorkItemId = financeWorkItemPayload.workItem?.id;
  recordResult(
    results,
    "Multi-department member can create project work in an assigned department",
    financeWorkItemResponse.status === 201,
    `status=${financeWorkItemResponse.status}`,
  );
  const crossDepartmentCreate = await request(
    accounts.ops,
    opsCookies,
    `/api/projects/${fixtures.financeProjectId}/work-items`,
    {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({
        ...taskBody,
        title: "Unauthorized cross-department task",
      }),
    },
  );
  recordResult(
    results,
    "Project manager cannot create work in an unassigned department",
    crossDepartmentCreate.status === 404,
    `status=${crossDepartmentCreate.status}`,
  );
  if (financeWorkItemId) {
    workItemResponse = await request(
      accounts.ops,
      opsCookies,
      `/api/projects/${fixtures.financeProjectId}/work-items/${financeWorkItemId}`,
    );
    recordResult(
      results,
      "Cross-department project work item IDs are concealed",
      workItemResponse.status === 404,
      `status=${workItemResponse.status}`,
    );
    workItemResponse = await request(
      accounts.coo,
      cooCookies,
      `/api/projects/${fixtures.financeProjectId}/work-items/${financeWorkItemId}`,
    );
    recordResult(
      results,
      "Executive project oversight is read-only and scoped to project work",
      workItemResponse.status === 200,
      `status=${workItemResponse.status}`,
    );
  }

  projectResponse = await request(accounts.ops, opsCookies, "/api/projects", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify(projectBody),
  });
  recordResult(
    results,
    "Duplicate project codes are rejected within a department",
    projectResponse.status === 409,
    `status=${projectResponse.status}`,
  );

  projectResponse = await request(accounts.ops, opsCookies, "/api/projects", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify({
      ...projectBody,
      code: `BAD-${randomUUID().slice(0, 8)}`,
      plannedStart: "2026-08-01",
      plannedEnd: "2026-07-01",
    }),
  });
  recordResult(
    results,
    "Invalid project date ranges are rejected",
    projectResponse.status === 400,
    `status=${projectResponse.status}`,
  );

  projectResponse = await request(accounts.ops, opsCookies, "/api/projects", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify({
      ...projectBody,
      departmentId: departments.get("FINANCE"),
      code: `FIN-${randomUUID().slice(0, 8)}`,
    }),
  });
  recordResult(
    results,
    "Project creation requires department membership",
    projectResponse.status === 403,
    `status=${projectResponse.status}`,
  );

  projectResponse = await request(
    accounts.unassigned,
    unassignedCookies,
    "/api/projects",
    {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({
        ...projectBody,
        code: `UNMAPPED-${randomUUID().slice(0, 8)}`,
      }),
    },
  );
  recordResult(
    results,
    "Unmapped user cannot create projects despite having role permission",
    projectResponse.status === 403,
    `status=${projectResponse.status}`,
  );

  projectResponse = await request(
    accounts.projectReader,
    projectReaderCookies,
    "/api/projects",
    {
      method: "POST",
      headers: jsonHeaders(),
      body: JSON.stringify({
        ...projectBody,
        code: `READONLY-${randomUUID().slice(0, 8)}`,
      }),
    },
  );
  recordResult(
    results,
    "Department membership without projects.manage cannot create projects",
    projectResponse.status === 403,
    `status=${projectResponse.status}`,
  );

  projectResponse = await request(
    accounts.multi,
    multiCookies,
    `/api/projects/${fixtures.financeProjectId}`,
    {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({
        name: "Finance project updated by multi-department member",
        status: "ON_HOLD",
      }),
    },
  );
  recordResult(
    results,
    "Multi-department member can update a project in either assigned department",
    projectResponse.status === 200,
    `status=${projectResponse.status}`,
  );

  projectResponse = await request(
    accounts.ops,
    opsCookies,
    `/api/projects/${fixtures.financeProjectId}`,
    {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "Unauthorized update" }),
    },
  );
  recordResult(
    results,
    "Cross-department project update is concealed as not found",
    projectResponse.status === 404,
    `status=${projectResponse.status}`,
  );

  projectResponse = await request(
    accounts.reader,
    readerCookies,
    `/api/projects/${createdProjectId}`,
    {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "Reader update" }),
    },
  );
  recordResult(
    results,
    "Project update requires the projects.manage permission",
    projectResponse.status === 403,
    `status=${projectResponse.status}`,
  );

  projectResponse = await request(
    accounts.projectReader,
    projectReaderCookies,
    `/api/projects/${createdProjectId}`,
    {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "Reader update" }),
    },
  );
  recordResult(
    results,
    "Project read permission does not grant update permission",
    projectResponse.status === 403,
    `status=${projectResponse.status}`,
  );

  projectResponse = await request(
    accounts.coo,
    cooCookies,
    `/api/projects/${fixtures.financeProjectId}`,
    {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ name: "COO cross-department update" }),
    },
  );
  recordResult(
    results,
    "Executive project oversight is read-only without department membership",
    projectResponse.status === 404,
    `status=${projectResponse.status}`,
  );

  projectResponse = await request(
    accounts.ops,
    opsCookies,
    `/api/projects/${createdProjectId}`,
    {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ status: "COMPLETED" }),
    },
  );
  recordResult(
    results,
    "Invalid project lifecycle transitions are rejected",
    projectResponse.status === 409,
    `status=${projectResponse.status}`,
  );

  if (createdProjectId) {
    projectResponse = await request(
      accounts.multi,
      multiCookies,
      `/api/projects/${createdProjectId}`,
      {
        method: "PATCH",
        headers: jsonHeaders(),
        body: JSON.stringify({ status: "ACTIVE" }),
      },
    );
    recordResult(
      results,
      "Valid project status transitions are accepted",
      projectResponse.status === 200,
      `status=${projectResponse.status}`,
    );

    projectResponse = await request(
      accounts.board,
      boardCookies,
      `/api/projects/${createdProjectId}`,
      {
        method: "PATCH",
        headers: jsonHeaders(),
        body: JSON.stringify({ name: "Board update" }),
      },
    );
    recordResult(
      results,
      "Executive project read permission does not grant update permission",
      projectResponse.status === 403,
      `status=${projectResponse.status}`,
    );
  }

  projectResponse = await request(
    accounts.multi,
    multiCookies,
    `/api/projects/${fixtures.financeProjectId}`,
  );
  projectPayload = await projectResponse.json();
  recordResult(
    results,
    "Project changes are available in department-scoped audit history",
    projectResponse.status === 200 &&
      projectPayload.auditEvents.some(
        (event) => event.action === "STATUS_CHANGE",
      ),
  );

  projectResponse = await request(
    accounts.ops,
    opsCookies,
    "/api/projects/00000000-0000-4000-8000-000000000099",
  );
  recordResult(
    results,
    "Guessed project IDs are concealed as not found",
    projectResponse.status === 404,
    `status=${projectResponse.status}`,
  );

  let response = await request(accounts.ops, opsCookies, "/api/records");
  let payload = await response.json();
  const visibleRecordIds = new Set(payload.records.map((record) => record.id));
  recordResult(
    results,
    "Operations member can read every existing Operations record",
    response.status === 200 &&
      fixtures.records.length > 0 &&
      fixtures.records.every((record) => visibleRecordIds.has(record.id)),
    `${fixtures.records.length} existing records`,
  );

  response = await request(
    accounts.unassigned,
    unassignedCookies,
    "/api/records",
  );
  payload = await response.json();
  recordResult(
    results,
    "Unmapped user with read permission receives no operational records",
    response.status === 200 && payload.records.length === 0,
    `status=${response.status}, count=${payload.records.length}`,
  );

  response = await request(
    accounts.multi,
    multiCookies,
    "/api/departments",
  );
  payload = await response.json();
  const multiDepartmentIds = new Set(
    payload.departments.map((department) => department.id),
  );
  recordResult(
    results,
    "Multiple memberships are returned for multi-department user",
    response.status === 200 &&
      multiDepartmentIds.has(departments.get("OPERATIONS")) &&
      multiDepartmentIds.has(departments.get("FINANCE")),
    `count=${payload.departments.length}`,
  );

  response = await request(accounts.multi, multiCookies, "/api/records");
  payload = await response.json();
  recordResult(
    results,
    "Multi-department user can read records in both assigned departments",
    response.status === 200 &&
      payload.records.some(
        (record) => record.departmentId === departments.get("OPERATIONS"),
      ) &&
      payload.records.some(
        (record) => record.departmentId === departments.get("FINANCE"),
      ),
  );

  response = await request(accounts.board, boardCookies, "/api/records");
  payload = await response.json();
  recordResult(
    results,
    "Board executive has role-granted cross-department read oversight without membership",
    response.status === 200 &&
      payload.records.some(
        (record) => record.departmentId === departments.get("FINANCE"),
      ),
  );

  response = await request(accounts.coo, cooCookies, "/api/records");
  payload = await response.json();
  recordResult(
    results,
    "COO has cross-department operational read oversight",
    response.status === 200 &&
      payload.records.some(
        (record) => record.departmentId === departments.get("FINANCE"),
      ),
  );

  response = await request(accounts.finance, financeCookies, "/api/records");
  payload = await response.json();
  recordResult(
    results,
    "CFO finance-wide permission does not expose generic operational records",
    response.status === 200 && payload.records.length === 0,
    `count=${payload.records.length}`,
  );

  response = await request(
    accounts.reader,
    readerCookies,
    `/api/vehicle-documents?departmentId=${departments.get("FINANCE")}`,
  );
  recordResult(
    results,
    "Department membership prevents reading documents from an unassigned department",
    response.status === 403,
    `status=${response.status}`,
  );

  response = await request(accounts.ops, opsCookies, "/api/records", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify({
      departmentId: departments.get("OPERATIONS"),
      moduleKey: "ISOLATION_TEST",
      title: "Operations scoped create",
      description: "Created only in the isolated test database.",
    }),
  });
  payload = await response.json();
  const createdRecordId = payload.record?.id;
  recordResult(
    results,
    "Record creation requires and accepts a matching department membership",
    response.status === 201 &&
      payload.record?.departmentId === departments.get("OPERATIONS"),
    `status=${response.status}`,
  );

  response = await request(accounts.ops, opsCookies, "/api/records", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify({
      departmentId: departments.get("FINANCE"),
      moduleKey: "ISOLATION_TEST",
      title: "Cross-department create should fail",
    }),
  });
  recordResult(
    results,
    "Record creation in an unassigned department is rejected",
    response.status === 403,
    `status=${response.status}`,
  );

  response = await request(accounts.unassigned, unassignedCookies, "/api/records", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify({
      departmentId: departments.get("OPERATIONS"),
      moduleKey: "ISOLATION_TEST",
      title: "Unmapped create should fail",
    }),
  });
  recordResult(
    results,
    "Unmapped user cannot create records despite having the role permission",
    response.status === 403,
    `status=${response.status}`,
  );

  response = await request(accounts.reader, readerCookies, "/api/records", {
    method: "POST",
    headers: jsonHeaders(),
    body: JSON.stringify({
      departmentId: departments.get("OPERATIONS"),
      moduleKey: "ISOLATION_TEST",
      title: "Permission-denied create",
    }),
  });
  recordResult(
    results,
    "Department membership without records.create permission is insufficient",
    response.status === 403,
    `status=${response.status}`,
  );

  response = await request(
    accounts.multi,
    multiCookies,
    `/api/records/${fixtures.financeRecordId}`,
    {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ title: "Updated by multi-department member" }),
    },
  );
  recordResult(
    results,
    "Multi-department member can update a record in either assigned department",
    response.status === 200,
    `status=${response.status}`,
  );

  response = await request(
    accounts.ops,
    opsCookies,
    `/api/records/${fixtures.financeRecordId}`,
    {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ title: "Cross-department update should fail" }),
    },
  );
  recordResult(
    results,
    "Cross-department record update is concealed as not found",
    response.status === 404,
    `status=${response.status}`,
  );

  response = await request(
    accounts.unassigned,
    unassignedCookies,
    `/api/records/${fixtures.operationsRecordId}`,
    {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ title: "Unmapped update should fail" }),
    },
  );
  recordResult(
    results,
    "Unmapped user cannot update a guessed existing record ID",
    response.status === 404,
    `status=${response.status}`,
  );

  response = await request(accounts.ops, opsCookies, "/api/records/not-a-uuid", {
    method: "PATCH",
    headers: jsonHeaders(),
    body: JSON.stringify({ title: "Bad identifier" }),
  });
  recordResult(
    results,
    "Malformed record identifiers are rejected",
    response.status === 400,
    `status=${response.status}`,
  );

  response = await request(
    accounts.ops,
    opsCookies,
    "/api/records/00000000-0000-4000-8000-000000000099",
    {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify({ title: "Guessed record identifier" }),
    },
  );
  recordResult(
    results,
    "Guessed record ID cannot be updated",
    response.status === 404,
    `status=${response.status}`,
  );

  const audit = await new Client({ connectionString: TEST_DATABASE_URL });
  await audit.connect();
  try {
    const auditRows = await audit.query(
      `SELECT count(*) FROM "AuditEvent"
       WHERE "entityType" = 'OperationalRecord' AND "entityId" = $1
         AND action = 'UPDATE'`,
      [fixtures.financeRecordId],
    );
    recordResult(
      results,
      "Successful record updates are recorded in the audit history",
      Number(auditRows.rows[0].count) > 0,
    );
  } finally {
    await audit.end();
  }

  const opsDocumentResponse = await request(
    accounts.ops,
    opsCookies,
    "/api/vehicle-documents",
  );
  const opsDocumentPayload = await opsDocumentResponse.json();
  const visibleDocumentIds = new Set(
    opsDocumentPayload.documents.map((document) => document.id),
  );
  recordResult(
    results,
    "Operations member can read every existing Operations vehicle document",
    opsDocumentResponse.status === 200 &&
      fixtures.documents.every((document) =>
        visibleDocumentIds.has(document.id),
      ),
    `${fixtures.documents.length} existing documents`,
  );

  response = await request(accounts.unassigned, unassignedCookies, "/api/vehicle-documents");
  payload = await response.json();
  recordResult(
    results,
    "Unmapped user with document-read permission receives no documents",
    response.status === 200 && payload.documents.length === 0,
    `count=${payload.documents.length}`,
  );

  response = await request(accounts.finance, financeCookies, "/api/vehicle-documents");
  recordResult(
    results,
    "Role without logistics.documents.read cannot read documents",
    response.status === 403,
    `status=${response.status}`,
  );

  const existingDownloads = [];
  for (const document of fixtures.documents) {
    response = await request(
      accounts.ops,
      opsCookies,
      `/api/vehicle-documents/${document.id}/download`,
    );
    const bytes = Buffer.from(await response.arrayBuffer());
    existingDownloads.push(response.status === 200 && bytes.length === document.sizeBytes);
  }
  recordResult(
    results,
    "Operations member can download every existing Operations vehicle document",
    existingDownloads.every(Boolean),
    `${existingDownloads.filter(Boolean).length}/${fixtures.documents.length} downloads`,
  );

  response = await request(
    accounts.ops,
    opsCookies,
    `/api/vehicle-documents/${fixtures.financeDocumentId}/download`,
  );
  recordResult(
    results,
    "Cross-department document download is concealed as not found",
    response.status === 404,
    `status=${response.status}`,
  );
  await response.body?.cancel();

  response = await request(
    accounts.unassigned,
    unassignedCookies,
    `/api/vehicle-documents/${fixtures.documents[0].id}/download`,
  );
  recordResult(
    results,
    "Unmapped user cannot download a guessed existing document ID",
    response.status === 404,
    `status=${response.status}`,
  );
  await response.body?.cancel();

  response = await request(
    accounts.coo,
    cooCookies,
    `/api/vehicle-documents/${fixtures.financeDocumentId}/download`,
  );
  const executiveBytes = Buffer.from(await response.arrayBuffer());
  recordResult(
    results,
    "COO cross-department document oversight grants download access",
    response.status === 200 && executiveBytes.length === fixtures.financeDocumentSize,
  );

  const vehicleRef = `ISO-${randomUUID().slice(0, 8)}`;
  const documentType = "Isolation test document";
  response = await request(accounts.ops, opsCookies, "/api/upload", {
    method: "POST",
    body: uploadForm(
      departments.get("OPERATIONS"),
      vehicleRef,
      documentType,
      "%PDF-1.4\nfirst upload\n%%EOF",
    ),
  });
  payload = await response.json();
  const uploadedId = payload.document?.id;
  recordResult(
    results,
    "Authorized department member can upload a document",
    response.status === 201 && Boolean(uploadedId),
    `status=${response.status}`,
  );

  response = await request(accounts.ops, opsCookies, "/api/upload", {
    method: "POST",
    headers: { Origin: "https://attacker.example" },
    body: uploadForm(
      departments.get("OPERATIONS"),
      `${vehicleRef}-CSRF`,
      documentType,
      "%PDF-1.4\ncross-origin upload\n%%EOF",
    ),
  });
  recordResult(
    results,
    "Cross-origin upload is rejected for an authorized department member",
    response.status === 403,
    `status=${response.status}`,
  );
  await response.body?.cancel();

  response = await request(accounts.ops, opsCookies, "/api/upload", {
    method: "POST",
    body: uploadForm(
      departments.get("OPERATIONS"),
      vehicleRef,
      documentType,
      "%PDF-1.4\nreplacement upload\n%%EOF",
    ),
  });
  payload = await response.json();
  recordResult(
    results,
    "Upload replaces an existing department document rather than duplicating it",
    response.status === 201 && payload.document?.id === uploadedId,
    `status=${response.status}`,
  );

  response = await request(accounts.ops, opsCookies, "/api/upload", {
    method: "POST",
    body: uploadForm(
      departments.get("FINANCE"),
      vehicleRef,
      documentType,
      "%PDF-1.4\nunauthorized replacement\n%%EOF",
    ),
  });
  recordResult(
    results,
    "Member cannot upload or replace in a department they do not belong to",
    response.status === 403,
    `status=${response.status}`,
  );

  response = await request(
    accounts.unassigned,
    unassignedCookies,
    "/api/upload",
    {
      method: "POST",
      body: uploadForm(
        departments.get("OPERATIONS"),
        vehicleRef,
        documentType,
        "%PDF-1.4\nunmapped upload\n%%EOF",
      ),
    },
  );
  recordResult(
    results,
    "Unmapped user cannot upload despite having document-manage permission",
    response.status === 403,
    `status=${response.status}`,
  );

  response = await request(accounts.reader, readerCookies, "/api/upload", {
    method: "POST",
    body: uploadForm(
      departments.get("OPERATIONS"),
      vehicleRef,
      "Read-only upload",
      "%PDF-1.4\nreader upload\n%%EOF",
    ),
  });
  recordResult(
    results,
    "Department membership and document-read permission do not allow uploads",
    response.status === 403,
    `status=${response.status}`,
  );

  assert(createdRecordId, "Authorized record creation did not return an ID.");
  const database = new Client({ connectionString: TEST_DATABASE_URL });
  await database.connect();
  try {
    const auditRows = await database.query(
      `SELECT count(*) FROM "AuditEvent"
       WHERE "entityType" = 'VehicleDocument' AND "entityId" = $1
         AND action IN ('UPLOAD_FILE', 'REPLACE_FILE')`,
      [uploadedId],
    );
    const uploadedDocument = await database.query(
      `SELECT "storageKey", id FROM "VehicleDocument"
       WHERE "departmentId" = $1 AND "vehicleRef" = $2 AND "documentType" = $3`,
      [departments.get("OPERATIONS"), vehicleRef, documentType],
    );
    const originalDocuments = await database.query(
      `SELECT count(*) FROM "VehicleDocument"
       WHERE "departmentId" = $1 AND id = ANY($2::uuid[])`,
      [
        departments.get("OPERATIONS"),
        fixtures.documents.map((document) => document.id),
      ],
    );

    const uploadAuditCount = Number(auditRows.rows[0].count);
    recordResult(
      results,
      "Upload and replacement each create audit events",
      uploadAuditCount === 2,
      `events=${uploadAuditCount}`,
    );
    recordResult(
      results,
      "Denied replacement leaves the existing Operations document intact",
      uploadedDocument.rowCount === 1 && uploadedDocument.rows[0].id === uploadedId,
    );
    recordResult(
      results,
      "Existing Operations documents remain in the authorized department",
      Number(originalDocuments.rows[0].count) === fixtures.documents.length,
    );

    const updatedFilePath = path.join(
      TEST_STORAGE_PATH,
      uploadedDocument.rows[0].storageKey,
    );
    const updatedBytes = await fs.readFile(updatedFilePath);
    recordResult(
      results,
      "Replacement points to the new private file",
      updatedBytes.includes(Buffer.from("replacement upload")),
    );
  } finally {
    await database.end();
  }

  response = await request(
    accounts.ops,
    opsCookies,
    `/api/vehicle-documents/${uploadedId}/download`,
  );
  const replacementBytes = Buffer.from(await response.arrayBuffer());
  recordResult(
    results,
    "Replacement document is downloadable by its authorized member",
    response.status === 200 &&
      replacementBytes.includes(Buffer.from("replacement upload")),
  );

  results.push(
    ...(await runWorkflowTests(accounts, sessions, departments, fixtures)),
  );

  return results;
}

async function main() {
  assertEnvironment();
  const testClient = new Client({ connectionString: TEST_DATABASE_URL });
  const sourceClient = new Client({ connectionString: LIVE_DATABASE_URL });
  let testStorageCreated = false;

  await testClient.connect();
  await sourceClient.connect();

  try {
    const expectedTestDatabaseName = new URL(TEST_DATABASE_URL).pathname.slice(1);
    const testIdentity = await testClient.query(
      "SELECT current_database() AS database_name",
    );
    const emptyState = await testClient.query(`
      SELECT
        (SELECT count(*) FROM "user") AS users,
        (SELECT count(*) FROM "OperationalRecord") AS records,
        (SELECT count(*) FROM "VehicleDocument") AS documents,
        (SELECT count(*) FROM "DepartmentWorkflow") AS workflows,
        (SELECT count(*) FROM "Project") AS projects,
        (SELECT count(*) FROM "ProjectWorkItem") AS project_work_items,
        (SELECT count(*) FROM "BusinessLead") AS business_leads,
        (SELECT count(*) FROM "Supplier") AS suppliers,
        (SELECT count(*) FROM "PurchaseOrder") AS purchase_orders,
        (SELECT count(*) FROM "AuditEvent") AS audit_events
    `);
    assert(
      testIdentity.rows[0].database_name === expectedTestDatabaseName &&
        Number(emptyState.rows[0].users) === 0 &&
        Number(emptyState.rows[0].records) === 0 &&
        Number(emptyState.rows[0].documents) === 0 &&
        Number(emptyState.rows[0].workflows) === 0 &&
        Number(emptyState.rows[0].projects) === 0 &&
        Number(emptyState.rows[0].project_work_items) === 0 &&
        Number(emptyState.rows[0].business_leads) === 0 &&
        Number(emptyState.rows[0].suppliers) === 0 &&
        Number(emptyState.rows[0].purchase_orders) === 0 &&
        Number(emptyState.rows[0].audit_events) === 0,
      `Isolated test database ${testIdentity.rows[0].database_name} must be fresh; refusing to overwrite test data.`,
    );

    const departments = await createDepartments(testClient);
    const roleIds = await createRoles(testClient);
    try {
      await fs.access(TEST_STORAGE_PATH);
      throw new Error(
        "Refusing to overwrite an existing isolated test document directory.",
      );
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    await fs.mkdir(TEST_STORAGE_PATH, { recursive: false });
    testStorageCreated = true;
    const accounts = {};
    for (const options of [
      { key: "ops", role: "TEST_OPS_WRITER", departments: ["OPERATIONS"] },
      { key: "unassigned", role: "TEST_OPS_WRITER", departments: [] },
      {
        key: "multi",
        role: "TEST_OPS_WRITER",
        departments: ["OPERATIONS", "FINANCE"],
      },
      { key: "board", role: "TEST_BOARD_EXECUTIVE", departments: [] },
      { key: "coo", role: "TEST_COO", departments: [] },
      { key: "reader", role: "TEST_READ_ONLY", departments: ["OPERATIONS"] },
      {
        key: "projectReader",
        role: "TEST_PROJECT_READER",
        departments: ["OPERATIONS"],
      },
      { key: "finance", role: "TEST_CFO", departments: [] },
      {
        key: "workflowWriter",
        role: "TEST_WORKFLOW_WRITER",
        departments: ["PROCUREMENT", "FINANCE", "LOGISTICS", "HR", "HSE"],
      },
      {
        key: "workflowApprover",
        role: "TEST_WORKFLOW_APPROVER",
        departments: ["PROCUREMENT", "FINANCE", "HR"],
      },
      {
        key: "financeExecutive",
        role: "TEST_FINANCE_EXECUTIVE",
        departments: [],
      },
    ]) {
      accounts[options.key] = await createAccount(
        testClient,
        roleIds,
        departments,
        options,
      );
      accounts[options.key].key = options.key;
    }

    const financeRecordId = randomUUID();
    await testClient.query(
      `INSERT INTO "OperationalRecord"
        (id, "moduleKey", title, description, status, "departmentId",
         "createdAt", "updatedAt")
       VALUES ($1, 'ISOLATION_TEST', 'Finance scoped fixture', NULL, 'DRAFT', $2, NOW(), NOW())`,
      [financeRecordId, departments.get("FINANCE")],
    );

    const financeProjectId = randomUUID();
    await testClient.query(
      `INSERT INTO "Project"
        (id, code, name, status, "departmentId", "createdAt", "updatedAt")
       VALUES ($1, 'FIN-ISO', 'Finance scoped project', 'ACTIVE', $2, NOW(), NOW())`,
      [financeProjectId, departments.get("FINANCE")],
    );

    const operationsProcurementWorkflowId = randomUUID();
    await testClient.query(
      `INSERT INTO "DepartmentWorkflow"
        (id, "workflowType", reference, title, status, details, "departmentId", "createdAt", "updatedAt")
       VALUES ($1, 'PROCUREMENT_REQUEST', 'PR-OPS-FIXTURE', 'Operations request fixture',
               'DRAFT', '{"urgency":"NORMAL","quantity":1,"unit":"unit"}'::jsonb, $2, NOW(), NOW())`,
      [operationsProcurementWorkflowId, departments.get("OPERATIONS")],
    );

    const financeDocumentId = randomUUID();
    const financeStorageKey = `${randomUUID()}.pdf`;
    const financeBytes = Buffer.from("%PDF-1.4\nfinance fixture\n%%EOF");
    await fs.writeFile(path.join(TEST_STORAGE_PATH, financeStorageKey), financeBytes, {
      flag: "wx",
    });
    await testClient.query(
      `INSERT INTO "VehicleDocument"
        (id, "vehicleRef", "documentType", "departmentId", "originalFilename",
         "storageKey", "contentType", "sizeBytes", "uploadedAt", "createdAt", "updatedAt")
       VALUES ($1, 'FIN-TEST-01', 'Finance fixture', $2, 'finance-fixture.pdf',
               $3, 'application/pdf', $4, NOW(), NOW(), NOW())`,
      [
        financeDocumentId,
        departments.get("FINANCE"),
        financeStorageKey,
        financeBytes.length,
      ],
    );

    const fixtures = await copyOperationsFixtures(
      sourceClient,
      testClient,
      departments,
      TEST_STORAGE_PATH,
    );
    testStorageCreated = true;

    const sourceDepartmentCounts = await sourceClient.query(
      `SELECT
         (SELECT count(*) FROM "OperationalRecord" WHERE "departmentId" = $1) AS records,
         (SELECT count(*) FROM "VehicleDocument" WHERE "departmentId" = $1) AS documents`,
      [
        (
          await sourceClient.query(
            'SELECT id FROM "Department" WHERE code = $1',
            ["OPERATIONS"],
          )
        ).rows[0].id,
      ],
    );
    assert(
      fixtures.records.length === Number(sourceDepartmentCounts.rows[0].records) &&
        fixtures.documents.length === Number(sourceDepartmentCounts.rows[0].documents),
      "Test fixtures do not match the live Operations row counts.",
    );

    fixtures.operationsRecordId = fixtures.records[0]?.id;
    fixtures.financeRecordId = financeRecordId;
    fixtures.financeProjectId = financeProjectId;
    fixtures.operationsProcurementWorkflowId = operationsProcurementWorkflowId;
    fixtures.financeDocumentId = financeDocumentId;
    fixtures.financeDocumentSize = financeBytes.length;

    console.log("Isolated department authorization and workflow tests");
    console.log(
      `Fixtures: ${fixtures.records.length} Operations records, ${fixtures.documents.length} Operations documents; source data was read-only.`,
    );
    const results = await runTests(accounts, fixtures, departments);
    const passed = results.filter((result) => result.passed).length;
    const failed = results.length - passed;
    console.log(`\nResults: ${passed}/${results.length} passed; ${failed} failed.`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    await sourceClient.end();
    await testClient.end();
    if (testStorageCreated) {
      console.log("Isolated test document files remain in the configured temp directory.");
    }
  }
}

main().catch((error) => {
  console.error(`Department isolation tests failed: ${error.message}`);
  process.exitCode = 1;
});
