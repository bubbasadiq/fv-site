import "server-only";

import { NextResponse } from "next/server";
import { getRegister } from "@/lib/registers/definitions";
import { optionLabel, statusLabel, type FieldDef, type RegisterDef } from "@/lib/registers/types";
import { GET as registerList } from "@/app/api/registers/[key]/route";
import { GET as registerDetail } from "@/app/api/registers/[key]/[id]/route";
import { GET as workflowList } from "@/app/api/workflows/route";
import { GET as workflowDetail } from "@/app/api/workflows/[id]/route";
import { GET as orderList } from "@/app/api/purchase-orders/route";
import { GET as orderDetail } from "@/app/api/purchase-orders/[id]/route";
import { GET as projectList } from "@/app/api/projects/route";
import { GET as workItemList } from "@/app/api/projects/[id]/work-items/route";
import { GET as leadList } from "@/app/api/business-leads/route";
import { GET as supplierList } from "@/app/api/suppliers/route";
import { GET as recordList } from "@/app/api/records/route";
import { GET as inventoryOverview } from "@/app/api/inventory/route";
import { GET as movementList } from "@/app/api/inventory/movements/route";
import { GET as requestList } from "@/app/api/inventory/requests/route";
import { GET as requestDetail } from "@/app/api/inventory/requests/[id]/route";
import { fmtDate, fmtWhen, human, money, type Cell, type Column, type DocSection, type SheetSpec } from "./render";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;
type Handler = (request: Request, context: { params: Promise<Record<string, string>> }) => Promise<Response>;

export type ListExport = { name: string; sheets: SheetSpec[] };
export type RecordExport = { name: string; title: string; reference: string; status: string; fields: [string, string][]; sections: DocSection[]; signatures?: string[]; entity: { type: string; id: string } };

export class ExportError extends Error {
  constructor(public response: NextResponse) { super("export"); }
}

/** Calls an existing API handler as the signed-in user, so downloads follow the same access rules as the pages. */
async function load(handler: Handler, request: Request, path: string, params: Record<string, string> = {}): Promise<Json> {
  const response = await handler(new Request(new URL(path, request.url), { headers: request.headers }), { params: Promise.resolve(params) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ExportError(NextResponse.json({ error: typeof body.error === "string" ? body.error : "The download could not be prepared." }, { status: response.status }));
  }
  return body;
}

const bad = (message: string) => new ExportError(NextResponse.json({ error: message }, { status: 400 }));
const ID = /^[0-9a-f-]{36}$/i;
const need = (params: URLSearchParams, key: string, pattern = /^[A-Za-z0-9._-]{1,60}$/) => {
  const value = params.get(key);
  if (!value || !pattern.test(value)) throw bad(`A valid ${key} is required.`);
  return value;
};

function registerValue(field: FieldDef, data: Json, refLabels: Record<string, string>): Cell {
  const value = data?.[field.key];
  if (value === undefined || value === null || value === "") return null;
  switch (field.type) {
    case "select": case "yesno": return optionLabel(field, String(value));
    case "ref": return refLabels[String(value)] ?? "Record unavailable";
    case "user": return refLabels[String(value)] ?? "Former member";
    case "date": return String(value).slice(0, 10);
    case "integer": case "decimal": case "money": return Number(value);
    default: return String(value);
  }
}
const fieldKind = (field: FieldDef): Column["kind"] =>
  field.type === "money" ? "money" : field.type === "integer" || field.type === "decimal" ? "number" : field.type === "date" ? "date" : "text";

function registerDef(params: URLSearchParams): RegisterDef {
  const def = getRegister(need(params, "key"));
  if (!def) throw bad("Unknown register.");
  return def;
}

const WORKFLOW_MODULES = ["PROCUREMENT", "FINANCE", "FLEET", "HR", "HSE"];
const workflowModule = (params: URLSearchParams) => {
  const module = need(params, "module");
  if (!WORKFLOW_MODULES.includes(module)) throw bad("Unknown request type.");
  return module;
};

const total = (lines: Json[]) => lines.reduce((sum, line) => sum + Number(line.quantity) * Number(line.unitPrice), 0);

export async function listExport(source: string, params: URLSearchParams, request: Request): Promise<ListExport> {
  switch (source) {
    case "register": {
      const def = registerDef(params);
      const status = params.get("status");
      const body = await load(registerList as unknown as Handler, request, `/api/registers/${def.key}${status ? `?status=${encodeURIComponent(status)}` : ""}`, { key: def.key });
      const columns: Column[] = [
        { header: "Reference", width: 22 }, { header: def.titleLabel, kind: "text", width: 34 }, { header: "Department", width: 22 }, { header: "Status", width: 16 },
        ...def.fields.map((field) => ({ header: field.label, kind: fieldKind(field) })),
        { header: "Created by", width: 22 }, { header: "Created", kind: "date" as const }, { header: "Last updated", kind: "date" as const },
      ];
      const rows = (body.entries as Json[]).map((entry) => [
        entry.reference, entry.title, entry.department?.name ?? "", statusLabel(def, entry.status),
        ...def.fields.map((field) => registerValue(field, entry.data, body.refLabels ?? {})),
        entry.createdBy?.name ?? "", fmtDate(entry.createdAt), fmtDate(entry.updatedAt),
      ]);
      return { name: def.page, sheets: [{ name: def.page, columns, rows }] };
    }

    case "workflow": {
      const module = workflowModule(params);
      const body = await load(workflowList as unknown as Handler, request, `/api/workflows?module=${module}`);
      const items: Json[] = body.workflows;
      const detailKeys = [...new Set(items.flatMap((item) => Object.keys(item.details ?? {})))].sort();
      const columns: Column[] = [
        { header: "Reference", width: 22 }, { header: "Title", kind: "text", width: 34 }, { header: "Department", width: 22 }, { header: "Status", width: 16 },
        { header: "Counterparty", kind: "text" }, { header: "Amount", kind: "money" }, { header: "Currency" }, { header: "Due date", kind: "date" },
        ...detailKeys.map((key) => ({ header: human(key.replace(/([a-z])([A-Z])/g, "$1_$2")), kind: "text" as const })),
        { header: "Description", kind: "text", width: 40 }, { header: "Raised by", width: 22 }, { header: "Created", kind: "date" },
      ];
      const rows = items.map((item) => [
        item.reference, item.title, item.department?.name ?? "", human(item.status), item.counterparty ?? "", item.amount, item.currency ?? "", fmtDate(item.dueDate),
        ...detailKeys.map((key) => { const value = item.details?.[key]; return value === undefined || value === null ? null : typeof value === "object" ? JSON.stringify(value) : String(value); }),
        item.description ?? "", item.createdBy?.name ?? "", fmtDate(item.createdAt),
      ]);
      const name = params.get("page") && /^[A-Za-z &]{1,60}$/.test(params.get("page")!) ? params.get("page")! : human(module);
      return { name, sheets: [{ name, columns, rows }] };
    }

    case "purchase-orders": {
      const body = await load(orderList as unknown as Handler, request, "/api/purchase-orders");
      const orders: Json[] = body.orders;
      return {
        name: "Purchase orders",
        sheets: [
          {
            name: "Purchase orders",
            columns: [{ header: "Reference", width: 24 }, { header: "Supplier", width: 30 }, { header: "Requisition", width: 22 }, { header: "Department", width: 22 }, { header: "Status" }, { header: "Currency" }, { header: "Total", kind: "money" }, { header: "Lines", kind: "number" }, { header: "Terms", kind: "text", width: 34 }, { header: "Created", kind: "date" }],
            rows: orders.map((order) => [order.reference, order.supplier?.name ?? "", order.requisition?.reference ?? "", order.department?.name ?? "", human(order.status), order.currency, total(order.lines ?? []), (order.lines ?? []).length, order.terms ?? "", fmtDate(order.createdAt)]),
          },
          {
            name: "Order lines",
            columns: [{ header: "Order", width: 24 }, { header: "Line", kind: "number" }, { header: "Description", kind: "text", width: 40 }, { header: "Unit" }, { header: "Quantity", kind: "number" }, { header: "Unit price", kind: "money" }, { header: "Line total", kind: "money" }],
            rows: orders.flatMap((order) => (order.lines ?? []).map((line: Json) => [order.reference, line.position, line.description, line.unit, line.quantity, line.unitPrice, Number(line.quantity) * Number(line.unitPrice)])),
          },
        ],
      };
    }

    case "projects": {
      const body = await load(projectList as unknown as Handler, request, "/api/projects");
      return {
        name: "Projects",
        sheets: [{
          name: "Projects",
          columns: [{ header: "Code" }, { header: "Name", kind: "text", width: 34 }, { header: "Client", kind: "text" }, { header: "Site", kind: "text" }, { header: "Status" }, { header: "Planned start", kind: "date" }, { header: "Planned end", kind: "date" }, { header: "Department", width: 22 }, { header: "Description", kind: "text", width: 40 }],
          rows: (body.projects as Json[]).map((project) => [project.code, project.name, project.clientName ?? "", project.siteLocation ?? "", human(project.status), fmtDate(project.plannedStart), fmtDate(project.plannedEnd), project.department?.name ?? "", project.description ?? ""]),
        }],
      };
    }

    case "project-work": {
      const projectId = need(params, "projectId", ID);
      const type = need(params, "type", /^[A-Z_]{2,30}$/);
      const body = await load(workItemList as unknown as Handler, request, `/api/projects/${projectId}/work-items?type=${type}`, { id: projectId });
      const items: Json[] = body.workItems ?? body.items ?? [];
      const keys = ["title", "status", "activityDate", "dueDate", "assigneeName", "priority", "progressPercent", "weather", "workCompleted", "workforceCount", "equipment", "safetyNotes", "risks", "severity", "location", "correctiveAction", "resolution", "description"]
        .filter((key) => items.some((item) => item[key] !== null && item[key] !== undefined && item[key] !== ""));
      const name = `${human(type)} ${body.project?.code ?? ""}`.trim();
      return {
        name,
        sheets: [{
          name,
          columns: keys.map((key) => ({ header: human(key.replace(/([a-z])([A-Z])/g, "$1_$2")), kind: /Date$/.test(key) ? "date" as const : /Count|Percent/.test(key) ? "number" as const : "text" as const })),
          rows: items.map((item) => keys.map((key) => /Date$/.test(key) ? fmtDate(item[key]) : key === "status" ? human(item[key]) : item[key] ?? null)),
        }],
      };
    }

    case "leads": {
      const body = await load(leadList as unknown as Handler, request, "/api/business-leads");
      return {
        name: "Leads and contacts",
        sheets: [{
          name: "Leads",
          columns: [{ header: "Organisation", kind: "text", width: 30 }, { header: "Contact", kind: "text" }, { header: "Email", kind: "text" }, { header: "Phone" }, { header: "Status" }, { header: "Follow up", kind: "date" }, { header: "Department", width: 22 }, { header: "Notes", kind: "text", width: 40 }],
          rows: (body.leads as Json[]).map((lead) => [lead.organisation, lead.contactName, lead.contactEmail ?? "", lead.contactPhone ?? "", human(lead.status), fmtDate(lead.followUpDate), lead.department?.name ?? "", lead.notes ?? ""]),
        }],
      };
    }

    case "suppliers": {
      const body = await load(supplierList as unknown as Handler, request, "/api/suppliers");
      return {
        name: "Vendor register",
        sheets: [{
          name: "Suppliers",
          columns: [{ header: "Supplier", kind: "text", width: 30 }, { header: "Contact", kind: "text" }, { header: "Email", kind: "text" }, { header: "Phone" }, { header: "Active" }, { header: "Department", width: 22 }, { header: "Notes", kind: "text", width: 40 }],
          rows: (body.suppliers as Json[]).map((supplier) => [supplier.name, supplier.contactName ?? "", supplier.contactEmail ?? "", supplier.contactPhone ?? "", supplier.active ? "Yes" : "No", supplier.department?.name ?? "", supplier.notes ?? ""]),
        }],
      };
    }

    case "records": {
      const module = params.get("module");
      const body = await load(recordList as unknown as Handler, request, "/api/records");
      const records = (body.records as Json[]).filter((record) => !module || record.moduleKey === module);
      return {
        name: module ? `${module} records` : "Operational records",
        sheets: [{
          name: "Records",
          columns: [{ header: "Title", kind: "text", width: 34 }, { header: "Area" }, { header: "Status" }, { header: "Owner" }, { header: "Description", kind: "text", width: 40 }, { header: "Created", kind: "date" }, { header: "Updated", kind: "date" }],
          rows: records.map((record) => [record.title, record.moduleKey, human(record.status), record.ownerName ?? "", record.description ?? "", fmtDate(record.createdAt), fmtDate(record.updatedAt)]),
        }],
      };
    }

    case "stock": {
      const body = await load(inventoryOverview as unknown as Handler, request, "/api/inventory");
      const locations: Json[] = (body.locations as Json[]).filter((location) => location.active);
      const items: Json[] = (body.items as Json[]).filter((item) => item.active);
      return {
        name: "Stock on hand",
        sheets: [{
          name: "Stock on hand",
          columns: [
            { header: "Item code" }, { header: "Item name", kind: "text", width: 34 }, { header: "Category" }, { header: "Unit" }, { header: "On hand", kind: "number" },
            { header: "Reorder level", kind: "number" }, { header: "Reorder needed" }, { header: "Unit cost", kind: "money" }, { header: "Stock value", kind: "money" }, { header: "Department", width: 22 },
            ...locations.map((location) => ({ header: location.name, kind: "number" as const })),
          ],
          rows: items.map((item) => [
            item.code, item.name, human(item.category), item.unit, item.onHand, item.reorderLevel, item.low ? "Yes" : "No", item.unitCost, item.stockValue, item.department?.name ?? "",
            ...locations.map((location) => (item.stock as Json[]).find((entry) => entry.locationId === location.id)?.quantity ?? 0),
          ]),
        }],
      };
    }

    case "movements": {
      const type = need(params, "type", /^(ISSUE|TRANSFER|RECEIPT|ADJUSTMENT|ALL)$/);
      const body = await load(movementList as unknown as Handler, request, `/api/inventory/movements${type === "ALL" ? "" : `?type=${type}`}`);
      const name = type === "ISSUE" ? "Stock issues" : type === "TRANSFER" ? "Stock transfers" : type === "RECEIPT" ? "Stock receipts" : "Stock movements";
      return {
        name,
        sheets: [{
          name,
          columns: [{ header: "Date", kind: "date" }, { header: "Reference", width: 22 }, { header: "Type" }, { header: "Item code" }, { header: "Item", kind: "text", width: 30 }, { header: "Quantity", kind: "number" }, { header: "Unit" }, { header: "Store", width: 24 }, { header: "Issued to or from", kind: "text" }, { header: "Project", kind: "text" }, { header: "Request" }, { header: "By" }, { header: "Note", kind: "text", width: 34 }],
          rows: (body.movements as Json[]).map((movement) => [fmtDate(movement.createdAt), movement.reference, human(movement.movementType), movement.item?.code, movement.item?.name, movement.quantity, movement.item?.unit, movement.location?.name, movement.counterparty ?? "", movement.project ?? "", movement.materialRequest?.reference ?? movement.stockCount?.reference ?? "", movement.createdBy?.name ?? "", movement.note ?? ""]),
        }],
      };
    }

    case "material-requests": {
      const body = await load(requestList as unknown as Handler, request, "/api/inventory/requests");
      const requests: Json[] = body.requests;
      return {
        name: "Material requests",
        sheets: [
          {
            name: "Requests",
            columns: [{ header: "Reference", width: 22 }, { header: "Project", kind: "text", width: 30 }, { header: "Department", width: 22 }, { header: "Status" }, { header: "Required by", kind: "date" }, { header: "Requested by" }, { header: "Approved by" }, { header: "Lines", kind: "number" }, { header: "Notes", kind: "text", width: 34 }, { header: "Created", kind: "date" }],
            rows: requests.map((item) => [item.reference, item.project, item.department?.name ?? "", human(item.status), fmtDate(item.requiredBy), item.createdBy?.name ?? "", item.approvedBy?.name ?? "", (item.lines ?? []).length, item.notes ?? "", fmtDate(item.createdAt)]),
          },
          {
            name: "Request lines",
            columns: [{ header: "Request", width: 22 }, { header: "Item code" }, { header: "Item", kind: "text", width: 30 }, { header: "Unit" }, { header: "Requested", kind: "number" }, { header: "Issued", kind: "number" }],
            rows: requests.flatMap((item) => (item.lines ?? []).map((line: Json) => [item.reference, line.item?.code, line.item?.name, line.item?.unit, line.quantity, line.issuedQuantity])),
          },
        ],
      };
    }

    default:
      throw bad("Unknown download.");
  }
}

const history = (all: Json[] | undefined): DocSection[] => {
  const events = (all ?? []).filter((event) => !/^DOWNLOAD/.test(event.action ?? ""));
  return events.length ? [{ heading: "History", table: { headers: ["When", "Who", "What"], widths: [26, 22, 52], rows: events.map((event) => [fmtWhen(event.createdAt), event.actorLabel ?? "", event.summary ?? human(event.action)]) } }] : [];
};

export async function recordExport(source: string, params: URLSearchParams, request: Request): Promise<RecordExport> {
  const id = need(params, "id", ID);
  switch (source) {
    case "register": {
      const def = registerDef(params);
      const body = await load(registerDetail as unknown as Handler, request, `/api/registers/${def.key}/${id}`, { key: def.key, id });
      const entry = body.entry;
      const plain = def.fields.filter((field) => field.type !== "textarea");
      const long = def.fields.filter((field) => field.type === "textarea" && entry.data?.[field.key]);
      const value = (field: FieldDef) => {
        const result = registerValue(field, entry.data, body.refLabels ?? {});
        if (result === null) return "";
        if (field.type === "money") return money(result, entry.data?.currency);
        if (typeof result === "number") return result.toLocaleString("en-NG");
        return String(result);
      };
      return {
        name: `${entry.reference} ${entry.title}`,
        title: entry.title,
        reference: entry.reference,
        status: statusLabel(def, entry.status),
        fields: [
          ["Register", def.page], ["Department", entry.department?.name ?? ""],
          ...plain.map((field) => [field.label, value(field)] as [string, string]),
          ["Created by", entry.createdBy?.name ?? ""], ["Created", fmtWhen(entry.createdAt)], ["Last updated", fmtWhen(entry.updatedAt)],
        ],
        sections: [
          ...long.map((field) => ({ heading: field.label, text: String(entry.data[field.key]) })),
          ...((body.attachments ?? []).length ? [{ heading: "Attached files", table: { headers: ["File", "Size"], widths: [75, 25], rows: (body.attachments as Json[]).map((file) => [file.originalFilename, `${Math.max(1, Math.round(file.sizeBytes / 1024))} KB`]) } }] : []),
          ...history(body.auditEvents),
        ],
        entity: { type: "RegisterEntry", id: entry.id },
      };
    }

    case "workflow": {
      const module = workflowModule(params);
      const body = await load(workflowDetail as unknown as Handler, request, `/api/workflows/${id}?module=${module}`, { id });
      const item = body.workflow ?? body.record ?? body;
      const details = Object.entries(item.details ?? {}).filter(([, value]) => value !== null && value !== "");
      return {
        name: `${item.reference} ${item.title}`,
        title: item.title,
        reference: item.reference,
        status: human(item.status),
        fields: [
          ["Department", item.department?.name ?? ""], ["Counterparty", item.counterparty ?? ""], ["Amount", money(item.amount, item.currency)], ["Due date", fmtDate(item.dueDate) ?? ""],
          ...details.map(([key, value]) => [human(key.replace(/([a-z])([A-Z])/g, "$1_$2")), typeof value === "object" ? JSON.stringify(value) : String(value)] as [string, string]),
          ["Raised by", item.createdBy?.name ?? ""], ["Created", fmtWhen(item.createdAt)],
        ],
        sections: [...(item.description ? [{ heading: "Description", text: item.description }] : []), ...history(body.auditEvents ?? body.history)],
        signatures: ["Requested by", "Approved by"],
        entity: { type: "DepartmentWorkflow", id: item.id },
      };
    }

    case "purchase-order": {
      const body = await load(orderDetail as unknown as Handler, request, `/api/purchase-orders/${id}`, { id });
      const order = body.order;
      const lines: Json[] = order.lines ?? [];
      const sum = total(lines);
      return {
        name: `${order.reference} ${order.supplier?.name ?? ""}`,
        title: "Purchase order",
        reference: order.reference,
        status: human(order.status),
        fields: [
          ["Supplier", order.supplier?.name ?? ""], ["Requisition", order.requisition?.reference ?? ""], ["Department", order.department?.name ?? ""],
          ["Currency", order.currency], ["Order total", money(sum, order.currency)], ["Terms", order.terms ?? ""], ["Created", fmtWhen(order.createdAt)],
          ...(order.varianceReason ? [["Variance reason", order.varianceReason] as [string, string]] : []),
        ],
        sections: [
          {
            heading: "Order lines",
            table: {
              headers: ["#", "Description", "Unit", "Quantity", "Unit price", "Amount"],
              widths: [6, 40, 10, 12, 16, 16],
              rows: lines.map((line) => [String(line.position), line.description, line.unit, Number(line.quantity).toLocaleString("en-NG"), money(line.unitPrice), money(Number(line.quantity) * Number(line.unitPrice))]),
              totals: ["", "Total", "", "", "", money(sum, order.currency)],
            },
          },
          ...history(body.auditEvents),
        ],
        signatures: ["Prepared by", "Approved by", "Supplier acceptance"],
        entity: { type: "PurchaseOrder", id: order.id },
      };
    }

    case "material-request": {
      const body = await load(requestDetail as unknown as Handler, request, `/api/inventory/requests/${id}`, { id });
      const item = body.request;
      return {
        name: `${item.reference} ${item.project}`,
        title: "Material request",
        reference: item.reference,
        status: human(item.status),
        fields: [
          ["Project or purpose", item.project], ["Department", item.department?.name ?? ""], ["Required by", fmtDate(item.requiredBy) ?? ""],
          ["Requested by", item.createdBy?.name ?? ""], ["Approved by", item.approvedBy?.name ?? ""], ["Created", fmtWhen(item.createdAt)],
        ],
        sections: [
          { heading: "Items", table: { headers: ["Code", "Item", "Unit", "Requested", "Issued"], widths: [16, 40, 12, 16, 16], rows: (item.lines as Json[]).map((line) => [line.item?.code ?? "", line.item?.name ?? "", line.item?.unit ?? "", Number(line.quantity).toLocaleString("en-NG"), Number(line.issuedQuantity).toLocaleString("en-NG")]) } },
          ...(item.notes ? [{ heading: "Notes", text: item.notes }] : []),
          ...history(body.auditEvents),
        ],
        signatures: ["Requested by", "Approved by", "Issued by", "Received by"],
        entity: { type: "MaterialRequest", id: item.id },
      };
    }

    default:
      throw bad("Unknown download.");
  }
}
