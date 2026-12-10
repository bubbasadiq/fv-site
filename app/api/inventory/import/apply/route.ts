import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { analyseRows, parseSubmittedRows } from "@/lib/inventory/import";
import { loadStoreItems, resolveStore } from "@/lib/inventory/import-context";
import { audit, InventoryConflict, lockItems, makeReference, NO_STORE, readBody, requireInventory } from "@/lib/inventory/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Applies a checked stock sheet: creates new items, updates reorder levels and
 * costs, and posts one adjustment per item so the store matches the sheet.
 * Everything happens in one transaction; any problem row stops the import.
 */
export async function POST(request: Request) {
  try {
    const gate = await requireInventory(request);
    if ("error" in gate) return gate.error;
    const { session, access } = gate;
    const body = await readBody(request);
    if (!body) return NextResponse.json({ error: "A valid request body is required." }, { status: 400 });
    const store = await resolveStore(body.locationId, access, "manage");
    if ("error" in store) return store.error;
    const location = store.location;
    const parsed = parseSubmittedRows(body.rows);
    if (typeof parsed === "string") return NextResponse.json({ error: parsed }, { status: 400 });
    const fileName = typeof body.fileName === "string" && body.fileName.trim() ? body.fileName.trim().slice(0, 120) : "sheet";

    const reference = makeReference("IMP");
    const groupId = randomUUID();

    const result = await prisma.$transaction(async (tx) => {
      // Lock the department's existing items so balances cannot move under us.
      const existing = await tx.inventoryItem.findMany({ where: { departmentId: location.departmentId }, select: { id: true } });
      await lockItems(tx, existing.map((item) => item.id));
      const { items, balances } = await loadStoreItems(tx, location);
      const rows = analyseRows(parsed, items, balances).filter((row) => row.status !== "skip");
      const errors = rows.filter((row) => row.status === "error");
      if (errors.length) {
        throw new InventoryConflict(`Row ${errors[0].row}: ${errors[0].issues[0]} Fix or remove ${errors.length === 1 ? "this row" : `the ${errors.length} rows with problems`} first.`);
      }

      const created: string[] = [];
      const adjustments: { code: string; from: number; to: number }[] = [];
      const updated: string[] = [];
      const movements: { itemId: string; quantity: number; note: string }[] = [];

      for (const row of rows) {
        let itemId = row.itemId;
        if (!itemId) {
          const item = await tx.inventoryItem.create({
            data: {
              departmentId: location.departmentId,
              code: row.code,
              name: row.name,
              unit: row.unit,
              category: row.category,
              reorderLevel: row.reorderLevel ?? 0,
              unitCost: row.unitCost,
            },
            select: { id: true },
          });
          itemId = item.id;
          created.push(row.code);
        } else {
          const original = items.find((item) => item.id === itemId)!;
          const data: { reorderLevel?: number; unitCost?: string; active?: boolean } = {};
          if (row.reorderLevel !== null && row.reorderLevel !== original.reorderLevel) data.reorderLevel = row.reorderLevel;
          if (row.unitCost !== null && row.updates.some((update) => update.startsWith("Unit cost"))) data.unitCost = row.unitCost;
          if (!original.active) data.active = true;
          if (Object.keys(data).length) {
            await tx.inventoryItem.update({ where: { id: itemId }, data: { ...data, version: { increment: 1 } } });
            updated.push(row.code);
          }
        }
        if (row.quantity !== null && row.change !== 0) {
          movements.push({ itemId, quantity: row.change, note: `Stock import from ${fileName}, row ${row.row}: set to ${row.quantity} ${row.unit}` });
          adjustments.push({ code: row.code, from: row.onHand, to: row.quantity });
        }
      }

      if (movements.length) {
        await tx.stockMovement.createMany({
          data: movements.map((movement) => ({
            departmentId: location.departmentId,
            itemId: movement.itemId,
            locationId: location.id,
            movementType: "ADJUSTMENT" as const,
            quantity: movement.quantity,
            reference,
            groupId,
            note: movement.note,
            createdByUserId: session.user.id,
          })),
        });
      }
      await audit(
        tx,
        session,
        "StockLocation",
        location.id,
        "STOCK_IMPORT",
        `Imported ${fileName} into ${location.name}: ${created.length} new item${created.length === 1 ? "" : "s"}, ${adjustments.length} stock change${adjustments.length === 1 ? "" : "s"}`,
        { reference, fileName, created, updated, adjustments },
      );
      return { created: created.length, updated: updated.length, adjusted: adjustments.length, unchanged: rows.length - adjustments.length - created.length + adjustments.filter((a) => created.includes(a.code)).length };
    }, { timeout: 60_000, maxWait: 10_000 });

    return NextResponse.json({ ok: true, reference: result.adjusted ? reference : null, ...result }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof InventoryConflict) return NextResponse.json({ error: error.message }, { status: 409 });
    if (typeof error === "object" && error !== null && "code" in error && (error as { code: string }).code === "P2002") {
      return NextResponse.json({ error: "An item code in the sheet was just created by someone else. Check the sheet again." }, { status: 409 });
    }
    console.error("Stock import failed.", error);
    return NextResponse.json({ error: "The stock import could not be applied." }, { status: 500 });
  }
}
