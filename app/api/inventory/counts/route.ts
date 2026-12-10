import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { audit, balancesAt, makeReference, NO_STORE, optionalText, readBody, requireInventory, UUID_PATTERN } from "@/lib/inventory/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(request: Request) {
  try {
    const gate = await requireInventory(request);
    if ("error" in gate) return gate.error;
    const counts = await prisma.stockCount.findMany({
      where: { departmentId: { in: gate.access.readableDepartmentIds } },
      select: {
        id: true, reference: true, countDate: true, status: true, createdAt: true,
        location: { select: { code: true, name: true } },
        department: { select: { name: true } },
        createdBy: { select: { name: true } },
        postedBy: { select: { name: true } },
        lines: { select: { systemQuantity: true, countedQuantity: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    return NextResponse.json(
      {
        counts: counts.map(({ lines, countDate, ...count }) => ({
          ...count,
          countDate: countDate.toISOString().slice(0, 10),
          lineCount: lines.length,
          countedLines: lines.filter((line) => line.countedQuantity !== null).length,
          varianceLines: lines.filter((line) => line.countedQuantity !== null && line.countedQuantity !== line.systemQuantity).length,
        })),
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error("Stock count list failed.", error);
    return NextResponse.json({ error: "Stock counts could not be loaded." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const gate = await requireInventory(request);
    if ("error" in gate) return gate.error;
    const { session, access } = gate;
    if (!access.canManage) return NextResponse.json({ error: "Only stores staff can start a stock count." }, { status: 403 });
    const body = await readBody(request);
    if (!body) return NextResponse.json({ error: "A valid JSON request body is required." }, { status: 400 });
    if (typeof body.locationId !== "string" || !UUID_PATTERN.test(body.locationId)) return NextResponse.json({ error: "Choose a store to count." }, { status: 400 });
    if (typeof body.countDate !== "string" || !DATE.test(body.countDate)) return NextResponse.json({ error: "Count date must use YYYY-MM-DD." }, { status: 400 });
    const countDate = new Date(`${body.countDate}T00:00:00.000Z`);
    if (Number.isNaN(countDate.getTime())) return NextResponse.json({ error: "Count date is invalid." }, { status: 400 });
    const notes = optionalText(body.notes, 2000);
    if (!notes.ok) return NextResponse.json({ error: "Notes must be 2,000 characters or fewer." }, { status: 400 });
    const location = await prisma.stockLocation.findFirst({ where: { id: body.locationId.toLowerCase(), departmentId: { in: access.memberDepartmentIds }, active: true } });
    if (!location) return NextResponse.json({ error: "Store not found or closed." }, { status: 404 });
    const open = await prisma.stockCount.findFirst({ where: { locationId: location.id, status: { in: ["OPEN", "SUBMITTED"] } }, select: { reference: true } });
    if (open) return NextResponse.json({ error: `Count ${open.reference} is still in progress for this store.` }, { status: 409 });

    const reference = makeReference("CNT");
    const created = await prisma.$transaction(async (tx) => {
      const items = await tx.inventoryItem.findMany({ where: { departmentId: location.departmentId, active: true }, select: { id: true } });
      if (items.length === 0) throw new Error("NO_ITEMS");
      const balances = await balancesAt(tx, location.id, items.map((item) => item.id));
      const count = await tx.stockCount.create({
        data: {
          departmentId: location.departmentId,
          locationId: location.id,
          reference,
          countDate,
          notes: notes.value,
          createdByUserId: session.user.id,
          lines: { create: items.map((item) => ({ itemId: item.id, systemQuantity: balances.get(item.id) ?? 0 })) },
        },
        select: { id: true, reference: true },
      });
      await audit(tx, session, "StockCount", count.id, "COUNT_CREATE", `Started stock count ${reference} at ${location.code}`, { locationId: location.id, items: items.length });
      return count;
    });
    return NextResponse.json({ count: created }, { status: 201, headers: NO_STORE });
  } catch (error) {
    if (error instanceof Error && error.message === "NO_ITEMS") return NextResponse.json({ error: "Add items to this department before counting." }, { status: 400 });
    console.error("Stock count creation failed.", error);
    return NextResponse.json({ error: "The stock count could not be started." }, { status: 500 });
  }
}
