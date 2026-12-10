import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { recalculateInvoiceMatches } from "@/lib/procurement/invoice-matching";
import { isLeadId } from "@/lib/validation/business-leads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
class InvoiceConflict extends Error {}

type Context = { params: Promise<{ id: string; invoiceId: string }> };

/**
 * Verify or reject a supplier invoice. Verifying hands the invoice to Finance
 * as a submitted payment request, ready for Finance approval.
 */
export async function PATCH(request: Request, context: Context) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const [read, approve] = await Promise.all([hasPermission(session.user.id, "procurement.read"), hasPermission(session.user.id, "procurement.approve")]);
    if (!read || !approve) return NextResponse.json({ error: "You cannot verify or reject supplier invoices." }, { status: 403 });
    const { id, invoiceId } = await context.params;
    if (!isLeadId(id) || !isLeadId(invoiceId)) return NextResponse.json({ error: "Invalid order or invoice ID." }, { status: 400 });

    let body: unknown;
    try { body = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON request body is required." }, { status: 400 }); }
    if (typeof body !== "object" || body === null || Array.isArray(body)) return NextResponse.json({ error: "An action is required." }, { status: 400 });
    const { action, note: rawNote } = body as Record<string, unknown>;
    if (action !== "verify" && action !== "reject") return NextResponse.json({ error: "Choose verify or reject." }, { status: 400 });
    if (rawNote !== undefined && rawNote !== null && (typeof rawNote !== "string" || rawNote.trim().length > 1000)) {
      return NextResponse.json({ error: "Notes must be 1,000 characters or fewer." }, { status: 400 });
    }
    const note = typeof rawNote === "string" ? rawNote.trim() || null : null;
    if (action === "reject" && !note) return NextResponse.json({ error: "Give a reason for rejecting the invoice." }, { status: 400 });

    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${id}::uuid FOR UPDATE`;
      const order = await tx.purchaseOrder.findFirst({
        where: { id, status: "APPROVED", department: { members: { some: { userId: session.user.id } } } },
        select: { id: true, reference: true, departmentId: true, supplier: { select: { name: true } } },
      });
      if (!order) throw new InvoiceConflict("Approved purchase order not found or access changed.");
      // Re-check discrepancies against the latest receipts before deciding.
      await recalculateInvoiceMatches(tx, id, session.user);
      const invoice = await tx.supplierInvoice.findFirst({ where: { id: invoiceId, purchaseOrderId: id } });
      if (!invoice) throw new InvoiceConflict("Invoice not found on this purchase order.");
      if (invoice.createdByUserId === session.user.id) throw new InvoiceConflict("The person who registered an invoice cannot verify or reject it.");

      if (action === "reject") {
        if (invoice.status !== "ON_HOLD" && invoice.status !== "AWAITING_REVIEW") throw new InvoiceConflict("Only open invoices can be rejected.");
        await tx.supplierInvoice.update({ where: { id: invoice.id }, data: { status: "REJECTED", decidedByUserId: session.user.id, decidedAt: new Date(), decisionNote: note } });
        await tx.auditEvent.create({ data: {
          entityType: "PurchaseOrder", entityId: id, action: "SUPPLIER_INVOICE_REJECT", actorUserId: session.user.id, actorLabel: session.user.name,
          summary: `Rejected supplier invoice ${invoice.invoiceNumber} on ${order.reference}`,
          changes: { invoiceId: invoice.id, before: invoice.status, note },
        } });
        // Other invoices may clear once this claim is removed.
        await recalculateInvoiceMatches(tx, id, session.user);
        return { status: "REJECTED" as const, paymentReference: null };
      }

      if (invoice.status === "ON_HOLD") {
        throw new InvoiceConflict(`This invoice is on hold: ${(invoice.discrepancies as string[]).join(" ")} Resolve the receipts or reject the invoice.`);
      }
      if (invoice.status !== "AWAITING_REVIEW") throw new InvoiceConflict("Only invoices awaiting review can be verified.");

      const finance = await tx.department.findUnique({ where: { code: "FINANCE" }, select: { id: true } });
      const paymentReference = `PAY-${new Date().toISOString().slice(2, 7).replace("-", "")}-${randomUUID().slice(0, 8).toUpperCase()}`;
      const payment = await tx.departmentWorkflow.create({
        data: {
          workflowType: "FINANCE_PAYMENT",
          reference: paymentReference,
          title: `Supplier invoice ${invoice.invoiceNumber}`.slice(0, 160),
          description: `Verified against ${order.reference}. Raised automatically from procurement.`,
          status: "SUBMITTED",
          counterparty: order.supplier.name.slice(0, 160),
          amount: invoice.amount,
          currency: invoice.currency,
          details: { invoiceReference: invoice.invoiceNumber.slice(0, 80), costCentre: order.reference.slice(0, 80) },
          departmentId: finance?.id ?? order.departmentId,
          createdByUserId: session.user.id,
        },
        select: { id: true, reference: true },
      });
      await tx.supplierInvoice.update({
        where: { id: invoice.id },
        data: { status: "VERIFIED", decidedByUserId: session.user.id, decidedAt: new Date(), decisionNote: note, paymentWorkflowId: payment.id },
      });
      await tx.auditEvent.create({ data: {
        entityType: "PurchaseOrder", entityId: id, action: "SUPPLIER_INVOICE_VERIFY", actorUserId: session.user.id, actorLabel: session.user.name,
        summary: `Verified supplier invoice ${invoice.invoiceNumber} on ${order.reference} and sent it to Finance as ${payment.reference}`,
        changes: { invoiceId: invoice.id, paymentWorkflowId: payment.id, paymentReference: payment.reference, note },
      } });
      await tx.auditEvent.create({ data: {
        entityType: "DepartmentWorkflow", entityId: payment.id, action: "CREATE", actorUserId: session.user.id, actorLabel: session.user.name,
        summary: `Payment request ${payment.reference} raised from verified invoice ${invoice.invoiceNumber} (${order.reference})`,
        changes: { source: "SUPPLIER_INVOICE", invoiceId: invoice.id, purchaseOrderId: id, amount: invoice.amount.toString(), currency: invoice.currency },
      } });
      return { status: "VERIFIED" as const, paymentReference: payment.reference };
    });
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof InvoiceConflict) return NextResponse.json({ error: error.message }, { status: 409 });
    console.error("Supplier invoice decision failed.", error);
    return NextResponse.json({ error: "The invoice decision could not be saved." }, { status: 500 });
  }
}
