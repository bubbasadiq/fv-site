import { handle, json, UUID } from "@/lib/messages/http";
import { conversationAccess } from "@/lib/messages/access";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  const { id } = await context.params;
  return handle(request, async (userId) => {
    if (!UUID.test(id)) return json({ error: "Conversation not found." }, 404);
    const conversation = await prisma.conversation.findUnique({ where: { id } });
    if (!conversation) return json({ error: "Conversation not found." }, 404);
    const access = await conversationAccess(userId, conversation);
    // Someone outside a private conversation learns nothing about it, not even that it exists.
    if (!access.canRead && !access.canRequest && !access.requested) return json({ error: "Conversation not found." }, 404);
    const members = await prisma.conversationMember.findMany({
      where: { conversationId: id },
      select: { status: true, user: { select: { id: true, name: true } } },
      orderBy: { joinedAt: "asc" },
    });
    const active = members.filter((member) => member.status === "ACTIVE").map((member) => member.user);
    const others = active.filter((person) => person.id !== userId).map((person) => person.name);
    return json({
      conversation: {
        id,
        kind: conversation.kind,
        name: conversation.kind === "CHANNEL" ? conversation.name : conversation.kind === "DIRECT" ? others.join(", ") || "Just you" : conversation.title,
        isPrivate: conversation.isPrivate,
        record: access.record,
      },
      access,
      members: conversation.kind === "CHANNEL" && !conversation.isPrivate ? active.slice(0, 200) : active,
      memberCount: active.length,
      // Join requests are only shown to people already in the conversation.
      requests: access.isMember ? members.filter((member) => member.status === "REQUESTED").map((member) => member.user) : [],
    });
  });
}
