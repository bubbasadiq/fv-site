import { handle, json, UUID } from "@/lib/messages/http";
import { messagingPeople } from "@/lib/messages/service";
import { conversationAccess, readableRecord } from "@/lib/messages/access";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * People who use Messages. With ?conversation=, each person is marked as in it,
 * and for a record discussion, whether they can open the record.
 */
export async function GET(request: Request) {
  return handle(request, async (userId) => {
    const people = await messagingPeople();
    const conversationId = new URL(request.url).searchParams.get("conversation");
    if (!conversationId) return json({ people });
    if (!UUID.test(conversationId)) return json({ error: "Conversation not found." }, 404);
    const conversation = await prisma.conversation.findUnique({ where: { id: conversationId } });
    if (!conversation) return json({ error: "Conversation not found." }, 404);
    const access = await conversationAccess(userId, conversation);
    if (!access.canRead) return json({ error: "You are not in this conversation." }, 403);
    const members = new Map((await prisma.conversationMember.findMany({ where: { conversationId }, select: { userId: true, status: true } })).map((member) => [member.userId, member.status]));
    const marked = await Promise.all(people.map(async (person) => ({
      ...person,
      member: members.get(person.id) ?? null,
      eligible: access.record ? Boolean(await readableRecord(person.id, access.record.type, access.record.id)) : true,
    })));
    return json({ people: marked });
  });
}
