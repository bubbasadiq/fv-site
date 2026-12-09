import { NextResponse } from "next/server";
import { auth } from "../../../../../lib/auth";
import { isLeadId } from "../../../../../lib/business-lead-validation";
import { hasPermission } from "../../../../../lib/permissions";
import { prisma } from "../../../../../lib/prisma";
import { parseDeliveryCreate } from "../../../../../lib/supplier-delivery-validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
class DeliveryConflict extends Error {}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const [read, manage] = await Promise.all([hasPermission(session.user.id, "procurement.read"), hasPermission(session.user.id, "procurement.manage")]);
    if (!read || !manage) return NextResponse.json({ error: "You cannot manage deliveries." }, { status: 403 });
    const { id } = await context.params;
    if (!isLeadId(id)) return NextResponse.json({ error: "Invalid purchase order ID." }, { status: 400 });
    let input: unknown;
    try { input = await request.json(); } catch { return NextResponse.json({ error: "A valid JSON request body is required." }, { status: 400 }); }
    const data = parseDeliveryCreate(input);
    if (!data) return NextResponse.json({ error: "Provide a request key, delivery reference and valid expected date." }, { status: 400 });
    const delivery = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${id}::uuid FOR UPDATE`;
      const order = await tx.purchaseOrder.findFirst({ where: { id, department: { members: { some: { userId: session.user.id } } } }, select: { id: true, reference: true, status: true } });
      if (!order) throw new DeliveryConflict("Purchase order not found or access changed.");
      if (order.status !== "APPROVED") throw new DeliveryConflict("Deliveries can only be recorded for approved purchase orders.");
      const created = await tx.supplierDelivery.create({ data: { ...data, purchaseOrderId: id, createdByUserId: session.user.id } });
      await tx.auditEvent.create({ data: { entityType: "PurchaseOrder", entityId: id, action: "DELIVERY_CREATE", actorUserId: session.user.id, actorLabel: session.user.name, summary: `Delivery ${created.reference} scheduled for ${order.reference}`, changes: { deliveryId: created.id, reference: created.reference, expectedDate: data.expectedDate.toISOString().slice(0, 10), status: created.status } } });
      return created;
    });
    return NextResponse.json({ delivery }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof DeliveryConflict) return NextResponse.json({ error: error.message }, { status: 409 });
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") return NextResponse.json({ error: "This delivery reference or submission has already been used." }, { status: 409 });
    console.error("Supplier delivery creation failed.", error);
    return NextResponse.json({ error: "Delivery could not be saved." }, { status: 500 });
  }
}
