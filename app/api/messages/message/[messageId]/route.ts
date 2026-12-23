import { handle, json, UUID } from "@/lib/messages/http";
import { deleteMessage } from "@/lib/messages/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ messageId: string }> };

export async function DELETE(request: Request, context: Context) {
  const { messageId } = await context.params;
  return handle(request, async (userId) => {
    if (!UUID.test(messageId)) return json({ error: "Message not found." }, 404);
    await deleteMessage(userId, messageId);
    return json({ ok: true });
  });
}
