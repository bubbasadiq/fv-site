import { NextResponse } from "next/server";
import { isObject, NO_STORE, requireAdmin } from "@/lib/admin";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CODE_PATTERN = /^[A-Z][A-Z0-9_]{1,39}$/;

export async function GET(request: Request) {
  try {
    const gate = await requireAdmin(request, ["system.users.read"]);
    if ("error" in gate) return gate.error;
    const departments = await prisma.department.findMany({
      select: { id: true, code: true, name: true, createdAt: true, _count: { select: { members: true } } },
      orderBy: { name: "asc" },
    });
    return NextResponse.json(
      { departments: departments.map(({ _count, ...department }) => ({ ...department, memberCount: _count.members })) },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error("Admin department list failed.", error);
    return NextResponse.json({ error: "Departments could not be loaded." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const gate = await requireAdmin(request, ["system.settings.manage"]);
    if ("error" in gate) return gate.error;
    const { session } = gate;
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "A valid JSON request body is required." }, { status: 400 });
    }
    if (!isObject(body) || Object.keys(body).some((key) => !["code", "name"].includes(key))) {
      return NextResponse.json({ error: "The request contains unsupported fields." }, { status: 400 });
    }
    const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!CODE_PATTERN.test(code)) {
      return NextResponse.json({ error: "Code must be 2 to 40 capital letters, digits or underscores, starting with a letter." }, { status: 400 });
    }
    if (!name || name.length > 120) return NextResponse.json({ error: "Name must be between 1 and 120 characters." }, { status: 400 });
    if (await prisma.department.findUnique({ where: { code }, select: { id: true } })) {
      return NextResponse.json({ error: "A department with this code already exists." }, { status: 409 });
    }
    const department = await prisma.$transaction(async (tx) => {
      const created = await tx.department.create({ data: { code, name }, select: { id: true, code: true, name: true } });
      await tx.auditEvent.create({
        data: { entityType: "Department", entityId: created.id, action: "DEPARTMENT_CREATE", actorUserId: session.user.id, actorLabel: session.user.name, summary: `Created department ${name}`, changes: { code, name } },
      });
      return created;
    });
    return NextResponse.json({ department }, { status: 201, headers: NO_STORE });
  } catch (error) {
    console.error("Admin department creation failed.", error);
    return NextResponse.json({ error: "The department could not be created." }, { status: 500 });
  }
}
