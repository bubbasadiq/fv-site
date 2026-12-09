import { NextResponse } from "next/server";
import { auth } from "../../../../../../lib/auth";
import {
  getScopedDepartmentIds,
  getUserDepartments,
} from "../../../../../../lib/department-access";
import {
  canTransitionProjectWorkItemStatus,
  parseProjectWorkItemUpdateInput,
} from "../../../../../../lib/project-work-validation";
import { hasPermission } from "../../../../../../lib/permissions";
import { prisma } from "../../../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type RouteContext = {
  params: Promise<{ id: string; itemId: string }>;
};

class ConcurrentWorkItemUpdateError extends Error {}

function auditValue(value: unknown): string | number | null {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "string" || typeof value === "number") return value;
  return null;
}

async function findReadableProject(userId: string, id: string) {
  if (!(await hasPermission(userId, "projects.read"))) return null;
  const departmentIds = await getScopedDepartmentIds(
    userId,
    "projects.read.all",
  );
  return prisma.project.findFirst({
    where: { id, departmentId: { in: departmentIds } },
    select: { id: true, departmentId: true },
  });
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

    const { id, itemId } = await context.params;
    if (!UUID_PATTERN.test(id) || !UUID_PATTERN.test(itemId)) {
      return NextResponse.json(
        { error: "Invalid project or work item ID." },
        { status: 400 },
      );
    }

    const project = await findReadableProject(session.user.id, id);
    if (!project) {
      const allowed = await hasPermission(session.user.id, "projects.read");
      return NextResponse.json(
        {
          error: allowed
            ? "Project not found."
            : "You do not have permission to read projects.",
        },
        { status: allowed ? 404 : 403 },
      );
    }

    const workItem = await prisma.projectWorkItem.findFirst({
      where: { id: itemId, projectId: project.id },
      include: { createdBy: { select: { name: true } } },
    });
    if (!workItem) {
      return NextResponse.json(
        { error: "Project work item not found." },
        { status: 404 },
      );
    }

    const auditEvents = await prisma.auditEvent.findMany({
      where: { entityType: "ProjectWorkItem", entityId: workItem.id },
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
    });

    return NextResponse.json(
      { workItem, auditEvents },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("Project work item detail request failed.", error);
    return NextResponse.json(
      { error: "Project work item details could not be loaded." },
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
        { error: "You do not have permission to manage project work." },
        { status: 403 },
      );
    }

    const { id, itemId } = await context.params;
    if (!UUID_PATTERN.test(id) || !UUID_PATTERN.test(itemId)) {
      return NextResponse.json(
        { error: "Invalid project or work item ID." },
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

    const memberships = await getUserDepartments(session.user.id);
    const project = await prisma.project.findFirst({
      where: {
        id,
        departmentId: { in: memberships.map(({ id }) => id) },
      },
      select: { id: true, departmentId: true, code: true },
    });
    if (!project) {
      return NextResponse.json(
        { error: "Project not found." },
        { status: 404 },
      );
    }

    const existing = await prisma.projectWorkItem.findFirst({
      where: { id: itemId, projectId: project.id },
    });
    if (!existing) {
      return NextResponse.json(
        { error: "Project work item not found." },
        { status: 404 },
      );
    }

    const parsed = parseProjectWorkItemUpdateInput(body, existing.type);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }
    const nextStatus = parsed.value.status ?? existing.status;
    if (
      !canTransitionProjectWorkItemStatus(
        existing.type,
        existing.status,
        nextStatus,
      )
    ) {
      return NextResponse.json(
        {
          error: `A ${existing.type.toLowerCase().replaceAll("_", " ")} cannot move from ${existing.status} to ${nextStatus}.`,
        },
        { status: 409 },
      );
    }

    const hasContentChanges = Object.keys(parsed.value).some(
      (field) => field !== "status",
    );
    if (
      hasContentChanges &&
      ((existing.type === "SITE_DIARY" || existing.type === "SITE_REPORT") &&
        existing.status !== "DRAFT")
    ) {
      return NextResponse.json(
        { error: "Submitted site entries are read-only." },
        { status: 409 },
      );
    }
    if (
      hasContentChanges &&
      (existing.status === "COMPLETED" ||
        existing.status === "CANCELLED" ||
        existing.status === "CLOSED")
    ) {
      return NextResponse.json(
        { error: "Completed or closed work items cannot be edited." },
        { status: 409 },
      );
    }

    const nextActivityDate =
      parsed.value.activityDate === undefined
        ? existing.activityDate
        : parsed.value.activityDate;
    const nextDueDate =
      parsed.value.dueDate === undefined
        ? existing.dueDate
        : parsed.value.dueDate;
    if (
      nextActivityDate &&
      nextDueDate &&
      nextDueDate < nextActivityDate
    ) {
      return NextResponse.json(
        { error: "Due date must be on or after the activity date." },
        { status: 400 },
      );
    }

    const nextCorrectiveAction =
      parsed.value.correctiveAction === undefined
        ? existing.correctiveAction
        : parsed.value.correctiveAction;
    const nextResolution =
      parsed.value.resolution === undefined
        ? existing.resolution
        : parsed.value.resolution;
    if (
      existing.type === "ISSUE" &&
      (nextStatus === "RESOLVED" || nextStatus === "CLOSED") &&
      (!nextCorrectiveAction || !nextResolution)
    ) {
      return NextResponse.json(
        {
          error:
            "A corrective action and resolution are required before an issue can be resolved or closed.",
        },
        { status: 400 },
      );
    }

    const workItem = await prisma.$transaction(async (tx) => {
      const updatedCount = await tx.projectWorkItem.updateMany({
        where: { id: existing.id, status: existing.status },
        data: parsed.value,
      });
      if (updatedCount.count !== 1) {
        throw new ConcurrentWorkItemUpdateError(
          "The project work item changed concurrently.",
        );
      }

      const updated = await tx.projectWorkItem.findUniqueOrThrow({
        where: { id: existing.id },
        include: { createdBy: { select: { name: true } } },
      });
      const changes: Record<
        string,
        { from: string | number | null; to: string | number | null }
      > = {};
      for (const [field, to] of Object.entries(parsed.value)) {
        const from = existing[field as keyof typeof existing];
        changes[field] = { from: auditValue(from), to: auditValue(to) };
      }

      await tx.auditEvent.create({
        data: {
          entityType: "ProjectWorkItem",
          entityId: updated.id,
          action: existing.status === updated.status ? "UPDATE" : "STATUS_CHANGE",
          actorUserId: session.user.id,
          actorLabel: session.user.name,
          summary: `Updated ${updated.type.toLowerCase().replaceAll("_", " ")} "${updated.title}" in ${project.code}`,
          changes,
        },
      });
      return updated;
    });

    return NextResponse.json({ workItem });
  } catch (error) {
    console.error("Project work item update failed.", error);
    if (error instanceof ConcurrentWorkItemUpdateError) {
      return NextResponse.json(
        { error: "The project work item changed; reload it and try again." },
        { status: 409 },
      );
    }
    return NextResponse.json(
      { error: "The project work item could not be updated." },
      { status: 500 },
    );
  }
}
