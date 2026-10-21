
import { NextResponse } from "next/server";
import { prisma } from "../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const records = await prisma.operationalRecord.findMany({
      orderBy: { createdAt: "desc" },
      take: 100,
    });

    return NextResponse.json({ records });
  } catch {
    return NextResponse.json(
      { error: "Unable to retrieve operational records." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const body: unknown = await request.json();

    if (
      typeof body !== "object" ||
      body === null ||
      !("moduleKey" in body) ||
      !("title" in body) ||
      typeof body.moduleKey !== "string" ||
      typeof body.title !== "string"
    ) {
      return NextResponse.json(
        { error: "A module key and title are required." },
        { status: 400 },
      );
    }

    const moduleKey = body.moduleKey.trim();
    const title = body.title.trim();

    if (
      !moduleKey ||
      moduleKey.length > 80 ||
      !title ||
      title.length > 200
    ) {
      return NextResponse.json(
        { error: "Check the module key and title lengths." },
        { status: 400 },
      );
    }

    const description =
      "description" in body &&
      typeof body.description === "string"
        ? body.description.trim()
        : null;

    const ownerName =
      "ownerName" in body &&
      typeof body.ownerName === "string"
        ? body.ownerName.trim()
        : null;

    if (
      (description !== null && description.length > 10000) ||
      (ownerName !== null && ownerName.length > 160)
    ) {
      return NextResponse.json(
        { error: "Description or owner name is too long." },
        { status: 400 },
      );
    }

    const record = await prisma.operationalRecord.create({
      data: {
        moduleKey,
        title,
        description,
        ownerName,
        status: "DRAFT",
      },
    });

    return NextResponse.json({ record }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: "Unable to save the operational record." },
      { status: 500 },
    );
  }
}
