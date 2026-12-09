ALTER TABLE "GoodsReceipt" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "GoodsReceipt" ADD CONSTRAINT "GoodsReceipt_version_positive" CHECK ("version" > 0);
