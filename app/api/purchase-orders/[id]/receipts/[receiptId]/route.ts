import { NextResponse } from "next/server";
import { auth } from "../../../../../../lib/auth";
import { isLeadId } from "../../../../../../lib/business-lead-validation";
import { hasPermission } from "../../../../../../lib/permissions";
import { prisma } from "../../../../../../lib/prisma";
import { recalculateInvoiceMatches } from "../../../../../../lib/supplier-invoice-matching";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
class CorrectionConflict extends Error {}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string; receiptId: string }> }) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const [read, approve] = await Promise.all([hasPermission(session.user.id, "procurement.read"), hasPermission(session.user.id, "procurement.approve")]);
    if (!read || !approve) return NextResponse.json({ error: "You cannot correct goods receipts." }, { status: 403 });
    const { id, receiptId } = await context.params;
    if (!isLeadId(id) || !isLeadId(receiptId)) return NextResponse.json({ error: "Invalid order or receipt ID." }, { status: 400 });
    let input: unknown;
    try { input = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON request body is required." }, { status: 400 }); }
    if (!isObject(input) || Object.keys(input).some((key) => !["version", "reason", "lines", "reverse"].includes(key)) ||
      typeof input.version !== "number" || !Number.isSafeInteger(input.version) || input.version < 1 ||
      typeof input.reason !== "string" || !input.reason.trim() || input.reason.trim().length > 1000 ||
      (input.reverse !== undefined && typeof input.reverse !== "boolean") ||
      (input.reverse === true ? input.lines !== undefined : (!Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > 100))) {
      return NextResponse.json({ error: "Provide a version, correction reason and corrected receipt lines." }, { status: 400 });
    }
    const version = input.version;
    const reason = input.reason.trim();
    const reverse = input.reverse === true;
    const lines: { orderLineId: string; accepted: number; rejected: number; discrepancy: string | null }[] = [];
    const seen = new Set<string>();
    for (const line of Array.isArray(input.lines) ? input.lines : []) {
      if (!isObject(line) || Object.keys(line).some((key) => !["orderLineId", "accepted", "rejected", "discrepancy"].includes(key)) ||
        typeof line.orderLineId !== "string" || !isLeadId(line.orderLineId) || seen.has(line.orderLineId) ||
        typeof line.accepted !== "number" || !Number.isInteger(line.accepted) || line.accepted < 0 || line.accepted > 1000000 ||
        typeof line.rejected !== "number" || !Number.isInteger(line.rejected) || line.rejected < 0 || line.rejected > 1000000 ||
        line.accepted + line.rejected === 0 ||
        (line.discrepancy !== undefined && line.discrepancy !== null && (typeof line.discrepancy !== "string" || line.discrepancy.trim().length > 1000))) {
        return NextResponse.json({ error: "Invalid corrected receipt line." }, { status: 400 });
      }
      const discrepancy = typeof line.discrepancy === "string" ? line.discrepancy.trim() || null : null;
      if (line.rejected > 0 && !discrepancy) return NextResponse.json({ error: "Rejected goods require a discrepancy reason." }, { status: 400 });
      seen.add(line.orderLineId);
      lines.push({ orderLineId: line.orderLineId, accepted: line.accepted, rejected: line.rejected, discrepancy });
    }
    const receipt = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${id}::uuid FOR UPDATE`;
      const order = await tx.purchaseOrder.findFirst({
        where: { id, status: "APPROVED", department: { members: { some: { userId: session.user.id } } } },
        include: { lines: { include: { receiptLines: { where: { receipt: { reversedAt: null } }, select: { receiptId: true, accepted: true } } } } },
      });
      if (!order) throw new CorrectionConflict("Approved order not found or access changed.");
      const previous = await tx.goodsReceipt.findFirst({ where: { id: receiptId, purchaseOrderId: id }, include: { lines: true } });
      if (!previous) throw new CorrectionConflict("Receipt not found.");
      if (previous.createdByUserId === session.user.id) throw new CorrectionConflict("The receipt creator cannot correct their own receipt.");
      if (previous.version !== version) throw new CorrectionConflict("Receipt changed. Reload before retrying.");
      if (previous.reversedAt) throw new CorrectionConflict("A reversed receipt cannot be corrected or reversed again.");
      for (const line of lines) {
        const orderLine = order.lines.find((item) => item.id === line.orderLineId);
        if (!orderLine) throw new CorrectionConflict("Receipt contains an invalid order line.");
        const acceptedElsewhere = orderLine.receiptLines.filter((item) => item.receiptId !== receiptId).reduce((sum, item) => sum + item.accepted, 0);
        if (acceptedElsewhere + line.accepted > orderLine.quantity || line.accepted + line.rejected > orderLine.quantity) throw new CorrectionConflict("Corrected received quantity exceeds the order quantity.");
      }
      const changed = await tx.goodsReceipt.updateMany({ where: { id: receiptId, version, reversedAt: null }, data: { version: { increment: 1 }, ...(reverse ? { reversedAt: new Date() } : {}) } });
      if (changed.count !== 1) throw new CorrectionConflict("Receipt changed. Reload before retrying.");
      if (!reverse) {
        await tx.goodsReceiptLine.deleteMany({ where: { receiptId, orderLineId: { notIn: lines.map((line) => line.orderLineId) } } });
        for (const line of lines) {
          await tx.goodsReceiptLine.upsert({ where: { receiptId_orderLineId: { receiptId, orderLineId: line.orderLineId } }, create: { receiptId, ...line }, update: { accepted: line.accepted, rejected: line.rejected, discrepancy: line.discrepancy } });
        }
      }
      const saved = await tx.goodsReceipt.findUniqueOrThrow({ where: { id: receiptId }, include: { lines: true } });
      await tx.auditEvent.create({ data: {
        entityType: "PurchaseOrder", entityId: id, action: reverse ? "GOODS_RECEIPT_REVERSAL" : "GOODS_RECEIPT_CORRECTION",
        actorUserId: session.user.id, actorLabel: session.user.name,
        summary: `Goods receipt ${previous.reference} ${reverse ? "reversed" : "corrected"} for ${order.reference}`,
        changes: { receiptId, reason, before: { version: previous.version, reversedAt: null, lines: previous.lines.map(({ orderLineId, accepted, rejected, discrepancy }) => ({ orderLineId, accepted, rejected, discrepancy })) }, after: { version: saved.version, reversedAt: saved.reversedAt?.toISOString() ?? null, lines: reverse ? [] : lines } },
      } });
      await recalculateInvoiceMatches(tx, id, session.user);
      return saved;
    });
    return NextResponse.json({ receipt }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof CorrectionConflict) return NextResponse.json({ error: error.message }, { status: 409 });
    console.error("Goods receipt correction failed.", error);
    return NextResponse.json({ error: "Goods receipt could not be corrected." }, { status: 500 });
  }
}
