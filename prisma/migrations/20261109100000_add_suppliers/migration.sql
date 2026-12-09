CREATE TABLE "Supplier" (
  "id" UUID NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "contactName" VARCHAR(160),
  "contactEmail" VARCHAR(254),
  "contactPhone" VARCHAR(40),
  "notes" TEXT,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "version" INTEGER NOT NULL DEFAULT 1,
  "departmentId" UUID NOT NULL,
  "createdByUserId" TEXT,
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "Supplier_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Supplier_version_check" CHECK ("version" > 0),
  CONSTRAINT "Supplier_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "Supplier_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "Supplier_departmentId_active_name_idx" ON "Supplier"("departmentId", "active", "name");
CREATE INDEX "Supplier_createdByUserId_idx" ON "Supplier"("createdByUserId");
