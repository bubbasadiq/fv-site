import { NextResponse } from "next/server";
import { auth } from "../../../../../lib/auth";
import { isLeadId } from "../../../../../lib/business-lead-validation";
import { parseReceipt } from "../../../../../lib/goods-receipt-validation";
import { hasPermission } from "../../../../../lib/permissions";
import { prisma } from "../../../../../lib/prisma";
import { recalculateInvoiceMatches } from "../../../../../lib/supplier-invoice-matching";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
class ReceiptConflict extends Error {}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const [read, manage] = await Promise.all([hasPermission(session.user.id, "procurement.read"), hasPermission(session.user.id, "procurement.manage")]);
    if (!read || !manage) return NextResponse.json({ error: "You cannot record goods receipts." }, { status: 403 });
    const { id } = await context.params;
    if (!isLeadId(id)) return NextResponse.json({ error: "Invalid purchase order ID." }, { status: 400 });
    let input: unknown;
    try { input = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON request body is required." }, { status: 400 }); }
    const data = parseReceipt(input);
    if (!data) return NextResponse.json({ error: "Provide a valid receipt, delivery, date and quantities. Rejected goods require a discrepancy reason." }, { status: 400 });
    const receipt = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${id}::uuid FOR UPDATE`;
      const order = await tx.purchaseOrder.findFirst({ where: { id, status: "APPROVED", department: { members: { some: { userId: session.user.id } } } }, include: { lines: { include: { receiptLines: { where: { receipt: { reversedAt: null } }, select: { accepted: true } } } } } });
      if (!order) throw new ReceiptConflict("Approved purchase order not found or access changed.");
      const delivery = await tx.supplierDelivery.findFirst({ where: { id: data.deliveryId, purchaseOrderId: id, status: "ARRIVED" } });
      if (!delivery || !delivery.actualDate) throw new ReceiptConflict("An arrived delivery belonging to this order is required.");
      if (data.receivedDate < delivery.actualDate) throw new ReceiptConflict("Receipt date cannot precede delivery arrival.");
      for (const line of data.lines) {
        const orderLine = order.lines.find((item) => item.id === line.orderLineId);
        if (!orderLine) throw new ReceiptConflict("Every receipt line must belong to this order.");
        const outstanding = orderLine.quantity - orderLine.receiptLines.reduce((sum, item) => sum + item.accepted, 0);
        if (line.accepted + line.rejected > outstanding) throw new ReceiptConflict("Received quantity exceeds the outstanding order quantity.");
      }
      const created = await tx.goodsReceipt.create({ data: { requestKey: data.requestKey, reference: data.reference, purchaseOrderId: id, deliveryId: data.deliveryId, receivedDate: data.receivedDate, createdByUserId: session.user.id, lines: { create: data.lines } }, include: { lines: true } });
      await tx.auditEvent.create({ data: { entityType: "PurchaseOrder", entityId: id, action: "GOODS_RECEIPT_CREATE", actorUserId: session.user.id, actorLabel: session.user.name, summary: `Goods receipt ${created.reference} recorded for ${order.reference}`, changes: { receiptId: created.id, reference: created.reference, deliveryId: created.deliveryId, receivedDate: data.receivedDate.toISOString().slice(0, 10), lines: data.lines } } });
      await recalculateInvoiceMatches(tx, id, session.user);
      return created;
    });
    return NextResponse.json({ receipt }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof ReceiptConflict) return NextResponse.json({ error: error.message }, { status: 409 });
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") return NextResponse.json({ error: "This goods receipt reference or submission has already been used." }, { status: 409 });
    console.error("Goods receipt creation failed.", error);
    return NextResponse.json({ error: "Goods receipt could not be saved." }, { status: 500 });
  }
}
