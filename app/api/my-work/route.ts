import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getPermissionCodes } from "@/lib/capabilities";
import { getUserDepartments } from "@/lib/department-access";
import { prisma } from "@/lib/prisma";
import { REGISTERS } from "@/lib/registers/definitions";
import { statusLabel } from "@/lib/registers/types";
import { WORKFLOW_MODULES } from "@/lib/validation/workflows";

export const runtime = "nodejs";
const PARKED = /(SUSPENDED|BLACKLISTED|REJECTED|CANCELLED|ON_HOLD|EXPIRED|INACTIVE|CLOSED|ARCHIVED|WITHDRAWN)/;

export const dynamic = "force-dynamic";

type WorkItem = {
  kind: "action" | "approval" | "issue" | "draft";
  module: string;
  page: string;
  reference: string;
  title: string;
  status: string;
  department: string;
  due: string | null;
  recordId: string | null;
  since?: string | null;
  amount?: string | null;
  currency?: string | null;
};

const WORKFLOW_PAGES: Record<string, [string, string]> = {
  PROCUREMENT: ["Procurement", "Purchase Requests"],
  FINANCE: ["Finance & Approvals", "Payment Requests"],
  FLEET: ["Logistics & Assets", "Vehicle Maintenance"],
  HR: ["HR", "Leave Requests"],
  HSE: ["HSE & Incidents", "Incidents and Hazards"],
};

const day = (value: Date | null | undefined) => (value ? value.toISOString().slice(0, 10) : null);

/** Everything waiting on the signed-in user: assigned actions, approvals, stock to issue and their drafts. */
export async function GET(request: Request) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const userId = session.user.id;
    const [permissions, departments] = await Promise.all([getPermissionCodes(userId), getUserDepartments(userId)]);
    const departmentIds = departments.map((department) => department.id);
    const notMine = { OR: [{ createdByUserId: null }, { createdByUserId: { not: userId } }] };
    const items: WorkItem[] = [];

    // Actions assigned to me.
    const actions = await prisma.registerEntry.findMany({
      where: { registerKey: "ops.actions", status: { in: ["OPEN", "IN_PROGRESS"] }, data: { path: ["assignee"], equals: userId } },
      select: { id: true, reference: true, title: true, status: true, data: true, department: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
      take: 200,
    });
    const actionDef = REGISTERS.find((def) => def.key === "ops.actions")!;
    for (const entry of actions) {
      const data = entry.data as Record<string, unknown>;
      items.push({ kind: "action", module: actionDef.module, page: actionDef.page, reference: entry.reference, title: entry.title, status: statusLabel(actionDef, entry.status), department: entry.department.name, due: typeof data.dueDate === "string" ? data.dueDate : null, recordId: entry.id });
    }

    // Register records waiting for my approval, and my own drafts.
    for (const def of REGISTERS) {
      const approvalStatuses = Object.entries(def.transitions)
        .filter(([, transitions]) => transitions.some((transition) => transition.level === "approve"))
        .map(([status]) => status)
        // Parked records (suspended, rejected, on hold) can be reinstated by an approver but are not waiting on anyone.
        .filter((status) => !PARKED.test(status));
      const canApprove = def.permissions.approve ? permissions.has(def.permissions.approve) : false;
      if (canApprove && approvalStatuses.length && departmentIds.length) {
        const waiting = await prisma.registerEntry.findMany({
          where: { registerKey: def.key, status: { in: approvalStatuses }, departmentId: { in: departmentIds }, ...notMine },
          select: { id: true, reference: true, title: true, status: true, data: true, createdAt: true, department: { select: { name: true } } },
          take: 100,
        });
        for (const entry of waiting) {
          const data = entry.data as Record<string, unknown>;
          const money = ["amountClaimed", "amount", "estimatedCost", "contractValue"].map((key) => data[key]).find((value) => typeof value === "number" || (typeof value === "string" && value !== "" && !Number.isNaN(Number(value))));
          items.push({ kind: "approval", module: def.module, page: def.page, reference: entry.reference, title: entry.title, status: statusLabel(def, entry.status), department: entry.department.name, due: null, recordId: entry.id, since: entry.createdAt.toISOString(), amount: money === undefined ? null : String(money), currency: "NGN" });
        }
      }
    }
    const drafts = await prisma.registerEntry.findMany({
      where: { createdByUserId: userId, status: { in: ["DRAFT", "RETURNED"] } },
      select: { id: true, registerKey: true, reference: true, title: true, status: true, department: { select: { name: true } } },
      take: 100,
    });
    for (const entry of drafts) {
      const def = REGISTERS.find((item) => item.key === entry.registerKey);
      if (def) items.push({ kind: "draft", module: def.module, page: def.page, reference: entry.reference, title: entry.title, status: statusLabel(def, entry.status), department: entry.department.name, due: null, recordId: entry.id });
    }

    // Inventory.
    if (departmentIds.length && permissions.has("inventory.approve")) {
      const requests = await prisma.materialRequest.findMany({
        where: { status: "SUBMITTED", departmentId: { in: departmentIds }, ...notMine },
        select: { id: true, reference: true, project: true, requiredBy: true, createdAt: true, department: { select: { name: true } } },
        take: 100,
      });
      for (const item of requests) items.push({ kind: "approval", module: "Inventory & Stores", page: "Material Requests", reference: item.reference, title: item.project, status: "Submitted", department: item.department.name, due: day(item.requiredBy), recordId: item.id, since: item.createdAt.toISOString() });
      const counts = await prisma.stockCount.findMany({
        where: { status: "SUBMITTED", departmentId: { in: departmentIds }, ...notMine },
        select: { id: true, reference: true, location: { select: { name: true } }, department: { select: { name: true } } },
        take: 50,
      });
      for (const item of counts) items.push({ kind: "approval", module: "Inventory & Stores", page: "Stock Counts", reference: item.reference, title: `Stock count, ${item.location.name}`, status: "Submitted", department: item.department.name, due: null, recordId: item.id });
    }
    if (departmentIds.length && permissions.has("inventory.manage")) {
      const toIssue = await prisma.materialRequest.findMany({
        where: { status: { in: ["APPROVED", "PARTIALLY_ISSUED"] }, departmentId: { in: departmentIds } },
        select: { id: true, reference: true, project: true, requiredBy: true, status: true, department: { select: { name: true } } },
        take: 100,
      });
      for (const item of toIssue) items.push({ kind: "issue", module: "Inventory & Stores", page: "Material Requests", reference: item.reference, title: item.project, status: item.status === "APPROVED" ? "Approved" : "Partially issued", department: item.department.name, due: day(item.requiredBy), recordId: item.id });
    }

    // Workflow approvals on the older modules.
    for (const [key, config] of Object.entries(WORKFLOW_MODULES)) {
      if (!config.approvePermission || !permissions.has(config.approvePermission) || !departmentIds.length) continue;
      const waiting = await prisma.departmentWorkflow.findMany({
        where: { workflowType: config.type, status: "SUBMITTED", departmentId: { in: departmentIds }, ...notMine },
        select: { id: true, reference: true, title: true, dueDate: true, amount: true, currency: true, createdAt: true, department: { select: { name: true } } },
        take: 100,
      });
      const [module, page] = WORKFLOW_PAGES[key] ?? ["Operations", "Dashboard"];
      for (const item of waiting) items.push({ kind: "approval", module, page, reference: item.reference, title: item.title, status: "Submitted", department: item.department.name, due: day(item.dueDate), recordId: item.id, since: item.createdAt.toISOString(), amount: item.amount?.toString() ?? null, currency: item.currency });
    }

    // Procurement approvals.
    if (departmentIds.length && permissions.has("procurement.approve")) {
      const orders = await prisma.purchaseOrder.findMany({
        where: { status: "SUBMITTED", departmentId: { in: departmentIds }, ...notMine },
        select: { id: true, reference: true, currency: true, createdAt: true, supplier: { select: { name: true } }, department: { select: { name: true } }, lines: { select: { quantity: true, unitPrice: true } } },
        take: 100,
      });
      for (const item of orders) {
        const total = item.lines.reduce((sum, line) => sum + Number(line.unitPrice) * Number(line.quantity), 0);
        items.push({ kind: "approval", module: "Procurement", page: "Purchase Orders", reference: item.reference, title: `Purchase order to ${item.supplier.name}`, status: "Submitted", department: item.department.name, due: null, recordId: item.id, since: item.createdAt.toISOString(), amount: String(total), currency: item.currency });
      }
      const invoices = await prisma.supplierInvoice.findMany({
        where: { status: "AWAITING_REVIEW", purchaseOrder: { departmentId: { in: departmentIds } }, ...notMine },
        select: { invoiceNumber: true, amount: true, currency: true, createdAt: true, purchaseOrder: { select: { id: true, reference: true, department: { select: { name: true } } } } },
        take: 100,
      });
      // Opens the order the invoice belongs to, where it is verified.
      for (const item of invoices) items.push({ kind: "approval", module: "Procurement", page: "Purchase Orders", reference: item.purchaseOrder.reference, title: `Verify invoice ${item.invoiceNumber}`, status: "Awaiting verification", department: item.purchaseOrder.department.name, due: null, recordId: item.purchaseOrder.id, since: item.createdAt.toISOString(), amount: item.amount.toString(), currency: item.currency });
    }

    return NextResponse.json({ items }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("My work lookup failed.", error);
    return NextResponse.json({ error: "Your work could not be loaded." }, { status: 500 });
  }
}
