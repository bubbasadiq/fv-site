import { NextResponse } from "next/server";
import { auth } from "../../../lib/auth";
import {
  getScopedDepartmentIds,
  hasDepartmentAccess,
} from "../../../lib/department-access";
import { hasPermission } from "../../../lib/permissions";
import { prisma } from "../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function getSession(request: Request) {
  return auth.api.getSession({
    headers: request.headers,
  });
}

export async function GET(request: Request) {
  try {
    const session = await getSession(request);

    if (!session) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      );
    }

    if (!(await hasPermission(session.user.id, "records.read"))) {
      return NextResponse.json(
        { error: "You do not have permission to read operational records." },
        { status: 403 },
      );
    }

    const departmentIds = await getScopedDepartmentIds(
      session.user.id,
      "records.read.all",
    );
    const records = await prisma.operationalRecord.findMany({
      where: {
        departmentId: { in: departmentIds },
      },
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
    const session = await getSession(request);

    if (!session) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      );
    }

    if (!(await hasPermission(session.user.id, "records.create"))) {
      return NextResponse.json(
        { error: "You do not have permission to create operational records." },
        { status: 403 },
      );
    }

    let body: unknown;

    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "A valid JSON request body is required." },
        { status: 400 },
      );
    }

    if (
      typeof body !== "object" ||
      body === null ||
      !("moduleKey" in body) ||
      !("title" in body) ||
      !("departmentId" in body) ||
      typeof body.moduleKey !== "string" ||
      typeof body.title !== "string" ||
      typeof body.departmentId !== "string"
    ) {
      return NextResponse.json(
        { error: "A department, module key, and title are required." },
        { status: 400 },
      );
    }

    const moduleKey = body.moduleKey.trim();
    const title = body.title.trim();
    const departmentId = body.departmentId.trim();

    if (
      !moduleKey ||
      moduleKey.length > 80 ||
      !title ||
      title.length > 200 ||
      !UUID_PATTERN.test(departmentId)
    ) {
      return NextResponse.json(
        { error: "Check the department, module key, and title values." },
        { status: 400 },
      );
    }

    if (!(await hasDepartmentAccess(session.user.id, departmentId))) {
      return NextResponse.json(
        { error: "You are not assigned to the selected department." },
        { status: 403 },
      );
    }

    const description =
      "description" in body && typeof body.description === "string"
        ? body.description.trim()
        : null;

    const ownerName =
      "ownerName" in body && typeof body.ownerName === "string"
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

    const record = await prisma.$transaction(async (tx) => {
      const createdRecord = await tx.operationalRecord.create({
        data: {
          moduleKey,
          title,
          description,
          ownerName,
          departmentId,
          status: "DRAFT",
          createdByUserId: session.user.id,
        },
      });

      await tx.auditEvent.create({
        data: {
          entityType: "OperationalRecord",
          entityId: createdRecord.id,
          action: "CREATE",
          actorUserId: session.user.id,
          actorLabel: session.user.name,
          summary: `Created operational record: ${title}`,
          changes: { departmentId },
        },
      });

      return createdRecord;
    });

    return NextResponse.json({ record }, { status: 201 });
  } catch {
    return NextResponse.json(
      { error: "Unable to save the operational record." },
      { status: 500 },
    );
  }
}
