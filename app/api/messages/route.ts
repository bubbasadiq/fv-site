import { handle, json, readBody } from "@/lib/messages/http";
import { createChannel, listConversations, openDirect } from "@/lib/messages/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Conversations the person can read, with unread counts for the sidebar. */
export async function GET(request: Request) {
  return handle(request, async (userId) => {
    const conversations = await listConversations(userId);
    const unread = conversations.reduce((sum, item) => sum + (item.kind === "CHANNEL" && !item.isPrivate ? item.mentions : item.unread), 0);
    return json({ conversations, unread });
  });
}

/** New channel, or open a direct conversation. */
export async function POST(request: Request) {
  return handle(request, async (userId) => {
    const body = await readBody(request);
    if (body.kind === "CHANNEL") {
      const channel = await createChannel(userId, { name: body.name, isPrivate: body.isPrivate, memberIds: body.memberIds });
      return json({ id: channel.id }, 201);
    }
    if (body.kind === "DIRECT") {
      const direct = await openDirect(userId, body.memberIds);
      return json({ id: direct.id });
    }
    return json({ error: "Choose a channel or a direct conversation." }, 400);
  }, { limit: true });
}
