import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { optionalText, audit, NO_STORE, readBody, requireInventory, text, UUID_PATTERN } from "@/lib/inventory/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, context: Context) {
  try {
    const gate = await requireInventory(request);
    if ("error" in gate) return gate.error;
    const { session, access } = gate;
    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) return NextResponse.json({ error: "Invalid store ID." }, { status: 400 });
    if (!access.canManage) return NextResponse.json({ error: "You cannot manage stores." }, { status: 403 });
    const body = await readBody(request);
    if (!body) return NextResponse.json({ error: "A valid JSON request body is required." }, { status: 400 });
    const existing = await prisma.stockLocation.findFirst({ where: { id, departmentId: { in: access.memberDepartmentIds } } });
    if (!existing) return NextResponse.json({ error: "Store not found." }, { status: 404 });
    const name = body.name === undefined ? existing.name : text(body.name, 120);
    if (!name) return NextResponse.json({ error: "Store name must be between 1 and 120 characters." }, { status: 400 });
    const site = body.site === undefined ? { ok: true, value: existing.site } : optionalText(body.site, 160);
    if (!site.ok) return NextResponse.json({ error: "Site must be 160 characters or fewer." }, { status: 400 });
    if (body.active !== undefined && typeof body.active !== "boolean") return NextResponse.json({ error: "Active must be true or false." }, { status: 400 });
    const active = body.active === undefined ? existing.active : (body.active as boolean);
    if (!active && existing.active) {
      const stock = await prisma.stockMovement.groupBy({ by: ["itemId"], where: { locationId: id }, _sum: { quantity: true } });
      if (stock.some((row) => (row._sum.quantity ?? 0) !== 0)) {
        return NextResponse.json({ error: "Transfer or adjust out all stock before closing this store." }, { status: 409 });
      }
    }
    await prisma.$transaction(async (tx) => {
      await tx.stockLocation.update({ where: { id }, data: { name, site: site.value, active } });
      await audit(tx, session, "StockLocation", id, "LOCATION_UPDATE", `Updated store ${existing.code}`, {
        before: { name: existing.name, site: existing.site, active: existing.active },
        after: { name, site: site.value, active },
      });
    });
    return NextResponse.json({ ok: true }, { headers: NO_STORE });
  } catch (error) {
    console.error("Store update failed.", error);
    return NextResponse.json({ error: "The store could not be updated." }, { status: 500 });
  }
}
