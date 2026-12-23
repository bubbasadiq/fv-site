import { handle, json, UUID } from "@/lib/messages/http";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** Marks the conversation as read up to now. */
export async function POST(request: Request, context: Context) {
  const { id } = await context.params;
  return handle(request, async (userId) => {
    if (!UUID.test(id)) return json({ error: "Conversation not found." }, 404);
    await prisma.conversationMember.updateMany({ where: { conversationId: id, userId, status: "ACTIVE" }, data: { lastReadAt: new Date() } });
    return json({ ok: true });
  });
}
