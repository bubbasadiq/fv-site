BEGIN;

CREATE TYPE "WorkflowType" AS ENUM (
    'PROCUREMENT_REQUEST',
    'FINANCE_PAYMENT',
    'FLEET_MAINTENANCE',
    'HR_LEAVE',
    'HSE_INCIDENT'
);

CREATE TYPE "WorkflowStatus" AS ENUM (
    'DRAFT',
    'SUBMITTED',
    'APPROVED',
    'REJECTED',
    'ORDERED',
    'RECEIVED',
    'PAID',
    'RECONCILED',
    'OPEN',
    'UNDER_REVIEW',
    'CONTAINED',
    'IN_PROGRESS',
    'COMPLETED',
    'CLOSED',
    'CANCELLED'
);

CREATE TABLE "DepartmentWorkflow" (
    "id" UUID NOT NULL,
    "workflowType" "WorkflowType" NOT NULL,
    "reference" VARCHAR(40) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "description" TEXT,
    "status" "WorkflowStatus" NOT NULL,
    "counterparty" VARCHAR(160),
    "amount" DECIMAL(14,2),
    "currency" CHAR(3),
    "dueDate" DATE,
    "details" JSONB NOT NULL,
    "departmentId" UUID NOT NULL,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "DepartmentWorkflow_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DepartmentWorkflow_departmentId_workflowType_reference_key"
ON "DepartmentWorkflow"("departmentId", "workflowType", "reference");
CREATE INDEX "DepartmentWorkflow_departmentId_workflowType_status_createdAt_idx"
ON "DepartmentWorkflow"("departmentId", "workflowType", "status", "createdAt");
CREATE INDEX "DepartmentWorkflow_createdByUserId_idx"
ON "DepartmentWorkflow"("createdByUserId");

ALTER TABLE "DepartmentWorkflow"
ADD CONSTRAINT "DepartmentWorkflow_departmentId_fkey"
FOREIGN KEY ("departmentId") REFERENCES "Department"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "DepartmentWorkflow"
ADD CONSTRAINT "DepartmentWorkflow_createdByUserId_fkey"
FOREIGN KEY ("createdByUserId") REFERENCES "user"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

INSERT INTO "Permission" ("id", "code", "description", "createdAt")
VALUES
    (gen_random_uuid(), 'procurement.approve', 'Approve or reject procurement requests in assigned departments.', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'finance.payment.approve', 'Approve or reject finance payments in assigned departments.', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'logistics.records.read', 'Read fleet and logistics records in assigned departments.', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "RolePermission" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), role.id, permission.id
FROM "Role" role
JOIN "Permission" permission
  ON (role."code" = 'COO' AND permission."code" = 'procurement.approve')
  OR (role."code" = 'CFO' AND permission."code" = 'finance.payment.approve')
  OR (role."code" = 'LOGISTICS_STOREKEEPER' AND permission."code" = 'logistics.records.read')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

COMMIT;
