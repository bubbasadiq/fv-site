BEGIN;

CREATE TYPE "StockMovementType" AS ENUM ('RECEIPT', 'ISSUE', 'TRANSFER_OUT', 'TRANSFER_IN', 'ADJUSTMENT');
CREATE TYPE "MaterialRequestStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'PARTIALLY_ISSUED', 'ISSUED', 'CANCELLED');
CREATE TYPE "StockCountStatus" AS ENUM ('OPEN', 'SUBMITTED', 'POSTED', 'CANCELLED');

CREATE TABLE "StockLocation" (
    "id" UUID NOT NULL,
    "departmentId" UUID NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "site" VARCHAR(160),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "StockLocation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "InventoryItem" (
    "id" UUID NOT NULL,
    "departmentId" UUID NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "category" VARCHAR(40) NOT NULL,
    "unit" VARCHAR(20) NOT NULL,
    "reorderLevel" INTEGER NOT NULL DEFAULT 0,
    "unitCost" DECIMAL(14,2),
    "currency" CHAR(3) NOT NULL DEFAULT 'NGN',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "InventoryItem_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "InventoryItem_reorderLevel_check" CHECK ("reorderLevel" >= 0),
    CONSTRAINT "InventoryItem_unitCost_check" CHECK ("unitCost" IS NULL OR "unitCost" >= 0),
    CONSTRAINT "InventoryItem_version_check" CHECK ("version" > 0)
);

CREATE TABLE "MaterialRequest" (
    "id" UUID NOT NULL,
    "departmentId" UUID NOT NULL,
    "reference" VARCHAR(40) NOT NULL,
    "project" VARCHAR(160) NOT NULL,
    "requiredBy" DATE,
    "notes" TEXT,
    "status" "MaterialRequestStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdByUserId" TEXT,
    "approvedByUserId" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "MaterialRequest_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "MaterialRequest_version_check" CHECK ("version" > 0)
);

CREATE TABLE "MaterialRequestLine" (
    "id" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "issuedQuantity" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "MaterialRequestLine_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "MaterialRequestLine_quantity_check" CHECK ("quantity" > 0),
    CONSTRAINT "MaterialRequestLine_issuedQuantity_check" CHECK ("issuedQuantity" >= 0 AND "issuedQuantity" <= "quantity")
);

CREATE TABLE "StockCount" (
    "id" UUID NOT NULL,
    "departmentId" UUID NOT NULL,
    "locationId" UUID NOT NULL,
    "reference" VARCHAR(40) NOT NULL,
    "countDate" DATE NOT NULL,
    "status" "StockCountStatus" NOT NULL DEFAULT 'OPEN',
    "notes" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdByUserId" TEXT,
    "postedByUserId" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "StockCount_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StockCount_version_check" CHECK ("version" > 0)
);

CREATE TABLE "StockCountLine" (
    "id" UUID NOT NULL,
    "countId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "systemQuantity" INTEGER NOT NULL,
    "countedQuantity" INTEGER,
    CONSTRAINT "StockCountLine_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StockCountLine_countedQuantity_check" CHECK ("countedQuantity" IS NULL OR "countedQuantity" >= 0)
);

CREATE TABLE "StockMovement" (
    "id" UUID NOT NULL,
    "departmentId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "locationId" UUID NOT NULL,
    "movementType" "StockMovementType" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "reference" VARCHAR(40) NOT NULL,
    "groupId" UUID NOT NULL,
    "materialRequestId" UUID,
    "stockCountId" UUID,
    "counterparty" VARCHAR(160),
    "project" VARCHAR(160),
    "note" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StockMovement_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StockMovement_quantity_check" CHECK ("quantity" <> 0),
    CONSTRAINT "StockMovement_sign_check" CHECK (
        ("movementType" IN ('RECEIPT', 'TRANSFER_IN') AND "quantity" > 0)
        OR ("movementType" IN ('ISSUE', 'TRANSFER_OUT') AND "quantity" < 0)
        OR "movementType" = 'ADJUSTMENT'
    )
);

CREATE UNIQUE INDEX "StockLocation_departmentId_code_key" ON "StockLocation"("departmentId", "code");
CREATE UNIQUE INDEX "InventoryItem_departmentId_code_key" ON "InventoryItem"("departmentId", "code");
CREATE INDEX "InventoryItem_departmentId_active_name_idx" ON "InventoryItem"("departmentId", "active", "name");
CREATE UNIQUE INDEX "MaterialRequest_reference_key" ON "MaterialRequest"("reference");
CREATE INDEX "MaterialRequest_departmentId_status_createdAt_idx" ON "MaterialRequest"("departmentId", "status", "createdAt");
CREATE INDEX "MaterialRequest_createdByUserId_idx" ON "MaterialRequest"("createdByUserId");
CREATE INDEX "MaterialRequest_approvedByUserId_idx" ON "MaterialRequest"("approvedByUserId");
CREATE UNIQUE INDEX "MaterialRequestLine_requestId_itemId_key" ON "MaterialRequestLine"("requestId", "itemId");
CREATE INDEX "MaterialRequestLine_itemId_idx" ON "MaterialRequestLine"("itemId");
CREATE UNIQUE INDEX "StockCount_reference_key" ON "StockCount"("reference");
CREATE INDEX "StockCount_departmentId_status_createdAt_idx" ON "StockCount"("departmentId", "status", "createdAt");
CREATE INDEX "StockCount_locationId_idx" ON "StockCount"("locationId");
CREATE INDEX "StockCount_createdByUserId_idx" ON "StockCount"("createdByUserId");
CREATE INDEX "StockCount_postedByUserId_idx" ON "StockCount"("postedByUserId");
CREATE UNIQUE INDEX "StockCountLine_countId_itemId_key" ON "StockCountLine"("countId", "itemId");
CREATE INDEX "StockCountLine_itemId_idx" ON "StockCountLine"("itemId");
CREATE INDEX "StockMovement_itemId_locationId_idx" ON "StockMovement"("itemId", "locationId");
CREATE INDEX "StockMovement_departmentId_movementType_createdAt_idx" ON "StockMovement"("departmentId", "movementType", "createdAt");
CREATE INDEX "StockMovement_groupId_idx" ON "StockMovement"("groupId");
CREATE INDEX "StockMovement_materialRequestId_idx" ON "StockMovement"("materialRequestId");
CREATE INDEX "StockMovement_stockCountId_idx" ON "StockMovement"("stockCountId");
CREATE INDEX "StockMovement_createdByUserId_idx" ON "StockMovement"("createdByUserId");

ALTER TABLE "StockLocation" ADD CONSTRAINT "StockLocation_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "InventoryItem" ADD CONSTRAINT "InventoryItem_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MaterialRequest" ADD CONSTRAINT "MaterialRequest_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MaterialRequest" ADD CONSTRAINT "MaterialRequest_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "MaterialRequest" ADD CONSTRAINT "MaterialRequest_approvedByUserId_fkey" FOREIGN KEY ("approvedByUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "MaterialRequestLine" ADD CONSTRAINT "MaterialRequestLine_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "MaterialRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MaterialRequestLine" ADD CONSTRAINT "MaterialRequestLine_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "InventoryItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockCount" ADD CONSTRAINT "StockCount_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockCount" ADD CONSTRAINT "StockCount_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "StockLocation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockCount" ADD CONSTRAINT "StockCount_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "StockCount" ADD CONSTRAINT "StockCount_postedByUserId_fkey" FOREIGN KEY ("postedByUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "StockCountLine" ADD CONSTRAINT "StockCountLine_countId_fkey" FOREIGN KEY ("countId") REFERENCES "StockCount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StockCountLine" ADD CONSTRAINT "StockCountLine_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "InventoryItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "InventoryItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "StockLocation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_materialRequestId_fkey" FOREIGN KEY ("materialRequestId") REFERENCES "MaterialRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_stockCountId_fkey" FOREIGN KEY ("stockCountId") REFERENCES "StockCount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StockMovement" ADD CONSTRAINT "StockMovement_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The ledger is append-only.
-- The body avoids a literal semicolon (written as \073) so migration tools
-- that split scripts on semicolons apply it as one statement.
CREATE FUNCTION "StockMovement_prevent_change"() RETURNS trigger LANGUAGE plpgsql AS E'BEGIN RAISE EXCEPTION ''Stock movements are immutable, record a correcting movement instead.''\073 END';
CREATE TRIGGER "StockMovement_immutable" BEFORE UPDATE OR DELETE ON "StockMovement"
  FOR EACH ROW EXECUTE FUNCTION "StockMovement_prevent_change"();

INSERT INTO "Permission" ("id", "code", "description", "createdAt")
VALUES
    (gen_random_uuid(), 'inventory.read', 'View stock, items and movements in assigned departments.', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'inventory.manage', 'Manage items and stores, and record receipts, issues, transfers and counts.', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'inventory.request', 'Raise material requests in assigned departments.', CURRENT_TIMESTAMP),
    (gen_random_uuid(), 'inventory.approve', 'Approve material requests and post stock count adjustments.', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "RolePermission" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), role.id, permission.id
FROM "Role" role
JOIN "Permission" permission ON (
       (permission."code" = 'inventory.read' AND role."code" IN ('COO', 'OPS_BD_LEAD', 'PROJECT_MANAGER', 'FINANCE_LEAD', 'PROCUREMENT_OFFICER', 'LOGISTICS_STOREKEEPER', 'HSE_OFFICER', 'GENERAL_SITE_STAFF'))
    OR (permission."code" = 'inventory.manage' AND role."code" IN ('LOGISTICS_STOREKEEPER'))
    OR (permission."code" = 'inventory.request' AND role."code" IN ('OPS_BD_LEAD', 'PROJECT_MANAGER', 'LOGISTICS_STOREKEEPER', 'HSE_OFFICER', 'GENERAL_SITE_STAFF'))
    OR (permission."code" = 'inventory.approve' AND role."code" IN ('COO', 'OPS_BD_LEAD', 'PROJECT_MANAGER'))
)
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

COMMIT;
