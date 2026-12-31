import { NextResponse } from "next/server";
import { canReadWorkflowModule } from "@/lib/workflow-access";
import { postRecordEvent } from "@/lib/messages/service";
import { humanCode } from "@/lib/ui/format";
import { auth } from "@/lib/auth";
import {
  getScopedDepartmentIds,
  getUserDepartments,
} from "@/lib/department-access";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import {
  canTransitionWorkflow,
  getWorkflowModule,
  parseWorkflowStatus,
  WORKFLOW_MODULES,
} from "@/lib/validation/workflows";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type RouteContext = { params: Promise<{ id: string }> };

class TransitionConflict extends Error {}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

    const module = getWorkflowModule(
      new URL(request.url).searchParams.get("module"),
    );
    if (!module) {
      return NextResponse.json(
        { error: "Choose a valid request type." },
        { status: 400 },
      );
    }
    const settings = WORKFLOW_MODULES[module];
    if (!(await canReadWorkflowModule(session.user.id, settings))) {
      return NextResponse.json(
        { error: "You do not have permission to read requests." },
        { status: 403 },
      );
    }

    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) {
      return NextResponse.json(
        { error: "Invalid request ID." },
        { status: 400 },
      );
    }
    const record = await prisma.departmentWorkflow.findUnique({
      where: { id },
      select: { workflowType: true, departmentId: true },
    });
    if (!record || record.workflowType !== settings.type) {
      return NextResponse.json(
        { error: "Request not found." },
        { status: 404 },
      );
    }

    const departmentIds = await getScopedDepartmentIds(
      session.user.id,
      settings.globalReadPermission ?? undefined,
    );
    if (!departmentIds.includes(record.departmentId)) {
      return NextResponse.json(
        { error: "Request not found." },
        { status: 404 },
      );
    }
    const workflow = await prisma.departmentWorkflow.findUnique({
      where: { id },
      include: {
        department: { select: { name: true } },
        createdBy: { select: { name: true } },
      },
    });
    if (!workflow) {
      return NextResponse.json(
        { error: "Request not found." },
        { status: 404 },
      );
    }

    const [auditEvents, canManage, canApprove, canReconcile] =
      await Promise.all([
        prisma.auditEvent.findMany({
          where: { entityType: "DepartmentWorkflow", entityId: id },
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
        hasPermission(session.user.id, settings.managePermission),
        settings.approvePermission
          ? hasPermission(session.user.id, settings.approvePermission)
          : Promise.resolve(false),
        module === "FINANCE"
          ? hasPermission(session.user.id, "finance.reconcile")
          : Promise.resolve(false),
      ]);
    const memberships = await getUserDepartments(session.user.id);

    return NextResponse.json(
      {
        workflow,
        auditEvents,
        canManage:
          canManage &&
          memberships.some(({ id: departmentId }) => departmentId === workflow.departmentId),
        canApprove:
          canApprove &&
          workflow.createdByUserId !== session.user.id &&
          memberships.some(({ id: departmentId }) => departmentId === workflow.departmentId),
        canReconcile:
          canReconcile &&
          memberships.some(({ id: departmentId }) => departmentId === workflow.departmentId),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    console.error("Workflow detail request failed.");
    return NextResponse.json(
      { error: "This request could not be opened. Try again." },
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

    const module = getWorkflowModule(
      new URL(request.url).searchParams.get("module"),
    );
    if (!module) {
      return NextResponse.json(
        { error: "Choose a valid request type." },
        { status: 400 },
      );
    }
    const settings = WORKFLOW_MODULES[module];
    if (!(await canReadWorkflowModule(session.user.id, settings))) {
      return NextResponse.json(
        { error: "You do not have permission to read requests." },
        { status: 403 },
      );
    }

    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) {
      return NextResponse.json(
        { error: "Invalid request ID." },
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
    if (
      !isObject(body) ||
      Object.keys(body).some((key) => key !== "status" && key !== "decisionNote") ||
      !Object.hasOwn(body, "status")
    ) {
      return NextResponse.json(
        { error: "Provide a valid request status transition and optional decision note." },
        { status: 400 },
      );
    }
    const nextStatus = parseWorkflowStatus(body.status);
    if (!nextStatus) {
      return NextResponse.json(
        { error: "Choose a valid status." },
        { status: 400 },
      );
    }
    const isApproval = nextStatus === "APPROVED" || nextStatus === "REJECTED";
    if (
      body.decisionNote !== undefined &&
      (!isApproval ||
        typeof body.decisionNote !== "string" ||
        body.decisionNote.trim().length > 1000)
    ) {
      return NextResponse.json(
        { error: "Decision notes must be approval or rejection text of at most 1000 characters." },
        { status: 400 },
      );
    }
    const decisionNote =
      typeof body.decisionNote === "string" ? body.decisionNote.trim() : "";

    const memberships = await getUserDepartments(session.user.id);
    const departmentIds = memberships.map(({ id: departmentId }) => departmentId);
    const existing = await prisma.departmentWorkflow.findFirst({
      where: {
        id,
        workflowType: settings.type,
        departmentId: { in: departmentIds },
      },
    });
    if (!existing) {
      return NextResponse.json(
        { error: "Request not found." },
        { status: 404 },
      );
    }
    if (!canTransitionWorkflow(existing.workflowType, existing.status, nextStatus)) {
      return NextResponse.json(
        {
          error: `A ${module.toLowerCase()} record cannot move from ${existing.status} to ${nextStatus}.`,
        },
        { status: 409 },
      );
    }

    let requiredPermission: string;
    if (isApproval) {
      requiredPermission = settings.approvePermission ?? settings.managePermission;
      if (existing.createdByUserId === session.user.id) {
        return NextResponse.json(
          { error: "A requester cannot approve or reject their own request." },
          { status: 409 },
        );
      }
    } else if (module === "FINANCE" && nextStatus === "RECONCILED") {
      requiredPermission = "finance.reconcile";
    } else if (module === "FINANCE" && nextStatus === "PAID") {
      requiredPermission = settings.approvePermission ?? settings.managePermission;
    } else if (
      module === "HR" &&
      nextStatus === "CANCELLED" &&
      existing.createdByUserId === session.user.id
    ) {
      requiredPermission = settings.createPermission;
    } else {
      requiredPermission = settings.managePermission;
    }

    if (!(await hasPermission(session.user.id, requiredPermission))) {
      return NextResponse.json(
        { error: "You do not have permission to perform this request action." },
        { status: 403 },
      );
    }

    const workflow = await prisma.$transaction(async (tx) => {
      const updatedCount = await tx.departmentWorkflow.updateMany({
        where: { id, status: existing.status },
        data: { status: nextStatus },
      });
      if (updatedCount.count !== 1) {
        throw new TransitionConflict("Workflow status changed concurrently.");
      }
      const updated = await tx.departmentWorkflow.findUniqueOrThrow({
        where: { id },
        include: {
          department: { select: { name: true } },
          createdBy: { select: { name: true } },
        },
      });
      await tx.auditEvent.create({
        data: {
          entityType: "DepartmentWorkflow",
          entityId: updated.id,
          action: isApproval ? "APPROVAL" : "STATUS_CHANGE",
          actorUserId: session.user.id,
          actorLabel: session.user.name,
          summary: `${module.toLowerCase()} ${updated.reference}: ${existing.status} to ${nextStatus}`,
          changes: {
            status: { from: existing.status, to: nextStatus },
            ...(decisionNote ? { decisionNote } : {}),
          },
        },
      });
      const recordType = updated.workflowType === "PROCUREMENT_REQUEST" ? "PURCHASE_REQUEST" : updated.workflowType === "HSE_INCIDENT" ? "INCIDENT" : null;
      if (recordType) await postRecordEvent(tx, recordType, updated.id, `${session.user.name} changed the status to ${humanCode(nextStatus).toLowerCase()}${decisionNote ? `: ${decisionNote}` : ""}`);
      return updated;
    });

    return NextResponse.json({ workflow });
  } catch (error) {
    if (error instanceof TransitionConflict) {
      return NextResponse.json(
        { error: "The request changed. Reload and retry the transition." },
        { status: 409 },
      );
    }
    console.error("Workflow transition failed.");
    return NextResponse.json(
      { error: "The request status could not be updated." },
      { status: 500 },
    );
  }
}
