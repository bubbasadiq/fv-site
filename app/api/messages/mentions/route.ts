import { handle, json } from "@/lib/messages/http";
import { listConversations } from "@/lib/messages/service";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Recent mentions of the person and replies to their messages, only from conversations they can read. */
export async function GET(request: Request) {
  return handle(request, async (userId) => {
    const readable = (await listConversations(userId)).filter((item) => item.joined || (item.kind === "CHANNEL" && !item.isPrivate));
    const byId = new Map(readable.map((item) => [item.id, item]));
    const messages = await prisma.message.findMany({
      where: {
        conversationId: { in: [...byId.keys()] },
        deletedAt: null,
        authorUserId: { not: userId },
        OR: [{ mentions: { has: userId } }, { parent: { authorUserId: userId } }],
      },
      select: { id: true, body: true, parentId: true, conversationId: true, createdAt: true, mentions: true, author: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: 8,
    });
    return json({
      items: messages.map((message) => {
        const conversation = byId.get(message.conversationId)!;
        return {
          id: message.id,
          conversationId: message.conversationId,
          parentId: message.parentId,
          where: conversation.kind === "CHANNEL" ? `#${conversation.name}` : conversation.name,
          kind: message.mentions.includes(userId) ? "mention" : "reply",
          author: message.author?.name ?? "Someone",
          body: message.body.slice(0, 240),
          createdAt: message.createdAt.toISOString(),
        };
      }),
    });
  });
}
