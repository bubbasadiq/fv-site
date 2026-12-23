import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { getScopedDepartmentIds } from "@/lib/department-access";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Figures for the home screen, each limited to the departments the person may read. */
export async function GET(request: Request) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const userId = session.user.id;
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);

    const [procurement, subcontractors, inventory] = await Promise.all([
      hasPermission(userId, "procurement.read"),
      hasPermission(userId, "subcontractors.read"),
      hasPermission(userId, "inventory.read"),
    ]);

    let committed: { amount: number; parts: string[] } | null = null;
    let requests: Record<string, number> | null = null;
    if (procurement || subcontractors) {
      let amount = 0;
      const parts: string[] = [];
      if (procurement) {
        const departmentIds = await getScopedDepartmentIds(userId);
        const orders = await prisma.purchaseOrder.findMany({
          where: { departmentId: { in: departmentIds }, status: "APPROVED", updatedAt: { gte: monthStart } },
          select: { lines: { select: { quantity: true, unitPrice: true } } },
        });
        amount += orders.reduce((sum, order) => sum + order.lines.reduce((total, line) => total + Number(line.unitPrice) * Number(line.quantity), 0), 0);
        parts.push("approved orders");
        const rows = await prisma.departmentWorkflow.groupBy({
          by: ["status"],
          where: { workflowType: "PROCUREMENT_REQUEST", departmentId: { in: departmentIds }, createdAt: { gte: monthStart } },
          _count: { _all: true },
        });
        requests = Object.fromEntries(rows.map((row) => [row.status, row._count._all]));
      }
      if (subcontractors) {
        const departmentIds = await getScopedDepartmentIds(userId, "subcontractors.read.all");
        const claims = await prisma.registerEntry.findMany({
          where: { registerKey: "subcontract.claims", status: "CERTIFIED", departmentId: { in: departmentIds }, updatedAt: { gte: monthStart } },
          select: { data: true },
        });
        amount += claims.reduce((sum, claim) => sum + (Number((claim.data as Record<string, unknown>).amountCertified) || 0), 0);
        parts.push("certified claims");
      }
      committed = { amount, parts };
    }

    let lowStock: { count: number; names: string[] } | null = null;
    if (inventory) {
      const departmentIds = await getScopedDepartmentIds(userId);
      const [items, balances] = await Promise.all([
        prisma.inventoryItem.findMany({ where: { departmentId: { in: departmentIds }, active: true }, select: { id: true, name: true, reorderLevel: true } }),
        prisma.stockMovement.groupBy({ by: ["itemId"], where: { departmentId: { in: departmentIds } }, _sum: { quantity: true } }),
      ]);
      const onHand = new Map(balances.map((row) => [row.itemId, Number(row._sum.quantity ?? 0)]));
      const low = items.filter((item) => (onHand.get(item.id) ?? 0) <= Number(item.reorderLevel));
      lowStock = { count: low.length, names: low.slice(0, 3).map((item) => item.name) };
    }

    return NextResponse.json({ committed, requests, lowStock }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Home figures failed.", error);
    return NextResponse.json({ error: "The home figures could not be loaded." }, { status: 500 });
  }
}
