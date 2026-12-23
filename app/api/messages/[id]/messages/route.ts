import { handle, json, readBody, UUID } from "@/lib/messages/http";
import { conversationAccess } from "@/lib/messages/access";
import { postMessage } from "@/lib/messages/service";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** Messages in a conversation, oldest first. ?thread= returns one thread. */
export async function GET(request: Request, context: Context) {
  const { id } = await context.params;
  return handle(request, async (userId) => {
    if (!UUID.test(id)) return json({ error: "Conversation not found." }, 404);
    const conversation = await prisma.conversation.findUnique({ where: { id } });
    if (!conversation) return json({ error: "Conversation not found." }, 404);
    const access = await conversationAccess(userId, conversation);
    if (!access.canRead) return json({ error: "Conversation not found." }, 404);
    const thread = new URL(request.url).searchParams.get("thread");
    if (thread && !UUID.test(thread)) return json({ error: "Thread not found." }, 404);

    const rows = await prisma.message.findMany({
      where: thread ? { conversationId: id, OR: [{ id: thread }, { parentId: thread }] } : { conversationId: id, parentId: null },
      select: {
        id: true, body: true, parentId: true, mentions: true, recordRef: true, deletedAt: true, createdAt: true,
        author: { select: { id: true, name: true } },
        _count: { select: { replies: { where: { deletedAt: null } } } },
        replies: { where: { deletedAt: null }, select: { createdAt: true, author: { select: { name: true } } }, orderBy: { createdAt: "desc" }, take: 1 },
      },
      orderBy: { createdAt: "desc" },
      take: thread ? 500 : 200,
    });
    const mentioned = [...new Set(rows.flatMap((row) => row.mentions))];
    const names = Object.fromEntries((await prisma.user.findMany({ where: { id: { in: mentioned } }, select: { id: true, name: true } })).map((user) => [user.id, user.name]));
    return json({
      messages: rows.reverse().map((row) => ({
        id: row.id,
        body: row.deletedAt ? "" : row.body,
        deleted: Boolean(row.deletedAt),
        system: !row.author && !row.deletedAt,
        author: row.author,
        mine: row.author?.id === userId,
        parentId: row.parentId,
        mentions: row.mentions.map((person) => ({ id: person, name: names[person] ?? "Someone" })),
        recordRef: row.recordRef,
        createdAt: row.createdAt.toISOString(),
        replyCount: row._count.replies,
        lastReply: row.replies[0] ? { at: row.replies[0].createdAt.toISOString(), by: row.replies[0].author?.name ?? "Someone" } : null,
      })),
    });
  });
}

export async function POST(request: Request, context: Context) {
  const { id } = await context.params;
  return handle(request, async (userId) => {
    if (!UUID.test(id)) return json({ error: "Conversation not found." }, 404);
    const body = await readBody(request);
    const message = await postMessage(userId, id, body);
    return json({ id: message.id }, 201);
  }, { limit: true });
}
