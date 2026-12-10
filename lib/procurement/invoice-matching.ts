import "server-only";

import type { Prisma } from "@/app/generated/prisma/client";
import { moneyCents } from "@/lib/validation/purchase-orders";

type Actor = { id: string; name: string };

// The caller must hold the parent PurchaseOrder row lock.
export async function recalculateInvoiceMatches(tx: Prisma.TransactionClient, orderId: string, actor: Actor) {
  const order = await tx.purchaseOrder.findUniqueOrThrow({
    where: { id: orderId },
    include: {
      lines: { include: { receiptLines: { where: { receipt: { reversedAt: null } }, select: { accepted: true } } } },
      invoices: { include: { lines: true } },
    },
  });
  // Rejected invoices are no longer claims against the order. Verified invoices
  // still count towards cumulative quantities but keep their decided status.
  const live = order.invoices.filter((invoice) => invoice.status !== "REJECTED");
  const totals = new Map<string, number>();
  for (const invoice of live) {
    for (const line of invoice.lines) totals.set(line.orderLineId, (totals.get(line.orderLineId) ?? 0) + line.quantity);
  }
  for (const invoice of live) {
    if (invoice.status === "VERIFIED") continue;
    const discrepancies: string[] = [];
    if (invoice.currency !== order.currency) discrepancies.push(`Currency ${invoice.currency} differs from order currency ${order.currency}.`);
    for (const line of invoice.lines) {
      const orderLine = order.lines.find((item) => item.id === line.orderLineId);
      if (!orderLine) throw new Error("Invoice contains a line from a different purchase order.");
      const accepted = orderLine.receiptLines.reduce((sum, item) => sum + item.accepted, 0);
      const invoiced = totals.get(line.orderLineId) ?? 0;
      if (invoiced > accepted) discrepancies.push(`Line ${orderLine.position}: cumulative invoiced quantity ${invoiced} exceeds accepted quantity ${accepted}.`);
      if (invoiced > orderLine.quantity) discrepancies.push(`Line ${orderLine.position}: cumulative invoiced quantity exceeds order quantity.`);
      if (moneyCents(line.unitPrice.toString()) !== moneyCents(orderLine.unitPrice.toString())) discrepancies.push(`Line ${orderLine.position}: invoiced unit price differs from the purchase order.`);
    }
    const status = discrepancies.length ? "ON_HOLD" : "AWAITING_REVIEW";
    if (invoice.status === status && JSON.stringify(invoice.discrepancies) === JSON.stringify(discrepancies)) continue;
    await tx.supplierInvoice.update({ where: { id: invoice.id }, data: { status, discrepancies } });
    await tx.auditEvent.create({ data: {
      entityType: "PurchaseOrder", entityId: orderId, action: "SUPPLIER_INVOICE_MATCH_RECALCULATED",
      actorUserId: actor.id, actorLabel: actor.name,
      summary: `Recalculated invoice ${invoice.invoiceNumber} for ${order.reference}`,
      changes: { invoiceId: invoice.id, before: { status: invoice.status, discrepancies: invoice.discrepancies }, after: { status, discrepancies } },
    } });
  }
}
