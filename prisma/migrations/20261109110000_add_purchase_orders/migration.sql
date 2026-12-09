CREATE TYPE "PurchaseOrderStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CANCELLED');
CREATE TABLE "PurchaseOrder" (
  "id" UUID NOT NULL PRIMARY KEY,
  "requestKey" UUID NOT NULL UNIQUE,
  "reference" VARCHAR(40) NOT NULL UNIQUE,
  "status" "PurchaseOrderStatus" NOT NULL DEFAULT 'DRAFT',
  "requisitionId" UUID NOT NULL REFERENCES "DepartmentWorkflow"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "supplierId" UUID NOT NULL REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "departmentId" UUID NOT NULL REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "currency" CHAR(3) NOT NULL,
  "terms" TEXT NOT NULL,
  "createdByUserId" TEXT REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(6) NOT NULL
);
CREATE INDEX "PurchaseOrder_departmentId_status_createdAt_idx" ON "PurchaseOrder"("departmentId", "status", "createdAt");
CREATE INDEX "PurchaseOrder_requisitionId_idx" ON "PurchaseOrder"("requisitionId");
CREATE INDEX "PurchaseOrder_supplierId_idx" ON "PurchaseOrder"("supplierId");
CREATE TABLE "PurchaseOrderLine" (
  "id" UUID NOT NULL PRIMARY KEY,
  "purchaseOrderId" UUID NOT NULL REFERENCES "PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "position" INTEGER NOT NULL,
  "description" VARCHAR(200) NOT NULL,
  "unit" VARCHAR(40) NOT NULL,
  "quantity" INTEGER NOT NULL CHECK ("quantity" > 0),
  "unitPrice" DECIMAL(14,2) NOT NULL CHECK ("unitPrice" > 0),
  UNIQUE ("purchaseOrderId", "position")
);
