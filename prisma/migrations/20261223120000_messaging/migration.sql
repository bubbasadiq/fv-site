BEGIN;

-- Messaging for office staff: channels, direct conversations and record discussions.
-- Private conversations are readable by their members only, and no role overrides this.

-- CreateEnum
CREATE TYPE "ConversationKind" AS ENUM ('CHANNEL', 'DIRECT', 'RECORD');

-- CreateEnum
CREATE TYPE "ConversationMemberStatus" AS ENUM ('ACTIVE', 'REQUESTED');

-- CreateTable
CREATE TABLE "Conversation" (
    "id" UUID NOT NULL,
    "kind" "ConversationKind" NOT NULL,
    "name" VARCHAR(60),
    "isPrivate" BOOLEAN NOT NULL DEFAULT false,
    "directKey" VARCHAR(400),
    "recordType" VARCHAR(40),
    "recordId" UUID,
    "title" VARCHAR(200),
    "createdByUserId" TEXT NOT NULL,
    "lastMessageAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConversationMember" (
    "conversationId" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "status" "ConversationMemberStatus" NOT NULL DEFAULT 'ACTIVE',
    "addedByUserId" TEXT,
    "lastReadAt" TIMESTAMPTZ(6),
    "joinedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConversationMember_pkey" PRIMARY KEY ("conversationId","userId")
);

-- CreateTable
CREATE TABLE "Message" (
    "id" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "authorUserId" TEXT,
    "parentId" UUID,
    "body" TEXT NOT NULL,
    "mentions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "recordRef" JSONB,
    "deletedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_name_key" ON "Conversation"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_directKey_key" ON "Conversation"("directKey");

-- CreateIndex
CREATE INDEX "Conversation_kind_idx" ON "Conversation"("kind");

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_recordType_recordId_key" ON "Conversation"("recordType", "recordId");

-- CreateIndex
CREATE INDEX "ConversationMember_userId_status_idx" ON "ConversationMember"("userId", "status");

-- CreateIndex
CREATE INDEX "Message_conversationId_createdAt_idx" ON "Message"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "Message_parentId_idx" ON "Message"("parentId");

-- CreateIndex
CREATE INDEX "Message_mentions_idx" ON "Message" USING GIN ("mentions");

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationMember" ADD CONSTRAINT "ConversationMember_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationMember" ADD CONSTRAINT "ConversationMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Permission: office staff only. Site staff and guards do not get messaging.
INSERT INTO "Permission" ("id", "code", "description", "createdAt")
VALUES (gen_random_uuid(), 'messages.use', 'Use Messages: channels, direct conversations and record discussions.', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "RolePermission" ("id", "roleId", "permissionId")
SELECT gen_random_uuid(), role.id, permission.id
FROM "Role" role
JOIN "Permission" permission ON permission."code" = 'messages.use'
WHERE role."code" IN ('BOARD_EXECUTIVE', 'COO', 'CFO', 'OPS_BD_LEAD', 'PROJECT_MANAGER', 'FINANCE_LEAD', 'FINANCE_ASSISTANT', 'HR_OFFICER', 'PROCUREMENT_OFFICER', 'HSE_OFFICER', 'LOGISTICS_STOREKEEPER', 'SECURITY_SUPERVISOR')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

COMMIT;
