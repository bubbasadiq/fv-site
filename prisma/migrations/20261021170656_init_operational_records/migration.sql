-- CreateTable
CREATE TABLE "OperationalRecord" (
    "id" UUID NOT NULL,
    "moduleKey" VARCHAR(80) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "status" VARCHAR(40) NOT NULL DEFAULT 'DRAFT',
    "ownerName" VARCHAR(160),
    "createdByUserId" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "OperationalRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" UUID NOT NULL,
    "entityType" VARCHAR(80) NOT NULL,
    "entityId" UUID NOT NULL,
    "action" VARCHAR(80) NOT NULL,
    "actorUserId" UUID,
    "actorLabel" VARCHAR(160),
    "summary" TEXT,
    "changes" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OperationalRecord_moduleKey_status_idx" ON "OperationalRecord"("moduleKey", "status");

-- CreateIndex
CREATE INDEX "OperationalRecord_createdAt_idx" ON "OperationalRecord"("createdAt");

-- CreateIndex
CREATE INDEX "OperationalRecord_createdByUserId_idx" ON "OperationalRecord"("createdByUserId");

-- CreateIndex
CREATE INDEX "AuditEvent_entityType_entityId_createdAt_idx" ON "AuditEvent"("entityType", "entityId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditEvent_actorUserId_createdAt_idx" ON "AuditEvent"("actorUserId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditEvent_createdAt_idx" ON "AuditEvent"("createdAt");
