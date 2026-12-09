CREATE TYPE "SupplierDeliveryStatus" AS ENUM ('EXPECTED', 'ARRIVED', 'CANCELLED');
CREATE TABLE "SupplierDelivery" (
  "id" UUID NOT NULL PRIMARY KEY,
  "requestKey" UUID NOT NULL UNIQUE,
  "purchaseOrderId" UUID NOT NULL REFERENCES "PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "reference" VARCHAR(100) NOT NULL,
  "expectedDate" DATE NOT NULL,
  "actualDate" DATE,
  "status" "SupplierDeliveryStatus" NOT NULL DEFAULT 'EXPECTED',
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdByUserId" TEXT REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "SupplierDelivery_status_date_check" CHECK (
    ("status" = 'ARRIVED' AND "actualDate" IS NOT NULL) OR
    ("status" IN ('EXPECTED', 'CANCELLED') AND "actualDate" IS NULL)
  ),
  CONSTRAINT "SupplierDelivery_purchaseOrderId_reference_key" UNIQUE ("purchaseOrderId", "reference")
);
CREATE INDEX "SupplierDelivery_purchaseOrderId_expectedDate_idx" ON "SupplierDelivery"("purchaseOrderId", "expectedDate");
