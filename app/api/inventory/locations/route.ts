import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { parseLocation } from "@/lib/inventory/items";
import { audit, NO_STORE, readBody, requireInventory, UUID_PATTERN } from "@/lib/inventory/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const gate = await requireInventory(request);
    if ("error" in gate) return gate.error;
    const { session, access } = gate;
    if (!access.canManage) return NextResponse.json({ error: "You cannot manage stores." }, { status: 403 });
    const body = await readBody(request);
    if (!body) return NextResponse.json({ error: "A valid JSON request body is required." }, { status: 400 });
    if (typeof body.departmentId !== "string" || !UUID_PATTERN.test(body.departmentId) || !access.memberDepartmentIds.includes(body.departmentId.toLowerCase())) {
      return NextResponse.json({ error: "Choose a department you belong to." }, { status: 403 });
    }
    const departmentId = body.departmentId.toLowerCase();
    const parsed = parseLocation(body);
    if (typeof parsed === "string") return NextResponse.json({ error: parsed }, { status: 400 });
    if (await prisma.stockLocation.findUnique({ where: { departmentId_code: { departmentId, code: parsed.code } }, select: { id: true } })) {
      return NextResponse.json({ error: `Store code ${parsed.code} already exists in this department.` }, { status: 409 });
    }
    const location = await prisma.$transaction(async (tx) => {
      const created = await tx.stockLocation.create({ data: { ...parsed, departmentId } });
      await audit(tx, session, "StockLocation", created.id, "LOCATION_CREATE", `Created store ${parsed.code}, ${parsed.name}`, { after: { ...parsed } });
      return created;
    });
    return NextResponse.json({ location }, { status: 201, headers: NO_STORE });
  } catch (error) {
    console.error("Store creation failed.", error);
    return NextResponse.json({ error: "The store could not be saved." }, { status: 500 });
  }
}
