BEGIN;

-- Security and subcontractor modules: roles, permissions and the Security department.
-- Register data lives in the existing RegisterEntry table, so no new tables are needed.

INSERT INTO "Role" ("id", "code", "name", "description", "createdAt", "updatedAt")
VALUES
    (gen_random_uuid(), 'SECURITY_SUPERVISOR', 'Security Supervisor', 'Manages guards, rosters and gate records, and reports security incidents.', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'SECURITY_GUARD', 'Security Guard', 'Records gate entries and clocks shifts in and out.', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "Permission" ("id", "code", "description", "createdAt")
VALUES
    (gen_random_uuid(), 'security.read', 'View guards, shift rosters and gate logs in assigned departments.', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'security.log', 'Record gate entries and clock shifts in and out.', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'security.manage', 'Manage the guard register and shift rosters.', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'security.read.all', 'View security records across departments.', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'subcontractors.read', 'View subcontractors, claims and ratings.', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'subcontractors.manage', 'Register subcontractors, raise claims and record ratings.', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'subcontractors.approve', 'Approve subcontractors and certify claims raised by others.', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'subcontractors.read.all', 'View subcontractor records across departments.', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'hse.records.read.all', 'View HSE incidents across departments, including security incidents.', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "RolePermission" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), role.id, permission.id
FROM "Role" role
JOIN "Permission" permission ON (
       (permission."code" = 'security.read' AND role."code" IN ('SECURITY_SUPERVISOR', 'SECURITY_GUARD', 'COO', 'OPS_BD_LEAD'))
    OR (permission."code" = 'security.log' AND role."code" IN ('SECURITY_SUPERVISOR', 'SECURITY_GUARD'))
    OR (permission."code" = 'security.manage' AND role."code" IN ('SECURITY_SUPERVISOR'))
    OR (permission."code" = 'security.read.all' AND role."code" IN ('COO', 'BOARD_EXECUTIVE'))
    OR (permission."code" = 'subcontractors.read' AND role."code" IN ('COO', 'OPS_BD_LEAD', 'PROJECT_MANAGER', 'PROCUREMENT_OFFICER', 'FINANCE_LEAD', 'CFO', 'HSE_OFFICER', 'BOARD_EXECUTIVE'))
    OR (permission."code" = 'subcontractors.manage' AND role."code" IN ('OPS_BD_LEAD', 'PROJECT_MANAGER', 'PROCUREMENT_OFFICER'))
    OR (permission."code" = 'subcontractors.approve' AND role."code" IN ('COO', 'OPS_BD_LEAD', 'PROJECT_MANAGER'))
    OR (permission."code" = 'subcontractors.read.all' AND role."code" IN ('COO', 'CFO', 'BOARD_EXECUTIVE'))
    OR (permission."code" = 'hse.records.read.all' AND role."code" IN ('HSE_OFFICER', 'COO', 'BOARD_EXECUTIVE'))
    -- Security supervisors report security incidents and use the shared tools.
    OR (permission."code" IN ('hse.records.manage', 'records.read', 'records.create', 'documents.read') AND role."code" IN ('SECURITY_SUPERVISOR'))
    OR (permission."code" IN ('records.read', 'documents.read') AND role."code" IN ('SECURITY_GUARD'))
)
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "Department" ("id", "code", "name", "createdAt", "updatedAt")
SELECT gen_random_uuid(), 'SECURITY', 'Security', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "Department" WHERE "code" = 'SECURITY' OR lower("name") = 'security');

COMMIT;
