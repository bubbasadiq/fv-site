import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { audit, balancesAt, InventoryConflict, lockItems, MAX_QUANTITY, NO_STORE, optionalText, readBody, requireInventory, UUID_PATTERN, type InventoryAccess } from "@/lib/inventory/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

const SELECT = {
  id: true, reference: true, countDate: true, status: true, notes: true, version: true, departmentId: true, locationId: true, createdByUserId: true, createdAt: true,
  location: { select: { code: true, name: true } },
  department: { select: { name: true } },
  createdBy: { select: { name: true } },
  postedBy: { select: { name: true } },
  lines: { select: { itemId: true, systemQuantity: true, countedQuantity: true, item: { select: { code: true, name: true, unit: true } } }, orderBy: { item: { name: "asc" } } },
} as const;

function capabilities(count: { status: string; departmentId: string; createdByUserId: string | null }, access: InventoryAccess, userId: string) {
  const member = access.memberDepartmentIds.includes(count.departmentId);
  const creator = count.createdByUserId === userId;
  const waitingOn = count.status === "SUBMITTED" && !(member && access.canApprove && !creator)
    ? creator
      ? "You did this count, so someone else must post the adjustments."
      : "Waiting for an approver to post the adjustments."
    : count.status === "OPEN" && !(member && access.canManage)
      ? "Stores staff are still counting."
      : null;
  return {
    waitingOn,
    canCount: count.status === "OPEN" && member && access.canManage,
    canSubmit: count.status === "OPEN" && member && access.canManage,
    canPost: count.status === "SUBMITTED" && member && access.canApprove && count.createdByUserId !== userId,
    canReturn: count.status === "SUBMITTED" && member && access.canApprove,
    canCancel: (count.status === "OPEN" || count.status === "SUBMITTED") && member && access.canManage,
  };
}

export async function GET(request: Request, context: Context) {
  try {
    const gate = await requireInventory(request);
    if ("error" in gate) return gate.error;
    const { session, access } = gate;
    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) return NextResponse.json({ error: "Invalid count ID." }, { status: 400 });
    const count = await prisma.stockCount.findFirst({ where: { id, departmentId: { in: access.readableDepartmentIds } }, select: SELECT });
    if (!count) return NextResponse.json({ error: "Stock count not found." }, { status: 404 });
    const auditEvents = await prisma.auditEvent.findMany({
      where: { entityType: "StockCount", entityId: id },
      select: { id: true, action: true, actorLabel: true, summary: true, changes: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json(
      { count: { ...count, countDate: count.countDate.toISOString().slice(0, 10), ...capabilities(count, access, session.user.id) }, auditEvents },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error("Stock count detail failed.", error);
    return NextResponse.json({ error: "The stock count could not be loaded." }, { status: 500 });
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    const gate = await requireInventory(request);
    if ("error" in gate) return gate.error;
    const { session, access } = gate;
    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) return NextResponse.json({ error: "Invalid count ID." }, { status: 400 });
    const body = await readBody(request);
    if (!body || typeof body.version !== "number" || typeof body.action !== "string") {
      return NextResponse.json({ error: "An action and version are required." }, { status: 400 });
    }
    const count = await prisma.stockCount.findFirst({ where: { id, departmentId: { in: access.readableDepartmentIds } }, select: SELECT });
    if (!count) return NextResponse.json({ error: "Stock count not found." }, { status: 404 });
    const can = capabilities(count, access, session.user.id);
    const version = body.version;
    const note = optionalText(body.note, 1000);
    if (!note.ok) return NextResponse.json({ error: "Notes must be 1,000 characters or fewer." }, { status: 400 });

    const bump = async (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0], data: Record<string, unknown>) => {
      const changed = await tx.stockCount.updateMany({ where: { id, version, status: count.status as "OPEN" | "SUBMITTED" }, data: { ...data, version: { increment: 1 } } });
      if (changed.count !== 1) throw new InventoryConflict("This count changed. Reload before retrying.");
    };

    switch (body.action) {
      case "saveCounts": {
        if (!can.canCount) return NextResponse.json({ error: "This count cannot be edited by you now." }, { status: 403 });
        if (!Array.isArray(body.lines) || body.lines.length > 2000) return NextResponse.json({ error: "Provide counted lines." }, { status: 400 });
        const known = new Set(count.lines.map((line) => line.itemId));
        const updates: { itemId: string; countedQuantity: number | null }[] = [];
        for (const raw of body.lines) {
          if (typeof raw !== "object" || raw === null) return NextResponse.json({ error: "Invalid line." }, { status: 400 });
          const { itemId, countedQuantity } = raw as Record<string, unknown>;
          if (typeof itemId !== "string" || !known.has(itemId)) return NextResponse.json({ error: "A line refers to an item that is not on this count." }, { status: 400 });
          if (countedQuantity !== null && (typeof countedQuantity !== "number" || !Number.isSafeInteger(countedQuantity) || countedQuantity < 0 || countedQuantity > MAX_QUANTITY)) {
            return NextResponse.json({ error: "Counted quantities must be whole numbers of zero or more." }, { status: 400 });
          }
          updates.push({ itemId, countedQuantity: countedQuantity as number | null });
        }
        await prisma.$transaction(async (tx) => {
          await bump(tx, {});
          for (const update of updates) {
            await tx.stockCountLine.update({ where: { countId_itemId: { countId: id, itemId: update.itemId } }, data: { countedQuantity: update.countedQuantity } });
          }
        });
        return NextResponse.json({ ok: true }, { headers: NO_STORE });
      }

      case "submit": {
        if (!can.canSubmit) return NextResponse.json({ error: "This count cannot be submitted by you now." }, { status: 403 });
        const missing = count.lines.filter((line) => line.countedQuantity === null).length;
        if (missing) return NextResponse.json({ error: `${missing} item${missing === 1 ? " has" : "s have"} not been counted yet.` }, { status: 400 });
        await prisma.$transaction(async (tx) => {
          await bump(tx, { status: "SUBMITTED" });
          await audit(tx, session, "StockCount", id, "COUNT_SUBMIT", `Submitted stock count ${count.reference}`, { note: note.value });
        });
        return NextResponse.json({ ok: true }, { headers: NO_STORE });
      }

      case "return": {
        if (!can.canReturn) return NextResponse.json({ error: "You cannot return this count." }, { status: 403 });
        if (!note.value) return NextResponse.json({ error: "Say what needs recounting." }, { status: 400 });
        await prisma.$transaction(async (tx) => {
          await bump(tx, { status: "OPEN" });
          await audit(tx, session, "StockCount", id, "COUNT_RETURN", `Returned stock count ${count.reference} for recount`, { note: note.value });
        });
        return NextResponse.json({ ok: true }, { headers: NO_STORE });
      }

      case "cancel": {
        if (!can.canCancel) return NextResponse.json({ error: "You cannot cancel this count." }, { status: 403 });
        if (!note.value) return NextResponse.json({ error: "Give a reason for cancelling." }, { status: 400 });
        await prisma.$transaction(async (tx) => {
          await bump(tx, { status: "CANCELLED" });
          await audit(tx, session, "StockCount", id, "COUNT_CANCEL", `Cancelled stock count ${count.reference}`, { note: note.value });
        });
        return NextResponse.json({ ok: true }, { headers: NO_STORE });
      }

      case "post": {
        if (!can.canPost) {
          const message = count.status === "SUBMITTED" && count.createdByUserId === session.user.id
            ? "The person who counted cannot post the adjustments."
            : "You cannot post this count.";
          return NextResponse.json({ error: message }, { status: 403 });
        }
        const variances = count.lines
          .filter((line) => line.countedQuantity !== null && line.countedQuantity !== line.systemQuantity)
          .map((line) => ({ itemId: line.itemId, code: line.item.code, adjustment: line.countedQuantity! - line.systemQuantity }));
        const groupId = randomUUID();
        await prisma.$transaction(async (tx) => {
          await bump(tx, { status: "POSTED", postedByUserId: session.user.id });
          if (variances.length) {
            await lockItems(tx, variances.map((line) => line.itemId));
            const balances = await balancesAt(tx, count.locationId, variances.map((line) => line.itemId));
            for (const line of variances) {
              if ((balances.get(line.itemId) ?? 0) + line.adjustment < 0) {
                throw new InventoryConflict(`${line.code}: stock moved since the count and this adjustment would go below zero. Return the count for a recount.`);
              }
            }
            await tx.stockMovement.createMany({
              data: variances.map((line) => ({
                departmentId: count.departmentId,
                itemId: line.itemId,
                locationId: count.locationId,
                movementType: "ADJUSTMENT" as const,
                quantity: line.adjustment,
                reference: count.reference,
                groupId,
                stockCountId: id,
                note: note.value,
                createdByUserId: session.user.id,
              })),
            });
          }
          await audit(tx, session, "StockCount", id, "COUNT_POST", `Posted stock count ${count.reference} with ${variances.length} adjustment${variances.length === 1 ? "" : "s"}`, {
            adjustments: variances.map((line) => ({ item: line.code, quantity: line.adjustment })),
            note: note.value,
          });
        });
        return NextResponse.json({ ok: true, adjustments: variances.length }, { headers: NO_STORE });
      }

      default:
        return NextResponse.json({ error: "Unsupported action." }, { status: 400 });
    }
  } catch (error) {
    if (error instanceof InventoryConflict) return NextResponse.json({ error: error.message }, { status: 409 });
    console.error("Stock count update failed.", error);
    return NextResponse.json({ error: "The stock count could not be updated." }, { status: 500 });
  }
}
