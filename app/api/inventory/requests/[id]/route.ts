import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requestCapabilities, REQUEST_SELECT, serialiseRequest } from "@/lib/inventory/requests";
import { audit, InventoryConflict, NO_STORE, optionalText, parseLines, readBody, requireInventory, text, UUID_PATTERN } from "@/lib/inventory/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  try {
    const gate = await requireInventory(request);
    if ("error" in gate) return gate.error;
    const { session, access } = gate;
    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) return NextResponse.json({ error: "Invalid request ID." }, { status: 400 });
    const row = await prisma.materialRequest.findFirst({ where: { id, departmentId: { in: access.readableDepartmentIds } }, select: REQUEST_SELECT });
    if (!row) return NextResponse.json({ error: "Material request not found." }, { status: 404 });
    const auditEvents = await prisma.auditEvent.findMany({
      where: { entityType: "MaterialRequest", entityId: id },
      select: { id: true, action: true, actorLabel: true, summary: true, changes: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({ request: { ...serialiseRequest(row), ...requestCapabilities(row, access, session.user.id) }, auditEvents }, { headers: NO_STORE });
  } catch (error) {
    console.error("Material request detail failed.", error);
    return NextResponse.json({ error: "The material request could not be loaded." }, { status: 500 });
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    const gate = await requireInventory(request);
    if ("error" in gate) return gate.error;
    const { session, access } = gate;
    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) return NextResponse.json({ error: "Invalid request ID." }, { status: 400 });
    const body = await readBody(request);
    if (!body || typeof body.version !== "number" || typeof body.action !== "string") {
      return NextResponse.json({ error: "An action and version are required." }, { status: 400 });
    }
    const row = await prisma.materialRequest.findFirst({ where: { id, departmentId: { in: access.readableDepartmentIds } }, select: REQUEST_SELECT });
    if (!row) return NextResponse.json({ error: "Material request not found." }, { status: 404 });
    const can = requestCapabilities(row, access, session.user.id);
    const note = optionalText(body.note, 1000);
    if (!note.ok) return NextResponse.json({ error: "Notes must be 1,000 characters or fewer." }, { status: 400 });
    const version = body.version;

    const transitions: Record<string, { allowed: boolean; to: "SUBMITTED" | "APPROVED" | "REJECTED" | "CANCELLED" | "ISSUED"; needsNote?: boolean; label: string }> = {
      submit: { allowed: can.canSubmit, to: "SUBMITTED", label: "Submitted" },
      approve: { allowed: can.canDecide, to: "APPROVED", label: "Approved" },
      reject: { allowed: can.canDecide, to: "REJECTED", needsNote: true, label: "Rejected" },
      cancel: { allowed: can.canCancel, to: "CANCELLED", needsNote: true, label: "Cancelled" },
      close: { allowed: can.canClose, to: "ISSUED", needsNote: true, label: "Closed short" },
    };

    if (body.action === "update") {
      if (!can.canEdit) return NextResponse.json({ error: "Only the requester can edit a draft request." }, { status: 403 });
      const project = text(body.project, 160);
      if (!project) return NextResponse.json({ error: "Name the project or site the materials are for." }, { status: 400 });
      const lines = parseLines(body.lines, 50);
      if (typeof lines === "string") return NextResponse.json({ error: lines }, { status: 400 });
      const notes = optionalText(body.notes, 2000);
      if (!notes.ok) return NextResponse.json({ error: "Notes must be 2,000 characters or fewer." }, { status: 400 });
      const count = await prisma.inventoryItem.count({ where: { id: { in: lines.map((line) => line.itemId) }, departmentId: row.departmentId, active: true } });
      if (count !== lines.length) return NextResponse.json({ error: "Every item must be active and belong to the request's department." }, { status: 400 });
      await prisma.$transaction(async (tx) => {
        const changed = await tx.materialRequest.updateMany({ where: { id, version, status: "DRAFT" }, data: { project, notes: notes.value, version: { increment: 1 } } });
        if (changed.count !== 1) throw new InventoryConflict("This request changed. Reload before saving.");
        await tx.materialRequestLine.deleteMany({ where: { requestId: id } });
        await tx.materialRequestLine.createMany({ data: lines.map((line) => ({ requestId: id, itemId: line.itemId, quantity: line.quantity })) });
        await audit(tx, session, "MaterialRequest", id, "REQUEST_UPDATE", `Updated material request ${row.reference}`, {
          before: { project: row.project, lines: row.lines.map((line) => ({ itemId: line.itemId, quantity: line.quantity })) },
          after: { project, lines: lines.map((line) => ({ itemId: line.itemId, quantity: line.quantity })) },
        });
      });
      return NextResponse.json({ ok: true }, { headers: NO_STORE });
    }

    const transition = transitions[body.action];
    if (!transition) return NextResponse.json({ error: "Unsupported action." }, { status: 400 });
    if (!transition.allowed) {
      const message = (body.action === "approve" || body.action === "reject") && row.createdByUserId === session.user.id && row.status === "SUBMITTED"
        ? "You cannot approve or reject your own request."
        : "You cannot do that to this request in its current status.";
      return NextResponse.json({ error: message }, { status: 403 });
    }
    if (transition.needsNote && !note.value) return NextResponse.json({ error: "A note is required for this action." }, { status: 400 });

    await prisma.$transaction(async (tx) => {
      const changed = await tx.materialRequest.updateMany({
        where: { id, version, status: row.status },
        data: {
          status: transition.to,
          version: { increment: 1 },
          ...(transition.to === "APPROVED" ? { approvedByUserId: session.user.id } : {}),
        },
      });
      if (changed.count !== 1) throw new InventoryConflict("This request changed. Reload before retrying.");
      await audit(tx, session, "MaterialRequest", id, `REQUEST_${String(body.action).toUpperCase()}`, `${transition.label}: material request ${row.reference}`, {
        from: row.status,
        to: transition.to,
        note: note.value,
      });
    });
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof InventoryConflict) return NextResponse.json({ error: error.message }, { status: 409 });
    console.error("Material request update failed.", error);
    return NextResponse.json({ error: "The material request could not be updated." }, { status: 500 });
  }
}
