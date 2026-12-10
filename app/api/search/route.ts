import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { search } from "@/lib/search";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Company-wide search across every area the signed-in user can open. */
export async function GET(request: Request) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const query = new URL(request.url).searchParams.get("q") ?? "";
    if (query.trim().length < 2) return NextResponse.json({ results: [] }, { headers: { "Cache-Control": "private, no-store" } });
    const results = await search(request, session.user.id, query);
    return NextResponse.json({ results }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Search failed.", error);
    return NextResponse.json({ error: "Search is not working right now. Try again." }, { status: 500 });
  }
}
