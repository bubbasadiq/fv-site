import { NextResponse } from "next/server";
import { auth } from "../../../lib/auth";
import {
  getScopedDepartmentIds,
  hasDepartmentAccess,
} from "../../../lib/department-access";
import {
  parseProjectCreateInput,
} from "../../../lib/project-validation";
import { hasPermission } from "../../../lib/permissions";
import { prisma } from "../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

export async function GET(request: Request) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      );
    }

    if (!(await hasPermission(session.user.id, "projects.read"))) {
      return NextResponse.json(
        { error: "You do not have permission to read projects." },
        { status: 403 },
      );
    }

    const [departmentIds, canManage] = await Promise.all([
      getScopedDepartmentIds(session.user.id, "projects.read.all"),
      hasPermission(session.user.id, "projects.manage"),
    ]);
    const projects = await prisma.project.findMany({
      where: { departmentId: { in: departmentIds } },
      select: {
        id: true,
        code: true,
        name: true,
        description: true,
        clientName: true,
        siteLocation: true,
        plannedStart: true,
        plannedEnd: true,
        status: true,
        departmentId: true,
        department: { select: { name: true } },
        createdBy: { select: { name: true } },
        createdAt: true,
        updatedAt: true,
      },
      orderBy: [{ createdAt: "desc" }, { code: "asc" }],
      take: 200,
    });

    return NextResponse.json(
      { projects, canManage },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    console.error("Project list request failed.");
    return NextResponse.json(
      { error: "Projects could not be loaded." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      );
    }

    if (!(await hasPermission(session.user.id, "projects.manage"))) {
      return NextResponse.json(
        { error: "You do not have permission to manage projects." },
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

    const parsed = parseProjectCreateInput(body);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    if (
      !(await hasDepartmentAccess(session.user.id, parsed.value.departmentId))
    ) {
      return NextResponse.json(
        { error: "You are not assigned to the selected department." },
        { status: 403 },
      );
    }

    const project = await prisma.$transaction(async (tx) => {
      const created = await tx.project.create({
        data: {
          ...parsed.value,
          createdByUserId: session.user.id,
        },
        include: {
          department: { select: { name: true } },
          createdBy: { select: { name: true } },
        },
      });

      await tx.auditEvent.create({
        data: {
          entityType: "Project",
          entityId: created.id,
          action: "CREATE",
          actorUserId: session.user.id,
          actorLabel: session.user.name,
          summary: `Created project ${created.code}: ${created.name}`,
          changes: {
            departmentId: created.departmentId,
            code: created.code,
            name: created.name,
            status: created.status,
          },
        },
      });

      return created;
    });

    return NextResponse.json({ project }, { status: 201 });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return NextResponse.json(
        { error: "A project with this code already exists in the department." },
        { status: 409 },
      );
    }

    console.error("Project creation failed.");
    return NextResponse.json(
      { error: "The project could not be saved." },
      { status: 500 },
    );
  }
}
