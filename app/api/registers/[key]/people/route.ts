import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getRegister } from "@/lib/registers/definitions";
import { getRegisterAccess, NO_STORE } from "@/lib/registers/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Active people in the caller's departments, for choosing an assignee. */
export async function GET(request: Request, context: { params: Promise<{ key: string }> }) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const def = getRegister((await context.params).key);
    if (!def || !def.fields.some((field) => field.type === "user")) return NextResponse.json({ error: "Register not found." }, { status: 404 });
    const access = await getRegisterAccess(session.user.id, def);
    if (!access.canRead) return NextResponse.json({ error: "You do not have access to this register." }, { status: 403 });
    const people = await prisma.user.findMany({
      where: { active: true, departments: { some: { departmentId: { in: access.memberDepartmentIds } } } },
      select: { id: true, name: true, departments: { where: { departmentId: { in: access.memberDepartmentIds } }, select: { departmentId: true } } },
      orderBy: { name: "asc" },
    });
    return NextResponse.json(
      { people: people.map((person) => ({ id: person.id, name: person.name, departmentIds: person.departments.map((item) => item.departmentId) })) },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error("People list failed.", error);
    return NextResponse.json({ error: "People could not be loaded." }, { status: 500 });
  }
}
