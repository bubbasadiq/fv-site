import { NextResponse } from "next/server";
import { isObject, NO_STORE, requireAdmin } from "@/lib/admin";
import { prisma } from "@/lib/prisma";
import { UUID_PATTERN } from "@/lib/registers/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: Context) {
  try {
    const gate = await requireAdmin(request, ["system.settings.manage"]);
    if ("error" in gate) return gate.error;
    const { session } = gate;
    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) return NextResponse.json({ error: "Invalid department ID." }, { status: 400 });
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "A valid JSON request body is required." }, { status: 400 });
    }
    if (!isObject(body) || Object.keys(body).some((key) => key !== "name")) {
      return NextResponse.json({ error: "Only the department name can be changed." }, { status: 400 });
    }
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || name.length > 120) return NextResponse.json({ error: "Name must be between 1 and 120 characters." }, { status: 400 });
    const existing = await prisma.department.findUnique({ where: { id }, select: { id: true, name: true } });
    if (!existing) return NextResponse.json({ error: "Department not found." }, { status: 404 });
    await prisma.$transaction(async (tx) => {
      await tx.department.update({ where: { id }, data: { name } });
      await tx.auditEvent.create({
        data: { entityType: "Department", entityId: id, action: "DEPARTMENT_RENAME", actorUserId: session.user.id, actorLabel: session.user.name, summary: `Renamed department ${existing.name} to ${name}`, changes: { before: existing.name, after: name } },
      });
    });
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    console.error("Admin department rename failed.", error);
    return NextResponse.json({ error: "The department could not be renamed." }, { status: 500 });
  }
}
