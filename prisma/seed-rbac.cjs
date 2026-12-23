const { Client } = require("pg");
require("dotenv/config");

const roles = [
  ["SYSTEM_ADMIN", "System Administrator", "Manages accounts, roles, permissions and system configuration. Does not automatically grant financial approval authority."],
  ["BOARD_EXECUTIVE", "Board / Executive", "Company-wide oversight and explicitly delegated approvals."],
  ["COO", "Chief Operating Officer", "Operational oversight and delegated operational approvals."],
  ["CFO", "Chief Financial Officer", "Financial oversight and delegated financial approvals."],
  ["OPS_BD_LEAD", "Operations & BD Lead", "Coordinates operational workflows and reviews submissions."],
  ["PROJECT_MANAGER", "Project / Construction Manager", "Assigned projects, site reporting, quality and material requests."],
  ["FINANCE_LEAD", "Finance Lead", "Financial preparation, review and reconciliation."],
  ["FINANCE_ASSISTANT", "Finance Assistant", "Assigned financial data entry and record maintenance."],
  ["HR_OFFICER", "HR Officer", "Personnel and human resources records."],
  ["PROCUREMENT_OFFICER", "Procurement Officer", "Procurement requests, quotations and purchase orders."],
  ["HSE_OFFICER", "HSE Officer", "Health, safety and environmental records."],
  ["LOGISTICS_STOREKEEPER", "Logistics / Storekeeper", "Deliveries, stock movements and asset records."],
  ["GENERAL_SITE_STAFF", "General / Site Staff", "Limited access to assigned operational tasks."],
  ["SECURITY_SUPERVISOR", "Security Supervisor", "Manages guards, rosters and gate records, and reports security incidents."],
  ["SECURITY_GUARD", "Security Guard", "Records gate entries and clocks shifts in and out."]
];

const permissions = [
  ["system.users.read", "View user accounts"],
  ["system.users.manage", "Create and manage user accounts"],
  ["system.roles.read", "View roles and permissions"],
  ["system.roles.manage", "Assign roles and manage permissions"],
  ["system.settings.manage", "Manage system configuration"],

  ["records.read", "View permitted operational records"],
  ["records.create", "Create operational records"],
  ["records.update", "Update permitted operational records"],
  ["records.submit", "Submit records for review"],
  ["records.review", "Review submitted operational records"],
  ["records.read.all", "Read operational records across departments"],

  ["reports.read", "View permitted reports"],
  ["documents.read", "View controlled documents, files and forms in assigned departments"],
  ["documents.manage", "Manage controlled documents, files and forms in assigned departments"],
  ["inventory.read", "View stock, items and movements in assigned departments"],
  ["inventory.manage", "Manage items and stores, and record receipts, issues, transfers and counts"],
  ["inventory.request", "Raise material requests in assigned departments"],
  ["inventory.approve", "Approve material requests and post stock count adjustments"],
  ["business.leads.read", "View business leads in assigned departments"],
  ["business.leads.manage", "Create and update business leads in assigned departments"],
  ["projects.read", "View assigned projects"],
  ["projects.manage", "Manage assigned project records"],
  ["projects.read.all", "Read projects across departments for executive oversight"],

  ["finance.records.read", "View permitted financial records"],
  ["finance.records.read.all", "View financial records across departments"],
  ["finance.records.create", "Create financial records"],
  ["finance.records.update", "Update permitted financial records"],
  ["finance.reconcile", "Perform financial reconciliation"],
  ["finance.payment.prepare", "Prepare payment recommendations"],
  ["finance.payment.approve", "Approve payments within delegated authority"],

  ["hr.records.read", "View permitted HR records"],
  ["hr.records.manage", "Manage HR records"],
  ["procurement.read", "View procurement records"],
  ["procurement.manage", "Manage procurement workflows"],
  ["procurement.approve", "Approve or reject procurement requests in assigned departments"],
  ["hse.records.manage", "Manage HSE records"],
  ["logistics.records.read", "Read fleet and logistics records in assigned departments"],
  ["logistics.records.manage", "Manage logistics, stock and asset records"],
  ["logistics.documents.read", "View vehicle compliance documents"],
  ["logistics.documents.read.all", "View vehicle documents across departments"],
  ["logistics.documents.manage", "Upload and replace vehicle compliance documents"],
  ["security.read", "View guards, shift rosters and gate logs in assigned departments"],
  ["security.log", "Record gate entries and clock shifts in and out"],
  ["security.manage", "Manage the guard register and shift rosters"],
  ["security.read.all", "View security records across departments"],
  ["subcontractors.read", "View subcontractors, claims and ratings"],
  ["subcontractors.manage", "Register subcontractors, raise claims and record ratings"],
  ["subcontractors.approve", "Approve subcontractors and certify claims raised by others"],
  ["subcontractors.read.all", "View subcontractor records across departments"],
  ["hse.records.read.all", "View HSE incidents across departments, including security incidents"],
  ["messages.use", "Use Messages: channels, direct conversations and record discussions"]
];

const rolePermissions = {
  SECURITY_SUPERVISOR: [
    "security.read", "security.log", "security.manage",
    "hse.records.manage", "records.read", "records.create", "documents.read"
  ],
  SECURITY_GUARD: [
    "security.read", "security.log", "records.read", "documents.read"
  ],
  SYSTEM_ADMIN: [
    "system.users.read", "system.users.manage",
    "system.roles.read", "system.roles.manage",
    "system.settings.manage"
  ],
  BOARD_EXECUTIVE: [
    "records.read", "records.read.all", "reports.read",
    "projects.read", "projects.read.all",
    "finance.records.read", "finance.records.read.all",
    "documents.read",
    "security.read.all", "subcontractors.read", "subcontractors.read.all", "hse.records.read.all"
  ],
  COO: [
    "records.read", "records.read.all", "records.review", "reports.read",
    "projects.read", "projects.manage", "projects.read.all", "procurement.read",
    "procurement.approve",
    "logistics.documents.read", "logistics.documents.read.all",
    "logistics.documents.manage",
    "documents.read", "documents.manage", "logistics.records.read", "hr.records.read",
    "inventory.read", "inventory.approve",
    "security.read", "security.read.all", "subcontractors.read", "subcontractors.approve", "subcontractors.read.all", "hse.records.read.all"
  ],
  CFO: [
    "records.read", "records.review", "reports.read",
    "finance.records.read", "finance.records.create",
    "finance.records.update", "finance.reconcile",
    "finance.payment.prepare", "finance.payment.approve", "finance.records.read.all",
    "documents.read",
    "subcontractors.read", "subcontractors.read.all"
  ],
  OPS_BD_LEAD: [
    "records.read", "records.create", "records.update",
    "records.submit", "records.review", "reports.read",
    "business.leads.read", "business.leads.manage",
    "projects.read", "projects.manage", "procurement.read",
    "logistics.documents.read", "logistics.documents.manage",
    "documents.read", "documents.manage", "logistics.records.read",
    "inventory.read", "inventory.request", "inventory.approve",
    "security.read", "subcontractors.read", "subcontractors.manage", "subcontractors.approve"
  ],
  PROJECT_MANAGER: [
    "records.read", "records.create", "records.update",
    "records.submit", "projects.read", "projects.manage",
    "procurement.read", "logistics.documents.read",
    "documents.read",
    "inventory.read", "inventory.request", "inventory.approve",
    "subcontractors.read", "subcontractors.manage", "subcontractors.approve"
  ],
  FINANCE_LEAD: [
    "records.read", "records.create", "records.update",
    "records.submit", "finance.records.read",
    "finance.records.create", "finance.records.update",
    "finance.reconcile", "finance.payment.prepare",
    "documents.read",
    "inventory.read",
    "subcontractors.read"
  ],
  FINANCE_ASSISTANT: [
    "records.read", "records.create", "records.update",
    "finance.records.read", "finance.records.create",
    "finance.records.update",
    "documents.read"
  ],
  HR_OFFICER: [
    "records.read", "records.create", "records.update",
    "hr.records.read", "hr.records.manage",
    "documents.read", "documents.manage"
  ],
  PROCUREMENT_OFFICER: [
    "records.read", "records.create", "records.update",
    "procurement.read", "procurement.manage",
    "documents.read",
    "inventory.read",
    "subcontractors.read", "subcontractors.manage"
  ],
  HSE_OFFICER: [
    "records.read", "records.create", "records.update",
    "hse.records.manage",
    "documents.read",
    "inventory.read", "inventory.request",
    "subcontractors.read", "hse.records.read.all"
  ],
  LOGISTICS_STOREKEEPER: [
    "records.read", "records.create", "records.update",
    "logistics.records.manage",
    "logistics.records.read",
    "logistics.documents.read", "logistics.documents.manage",
    "documents.read",
    "inventory.read", "inventory.manage", "inventory.request"
  ],
  GENERAL_SITE_STAFF: [
    "records.read", "records.create", "records.submit",
    "projects.read",
    "documents.read",
    "inventory.read", "inventory.request"
  ]
};

// Messaging is for office staff. Site staff and guards do not get it.
for (const role of ["BOARD_EXECUTIVE", "COO", "CFO", "OPS_BD_LEAD", "PROJECT_MANAGER", "FINANCE_LEAD", "FINANCE_ASSISTANT", "HR_OFFICER", "PROCUREMENT_OFFICER", "HSE_OFFICER", "LOGISTICS_STOREKEEPER", "SECURITY_SUPERVISOR"]) {
  rolePermissions[role].push("messages.use");
}


async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not configured.");

  const client = new Client({ connectionString });
  await client.connect();

  try {
    await client.query("BEGIN");

    const userResult = await client.query(
      'SELECT id FROM "user" WHERE email = $1',
      [(process.env.ADMIN_EMAIL || "bubbasadiq@gmail.com").trim().toLowerCase()]
    );

    if (userResult.rowCount !== 1) {
      throw new Error(
        `Expected exactly one existing administrator account; found ${userResult.rowCount}. No seed changes will be committed.`
      );
    }

    const userId = userResult.rows[0].id;
    const roleIds = new Map();
    const permissionIds = new Map();

    for (const [code, name, description] of roles) {
      const result = await client.query(
        `INSERT INTO "Role" (id, code, name, description, "createdAt", "updatedAt")
         VALUES (gen_random_uuid(), $1, $2, $3, NOW(), NOW())
         ON CONFLICT (code) DO UPDATE
         SET name = EXCLUDED.name,
             description = EXCLUDED.description,
             "updatedAt" = NOW()
         RETURNING id`,
        [code, name, description]
      );
      roleIds.set(code, result.rows[0].id);
    }

    for (const [code, description] of permissions) {
      const result = await client.query(
        `INSERT INTO "Permission" (id, code, description, "createdAt")
         VALUES (gen_random_uuid(), $1, $2, NOW())
         ON CONFLICT (code) DO UPDATE
         SET description = EXCLUDED.description
         RETURNING id`,
        [code, description]
      );
      permissionIds.set(code, result.rows[0].id);
    }

    for (const [roleCode, permissionCodes] of Object.entries(rolePermissions)) {
      const roleId = roleIds.get(roleCode);

      for (const permissionCode of permissionCodes) {
        const permissionId = permissionIds.get(permissionCode);
        await client.query(
          `INSERT INTO "RolePermission" (id, "roleId", "permissionId")
           VALUES (gen_random_uuid(), $1, $2)
           ON CONFLICT ("roleId", "permissionId") DO NOTHING`,
          [roleId, permissionId]
        );
      }
    }

    const adminRoleId = roleIds.get("SYSTEM_ADMIN");
    await client.query(
      `INSERT INTO "UserRole" (id, "userId", "roleId", "assignedAt")
       VALUES (gen_random_uuid(), $1, $2, NOW())
       ON CONFLICT ("userId", "roleId") DO NOTHING`,
      [userId, adminRoleId]
    );

    await client.query("COMMIT");

    console.log("RBAC seed completed successfully.");
    console.log(`Roles defined: ${roles.length}`);
    console.log(`Permissions defined: ${permissions.length}`);
    console.log("System Administrator assigned to the existing account.");
    console.log("No financial approval permission was granted to System Administrator.");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}

main().catch(error => {
  console.error("RBAC seed failed:", error.message);
  process.exitCode = 1;
});
