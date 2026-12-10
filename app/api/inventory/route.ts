import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { NO_STORE, requireInventory } from "@/lib/inventory/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Stock overview: items with balances per location, locations, and the caller's capabilities. */
export async function GET(request: Request) {
  try {
    const gate = await requireInventory(request);
    if ("error" in gate) return gate.error;
    const { access } = gate;
    const scope = { departmentId: { in: access.readableDepartmentIds } };

    const [departments, locations, items, balances] = await Promise.all([
      prisma.department.findMany({ where: { id: { in: access.memberDepartmentIds } }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
      prisma.stockLocation.findMany({ where: scope, select: { id: true, code: true, name: true, site: true, active: true, departmentId: true }, orderBy: [{ active: "desc" }, { name: "asc" }] }),
      prisma.inventoryItem.findMany({
        where: scope,
        select: { id: true, code: true, name: true, category: true, unit: true, reorderLevel: true, unitCost: true, currency: true, active: true, version: true, departmentId: true, department: { select: { name: true } } },
        orderBy: [{ active: "desc" }, { name: "asc" }],
        take: 2000,
      }),
      prisma.stockMovement.groupBy({ by: ["itemId", "locationId"], where: scope, _sum: { quantity: true } }),
    ]);

    const byItem = new Map<string, { locationId: string; quantity: number }[]>();
    for (const row of balances) {
      const quantity = row._sum.quantity ?? 0;
      if (quantity === 0) continue;
      const list = byItem.get(row.itemId) ?? [];
      list.push({ locationId: row.locationId, quantity });
      byItem.set(row.itemId, list);
    }

    return NextResponse.json(
      {
        departments,
        locations,
        items: items.map((item) => {
          const stock = byItem.get(item.id) ?? [];
          const onHand = stock.reduce((sum, entry) => sum + entry.quantity, 0);
          return {
            ...item,
            unitCost: item.unitCost?.toString() ?? null,
            stock,
            onHand,
            stockValue: item.unitCost ? (Number(item.unitCost) * onHand).toFixed(2) : null,
            low: item.active && onHand <= item.reorderLevel,
          };
        }),
        capabilities: {
          canManage: access.canManage && departments.length > 0,
          canRequest: access.canRequest && departments.length > 0,
          canApprove: access.canApprove,
        },
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error("Inventory overview failed.", error);
    return NextResponse.json({ error: "Inventory could not be loaded." }, { status: 500 });
  }
}
