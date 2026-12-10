import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requestCapabilities, REQUEST_SELECT, serialiseRequest } from "@/lib/inventory/requests";
import { audit, makeReference, NO_STORE, optionalText, parseLines, readBody, requireInventory, text, UUID_PATTERN } from "@/lib/inventory/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(request: Request) {
  try {
    const gate = await requireInventory(request);
    if ("error" in gate) return gate.error;
    const { session, access } = gate;
    const requests = await prisma.materialRequest.findMany({
      where: { departmentId: { in: access.readableDepartmentIds } },
      select: REQUEST_SELECT,
      orderBy: { createdAt: "desc" },
      take: 300,
    });
    return NextResponse.json(
      { requests: requests.map((item) => ({ ...serialiseRequest(item), ...requestCapabilities(item, access, session.user.id) })) },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error("Material request list failed.", error);
    return NextResponse.json({ error: "Material requests could not be loaded." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const gate = await requireInventory(request);
    if ("error" in gate) return gate.error;
    const { session, access } = gate;
    if (!access.canRequest) return NextResponse.json({ error: "You cannot raise material requests." }, { status: 403 });
    const body = await readBody(request);
    if (!body) return NextResponse.json({ error: "A valid JSON request body is required." }, { status: 400 });
    if (Object.keys(body).some((key) => !["departmentId", "project", "requiredBy", "notes", "lines", "submit"].includes(key))) {
      return NextResponse.json({ error: "The request contains unsupported fields." }, { status: 400 });
    }
    if (typeof body.departmentId !== "string" || !UUID_PATTERN.test(body.departmentId) || !access.memberDepartmentIds.includes(body.departmentId.toLowerCase())) {
      return NextResponse.json({ error: "Choose a department you belong to." }, { status: 403 });
    }
    const departmentId = body.departmentId.toLowerCase();
    const project = text(body.project, 160);
    if (!project) return NextResponse.json({ error: "Name the project or site the materials are for." }, { status: 400 });
    let requiredBy: Date | null = null;
    if (body.requiredBy !== undefined && body.requiredBy !== null && body.requiredBy !== "") {
      if (typeof body.requiredBy !== "string" || !DATE.test(body.requiredBy)) return NextResponse.json({ error: "Required-by date must use YYYY-MM-DD." }, { status: 400 });
      requiredBy = new Date(`${body.requiredBy}T00:00:00.000Z`);
      if (Number.isNaN(requiredBy.getTime())) return NextResponse.json({ error: "Required-by date is invalid." }, { status: 400 });
    }
    const notes = optionalText(body.notes, 2000);
    if (!notes.ok) return NextResponse.json({ error: "Notes must be 2,000 characters or fewer." }, { status: 400 });
    const lines = parseLines(body.lines, 50);
    if (typeof lines === "string") return NextResponse.json({ error: lines }, { status: 400 });
    const items = await prisma.inventoryItem.count({ where: { id: { in: lines.map((line) => line.itemId) }, departmentId, active: true } });
    if (items !== lines.length) return NextResponse.json({ error: "Every item must be active and belong to the selected department." }, { status: 400 });
    const submit = body.submit === true;

    const reference = makeReference("MR");
    const created = await prisma.$transaction(async (tx) => {
      const materialRequest = await tx.materialRequest.create({
        data: {
          departmentId,
          reference,
          project,
          requiredBy,
          notes: notes.value,
          status: submit ? "SUBMITTED" : "DRAFT",
          createdByUserId: session.user.id,
          lines: { create: lines.map((line) => ({ itemId: line.itemId, quantity: line.quantity })) },
        },
        select: { id: true, reference: true, status: true },
      });
      await audit(tx, session, "MaterialRequest", materialRequest.id, "REQUEST_CREATE", `Raised material request ${reference} for ${project}`, {
        status: materialRequest.status,
        lines: lines.map((line) => ({ itemId: line.itemId, quantity: line.quantity })),
      });
      return materialRequest;
    });
    return NextResponse.json({ request: created }, { status: 201, headers: NO_STORE });
  } catch (error) {
    console.error("Material request creation failed.", error);
    return NextResponse.json({ error: "The material request could not be saved." }, { status: 500 });
  }
}
