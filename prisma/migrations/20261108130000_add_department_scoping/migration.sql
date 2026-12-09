BEGIN;

CREATE TABLE "Department" (
    "id" UUID NOT NULL,
    "code" VARCHAR(80) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "Department_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "UserDepartment" (
    "id" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "departmentId" UUID NOT NULL,
    "assignedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UserDepartment_pkey" PRIMARY KEY ("id")
);

INSERT INTO "Department" ("id", "code", "name", "createdAt", "updatedAt")
VALUES (
    '00000000-0000-4000-8000-000000000001',
    'OPERATIONS',
    'Operations',
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
);

ALTER TABLE "OperationalRecord" ADD COLUMN "departmentId" UUID;
ALTER TABLE "VehicleDocument" ADD COLUMN "departmentId" UUID;

UPDATE "OperationalRecord"
SET "departmentId" = '00000000-0000-4000-8000-000000000001';

UPDATE "VehicleDocument"
SET "departmentId" = '00000000-0000-4000-8000-000000000001';

ALTER TABLE "OperationalRecord"
ALTER COLUMN "departmentId" SET NOT NULL;

ALTER TABLE "VehicleDocument"
ALTER COLUMN "departmentId" SET NOT NULL;

DROP INDEX "VehicleDocument_vehicleRef_documentType_key";

CREATE UNIQUE INDEX "Department_code_key" ON "Department"("code");
CREATE INDEX "UserDepartment_departmentId_idx" ON "UserDepartment"("departmentId");
CREATE UNIQUE INDEX "UserDepartment_userId_departmentId_key"
ON "UserDepartment"("userId", "departmentId");
CREATE INDEX "OperationalRecord_departmentId_createdAt_idx"
ON "OperationalRecord"("departmentId", "createdAt");
CREATE INDEX "VehicleDocument_departmentId_vehicleRef_idx"
ON "VehicleDocument"("departmentId", "vehicleRef");
CREATE UNIQUE INDEX "VehicleDocument_departmentId_vehicleRef_documentType_key"
ON "VehicleDocument"("departmentId", "vehicleRef", "documentType");

ALTER TABLE "UserDepartment"
ADD CONSTRAINT "UserDepartment_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "user"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "UserDepartment"
ADD CONSTRAINT "UserDepartment_departmentId_fkey"
FOREIGN KEY ("departmentId") REFERENCES "Department"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "OperationalRecord"
ADD CONSTRAINT "OperationalRecord_departmentId_fkey"
FOREIGN KEY ("departmentId") REFERENCES "Department"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "VehicleDocument"
ADD CONSTRAINT "VehicleDocument_departmentId_fkey"
FOREIGN KEY ("departmentId") REFERENCES "Department"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

COMMIT;
