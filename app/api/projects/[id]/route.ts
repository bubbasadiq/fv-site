import { NextResponse } from "next/server";
import { postRecordEvent } from "@/lib/messages/service";
import { humanCode } from "@/lib/ui/format";
import { auth } from "@/lib/auth";
import {
  getScopedDepartmentIds,
  getUserDepartments,
  hasDepartmentAccess,
} from "@/lib/department-access";
import {
  canTransitionProjectStatus,
  parseProjectUpdateInput,
} from "@/lib/validation/projects";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type RouteContext = {
  params: Promise<{ id: string }>;
};

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

function auditValue(value: string | Date | null): string | null {
  return value instanceof Date ? value.toISOString().slice(0, 10) : value;
}

export async function GET(request: Request, context: RouteContext) {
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

    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) {
      return NextResponse.json(
        { error: "Invalid project ID." },
        { status: 400 },
      );
    }

    const departmentIds = await getScopedDepartmentIds(
      session.user.id,
      "projects.read.all",
    );
    const project = await prisma.project.findFirst({
      where: { id, departmentId: { in: departmentIds } },
      include: {
        department: { select: { name: true } },
        createdBy: { select: { name: true } },
      },
    });
    if (!project) {
      return NextResponse.json(
        { error: "Project not found." },
        { status: 404 },
      );
    }

    const [auditEvents, canManage, canUpdate] = await Promise.all([
      prisma.auditEvent.findMany({
        where: { entityType: "Project", entityId: id },
        select: {
          id: true,
          action: true,
          actorLabel: true,
          summary: true,
          changes: true,
          createdAt: true,
        },
        orderBy: { createdAt: "desc" },
        take: 50,
      }),
      hasPermission(session.user.id, "projects.manage"),
      hasDepartmentAccess(session.user.id, project.departmentId),
    ]);

    return NextResponse.json(
      { project, auditEvents, canUpdate: canManage && canUpdate },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    console.error("Project detail request failed.");
    return NextResponse.json(
      { error: "Project details could not be loaded." },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request, context: RouteContext) {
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

    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) {
      return NextResponse.json(
        { error: "Invalid project ID." },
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

    const parsed = parseProjectUpdateInput(body);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    const memberships = await getUserDepartments(session.user.id);
    const departmentIds = memberships.map(({ id: departmentId }) => departmentId);
    const existing = await prisma.project.findFirst({
      where: { id, departmentId: { in: departmentIds } },
    });
    if (!existing) {
      return NextResponse.json(
        { error: "Project not found." },
        { status: 404 },
      );
    }

    const plannedStart =
      parsed.value.plannedStart === undefined
        ? existing.plannedStart
        : parsed.value.plannedStart;
    const plannedEnd =
      parsed.value.plannedEnd === undefined
        ? existing.plannedEnd
        : parsed.value.plannedEnd;
    if (plannedStart && plannedEnd && plannedEnd < plannedStart) {
      return NextResponse.json(
        {
          error:
            "Planned end date must be on or after the planned start date.",
        },
        { status: 400 },
      );
    }

    const nextStatus = parsed.value.status ?? existing.status;
    if (!canTransitionProjectStatus(existing.status, nextStatus)) {
      return NextResponse.json(
        {
          error: `A project cannot move from ${existing.status} to ${nextStatus}.`,
        },
        { status: 409 },
      );
    }

    const project = await prisma.$transaction(async (tx) => {
      const updated = await tx.project.update({
        where: { id },
        data: parsed.value,
        include: {
          department: { select: { name: true } },
          createdBy: { select: { name: true } },
        },
      });
      const changedFields = (
        [
          "name",
          "description",
          "clientName",
          "siteLocation",
          "plannedStart",
          "plannedEnd",
          "status",
        ] as const
      ).filter((field) => Object.hasOwn(parsed.value, field));
      const changes: Record<
        string,
        { from: string | null; to: string | null }
      > = {};
      for (const field of changedFields) {
        const from = existing[field];
        const to = updated[field];
        changes[field] = {
          from: auditValue(from),
          to: auditValue(to),
        };
      }

      await tx.auditEvent.create({
        data: {
          entityType: "Project",
          entityId: updated.id,
          action:
            existing.status === updated.status ? "UPDATE" : "STATUS_CHANGE",
          actorUserId: session.user.id,
          actorLabel: session.user.name,
          summary: `Updated project ${updated.code}: ${updated.name}`,
          changes,
        },
      });
      if (existing.status !== updated.status) await postRecordEvent(tx, "PROJECT", updated.id, `${session.user.name} changed the status to ${humanCode(updated.status).toLowerCase()}`);

      return updated;
    });

    return NextResponse.json({ project });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return NextResponse.json(
        { error: "A project with this code already exists in the department." },
        { status: 409 },
      );
    }

    console.error("Project update failed.");
    return NextResponse.json(
      { error: "The project could not be updated." },
      { status: 500 },
    );
  }
}
