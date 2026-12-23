import { NextResponse } from "next/server";
import { postRecordEvent } from "@/lib/messages/service";
import { humanCode } from "@/lib/ui/format";
import { auth } from "@/lib/auth";
import { getUserDepartments } from "@/lib/department-access";
import { isLeadId } from "@/lib/validation/business-leads";
import { hasPermission } from "@/lib/permissions";
import { canTransitionOrder, isOrderStatus, moneyCents, orderTotalCents } from "@/lib/validation/purchase-orders";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
type Context = { params: Promise<{ id: string }> };
class OrderConflict extends Error {}
const include = { supplier: { select: { name: true } }, department: { select: { name: true } }, requisition: { select: { reference: true, amount: true, currency: true } }, lines: { orderBy: { position: "asc" as const } }, deliveries: { orderBy: [{ createdAt: "desc" as const }, { id: "asc" as const }] }, receipts: { include: { lines: true }, orderBy: [{ createdAt: "desc" as const }, { id: "asc" as const }] }, invoices: { include: { lines: true, createdBy: { select: { name: true } }, decidedBy: { select: { name: true } }, paymentWorkflow: { select: { reference: true, status: true } } }, orderBy: [{ createdAt: "desc" as const }, { id: "asc" as const }] } };

export async function GET(request: Request, context: Context) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    if (!(await hasPermission(session.user.id, "procurement.read"))) return NextResponse.json({ error: "You cannot read purchase orders." }, { status: 403 });
    const { id } = await context.params;
    if (!isLeadId(id)) return NextResponse.json({ error: "Invalid purchase order ID." }, { status: 400 });
    const departments = await getUserDepartments(session.user.id);
    const order = await prisma.purchaseOrder.findFirst({ where: { id, departmentId: { in: departments.map((department) => department.id) } }, include });
    if (!order) return NextResponse.json({ error: "Purchase order not found." }, { status: 404 });
    const [canManage, canApprove, auditEvents] = await Promise.all([
      hasPermission(session.user.id, "procurement.manage"),
      hasPermission(session.user.id, "procurement.approve"),
      prisma.auditEvent.findMany({ where: { entityType: "PurchaseOrder", entityId: id }, select: { id: true, action: true, actorLabel: true, changes: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 100 }),
    ]);
    const receiptCorrections = Object.fromEntries(order.receipts.map((receipt) => [receipt.id, canApprove && !receipt.reversedAt && receipt.createdByUserId !== session.user.id]));
    return NextResponse.json({ order, canManage, canApprove: canApprove && order.createdByUserId !== session.user.id, receiptCorrections, auditEvents }, { headers });
  } catch {
    console.error("Purchase order detail failed.");
    return NextResponse.json({ error: "Purchase order could not be loaded." }, { status: 500 });
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    if (!(await hasPermission(session.user.id, "procurement.read"))) return NextResponse.json({ error: "You cannot read purchase orders." }, { status: 403 });
    const { id } = await context.params;
    if (!isLeadId(id)) return NextResponse.json({ error: "Invalid purchase order ID." }, { status: 400 });
    let body: unknown;
    try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON request body is required." }, { status: 400 }); }
    if (typeof body !== "object" || body === null || Array.isArray(body) || Object.keys(body).some((key) => !["status", "decisionNote"].includes(key)) || !("status" in body) || !isOrderStatus(body.status)) return NextResponse.json({ error: "Provide a valid order status." }, { status: 400 });
    const status = body.status;
    const approval = status === "APPROVED" || status === "REJECTED";
    const note = "decisionNote" in body ? body.decisionNote : undefined;
    if (note !== undefined && (!approval || typeof note !== "string" || note.trim().length > 1000)) return NextResponse.json({ error: "Decision notes are limited to 1000 characters on approval or rejection." }, { status: 400 });
    const departments = await getUserDepartments(session.user.id);
    const existing = await prisma.purchaseOrder.findFirst({ where: { id, departmentId: { in: departments.map((department) => department.id) } } });
    if (!existing) return NextResponse.json({ error: "Purchase order not found." }, { status: 404 });
    if (!canTransitionOrder(existing.status, status)) return NextResponse.json({ error: "Invalid purchase order transition." }, { status: 409 });
    if (approval && existing.createdByUserId === session.user.id) return NextResponse.json({ error: "The order creator cannot approve or reject it." }, { status: 409 });
    if (!(await hasPermission(session.user.id, approval ? "procurement.approve" : "procurement.manage"))) return NextResponse.json({ error: "You cannot perform this order action." }, { status: 403 });
    const order = await prisma.$transaction(async (tx) => {
      if (status === "APPROVED" || status === "SUBMITTED") {
        await tx.$queryRaw`SELECT id FROM "DepartmentWorkflow" WHERE id = ${existing.requisitionId}::uuid FOR UPDATE`;
        const orderForReview = await tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include: { lines: true, requisition: true } });
        const requisition = orderForReview.requisition;
        if (requisition.workflowType !== "PROCUREMENT_REQUEST" || requisition.departmentId !== existing.departmentId ||
          !["APPROVED", "ORDERED", "RECEIVED"].includes(requisition.status) || !requisition.amount ||
          !requisition.currency || requisition.currency !== orderForReview.currency) {
          throw new OrderConflict("The linked requisition no longer has a matching approved estimate and currency.");
        }
        const total = orderTotalCents(orderForReview.lines.map((line) => ({ quantity: line.quantity, unitPrice: line.unitPrice.toString() })));
        if (total > moneyCents(requisition.amount.toString()) && !orderForReview.varianceReason) {
          throw new OrderConflict("This existing order exceeds its requisition estimate without a variance justification; cancel and recreate it for review.");
        }
        const creationAudit = await tx.auditEvent.findFirst({ where: { entityType: "PurchaseOrder", entityId: id, action: "CREATE" }, select: { changes: true } });
        const changes = creationAudit?.changes;
        const hasVarianceControl = changes !== null && typeof changes === "object" && !Array.isArray(changes) &&
          typeof changes.cumulativeTotal === "string" && typeof changes.estimate === "string";
        if (!hasVarianceControl && !orderForReview.varianceReason) {
          const activeOrders = await tx.purchaseOrder.findMany({
            where: { requisitionId: requisition.id, status: { in: ["DRAFT", "SUBMITTED", "APPROVED"] } },
            select: { currency: true, lines: { select: { quantity: true, unitPrice: true } } },
          });
          if (activeOrders.some((item) => item.currency !== requisition.currency) ||
            activeOrders.reduce((sum, item) => sum + orderTotalCents(item.lines.map((line) => ({ quantity: line.quantity, unitPrice: line.unitPrice.toString() }))), BigInt(0)) > moneyCents(requisition.amount.toString())) {
            throw new OrderConflict("Existing active orders exceed the requisition estimate or have mismatched currencies; resolve them or recreate this order with a justification.");
          }
        }
      }
      const changed = await tx.purchaseOrder.updateMany({ where: { id, status: existing.status, department: { members: { some: { userId: session.user.id } } } }, data: { status } });
      if (changed.count !== 1) throw new OrderConflict();
      const saved = await tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include });
      await tx.auditEvent.create({ data: { entityType: "PurchaseOrder", entityId: id, action: approval ? "APPROVAL" : "STATUS_CHANGE", actorUserId: session.user.id, actorLabel: session.user.name, summary: `Purchase order ${saved.reference}: ${existing.status} to ${status}`, changes: { status: { from: existing.status, to: status }, ...(typeof note === "string" && note.trim() ? { decisionNote: note.trim() } : {}) } } });
      await postRecordEvent(tx, "PURCHASE_ORDER", id, `${session.user.name} changed the status to ${humanCode(status).toLowerCase()}${typeof note === "string" && note.trim() ? `: ${note.trim()}` : ""}`);
      return saved;
    });
    return NextResponse.json({ order }, { headers });
  } catch (error) {
    if (error instanceof OrderConflict) return NextResponse.json({ error: error.message || "The order or your access changed. Reload and retry." }, { status: 409 });
    console.error("Purchase order transition failed.");
    return NextResponse.json({ error: "Purchase order could not be updated." }, { status: 500 });
  }
}
