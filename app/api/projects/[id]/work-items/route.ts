import { NextResponse } from "next/server";
import { auth } from "../../../../../lib/auth";
import {
  getScopedDepartmentIds,
  getUserDepartments,
} from "../../../../../lib/department-access";
import {
  isProjectWorkItemType,
  parseProjectWorkItemCreateInput,
} from "../../../../../lib/project-work-validation";
import { hasPermission } from "../../../../../lib/permissions";
import { prisma } from "../../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type RouteContext = {
  params: Promise<{ id: string }>;
};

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

    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) {
      return NextResponse.json(
        { error: "Invalid project ID." },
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

    const requestedType = new URL(request.url).searchParams.get("type");
    if (requestedType !== null && !isProjectWorkItemType(requestedType)) {
      return NextResponse.json(
        { error: "Project work item type is invalid." },
        { status: 400 },
      );
    }
    const workItemType =
      requestedType !== null && isProjectWorkItemType(requestedType)
        ? requestedType
        : undefined;

    const [workItems, canManage] = await Promise.all([
      prisma.projectWorkItem.findMany({
        where: {
          projectId: project.id,
          ...(workItemType ? { type: workItemType } : {}),
        },
        include: { createdBy: { select: { name: true } } },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: 200,
      }),
      hasPermission(session.user.id, "projects.manage"),
    ]);

    return NextResponse.json(
      { workItems, canManage },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("Project work item list request failed.", error);
    return NextResponse.json(
      { error: "Project work items could not be loaded." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request, context: RouteContext) {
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

    const parsed = parseProjectWorkItemCreateInput(body);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    const memberships = await getUserDepartments(session.user.id);
    const project = await prisma.project.findFirst({
      where: {
        id,
        departmentId: { in: memberships.map(({ id }) => id) },
      },
      select: { id: true, code: true, name: true, departmentId: true },
    });
    if (!project) {
      return NextResponse.json(
        { error: "Project not found." },
        { status: 404 },
      );
    }

    const workItem = await prisma.$transaction(async (tx) => {
      const created = await tx.projectWorkItem.create({
        data: {
          ...parsed.value,
          projectId: project.id,
          createdByUserId: session.user.id,
        },
        include: { createdBy: { select: { name: true } } },
      });

      await tx.auditEvent.create({
        data: {
          entityType: "ProjectWorkItem",
          entityId: created.id,
          action: "CREATE",
          actorUserId: session.user.id,
          actorLabel: session.user.name,
          summary: `Created ${created.type.toLowerCase().replaceAll("_", " ")} "${created.title}" in ${project.code}`,
          changes: {
            projectId: project.id,
            type: created.type,
            status: created.status,
          },
        },
      });
      return created;
    });

    return NextResponse.json({ workItem }, { status: 201 });
  } catch (error) {
    console.error("Project work item creation failed.", error);
    return NextResponse.json(
      { error: "The project work item could not be saved." },
      { status: 500 },
    );
  }
}
