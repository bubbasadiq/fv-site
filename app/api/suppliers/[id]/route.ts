import { NextResponse } from "next/server";
import { auth } from "../../../../lib/auth";
import { getUserDepartments } from "../../../../lib/department-access";
import { isLeadId } from "../../../../lib/business-lead-validation";
import { hasPermission } from "../../../../lib/permissions";
import { prisma } from "../../../../lib/prisma";
import { parseSupplierUpdate } from "../../../../lib/supplier-validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
const headers = { "Cache-Control": "private, no-store" };
class SupplierConflict extends Error {}

export async function GET(request: Request, context: Context) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    if (!(await hasPermission(session.user.id, "procurement.read"))) return NextResponse.json({ error: "You cannot read suppliers." }, { status: 403 });
    const { id } = await context.params;
    if (!isLeadId(id)) return NextResponse.json({ error: "Invalid supplier ID." }, { status: 400 });
    const [departments, canManage] = await Promise.all([getUserDepartments(session.user.id), hasPermission(session.user.id, "procurement.manage")]);
    const supplier = await prisma.supplier.findFirst({
      where: { id, departmentId: { in: departments.map((department) => department.id) } },
      include: { department: { select: { name: true } } },
    });
    if (!supplier) return NextResponse.json({ error: "Supplier not found." }, { status: 404 });
    const auditEvents = await prisma.auditEvent.findMany({
      where: { entityType: "Supplier", entityId: id },
      select: { id: true, action: true, actorLabel: true, changes: true, createdAt: true },
      orderBy: { createdAt: "desc" }, take: 100,
    });
    return NextResponse.json({ supplier, auditEvents, canManage }, { headers });
  } catch {
    console.error("Supplier detail request failed.");
    return NextResponse.json({ error: "Supplier details could not be loaded." }, { status: 500 });
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const [read, manage, departments] = await Promise.all([
      hasPermission(session.user.id, "procurement.read"), hasPermission(session.user.id, "procurement.manage"), getUserDepartments(session.user.id),
    ]);
    if (!read || !manage) return NextResponse.json({ error: "You cannot manage suppliers." }, { status: 403 });
    const { id } = await context.params;
    if (!isLeadId(id)) return NextResponse.json({ error: "Invalid supplier ID." }, { status: 400 });
    let body: unknown;
    try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON request body is required." }, { status: 400 }); }
    const parsed = parseSupplierUpdate(body);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const existing = await prisma.supplier.findFirst({ where: { id, departmentId: { in: departments.map(({ id }) => id) } } });
    if (!existing) return NextResponse.json({ error: "Supplier not found." }, { status: 404 });
    const { version, ...data } = parsed.value;
    if (version !== existing.version) return NextResponse.json({ error: "The supplier changed. Reload before saving." }, { status: 409 });
    const supplier = await prisma.$transaction(async (tx) => {
      const updated = await tx.supplier.updateMany({
        where: { id, version, department: { members: { some: { userId: session.user.id } } } },
        data: { ...data, version: { increment: 1 } },
      });
      if (updated.count !== 1) throw new SupplierConflict();
      const saved = await tx.supplier.findUniqueOrThrow({ where: { id }, include: { department: { select: { name: true } } } });
      const values: Record<string, { from: string | boolean | null; to: string | boolean | null }> = {};
      for (const field of ["name", "contactName", "contactEmail", "contactPhone", "notes", "active"] as const) {
        if (existing[field] !== saved[field]) values[field] = { from: existing[field], to: saved[field] };
      }
      await tx.auditEvent.create({ data: {
        entityType: "Supplier", entityId: id, action: "UPDATE", actorUserId: session.user.id,
        actorLabel: session.user.name, summary: "Updated supplier", changes: { values, version: saved.version },
      } });
      return saved;
    });
    return NextResponse.json({ supplier }, { headers });
  } catch (error) {
    if (error instanceof SupplierConflict) return NextResponse.json({ error: "The supplier or your access changed. Reload and retry." }, { status: 409 });
    console.error("Supplier update failed.");
    return NextResponse.json({ error: "Supplier could not be updated." }, { status: 500 });
  }
}
