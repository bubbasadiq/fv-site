CREATE TABLE "GoodsReceipt" (
  "id" UUID NOT NULL PRIMARY KEY,
  "requestKey" UUID NOT NULL UNIQUE,
  "reference" VARCHAR(100) NOT NULL,
  "purchaseOrderId" UUID NOT NULL REFERENCES "PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "deliveryId" UUID NOT NULL REFERENCES "SupplierDelivery"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "receivedDate" DATE NOT NULL,
  "createdByUserId" TEXT REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("purchaseOrderId", "reference")
);
CREATE INDEX "GoodsReceipt_purchaseOrderId_createdAt_idx" ON "GoodsReceipt"("purchaseOrderId", "createdAt");
CREATE INDEX "GoodsReceipt_deliveryId_idx" ON "GoodsReceipt"("deliveryId");
CREATE TABLE "GoodsReceiptLine" (
  "id" UUID NOT NULL PRIMARY KEY,
  "receiptId" UUID NOT NULL REFERENCES "GoodsReceipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "orderLineId" UUID NOT NULL REFERENCES "PurchaseOrderLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "accepted" INTEGER NOT NULL CHECK ("accepted" >= 0),
  "rejected" INTEGER NOT NULL CHECK ("rejected" >= 0),
  "discrepancy" TEXT,
  CHECK ("accepted" + "rejected" > 0),
  CHECK ("rejected" = 0 OR ("discrepancy" IS NOT NULL AND length(btrim("discrepancy")) > 0)),
  UNIQUE ("receiptId", "orderLineId")
);
CREATE INDEX "GoodsReceiptLine_orderLineId_idx" ON "GoodsReceiptLine"("orderLineId");
