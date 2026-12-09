ALTER TYPE "SupplierInvoiceStatus" ADD VALUE IF NOT EXISTS 'VERIFIED';
ALTER TYPE "SupplierInvoiceStatus" ADD VALUE IF NOT EXISTS 'REJECTED';

BEGIN;

ALTER TABLE "SupplierInvoice"
    ADD COLUMN "decidedByUserId" TEXT,
    ADD COLUMN "decidedAt" TIMESTAMPTZ(6),
    ADD COLUMN "decisionNote" TEXT,
    ADD COLUMN "paymentWorkflowId" UUID;

CREATE UNIQUE INDEX "SupplierInvoice_paymentWorkflowId_key" ON "SupplierInvoice"("paymentWorkflowId");

ALTER TABLE "SupplierInvoice" ADD CONSTRAINT "SupplierInvoice_decidedByUserId_fkey" FOREIGN KEY ("decidedByUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SupplierInvoice" ADD CONSTRAINT "SupplierInvoice_paymentWorkflowId_fkey" FOREIGN KEY ("paymentWorkflowId") REFERENCES "DepartmentWorkflow"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
