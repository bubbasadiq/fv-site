import { NextResponse } from "next/server";
import { NO_STORE, requireAdmin } from "@/lib/admin";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Read-only view of roles and their permissions. Grants change through migrations and seed-rbac.cjs. */
export async function GET(request: Request) {
  try {
    const gate = await requireAdmin(request, ["system.roles.read"]);
    if ("error" in gate) return gate.error;
    const roles = await prisma.role.findMany({
      select: {
        code: true,
        name: true,
        description: true,
        permissions: { select: { permission: { select: { code: true, description: true } } }, orderBy: { permission: { code: "asc" } } },
        _count: { select: { users: true } },
      },
      orderBy: { name: "asc" },
    });
    return NextResponse.json(
      {
        roles: roles.map((role) => ({
          code: role.code,
          name: role.name,
          description: role.description,
          userCount: role._count.users,
          permissions: role.permissions.map(({ permission }) => permission),
        })),
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error("Admin role list failed.", error);
    return NextResponse.json({ error: "Roles could not be loaded." }, { status: 500 });
  }
}
