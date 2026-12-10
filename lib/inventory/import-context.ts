import "server-only";

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import type { ExistingItem } from "./import";
import { UUID_PATTERN, type InventoryAccess } from "./server";

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export type StoreContext = {
  location: { id: string; name: string; code: string; departmentId: string };
  items: ExistingItem[];
  balances: Map<string, number>;
};

/** Resolves the store being imported into and checks the caller may use it. */
export async function resolveStore(
  locationId: unknown,
  access: InventoryAccess,
  mode: "read" | "manage",
): Promise<{ location: StoreContext["location"] } | { error: NextResponse }> {
  if (typeof locationId !== "string" || !UUID_PATTERN.test(locationId)) {
    return { error: NextResponse.json({ error: "Choose a store." }, { status: 400 }) };
  }
  const location = await prisma.stockLocation.findUnique({
    where: { id: locationId.toLowerCase() },
    select: { id: true, name: true, code: true, departmentId: true, active: true },
  });
  const allowed = mode === "manage" ? access.canManage && access.memberDepartmentIds : access.readableDepartmentIds;
  if (!location || !location.active || !allowed || !allowed.includes(location.departmentId)) {
    const message = mode === "manage" && !access.canManage
      ? "Only stores staff can import stock."
      : "That store was not found in your departments.";
    return { error: NextResponse.json({ error: message }, { status: location ? 403 : 404 }) };
  }
  return { location };
}

/** Items in the store's department and their balances at that store. */
export async function loadStoreItems(db: Tx | typeof prisma, location: StoreContext["location"]): Promise<Omit<StoreContext, "location">> {
  const [rows, sums] = await Promise.all([
    db.inventoryItem.findMany({
      where: { departmentId: location.departmentId },
      select: { id: true, code: true, name: true, unit: true, category: true, reorderLevel: true, unitCost: true, active: true },
    }),
    db.stockMovement.groupBy({ by: ["itemId"], where: { locationId: location.id }, _sum: { quantity: true } }),
  ]);
  return {
    items: rows.map((row) => ({ ...row, unitCost: row.unitCost?.toString() ?? null })),
    balances: new Map(sums.map((sum) => [sum.itemId, sum._sum.quantity ?? 0])),
  };
}
