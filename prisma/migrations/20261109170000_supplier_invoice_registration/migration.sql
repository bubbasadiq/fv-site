CREATE TYPE "SupplierInvoiceStatus" AS ENUM ('ON_HOLD', 'AWAITING_REVIEW');
CREATE TABLE "SupplierInvoice" (
  "id" UUID NOT NULL PRIMARY KEY,
  "requestKey" UUID NOT NULL UNIQUE,
  "invoiceNumber" VARCHAR(100) NOT NULL,
  "invoiceDate" DATE NOT NULL,
  "currency" CHAR(3) NOT NULL,
  "amount" DECIMAL(14,2) NOT NULL CHECK ("amount" > 0),
  "status" "SupplierInvoiceStatus" NOT NULL DEFAULT 'ON_HOLD',
  "discrepancies" JSONB NOT NULL,
  "purchaseOrderId" UUID NOT NULL REFERENCES "PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "supplierId" UUID NOT NULL REFERENCES "Supplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "createdByUserId" TEXT REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("supplierId", "invoiceNumber")
);
CREATE INDEX "SupplierInvoice_purchaseOrderId_createdAt_idx" ON "SupplierInvoice"("purchaseOrderId", "createdAt");
CREATE TABLE "SupplierInvoiceLine" (
  "id" UUID NOT NULL PRIMARY KEY,
  "invoiceId" UUID NOT NULL REFERENCES "SupplierInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "orderLineId" UUID NOT NULL REFERENCES "PurchaseOrderLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "quantity" INTEGER NOT NULL CHECK ("quantity" > 0),
  "unitPrice" DECIMAL(14,2) NOT NULL CHECK ("unitPrice" > 0),
  UNIQUE ("invoiceId", "orderLineId")
);
CREATE INDEX "SupplierInvoiceLine_orderLineId_idx" ON "SupplierInvoiceLine"("orderLineId");
