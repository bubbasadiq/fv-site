import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getCapabilities } from "@/lib/capabilities";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The signed-in user's departments, permissions and what they can create. */
export async function GET(request: Request) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const [capabilities, roles] = await Promise.all([
      getCapabilities(session.user.id),
      prisma.userRole.findMany({ where: { userId: session.user.id }, select: { role: { select: { name: true, code: true } } } }),
    ]);
    // The most senior role names the person in the sidebar.
    const order = ["BOARD_EXECUTIVE", "COO", "CFO", "OPS_BD_LEAD", "PROJECT_MANAGER", "FINANCE_LEAD", "HR_OFFICER", "PROCUREMENT_OFFICER", "HSE_OFFICER", "LOGISTICS_STOREKEEPER", "SECURITY_SUPERVISOR", "FINANCE_ASSISTANT", "SECURITY_GUARD", "GENERAL_SITE_STAFF", "SYSTEM_ADMIN"];
    const roleNames = roles.map((item) => item.role).sort((a, b) => order.indexOf(a.code) - order.indexOf(b.code)).map((role) => role.name);
    return NextResponse.json({ user: { id: session.user.id, name: session.user.name }, roles: roleNames, ...capabilities }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Capability lookup failed.", error);
    return NextResponse.json({ error: "Your access could not be loaded." }, { status: 500 });
  }
}
