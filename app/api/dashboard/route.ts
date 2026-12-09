import { NextResponse } from "next/server";
import { auth } from "../../../lib/auth";
import { getScopedDepartmentIds } from "../../../lib/department-access";
import { hasPermission } from "../../../lib/permissions";
import { WORKFLOW_MODULES } from "../../../lib/workflow-validation";
import { prisma } from "../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type SummaryCard = {
  key: string;
  label: string;
  total: number;
  attention: number;
  statuses: Record<string, number>;
  supportingTotal?: number;
  supportingLabel?: string;
};

function statusCounts(
  rows: { status: string; _count: { _all: number } }[],
): Record<string, number> {
  return Object.fromEntries(
    rows.map(({ status, _count }) => [status, _count._all]),
  );
}

function attentionCount(
  statuses: Record<string, number>,
  pendingStatuses: readonly string[],
): number {
  return pendingStatuses.reduce(
    (total, status) => total + (statuses[status] ?? 0),
    0,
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

    const userId = session.user.id;
    const [
      canReadRecords,
      canReadProjects,
      canReadDocuments,
      canReadLeads,
      canReadWorkflows,
    ] = await Promise.all([
      hasPermission(userId, "records.read"),
      hasPermission(userId, "projects.read"),
      hasPermission(userId, "logistics.documents.read"),
      hasPermission(userId, "business.leads.read"),
      Promise.all(
        Object.entries(WORKFLOW_MODULES).map(async ([key, settings]) => ({
          key,
          settings,
          allowed: await hasPermission(userId, settings.readPermission),
        })),
      ),
    ]);

    const cardQueries: Promise<SummaryCard | null>[] = [];

    if (canReadLeads) {
      cardQueries.push(
        (async () => {
          const departmentIds = await getScopedDepartmentIds(userId);
          const rows = await prisma.businessLead.groupBy({
            by: ["status"],
            where: { departmentId: { in: departmentIds } },
            _count: { _all: true },
          });
          const statuses = statusCounts(rows);
          return {
            key: "business-leads",
            label: "Business leads",
            total: Object.values(statuses).reduce((total, count) => total + count, 0),
            attention: attentionCount(statuses, ["NEW", "CONTACTED"]),
            statuses,
          };
        })(),
      );
    }

    if (canReadRecords) {
      cardQueries.push(
        (async () => {
          const departmentIds = await getScopedDepartmentIds(
            userId,
            "records.read.all",
          );
          const rows = await prisma.operationalRecord.groupBy({
            by: ["status"],
            where: { departmentId: { in: departmentIds } },
            _count: { _all: true },
          });
          const statuses = statusCounts(rows);
          return {
            key: "records",
            label: "Operational records",
            total: Object.values(statuses).reduce(
              (total, count) => total + count,
              0,
            ),
            attention: attentionCount(statuses, [
              "SUBMITTED",
              "IN_REVIEW",
              "UNDER_REVIEW",
            ]),
            statuses,
          };
        })(),
      );
    }

    if (canReadProjects) {
      cardQueries.push(
        (async () => {
          const departmentIds = await getScopedDepartmentIds(
            userId,
            "projects.read.all",
          );
          const [projectRows, workItemRows] = await Promise.all([
            prisma.project.groupBy({
              by: ["status"],
              where: { departmentId: { in: departmentIds } },
              _count: { _all: true },
            }),
            prisma.projectWorkItem.groupBy({
              by: ["status"],
              where: {
                project: { departmentId: { in: departmentIds } },
              },
              _count: { _all: true },
            }),
          ]);
          const statuses = statusCounts(projectRows);
          const workItemStatuses = statusCounts(workItemRows);
          return {
            key: "projects",
            label: "Projects & Construction",
            total: Object.values(statuses).reduce(
              (total, count) => total + count,
              0,
            ),
            attention: attentionCount(workItemStatuses, [
              "TODO",
              "IN_PROGRESS",
              "BLOCKED",
              "OPEN",
              "RESOLVED",
            ]),
            statuses,
            supportingTotal: Object.values(workItemStatuses).reduce(
              (total, count) => total + count,
              0,
            ),
            supportingLabel: "Project work items",
          };
        })(),
      );
    }

    if (canReadDocuments) {
      cardQueries.push(
        (async () => {
          const departmentIds = await getScopedDepartmentIds(
            userId,
            "logistics.documents.read.all",
          );
          const [total, expiringSoon] = await Promise.all([
            prisma.vehicleDocument.count({
              where: { departmentId: { in: departmentIds } },
            }),
            prisma.vehicleDocument.count({
              where: {
                departmentId: { in: departmentIds },
                expiryDate: {
                  gte: new Date(),
                  lte: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
                },
              },
            }),
          ]);
          return {
            key: "documents",
            label: "Vehicle documents",
            total,
            attention: expiringSoon,
            statuses: {},
            supportingTotal: expiringSoon,
            supportingLabel: "Expiring in 30 days",
          };
        })(),
      );
    }

    for (const { key, settings, allowed } of canReadWorkflows) {
      if (!allowed) continue;
      cardQueries.push(
        (async () => {
          const departmentIds = await getScopedDepartmentIds(
            userId,
            settings.globalReadPermission ?? undefined,
          );
          const rows = await prisma.departmentWorkflow.groupBy({
            by: ["status"],
            where: {
              workflowType: settings.type,
              departmentId: { in: departmentIds },
            },
            _count: { _all: true },
          });
          const statuses = statusCounts(rows);
          const label =
            key === "FINANCE" ? "Finance & Approvals" : settings.label;
          return {
            key: key.toLowerCase(),
            label,
            total: Object.values(statuses).reduce(
              (total, count) => total + count,
              0,
            ),
            attention: attentionCount(statuses, [
              "SUBMITTED",
              "UNDER_REVIEW",
              "OPEN",
              "IN_PROGRESS",
            ]),
            statuses,
          };
        })(),
      );
    }

    const cards = (await Promise.all(cardQueries))
      .filter((card): card is SummaryCard => card !== null)
      .sort((left, right) => left.label.localeCompare(right.label));

    return NextResponse.json(
      { generatedAt: new Date().toISOString(), cards },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("Management dashboard request failed.", error);
    return NextResponse.json(
      { error: "Dashboard data could not be loaded." },
      { status: 500 },
    );
  }
}
