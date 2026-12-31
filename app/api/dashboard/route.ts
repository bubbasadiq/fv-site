import { NextResponse } from "next/server";
import { canReadWorkflowModule } from "@/lib/workflow-access";
import { auth } from "@/lib/auth";
import { getScopedDepartmentIds } from "@/lib/department-access";
import { hasPermission } from "@/lib/permissions";
import { WORKFLOW_MODULES } from "@/lib/validation/workflows";
import { REGISTERS } from "@/lib/registers/definitions";
import { statusLabel } from "@/lib/registers/types";
import { prisma } from "@/lib/prisma";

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
  attentionLabel?: string;
  module?: string;
  page?: string;
};

// Statuses that describe settled master data rather than work in progress.
const SETTLED = new Set(["ACTIVE", "INACTIVE", "CURRENT", "EXPIRED", "OUT_OF_SERVICE"]);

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
          allowed: await canReadWorkflowModule(userId, settings),
        })),
      ),
    ]);

    const cardQueries: Promise<SummaryCard | null>[] = [];
    const extraCards: SummaryCard[] = [];
    const canReadProcurement = await hasPermission(userId, "procurement.read");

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

    // Register pages: one grouped query for every register the user can read.
    const readableRegisters = (
      await Promise.all(REGISTERS.map(async (def) => ({ def, allowed: await hasPermission(userId, def.permissions.read) })))
    ).filter((item) => item.allowed).map((item) => item.def);
    if (readableRegisters.length) {
      cardQueries.push(
        (async () => {
          const departmentIds = await getScopedDepartmentIds(userId);
          const rows = await prisma.registerEntry.groupBy({
            by: ["registerKey", "status"],
            where: { registerKey: { in: readableRegisters.map((def) => def.key) }, departmentId: { in: departmentIds } },
            _count: { _all: true },
          });
          // Records with an expiring licence, insurance or certificate within 30 days (or already expired).
          const soon = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
          const expiring = new Map<string, number>();
          for (const def of readableRegisters.filter((item) => item.expiry)) {
            const entries = await prisma.registerEntry.findMany({
              where: { registerKey: def.key, status: { in: def.expiry!.statuses }, departmentId: { in: departmentIds } },
              select: { data: true },
            });
            expiring.set(def.key, entries.filter((entry) => {
              const data = (entry.data ?? {}) as Record<string, unknown>;
              return def.expiry!.fields.some((field) => typeof data[field] === "string" && (data[field] as string) <= soon);
            }).length);
          }
          for (const def of readableRegisters) {
            const statuses: Record<string, number> = {};
            for (const row of rows) if (row.registerKey === def.key) statuses[statusLabel(def, row.status).toUpperCase().replaceAll(" ", "_")] = row._count._all;
            const raw: Record<string, number> = {};
            for (const row of rows) if (row.registerKey === def.key) raw[row.status] = row._count._all;
            const open = def.statuses.filter((status) => (def.transitions[status]?.length ?? 0) > 0 && !SETTLED.has(status));
            extraCards.push({
              key: `reg:${def.key}`,
              label: def.page,
              total: Object.values(raw).reduce((total, count) => total + count, 0),
              attention: expiring.has(def.key) ? expiring.get(def.key)! : attentionCount(raw, open),
              attentionLabel: expiring.has(def.key) ? "expiring within 30 days" : "open",
              statuses,
              module: def.module,
              page: def.page,
            });
          }
          return null;
        })(),
      );
    }

    if (await hasPermission(userId, "inventory.read")) {
      cardQueries.push(
        (async () => {
          const departmentIds = await getScopedDepartmentIds(userId);
          const [items, balances, requests] = await Promise.all([
            prisma.inventoryItem.findMany({ where: { departmentId: { in: departmentIds }, active: true }, select: { id: true, reorderLevel: true } }),
            prisma.stockMovement.groupBy({ by: ["itemId"], where: { departmentId: { in: departmentIds } }, _sum: { quantity: true } }),
            prisma.materialRequest.groupBy({ by: ["status"], where: { departmentId: { in: departmentIds } }, _count: { _all: true } }),
          ]);
          const onHand = new Map(balances.map((row) => [row.itemId, row._sum.quantity ?? 0]));
          const low = items.filter((item) => (onHand.get(item.id) ?? 0) <= item.reorderLevel).length;
          const statuses = statusCounts(requests);
          extraCards.push({
            key: "inventory",
            label: "Stock",
            total: items.length,
            attention: low,
            attentionLabel: "at or below reorder level",
            statuses: {},
            module: "Inventory & Stores",
            page: "Stock Overview",
          });
          extraCards.push({
            key: "material-requests",
            label: "Material requests",
            total: Object.values(statuses).reduce((total, count) => total + count, 0),
            attention: attentionCount(statuses, ["SUBMITTED", "APPROVED", "PARTIALLY_ISSUED"]),
            attentionLabel: "waiting for approval or issue",
            statuses,
            module: "Inventory & Stores",
            page: "Material Requests",
          });
          return null;
        })(),
      );
    }

    if (canReadProcurement) {
      cardQueries.push(
        (async () => {
          const departmentIds = await getScopedDepartmentIds(userId);
          const rows = await prisma.supplierInvoice.groupBy({
            by: ["status"],
            where: { purchaseOrder: { departmentId: { in: departmentIds } } },
            _count: { _all: true },
          });
          const statuses = statusCounts(rows);
          return {
            key: "invoices",
            label: "Supplier invoices",
            total: Object.values(statuses).reduce((total, count) => total + count, 0),
            attention: attentionCount(statuses, ["ON_HOLD", "AWAITING_REVIEW"]),
            attentionLabel: "on hold or awaiting verification",
            statuses,
            module: "Procurement",
            page: "Purchase Orders",
          };
        })(),
      );
    }

    const cards = [...(await Promise.all(cardQueries)), ...extraCards]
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
