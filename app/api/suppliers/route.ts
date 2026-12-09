import { NextResponse } from "next/server";
import { auth } from "../../../lib/auth";
import { getUserDepartments, hasDepartmentAccess } from "../../../lib/department-access";
import { hasPermission } from "../../../lib/permissions";
import { prisma } from "../../../lib/prisma";
import { parseSupplierCreate } from "../../../lib/supplier-validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    if (!(await hasPermission(session.user.id, "procurement.read"))) return NextResponse.json({ error: "You cannot read suppliers." }, { status: 403 });
    const [departments, canManage] = await Promise.all([getUserDepartments(session.user.id), hasPermission(session.user.id, "procurement.manage")]);
    const suppliers = await prisma.supplier.findMany({
      where: { departmentId: { in: departments.map(({ id }) => id) } },
      include: { department: { select: { name: true } } },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: 200,
    });
    return NextResponse.json({ suppliers, canManage }, { headers });
  } catch {
    console.error("Supplier list request failed.");
    return NextResponse.json({ error: "Suppliers could not be loaded." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const [read, manage] = await Promise.all([hasPermission(session.user.id, "procurement.read"), hasPermission(session.user.id, "procurement.manage")]);
    if (!read || !manage) return NextResponse.json({ error: "You cannot manage suppliers." }, { status: 403 });
    let body: unknown;
    try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON request body is required." }, { status: 400 }); }
    const parsed = parseSupplierCreate(body);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    if (!(await hasDepartmentAccess(session.user.id, parsed.value.departmentId))) return NextResponse.json({ error: "You are not assigned to the selected department." }, { status: 403 });
    const supplier = await prisma.$transaction(async (tx) => {
      const saved = await tx.supplier.create({
        data: { ...parsed.value, createdByUserId: session.user.id },
        include: { department: { select: { name: true } } },
      });
      await tx.auditEvent.create({ data: {
        entityType: "Supplier", entityId: saved.id, action: "CREATE",
        actorUserId: session.user.id, actorLabel: session.user.name,
        summary: "Created supplier", changes: { departmentId: saved.departmentId, name: saved.name, active: saved.active },
      } });
      return saved;
    });
    return NextResponse.json({ supplier }, { status: 201, headers });
  } catch {
    console.error("Supplier creation failed.");
    return NextResponse.json({ error: "Supplier could not be saved." }, { status: 500 });
  }
}
