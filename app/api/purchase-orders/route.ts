import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getUserDepartments, hasDepartmentAccess } from "@/lib/department-access";
import { hasPermission } from "@/lib/permissions";
import { formatCents, moneyCents, orderTotalCents, parseOrder } from "@/lib/validation/purchase-orders";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
class InvalidOrder extends Error {}

export async function GET(request: Request) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    if (!(await hasPermission(session.user.id, "procurement.read"))) return NextResponse.json({ error: "You cannot read purchase orders." }, { status: 403 });
    const [departments, canManage] = await Promise.all([getUserDepartments(session.user.id), hasPermission(session.user.id, "procurement.manage")]);
    const orders = await prisma.purchaseOrder.findMany({
      where: { departmentId: { in: departments.map(({ id }) => id) } },
      include: { supplier: { select: { name: true } }, department: { select: { name: true } }, requisition: { select: { reference: true } }, lines: { orderBy: { position: "asc" } } },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }], take: 200,
    });
    return NextResponse.json({ orders, canManage }, { headers });
  } catch {
    console.error("Purchase order list failed.");
    return NextResponse.json({ error: "Purchase orders could not be loaded." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const [read, manage] = await Promise.all([hasPermission(session.user.id, "procurement.read"), hasPermission(session.user.id, "procurement.manage")]);
    if (!read || !manage) return NextResponse.json({ error: "You cannot create purchase orders." }, { status: 403 });
    let body: unknown;
    try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON request body is required." }, { status: 400 }); }
    const parsed = parseOrder(body);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    if (!(await hasDepartmentAccess(session.user.id, parsed.value.departmentId))) return NextResponse.json({ error: "You are not assigned to the selected department." }, { status: 403 });
    const data = parsed.value;
    const order = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "DepartmentWorkflow" WHERE id = ${data.requisitionId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "Supplier" WHERE id = ${data.supplierId}::uuid FOR UPDATE`;
      const [requisition, supplier, membership] = await Promise.all([
        tx.departmentWorkflow.findFirst({ where: { id: data.requisitionId, departmentId: data.departmentId, workflowType: "PROCUREMENT_REQUEST", status: "APPROVED" } }),
        tx.supplier.findFirst({ where: { id: data.supplierId, departmentId: data.departmentId, active: true } }),
        tx.userDepartment.findUnique({ where: { userId_departmentId: { userId: session.user.id, departmentId: data.departmentId } } }),
      ]);
      if (!requisition || !supplier || !membership) throw new InvalidOrder("An approved requisition and active supplier in your department are required.");
      if (!requisition.amount || !requisition.currency || requisition.currency !== data.currency) throw new InvalidOrder("Order currency must match the approved requisition currency and its estimate must be present.");
      const existing = await tx.purchaseOrder.findMany({
        where: { requisitionId: requisition.id, status: { in: ["DRAFT", "SUBMITTED", "APPROVED"] } },
        select: { currency: true, lines: { select: { quantity: true, unitPrice: true } } },
      });
      if (existing.some((item) => item.currency !== data.currency)) throw new InvalidOrder("An existing active order has a different currency. Resolve it before adding another order.");
      const previousTotal = existing.reduce((sum, item) => sum + orderTotalCents(item.lines.map((line) => ({ quantity: line.quantity, unitPrice: line.unitPrice.toString() }))), BigInt(0));
      const orderTotal = orderTotalCents(data.lines);
      const estimate = moneyCents(requisition.amount.toString());
      const cumulative = previousTotal + orderTotal;
      if (cumulative > estimate && !data.varianceReason) throw new InvalidOrder("A variance justification is required when the total of active orders exceeds the approved requisition estimate.");
      const created = await tx.purchaseOrder.create({
        data: { requestKey: data.requestKey, requisitionId: data.requisitionId, supplierId: data.supplierId, departmentId: data.departmentId, currency: data.currency, terms: data.terms, varianceReason: data.varianceReason, reference: `PO-${new Date().toISOString().slice(2, 7).replace("-", "")}-${randomUUID().slice(0, 8).toUpperCase()}`, createdByUserId: session.user.id, lines: { create: data.lines } },
        include: { supplier: { select: { name: true } }, department: { select: { name: true } }, requisition: { select: { reference: true } }, lines: { orderBy: { position: "asc" } } },
      });
      await tx.auditEvent.create({ data: { entityType: "PurchaseOrder", entityId: created.id, action: "CREATE", actorUserId: session.user.id, actorLabel: session.user.name, summary: `Created purchase order ${created.reference}`, changes: { requisitionId: created.requisitionId, supplierId: created.supplierId, status: created.status, currency: created.currency, terms: created.terms, lines: data.lines, estimate: formatCents(estimate), orderTotal: formatCents(orderTotal), previousTotal: formatCents(previousTotal), cumulativeTotal: formatCents(cumulative), varianceReason: data.varianceReason } } });
      return created;
    });
    return NextResponse.json({ order }, { status: 201, headers });
  } catch (error) {
    if (error instanceof InvalidOrder) return NextResponse.json({ error: error.message }, { status: 409 });
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") return NextResponse.json({ error: "This purchase order submission has already been used. Reload the register." }, { status: 409 });
    console.error("Purchase order creation failed.");
    return NextResponse.json({ error: "Purchase order could not be saved." }, { status: 500 });
  }
}
