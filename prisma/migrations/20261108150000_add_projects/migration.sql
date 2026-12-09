BEGIN;

CREATE TYPE "ProjectStatus" AS ENUM (
    'PLANNING',
    'ACTIVE',
    'ON_HOLD',
    'COMPLETED',
    'CANCELLED'
);

CREATE TABLE "Project" (
    "id" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "description" TEXT,
    "clientName" VARCHAR(160),
    "siteLocation" VARCHAR(200),
    "plannedStart" DATE,
    "plannedEnd" DATE,
    "status" "ProjectStatus" NOT NULL DEFAULT 'PLANNING',
    "departmentId" UUID NOT NULL,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "Project_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Project_departmentId_code_key"
ON "Project"("departmentId", "code");
CREATE INDEX "Project_departmentId_status_createdAt_idx"
ON "Project"("departmentId", "status", "createdAt");
CREATE INDEX "Project_createdByUserId_idx"
ON "Project"("createdByUserId");

ALTER TABLE "Project"
ADD CONSTRAINT "Project_departmentId_fkey"
FOREIGN KEY ("departmentId") REFERENCES "Department"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Project"
ADD CONSTRAINT "Project_createdByUserId_fkey"
FOREIGN KEY ("createdByUserId") REFERENCES "user"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

INSERT INTO "Permission" ("id", "code", "description", "createdAt")
VALUES
    (gen_random_uuid(), 'projects.read', 'Read projects in assigned departments.', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'projects.manage', 'Create and update projects in assigned departments.', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'projects.read.all', 'Read projects across departments for executive oversight.', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "RolePermission" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), role.id, permission.id
FROM "Role" role
JOIN "Permission" permission
  ON (
      role."code" IN ('COO', 'OPS_BD_LEAD', 'PROJECT_MANAGER')
      AND permission."code" IN ('projects.read', 'projects.manage')
  )
  OR (
      role."code" IN ('BOARD_EXECUTIVE', 'COO')
      AND permission."code" IN ('projects.read', 'projects.read.all')
  )
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

COMMIT;
