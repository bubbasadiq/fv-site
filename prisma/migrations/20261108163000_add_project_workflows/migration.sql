BEGIN;

CREATE TYPE "ProjectWorkItemType" AS ENUM (
    'TASK',
    'SITE_DIARY',
    'SITE_REPORT',
    'ISSUE'
);

CREATE TYPE "ProjectWorkItemStatus" AS ENUM (
    'TODO',
    'IN_PROGRESS',
    'BLOCKED',
    'COMPLETED',
    'DRAFT',
    'SUBMITTED',
    'OPEN',
    'RESOLVED',
    'CLOSED',
    'CANCELLED'
);

CREATE TABLE "ProjectWorkItem" (
    "id" UUID NOT NULL,
    "projectId" UUID NOT NULL,
    "type" "ProjectWorkItemType" NOT NULL,
    "status" "ProjectWorkItemStatus" NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "description" TEXT,
    "activityDate" DATE,
    "dueDate" DATE,
    "assigneeName" VARCHAR(160),
    "priority" VARCHAR(20),
    "progressPercent" INTEGER,
    "weather" VARCHAR(80),
    "workCompleted" TEXT,
    "workforceCount" INTEGER,
    "equipment" TEXT,
    "safetyNotes" TEXT,
    "risks" TEXT,
    "severity" VARCHAR(20),
    "location" VARCHAR(200),
    "correctiveAction" TEXT,
    "resolution" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "ProjectWorkItem_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ProjectWorkItem_progressPercent_check"
        CHECK ("progressPercent" IS NULL OR "progressPercent" BETWEEN 0 AND 100),
    CONSTRAINT "ProjectWorkItem_workforceCount_check"
        CHECK ("workforceCount" IS NULL OR "workforceCount" >= 0)
);

CREATE INDEX "ProjectWorkItem_projectId_type_status_createdAt_idx"
ON "ProjectWorkItem"("projectId", "type", "status", "createdAt");
CREATE INDEX "ProjectWorkItem_createdByUserId_idx"
ON "ProjectWorkItem"("createdByUserId");

ALTER TABLE "ProjectWorkItem"
ADD CONSTRAINT "ProjectWorkItem_projectId_fkey"
FOREIGN KEY ("projectId") REFERENCES "Project"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProjectWorkItem"
ADD CONSTRAINT "ProjectWorkItem_createdByUserId_fkey"
FOREIGN KEY ("createdByUserId") REFERENCES "user"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;
