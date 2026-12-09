BEGIN;

CREATE TYPE "BusinessLeadStatus" AS ENUM ('NEW', 'CONTACTED', 'QUALIFIED', 'DISQUALIFIED');

CREATE TABLE "BusinessLead" (
    "id" UUID NOT NULL,
    "organisation" VARCHAR(160) NOT NULL,
    "contactName" VARCHAR(160) NOT NULL,
    "contactEmail" VARCHAR(254),
    "contactPhone" VARCHAR(40),
    "notes" TEXT,
    "followUpDate" DATE,
    "status" "BusinessLeadStatus" NOT NULL DEFAULT 'NEW',
    "version" INTEGER NOT NULL DEFAULT 1,
    "departmentId" UUID NOT NULL,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "BusinessLead_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "BusinessLead_version_check" CHECK ("version" > 0),
    CONSTRAINT "BusinessLead_departmentId_fkey" FOREIGN KEY ("departmentId")
      REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "BusinessLead_createdByUserId_fkey" FOREIGN KEY ("createdByUserId")
      REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "BusinessLead_departmentId_status_createdAt_idx"
  ON "BusinessLead"("departmentId", "status", "createdAt");
CREATE INDEX "BusinessLead_createdByUserId_idx" ON "BusinessLead"("createdByUserId");

INSERT INTO "Permission" ("id", "code", "description", "createdAt")
VALUES
    (gen_random_uuid(), 'business.leads.read', 'View business leads in assigned departments.', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'business.leads.manage', 'Create and update business leads in assigned departments.', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "RolePermission" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), role.id, permission.id
FROM "Role" role
JOIN "Permission" permission
  ON role."code" = 'OPS_BD_LEAD'
 AND permission."code" IN ('business.leads.read', 'business.leads.manage')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

COMMIT;
