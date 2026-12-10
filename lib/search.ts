import "server-only";

import { prisma } from "@/lib/prisma";
import { getPermissionCodes } from "@/lib/capabilities";
import { REGISTERS } from "@/lib/registers/definitions";
import { getRegisterAccess, readScope } from "@/lib/registers/server";
import { statusLabel } from "@/lib/registers/types";
import { GET as workflowList } from "@/app/api/workflows/route";
import { GET as orderList } from "@/app/api/purchase-orders/route";
import { GET as projectList } from "@/app/api/projects/route";
import { GET as leadList } from "@/app/api/business-leads/route";
import { GET as supplierList } from "@/app/api/suppliers/route";
import { GET as requestList } from "@/app/api/inventory/requests/route";

export type SearchHit = { module: string; page: string; id: string; reference: string; title: string; status: string };

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;
type Handler = (request: Request) => Promise<Response>;

const WORKFLOWS: { module: string; key: string; page: string; label: string; permission: string }[] = [
  { module: "Procurement", key: "PROCUREMENT", page: "Purchase Requests", label: "Purchase request", permission: "procurement.read" },
  { module: "Finance & Approvals", key: "FINANCE", page: "Payment Requests", label: "Payment request", permission: "finance.records.read" },
  { module: "Logistics & Assets", key: "FLEET", page: "Vehicle Maintenance", label: "Vehicle maintenance", permission: "logistics.records.read" },
  { module: "HR", key: "HR", page: "Leave Requests", label: "Leave request", permission: "hr.records.read" },
  { module: "HSE & Incidents", key: "HSE", page: "Incidents and Hazards", label: "Incident", permission: "hse.records.manage" },
];

const human = (value: string) => {
  const text = value.replaceAll("_", " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

async function list(handler: Handler, request: Request, path: string): Promise<Json | null> {
  try {
    const response = await handler(new Request(new URL(path, request.url), { headers: request.headers }));
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

/** Finds records the user can open whose reference or title contains the query. */
export async function search(request: Request, userId: string, rawQuery: string): Promise<SearchHit[]> {
  const query = rawQuery.trim().slice(0, 80);
  const needle = query.toLowerCase();
  const matches = (...values: (string | null | undefined)[]) => values.some((value) => value?.toLowerCase().includes(needle));
  const permissions = await getPermissionCodes(userId);

  const registerHits = (async () => {
    const readable = REGISTERS.filter((def) => permissions.has(def.permissions.read));
    const scopes = await Promise.all(readable.map(async (def) => ({ def, access: await getRegisterAccess(userId, def) })));
    const allowed = scopes.filter(({ access }) => access.canRead);
    if (!allowed.length) return [];
    const rows = await prisma.registerEntry.findMany({
      where: {
        OR: allowed.map(({ def, access }) => ({ registerKey: def.key, ...readScope(def, access) })),
        AND: [{ OR: [{ title: { contains: query, mode: "insensitive" } }, { reference: { contains: query, mode: "insensitive" } }] }],
      },
      select: { id: true, registerKey: true, reference: true, title: true, status: true },
      orderBy: { updatedAt: "desc" },
      take: 25,
    });
    return rows.map((row) => {
      const def = allowed.find(({ def }) => def.key === row.registerKey)!.def;
      return { module: def.module, page: def.page, id: row.id, reference: row.reference, title: row.title, status: statusLabel(def, row.status) };
    });
  })();

  const workflowHits = Promise.all(WORKFLOWS.filter((entry) => permissions.has(entry.permission)).map(async (entry) => {
    const body = await list(workflowList as unknown as Handler, request, `/api/workflows?module=${entry.key}`);
    return ((body?.workflows ?? []) as Json[])
      .filter((item) => matches(item.reference, item.title, item.counterparty))
      .map((item) => ({ module: entry.module, page: entry.page, id: item.id, reference: item.reference, title: item.title, status: human(item.status) }));
  })).then((groups) => groups.flat());

  const others = Promise.all([
    permissions.has("procurement.read") ? list(orderList as unknown as Handler, request, "/api/purchase-orders").then((body) => ((body?.orders ?? []) as Json[])
      .filter((order) => matches(order.reference, order.supplier?.name, order.requisition?.reference))
      .map((order) => ({ module: "Procurement", page: "Purchase Orders", id: order.id, reference: order.reference, title: order.supplier?.name ?? "Purchase order", status: human(order.status) }))) : [],
    permissions.has("procurement.read") ? list(supplierList as unknown as Handler, request, "/api/suppliers").then((body) => ((body?.suppliers ?? []) as Json[])
      .filter((supplier) => matches(supplier.name, supplier.contactName, supplier.contactEmail))
      .map((supplier) => ({ module: "Procurement", page: "Vendor Register", id: supplier.id, reference: "Supplier", title: supplier.name, status: supplier.active ? "Active" : "Inactive" }))) : [],
    permissions.has("projects.read") ? list(projectList as unknown as Handler, request, "/api/projects").then((body) => ((body?.projects ?? []) as Json[])
      .filter((project) => matches(project.code, project.name, project.clientName, project.siteLocation))
      .map((project) => ({ module: "Projects & Construction", page: "Projects", id: project.id, reference: project.code, title: project.name, status: human(project.status) }))) : [],
    permissions.has("business.leads.read") ? list(leadList as unknown as Handler, request, "/api/business-leads").then((body) => ((body?.leads ?? []) as Json[])
      .filter((lead) => matches(lead.organisation, lead.contactName, lead.contactEmail))
      .map((lead) => ({ module: "Business Development", page: "Leads and Contacts", id: lead.id, reference: "Lead", title: lead.organisation, status: human(lead.status) }))) : [],
    permissions.has("inventory.read") ? list(requestList as unknown as Handler, request, "/api/inventory/requests").then((body) => ((body?.requests ?? []) as Json[])
      .filter((item) => matches(item.reference, item.project))
      .map((item) => ({ module: "Inventory & Stores", page: "Material Requests", id: item.id, reference: item.reference, title: item.project, status: human(item.status) }))) : [],
  ]).then((groups) => groups.flat());

  const all = (await Promise.all([registerHits, workflowHits, others])).flat();
  // Exact reference matches first, then title matches.
  return all
    .sort((left, right) => Number(right.reference.toLowerCase() === needle) - Number(left.reference.toLowerCase() === needle))
    .slice(0, 30);
}
