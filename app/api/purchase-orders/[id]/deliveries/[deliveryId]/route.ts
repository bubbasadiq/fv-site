import { NextResponse } from "next/server";
import { auth } from "../../../../../../lib/auth";
import { isLeadId } from "../../../../../../lib/business-lead-validation";
import { hasPermission } from "../../../../../../lib/permissions";
import { prisma } from "../../../../../../lib/prisma";
import { parseDeliveryUpdate } from "../../../../../../lib/supplier-delivery-validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
class DeliveryConflict extends Error {}

export async function PATCH(request: Request, context: { params: Promise<{ id: string; deliveryId: string }> }) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const [read, manage] = await Promise.all([hasPermission(session.user.id, "procurement.read"), hasPermission(session.user.id, "procurement.manage")]);
    if (!read || !manage) return NextResponse.json({ error: "You cannot manage deliveries." }, { status: 403 });
    const { id, deliveryId } = await context.params;
    if (!isLeadId(id) || !isLeadId(deliveryId)) return NextResponse.json({ error: "Invalid order or delivery ID." }, { status: 400 });
    let input: unknown;
    try { input = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON request body is required." }, { status: 400 }); }
    const data = parseDeliveryUpdate(input);
    if (!data) return NextResponse.json({ error: "Provide a valid version and delivery status with required dates." }, { status: 400 });
    const delivery = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${id}::uuid FOR UPDATE`;
      const previous = await tx.supplierDelivery.findFirst({ where: { id: deliveryId, purchaseOrderId: id, purchaseOrder: { status: "APPROVED", department: { members: { some: { userId: session.user.id } } } } } });
      if (!previous) throw new DeliveryConflict("Delivery not found or access changed.");
      if (previous.status !== "EXPECTED" || previous.version !== data.version) throw new DeliveryConflict("Delivery changed or is already closed. Reload before retrying.");
      const changed = await tx.supplierDelivery.updateMany({ where: { id: deliveryId, status: "EXPECTED", version: data.version }, data: { status: data.status, ...(data.expectedDate ? { expectedDate: data.expectedDate } : {}), ...(data.actualDate ? { actualDate: data.actualDate } : {}), version: { increment: 1 } } });
      if (changed.count !== 1) throw new DeliveryConflict("Delivery changed. Reload before retrying.");
      const saved = await tx.supplierDelivery.findUniqueOrThrow({ where: { id: deliveryId } });
      await tx.auditEvent.create({ data: { entityType: "PurchaseOrder", entityId: id, action: "DELIVERY_UPDATE", actorUserId: session.user.id, actorLabel: session.user.name, summary: `Delivery ${saved.reference}: ${previous.status} to ${saved.status}`, changes: { deliveryId, before: { status: previous.status, expectedDate: previous.expectedDate.toISOString().slice(0, 10), actualDate: previous.actualDate?.toISOString().slice(0, 10) ?? null, version: previous.version }, after: { status: saved.status, expectedDate: saved.expectedDate.toISOString().slice(0, 10), actualDate: saved.actualDate?.toISOString().slice(0, 10) ?? null, version: saved.version } } } });
      return saved;
    });
    return NextResponse.json({ delivery }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof DeliveryConflict) return NextResponse.json({ error: error.message }, { status: 409 });
    console.error("Supplier delivery update failed.", error);
    return NextResponse.json({ error: "Delivery could not be updated." }, { status: 500 });
  }
}
