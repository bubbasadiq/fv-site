import { handle, json } from "@/lib/messages/http";
import { isRecordType, conversationAccess } from "@/lib/messages/access";
import { MessageError, recordDiscussion } from "@/lib/messages/service";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ type: string; id: string }> };

async function state(userId: string, type: string, id: string, create: boolean) {
  if (!isRecordType(type)) throw new MessageError("This record does not have discussions.", 404);
  const { record, conversationId } = await recordDiscussion(userId, type, id, create);
  if (!conversationId) return json({ record, conversation: null });
  const conversation = await prisma.conversation.findUniqueOrThrow({ where: { id: conversationId } });
  const access = await conversationAccess(userId, conversation);
  const members = await prisma.conversationMember.findMany({
    where: { conversationId, status: "ACTIVE" },
    select: { user: { select: { id: true, name: true } } },
    orderBy: { joinedAt: "asc" },
  });
  return json({
    record,
    conversation: { id: conversationId, isMember: access.isMember, requested: access.requested, canRequest: access.canRequest },
    // Who is in it is shown to anyone who can open the record. What they say is not.
    members: members.map((member) => member.user),
  });
}

export async function GET(request: Request, context: Context) {
  const { type, id } = await context.params;
  return handle(request, (userId) => state(userId, type, id, false));
}

/** Starts the discussion on a record. */
export async function POST(request: Request, context: Context) {
  const { type, id } = await context.params;
  return handle(request, (userId) => state(userId, type, id, true), { limit: true });
}
