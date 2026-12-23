import "server-only";

import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { fixedWindowStorage } from "@/lib/rate-limit";
import { canUseMessages } from "./access";
import { MessageError } from "./service";

const NO_STORE = { "Cache-Control": "private, no-store" };
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

/** Signs the request in, checks the person uses Messages, and turns errors into replies. */
export async function handle(request: Request, run: (userId: string) => Promise<Response>, options: { limit?: boolean } = {}) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return json({ error: "Authentication required." }, 401);
    if (!(await canUseMessages(session.user.id))) return json({ error: "Messages is for office staff. Ask an administrator if you need it." }, 403);
    if (options.limit) {
      const result = await fixedWindowStorage.consume(`messages:${session.user.id}`, { window: 60, max: 60 });
      if (!result.allowed) return json({ error: "You are sending messages too quickly. Wait a moment." }, 429);
    }
    return await run(session.user.id);
  } catch (error) {
    if (error instanceof MessageError) return json({ error: error.message }, error.status);
    console.error("Messages request failed.", error);
    return json({ error: "Messages could not be loaded. Try again." }, 500);
  }
}

export async function readBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = await request.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    throw new MessageError("The request was not valid.");
  }
}
