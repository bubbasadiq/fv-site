import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { auth } from "../../../lib/auth";
import {
  getScopedDepartmentIds,
  hasDepartmentAccess,
  getUserDepartments,
} from "../../../lib/department-access";
import { hasPermission } from "../../../lib/permissions";
import { prisma } from "../../../lib/prisma";
import {
  getWorkflowModule,
  parseWorkflowInput,
  WORKFLOW_MODULES,
} from "../../../lib/workflow-validation";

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

    const module = getWorkflowModule(
      new URL(request.url).searchParams.get("module"),
    );
    if (!module) {
      return NextResponse.json(
        { error: "A valid workflow module is required." },
        { status: 400 },
      );
    }
    const settings = WORKFLOW_MODULES[module];
    if (!(await hasPermission(session.user.id, settings.readPermission))) {
      return NextResponse.json(
        { error: "You do not have permission to read these workflow records." },
        { status: 403 },
      );
    }

    const [
      departmentIds,
      memberships,
      hasCreatePermission,
      hasManagePermission,
      hasApprovePermission,
      hasReconcilePermission,
    ] = await Promise.all([
      getScopedDepartmentIds(
        session.user.id,
        settings.globalReadPermission ?? undefined,
      ),
      getUserDepartments(session.user.id),
      hasPermission(session.user.id, settings.createPermission),
      hasPermission(session.user.id, settings.managePermission),
      settings.approvePermission
        ? hasPermission(session.user.id, settings.approvePermission)
        : Promise.resolve(false),
      module === "FINANCE"
        ? hasPermission(session.user.id, "finance.reconcile")
        : Promise.resolve(false),
    ]);
    const canCreate = hasCreatePermission && memberships.length > 0;
    const canManage = hasManagePermission && memberships.length > 0;
    const canApprove = hasApprovePermission && memberships.length > 0;
    const canReconcile = hasReconcilePermission && memberships.length > 0;

    const workflows = await prisma.departmentWorkflow.findMany({
      where: {
        workflowType: settings.type,
        departmentId: { in: departmentIds },
      },
      select: {
        id: true,
        workflowType: true,
        reference: true,
        title: true,
        description: true,
        status: true,
        counterparty: true,
        amount: true,
        currency: true,
        dueDate: true,
        details: true,
        departmentId: true,
        department: { select: { name: true } },
        createdBy: { select: { name: true } },
        createdAt: true,
        updatedAt: true,
      },
      orderBy: [{ createdAt: "desc" }, { reference: "asc" }],
      take: 200,
    });

    return NextResponse.json(
      { workflows, canCreate, canManage, canApprove, canReconcile },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    console.error("Workflow list request failed.");
    return NextResponse.json(
      { error: "Workflow records could not be loaded." },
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

    const module = getWorkflowModule(
      new URL(request.url).searchParams.get("module"),
    );
    if (!module) {
      return NextResponse.json(
        { error: "A valid workflow module is required." },
        { status: 400 },
      );
    }
    const settings = WORKFLOW_MODULES[module];
    if (!(await hasPermission(session.user.id, settings.createPermission))) {
      return NextResponse.json(
        { error: "You do not have permission to create these workflow records." },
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
    const parsed = parseWorkflowInput(module, body);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }
    if (
      !(await hasDepartmentAccess(
        session.user.id,
        parsed.value.departmentId,
      ))
    ) {
      return NextResponse.json(
        { error: "You are not assigned to the selected department." },
        { status: 403 },
      );
    }

    const reference = `${settings.prefix}-${new Date()
      .toISOString()
      .slice(2, 7)
      .replace("-", "")}-${randomUUID().slice(0, 8).toUpperCase()}`;
    const workflow = await prisma.$transaction(async (tx) => {
      const created = await tx.departmentWorkflow.create({
        data: {
          ...parsed.value,
          workflowType: settings.type,
          reference,
          status: settings.initialStatus,
          createdByUserId: session.user.id,
        },
        include: {
          department: { select: { name: true } },
          createdBy: { select: { name: true } },
        },
      });
      await tx.auditEvent.create({
        data: {
          entityType: "DepartmentWorkflow",
          entityId: created.id,
          action: "CREATE",
          actorUserId: session.user.id,
          actorLabel: session.user.name,
          summary: `Created ${module.toLowerCase()} record ${reference}`,
          changes: {
            workflowType: created.workflowType,
            reference: created.reference,
            departmentId: created.departmentId,
            status: created.status,
          },
        },
      });
      return created;
    });

    return NextResponse.json({ workflow }, { status: 201 });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return NextResponse.json(
        { error: "A workflow record with this reference already exists." },
        { status: 409 },
      );
    }
    console.error("Workflow creation failed.");
    return NextResponse.json(
      { error: "The workflow record could not be saved." },
      { status: 500 },
    );
  }
}
