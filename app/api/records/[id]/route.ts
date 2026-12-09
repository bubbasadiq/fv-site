import { NextResponse } from "next/server";
import { auth } from "../../../../lib/auth";
import { getUserDepartments } from "../../../../lib/department-access";
import { hasPermission } from "../../../../lib/permissions";
import { prisma } from "../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type RouteContext = {
  params: Promise<{ id: string }>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

export async function PATCH(request: Request, context: RouteContext) {
  try {
    const session = await auth.api.getSession({
      headers: request.headers,
    });

    if (!session) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      );
    }

    if (!(await hasPermission(session.user.id, "records.update"))) {
      return NextResponse.json(
        { error: "You do not have permission to update operational records." },
        { status: 403 },
      );
    }

    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) {
      return NextResponse.json(
        { error: "Invalid record ID." },
        { status: 400 },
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

    if (!isRecord(body)) {
      return NextResponse.json(
        { error: "A record update object is required." },
        { status: 400 },
      );
    }

    const allowedFields = ["title", "description", "ownerName"] as const;
    const suppliedFields = allowedFields.filter((field) =>
      Object.hasOwn(body, field),
    );

    if (suppliedFields.length === 0) {
      return NextResponse.json(
        { error: "Provide at least one supported field to update." },
        { status: 400 },
      );
    }

    const updateData: {
      title?: string;
      description?: string | null;
      ownerName?: string | null;
    } = {};

    for (const field of suppliedFields) {
      const value = body[field];
      if (field === "title") {
        if (
          typeof value !== "string" ||
          !value.trim() ||
          value.trim().length > 200
        ) {
          return NextResponse.json(
            { error: "Title must be between 1 and 200 characters." },
            { status: 400 },
          );
        }
        updateData.title = value.trim();
      } else if (field === "description") {
        if (value !== null && typeof value !== "string") {
          return NextResponse.json(
            { error: "Description must be text or null." },
            { status: 400 },
          );
        }
        if (typeof value === "string" && value.length > 10000) {
          return NextResponse.json(
            { error: "Description cannot exceed 10,000 characters." },
            { status: 400 },
          );
        }
        updateData.description =
          typeof value === "string" ? value.trim() || null : null;
      } else {
        if (value !== null && typeof value !== "string") {
          return NextResponse.json(
            { error: "Owner name must be text or null." },
            { status: 400 },
          );
        }
        if (typeof value === "string" && value.trim().length > 160) {
          return NextResponse.json(
            { error: "Owner name cannot exceed 160 characters." },
            { status: 400 },
          );
        }
        updateData.ownerName =
          typeof value === "string" ? value.trim() || null : null;
      }
    }

    const departments = await getUserDepartments(session.user.id);
    const departmentIds = departments.map(
      ({ id: departmentId }) => departmentId,
    );
    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.operationalRecord.findFirst({
        where: {
          id,
          departmentId: { in: departmentIds },
        },
      });

      if (!existing) return null;

      const updated = await tx.operationalRecord.update({
        where: { id: existing.id },
        data: updateData,
      });

      await tx.auditEvent.create({
        data: {
          entityType: "OperationalRecord",
          entityId: updated.id,
          action: "UPDATE",
          actorUserId: session.user.id,
          actorLabel: session.user.name,
          summary: `Updated operational record: ${updated.title}`,
          changes: Object.fromEntries(
            suppliedFields.map((field) => [
              field,
              { from: existing[field], to: updated[field] },
            ]),
          ),
        },
      });

      return updated;
    });

    if (!result) {
      return NextResponse.json(
        { error: "Operational record not found." },
        { status: 404 },
      );
    }

    return NextResponse.json({ record: result });
  } catch {
    return NextResponse.json(
      { error: "Unable to update the operational record." },
      { status: 500 },
    );
  }
}
