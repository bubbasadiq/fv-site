import { handle, json, readBody, UUID } from "@/lib/messages/http";
import { changeMembers } from "@/lib/messages/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ACTIONS = ["join", "leave", "request", "approve", "decline", "add"] as const;
type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  const { id } = await context.params;
  return handle(request, async (userId) => {
    if (!UUID.test(id)) return json({ error: "Conversation not found." }, 404);
    const body = await readBody(request);
    const action = ACTIONS.find((item) => item === body.action);
    if (!action) return json({ error: "Choose what to do." }, 400);
    await changeMembers(userId, id, action, body.userIds);
    return json({ ok: true });
  }, { limit: true });
}
