-- CreateTable
CREATE TABLE "VehicleDocument" (
    "id" UUID NOT NULL,
    "vehicleRef" VARCHAR(80) NOT NULL,
    "documentType" VARCHAR(120) NOT NULL,
    "originalFilename" VARCHAR(255),
    "storageKey" VARCHAR(255),
    "contentType" VARCHAR(100),
    "sizeBytes" INTEGER,
    "expiryDate" DATE,
    "uploadedAt" TIMESTAMPTZ(6),
    "uploadedByUserId" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "VehicleDocument_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VehicleDocument_storageKey_key" ON "VehicleDocument"("storageKey");

-- CreateIndex
CREATE INDEX "VehicleDocument_vehicleRef_idx" ON "VehicleDocument"("vehicleRef");

-- CreateIndex
CREATE INDEX "VehicleDocument_expiryDate_idx" ON "VehicleDocument"("expiryDate");

-- CreateIndex
CREATE INDEX "VehicleDocument_uploadedByUserId_idx" ON "VehicleDocument"("uploadedByUserId");

-- CreateIndex
CREATE UNIQUE INDEX "VehicleDocument_vehicleRef_documentType_key" ON "VehicleDocument"("vehicleRef", "documentType");

-- AddForeignKey
ALTER TABLE "VehicleDocument" ADD CONSTRAINT "VehicleDocument_uploadedByUserId_fkey" FOREIGN KEY ("uploadedByUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
