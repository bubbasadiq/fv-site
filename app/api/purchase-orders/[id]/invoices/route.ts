import { NextResponse } from "next/server";
import { auth } from "../../../../../lib/auth";
import { isLeadId } from "../../../../../lib/business-lead-validation";
import { hasPermission } from "../../../../../lib/permissions";
import { moneyCents } from "../../../../../lib/purchase-order-validation";
import { parseSupplierInvoice } from "../../../../../lib/supplier-invoice-validation";
import { recalculateInvoiceMatches } from "../../../../../lib/supplier-invoice-matching";
import { prisma } from "../../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
class InvoiceConflict extends Error {}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const [read, manage] = await Promise.all([hasPermission(session.user.id, "procurement.read"), hasPermission(session.user.id, "procurement.manage")]);
    if (!read || !manage) return NextResponse.json({ error: "You cannot register supplier invoices." }, { status: 403 });
    const { id } = await context.params;
    if (!isLeadId(id)) return NextResponse.json({ error: "Invalid purchase order ID." }, { status: 400 });
    let body: unknown;
    try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON request body is required." }, { status: 400 }); }
    const data = parseSupplierInvoice(body);
    if (!data) return NextResponse.json({ error: "Provide valid invoice details and line amounts that add up to the invoice total." }, { status: 400 });
    const invoice = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${id}::uuid FOR UPDATE`;
      const order = await tx.purchaseOrder.findFirst({
        where: { id, status: "APPROVED", department: { members: { some: { userId: session.user.id } } } },
        include: { lines: { include: {
          receiptLines: { where: { receipt: { reversedAt: null } }, select: { accepted: true } },
          invoiceLines: { select: { quantity: true } },
        } } },
      });
      if (!order) throw new InvoiceConflict("Approved purchase order not found or access changed.");
      const discrepancies: string[] = [];
      if (data.currency !== order.currency) discrepancies.push(`Currency ${data.currency} differs from order currency ${order.currency}.`);
      for (const line of data.lines) {
        const orderLine = order.lines.find((item) => item.id === line.orderLineId);
        if (!orderLine) throw new InvoiceConflict("Every invoice line must belong to this purchase order.");
        const accepted = orderLine.receiptLines.reduce((sum, item) => sum + item.accepted, 0);
        const invoiced = orderLine.invoiceLines.reduce((sum, item) => sum + item.quantity, 0);
        if (invoiced + line.quantity > accepted) discrepancies.push(`Line ${orderLine.position}: cumulative invoiced quantity ${invoiced + line.quantity} exceeds accepted quantity ${accepted}.`);
        if (invoiced + line.quantity > orderLine.quantity) discrepancies.push(`Line ${orderLine.position}: cumulative invoiced quantity exceeds order quantity.`);
        if (moneyCents(line.unitPrice) !== moneyCents(orderLine.unitPrice.toString())) discrepancies.push(`Line ${orderLine.position}: invoiced unit price differs from the purchase order.`);
      }
      const status = discrepancies.length ? "ON_HOLD" : "AWAITING_REVIEW";
      const saved = await tx.supplierInvoice.create({
        data: { requestKey: data.requestKey, invoiceNumber: data.invoiceNumber, invoiceDate: data.invoiceDate, currency: data.currency, amount: data.amount, purchaseOrderId: id, supplierId: order.supplierId, createdByUserId: session.user.id, status, discrepancies, lines: { create: data.lines } },
        include: { lines: true },
      });
      await tx.auditEvent.create({ data: {
        entityType: "PurchaseOrder", entityId: id, action: "SUPPLIER_INVOICE_REGISTER",
        actorUserId: session.user.id, actorLabel: session.user.name,
        summary: `Supplier invoice ${saved.invoiceNumber} registered for ${order.reference}`,
        changes: { invoiceId: saved.id, invoiceNumber: saved.invoiceNumber, invoiceDate: data.invoiceDate.toISOString().slice(0, 10), currency: data.currency, amount: data.amount, status, discrepancies, lines: data.lines },
      } });
      await recalculateInvoiceMatches(tx, id, session.user);
      return tx.supplierInvoice.findUniqueOrThrow({ where: { id: saved.id }, include: { lines: true } });
    });
    return NextResponse.json({ invoice }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof InvoiceConflict) return NextResponse.json({ error: error.message }, { status: 409 });
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") return NextResponse.json({ error: "This supplier invoice number or submission has already been used." }, { status: 409 });
    console.error("Supplier invoice registration failed.", error);
    return NextResponse.json({ error: "Supplier invoice could not be saved." }, { status: 500 });
  }
}
