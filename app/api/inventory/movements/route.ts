import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import {
  audit,
  balancesAt,
  InventoryConflict,
  lockItems,
  makeReference,
  NO_STORE,
  optionalText,
  parseLines,
  readBody,
  requireInventory,
  UUID_PATTERN,
} from "@/lib/inventory/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KINDS = { RECEIPT: "RCV", ISSUE: "ISS", TRANSFER: "TRF" } as const;
type Kind = keyof typeof KINDS;
const FILTERS: Record<string, ("RECEIPT" | "ISSUE" | "TRANSFER_OUT" | "TRANSFER_IN" | "ADJUSTMENT")[]> = {
  RECEIPT: ["RECEIPT"],
  ISSUE: ["ISSUE"],
  TRANSFER: ["TRANSFER_OUT", "TRANSFER_IN"],
  ADJUSTMENT: ["ADJUSTMENT"],
};

export async function GET(request: Request) {
  try {
    const gate = await requireInventory(request);
    if ("error" in gate) return gate.error;
    const type = new URL(request.url).searchParams.get("type") ?? "";
    const movements = await prisma.stockMovement.findMany({
      where: {
        departmentId: { in: gate.access.readableDepartmentIds },
        ...(FILTERS[type] ? { movementType: { in: FILTERS[type] } } : {}),
      },
      select: {
        id: true, movementType: true, quantity: true, reference: true, groupId: true, counterparty: true, project: true, note: true, createdAt: true,
        item: { select: { code: true, name: true, unit: true } },
        location: { select: { code: true, name: true } },
        materialRequest: { select: { reference: true } },
        stockCount: { select: { reference: true } },
        createdBy: { select: { name: true } },
        department: { select: { name: true } },
      },
      orderBy: [{ createdAt: "desc" }, { reference: "asc" }],
      take: 500,
    });
    return NextResponse.json({ movements }, { headers: NO_STORE });
  } catch (error) {
    console.error("Movement list failed.", error);
    return NextResponse.json({ error: "Stock movements could not be loaded." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const gate = await requireInventory(request);
    if ("error" in gate) return gate.error;
    const { session, access } = gate;
    if (!access.canManage) return NextResponse.json({ error: "Only stores staff can record stock movements." }, { status: 403 });
    const body = await readBody(request);
    if (!body) return NextResponse.json({ error: "A valid JSON request body is required." }, { status: 400 });
    const allowed = ["kind", "locationId", "toLocationId", "lines", "counterparty", "project", "note", "materialRequestId"];
    if (Object.keys(body).some((key) => !allowed.includes(key))) return NextResponse.json({ error: "The request contains unsupported fields." }, { status: 400 });
    if (typeof body.kind !== "string" || !(body.kind in KINDS)) return NextResponse.json({ error: "Choose receipt, issue or transfer." }, { status: 400 });
    const kind = body.kind as Kind;
    if (typeof body.locationId !== "string" || !UUID_PATTERN.test(body.locationId)) return NextResponse.json({ error: "Choose a store." }, { status: 400 });
    const lines = parseLines(body.lines);
    if (typeof lines === "string") return NextResponse.json({ error: lines }, { status: 400 });
    const counterparty = optionalText(body.counterparty, 160);
    const project = optionalText(body.project, 160);
    const note = optionalText(body.note, 2000);
    if (!counterparty.ok || !project.ok || !note.ok) return NextResponse.json({ error: "Text fields are too long." }, { status: 400 });
    if (kind === "ISSUE" && !counterparty.value) return NextResponse.json({ error: "Record who the stock was issued to." }, { status: 400 });
    if (kind === "RECEIPT" && !counterparty.value) return NextResponse.json({ error: "Record the supplier or purchase order the stock came from." }, { status: 400 });
    if (body.materialRequestId !== undefined && body.materialRequestId !== null && kind !== "ISSUE") {
      return NextResponse.json({ error: "Only issues can be linked to a material request." }, { status: 400 });
    }

    const location = await prisma.stockLocation.findFirst({ where: { id: body.locationId.toLowerCase(), departmentId: { in: access.memberDepartmentIds }, active: true } });
    if (!location) return NextResponse.json({ error: "Store not found or closed." }, { status: 404 });
    let destination: { id: string; code: string } | null = null;
    if (kind === "TRANSFER") {
      if (typeof body.toLocationId !== "string" || !UUID_PATTERN.test(body.toLocationId)) return NextResponse.json({ error: "Choose the destination store." }, { status: 400 });
      if (body.toLocationId.toLowerCase() === location.id) return NextResponse.json({ error: "Source and destination must be different stores." }, { status: 400 });
      destination = await prisma.stockLocation.findFirst({ where: { id: body.toLocationId.toLowerCase(), departmentId: location.departmentId, active: true }, select: { id: true, code: true } });
      if (!destination) return NextResponse.json({ error: "Destination store not found in the same department." }, { status: 404 });
    }
    const items = await prisma.inventoryItem.findMany({ where: { id: { in: lines.map((line) => line.itemId) }, departmentId: location.departmentId, active: true }, select: { id: true, code: true, unit: true } });
    if (items.length !== lines.length) return NextResponse.json({ error: "Every item must be active and belong to the store's department." }, { status: 400 });
    const codes = new Map(items.map((item) => [item.id, item.code]));

    const reference = makeReference(KINDS[kind]);
    const groupId = randomUUID();
    await prisma.$transaction(async (tx) => {
      await lockItems(tx, lines.map((line) => line.itemId));

      let requestId: string | null = null;
      if (kind === "ISSUE" && typeof body.materialRequestId === "string") {
        if (!UUID_PATTERN.test(body.materialRequestId)) throw new InventoryConflict("Invalid material request.");
        requestId = body.materialRequestId.toLowerCase();
        await tx.$queryRaw`SELECT id FROM "MaterialRequest" WHERE id = ${requestId}::uuid FOR UPDATE`;
        const materialRequest = await tx.materialRequest.findFirst({
          where: { id: requestId, departmentId: location.departmentId },
          include: { lines: true },
        });
        if (!materialRequest) throw new InventoryConflict("Material request not found in this department.");
        if (materialRequest.status !== "APPROVED" && materialRequest.status !== "PARTIALLY_ISSUED") {
          throw new InventoryConflict("Only approved material requests can be issued.");
        }
        for (const line of lines) {
          const requested = materialRequest.lines.find((item) => item.itemId === line.itemId);
          if (!requested) throw new InventoryConflict(`${codes.get(line.itemId)} is not on this material request.`);
          if (requested.issuedQuantity + line.quantity > requested.quantity) {
            throw new InventoryConflict(`${codes.get(line.itemId)}: only ${requested.quantity - requested.issuedQuantity} remain to issue on this request.`);
          }
        }
        for (const line of lines) {
          await tx.materialRequestLine.update({
            where: { requestId_itemId: { requestId, itemId: line.itemId } },
            data: { issuedQuantity: { increment: line.quantity } },
          });
        }
        const updated = await tx.materialRequestLine.findMany({ where: { requestId }, select: { quantity: true, issuedQuantity: true } });
        const complete = updated.every((line) => line.issuedQuantity === line.quantity);
        await tx.materialRequest.update({ where: { id: requestId }, data: { status: complete ? "ISSUED" : "PARTIALLY_ISSUED", version: { increment: 1 } } });
      }

      if (kind !== "RECEIPT") {
        const balances = await balancesAt(tx, location.id, lines.map((line) => line.itemId));
        for (const line of lines) {
          const available = balances.get(line.itemId) ?? 0;
          if (available < line.quantity) {
            throw new InventoryConflict(`${codes.get(line.itemId)}: only ${available} in ${location.code}, cannot move ${line.quantity}.`);
          }
        }
      }

      const base = {
        departmentId: location.departmentId,
        reference,
        groupId,
        counterparty: counterparty.value,
        project: project.value,
        note: note.value,
        createdByUserId: session.user.id,
      };
      const rows = lines.flatMap((line): Prisma.StockMovementCreateManyInput[] => {
        if (kind === "RECEIPT") return [{ ...base, itemId: line.itemId, locationId: location.id, movementType: "RECEIPT" as const, quantity: line.quantity }];
        if (kind === "ISSUE") return [{ ...base, itemId: line.itemId, locationId: location.id, movementType: "ISSUE" as const, quantity: -line.quantity, materialRequestId: requestId }];
        return [
          { ...base, itemId: line.itemId, locationId: location.id, movementType: "TRANSFER_OUT" as const, quantity: -line.quantity },
          { ...base, itemId: line.itemId, locationId: destination!.id, movementType: "TRANSFER_IN" as const, quantity: line.quantity },
        ];
      });
      await tx.stockMovement.createMany({ data: rows });
      await audit(tx, session, "StockMovement", groupId, `STOCK_${kind}`,
        `${kind === "RECEIPT" ? "Received" : kind === "ISSUE" ? "Issued" : "Transferred"} ${lines.length} item${lines.length === 1 ? "" : "s"} ${kind === "TRANSFER" ? `from ${location.code} to ${destination!.code}` : `at ${location.code}`} (${reference})`,
        { reference, locationId: location.id, toLocationId: destination?.id ?? null, materialRequestId: requestId, lines: lines.map((line) => ({ item: codes.get(line.itemId) ?? "", quantity: line.quantity })) });
    });
    return NextResponse.json({ reference, groupId }, { status: 201, headers: NO_STORE });
  } catch (error) {
    if (error instanceof InventoryConflict) return NextResponse.json({ error: error.message }, { status: 409 });
    console.error("Stock movement failed.", error);
    return NextResponse.json({ error: "The stock movement could not be recorded." }, { status: 500 });
  }
}
