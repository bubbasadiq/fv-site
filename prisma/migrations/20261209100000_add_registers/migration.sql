BEGIN;

CREATE TABLE "RegisterEntry" (
    "id" UUID NOT NULL,
    "registerKey" VARCHAR(60) NOT NULL,
    "reference" VARCHAR(40) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "status" VARCHAR(40) NOT NULL,
    "data" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "departmentId" UUID NOT NULL,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "RegisterEntry_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "RegisterEntry_version_check" CHECK ("version" > 0)
);

CREATE TABLE "RegisterAttachment" (
    "id" UUID NOT NULL,
    "entryId" UUID NOT NULL,
    "originalFilename" VARCHAR(255) NOT NULL,
    "storageKey" VARCHAR(80) NOT NULL,
    "contentType" VARCHAR(100) NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "uploadedByUserId" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RegisterAttachment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "RegisterAttachment_sizeBytes_check" CHECK ("sizeBytes" > 0)
);

CREATE UNIQUE INDEX "RegisterEntry_registerKey_reference_key" ON "RegisterEntry"("registerKey", "reference");
CREATE INDEX "RegisterEntry_registerKey_departmentId_status_createdAt_idx" ON "RegisterEntry"("registerKey", "departmentId", "status", "createdAt");
CREATE INDEX "RegisterEntry_createdByUserId_idx" ON "RegisterEntry"("createdByUserId");
CREATE UNIQUE INDEX "RegisterAttachment_storageKey_key" ON "RegisterAttachment"("storageKey");
CREATE INDEX "RegisterAttachment_entryId_createdAt_idx" ON "RegisterAttachment"("entryId", "createdAt");
CREATE INDEX "RegisterAttachment_uploadedByUserId_idx" ON "RegisterAttachment"("uploadedByUserId");

ALTER TABLE "RegisterEntry" ADD CONSTRAINT "RegisterEntry_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RegisterEntry" ADD CONSTRAINT "RegisterEntry_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "RegisterAttachment" ADD CONSTRAINT "RegisterAttachment_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "RegisterEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "RegisterAttachment" ADD CONSTRAINT "RegisterAttachment_uploadedByUserId_fkey" FOREIGN KEY ("uploadedByUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Permissions introduced with the register pages. Role grants for existing
-- databases mirror prisma/seed-rbac.cjs.
INSERT INTO "Permission" ("id", "code", "description", "createdAt")
VALUES
    (gen_random_uuid(), 'documents.read', 'View controlled documents, files and forms in assigned departments.', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'documents.manage', 'Manage controlled documents, files and forms in assigned departments.', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "RolePermission" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), role.id, permission.id
FROM "Role" role
JOIN "Permission" permission ON (
       (permission."code" = 'documents.read' AND role."code" IN ('BOARD_EXECUTIVE', 'COO', 'CFO', 'OPS_BD_LEAD', 'PROJECT_MANAGER', 'FINANCE_LEAD', 'FINANCE_ASSISTANT', 'HR_OFFICER', 'PROCUREMENT_OFFICER', 'HSE_OFFICER', 'LOGISTICS_STOREKEEPER', 'GENERAL_SITE_STAFF'))
    OR (permission."code" = 'documents.manage' AND role."code" IN ('COO', 'OPS_BD_LEAD', 'HR_OFFICER'))
    OR (permission."code" = 'logistics.records.read' AND role."code" IN ('COO', 'OPS_BD_LEAD'))
    OR (permission."code" = 'hr.records.read' AND role."code" IN ('COO'))
)
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

COMMIT;
