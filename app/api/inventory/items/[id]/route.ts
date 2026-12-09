import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { parseItem } from "@/lib/inventory/items";
import { audit, InventoryConflict, NO_STORE, readBody, requireInventory, UUID_PATTERN } from "@/lib/inventory/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: Context) {
  try {
    const gate = await requireInventory(request);
    if ("error" in gate) return gate.error;
    const { session, access } = gate;
    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) return NextResponse.json({ error: "Invalid item ID." }, { status: 400 });
    if (!access.canManage) return NextResponse.json({ error: "You cannot manage inventory items." }, { status: 403 });
    const body = await readBody(request);
    if (!body || typeof body.version !== "number") return NextResponse.json({ error: "An item version is required." }, { status: 400 });
    const existing = await prisma.inventoryItem.findFirst({ where: { id, departmentId: { in: access.memberDepartmentIds } } });
    if (!existing) return NextResponse.json({ error: "Item not found." }, { status: 404 });

    let data: Record<string, unknown>;
    let action: string;
    if (body.action === "setActive") {
      if (typeof body.active !== "boolean") return NextResponse.json({ error: "Active must be true or false." }, { status: 400 });
      data = { active: body.active };
      action = body.active ? "ITEM_ACTIVATE" : "ITEM_DEACTIVATE";
    } else {
      const parsed = parseItem({ ...body, code: existing.code });
      if (typeof parsed === "string") return NextResponse.json({ error: parsed }, { status: 400 });
      const { code: _code, ...rest } = parsed;
      void _code;
      data = rest;
      action = "ITEM_UPDATE";
    }
    const version = body.version;
    await prisma.$transaction(async (tx) => {
      const changed = await tx.inventoryItem.updateMany({ where: { id, version }, data: { ...data, version: { increment: 1 } } });
      if (changed.count !== 1) throw new InventoryConflict("This item changed. Reload before saving.");
      await audit(tx, session, "InventoryItem", id, action, `Updated item ${existing.code}`, {
        before: { name: existing.name, category: existing.category, unit: existing.unit, reorderLevel: existing.reorderLevel, unitCost: existing.unitCost?.toString() ?? null, active: existing.active },
        after: JSON.parse(JSON.stringify(data)),
      });
    });
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof InventoryConflict) return NextResponse.json({ error: error.message }, { status: 409 });
    console.error("Item update failed.", error);
    return NextResponse.json({ error: "The item could not be updated." }, { status: 500 });
  }
}
