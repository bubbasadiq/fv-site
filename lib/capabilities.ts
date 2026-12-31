import "server-only";

import { getUserDepartments } from "@/lib/department-access";
import { prisma } from "@/lib/prisma";
import { REGISTERS } from "@/lib/registers/definitions";

/** One kind of record a person might create, and whether this user can. */
export type CreatableKind = {
  module: string;
  page: string;
  label: string;
  allowed: boolean;
  reason: string | null;
};

// Pages with dedicated code (not registers), with the permission that creates on them.
/**
 * Permission needed to open each sidebar page (any one is enough). Register
 * pages use their register's read permission. A module's Dashboard shows when
 * at least one of its other pages does.
 */
const PAGE_ACCESS: Record<string, Record<string, string[]>> = {
  Operations: { "Operational Records": ["records.read"] },
  "Business Development": { "Leads and Contacts": ["business.leads.read"] },
  "Projects & Construction": {
    Projects: ["projects.read"], "Tasks and Assignments": ["projects.read"], "Site Diary": ["projects.read"],
    "Site Reports": ["projects.read"], "Issues and Corrective Actions": ["projects.read"],
  },
  Procurement: {
    "Purchase Requests": ["procurement.read"], "Purchase Orders": ["procurement.read"],
    "Goods Receipt": ["procurement.read"], "Vendor Register": ["procurement.read"],
  },
  "Finance & Approvals": { "Payment Requests": ["finance.records.read"], Approvals: ["finance.records.read"], Reconciliation: ["finance.records.read"] },
  "Inventory & Stores": {
    "Stock Overview": ["inventory.read"], "Items and Materials": ["inventory.read"], "Material Requests": ["inventory.read"],
    "Stock Issues": ["inventory.read"], "Stock Transfers": ["inventory.read"], "Stock Counts": ["inventory.read"],
  },
  HR: { "Leave Requests": ["hr.records.read"] },
  "Logistics & Assets": { "Vehicle Maintenance": ["logistics.records.read"] },
  "HSE & Incidents": { "Incidents and Hazards": ["hse.records.manage", "hse.records.read.all"], "Corrective Actions": ["hse.records.manage"] },
};

export type NavModule = { module: string; pages: string[] };

const DEDICATED: { module: string; page: string; label: string; permission: string }[] = [
  { module: "Business Development", page: "Leads and Contacts", label: "Lead or contact", permission: "business.leads.manage" },
  { module: "Projects & Construction", page: "Projects", label: "Project", permission: "projects.manage" },
  { module: "Procurement", page: "Purchase Requests", label: "Purchase request", permission: "procurement.manage" },
  { module: "Procurement", page: "Purchase Orders", label: "Purchase order", permission: "procurement.manage" },
  { module: "Procurement", page: "Vendor Register", label: "Supplier", permission: "procurement.manage" },
  { module: "Finance & Approvals", page: "Payment Requests", label: "Payment request", permission: "finance.records.create" },
  { module: "Inventory & Stores", page: "Material Requests", label: "Material request", permission: "inventory.request" },
  { module: "HR", page: "Leave Requests", label: "Leave request", permission: "hr.records.manage" },
  { module: "Logistics & Assets", page: "Vehicle Maintenance", label: "Vehicle maintenance job", permission: "logistics.records.manage" },
  { module: "HSE & Incidents", page: "Incidents and Hazards", label: "Incident or hazard", permission: "hse.records.manage" },
];

/** Every permission code held by the user through their roles. */
export async function getPermissionCodes(userId: string): Promise<Set<string>> {
  const rows = await prisma.rolePermission.findMany({
    where: { role: { users: { some: { userId } } } },
    select: { permission: { select: { code: true } } },
  });
  return new Set(rows.map((row) => row.permission.code));
}

export async function getCapabilities(userId: string) {
  const [permissions, departments] = await Promise.all([getPermissionCodes(userId), getUserDepartments(userId)]);
  const noDepartment = departments.length === 0;
  const decide = (permission: string, page: string, alternative?: string) => {
    if (!permissions.has(permission) && !(alternative && permissions.has(alternative))) return `Your role can view ${page.toLowerCase()} but cannot add new ones.`;
    if (noDepartment) return "You are not in a department yet. Ask an administrator to add you to one.";
    return null;
  };
  // Without a department a user sees nothing unless a role grants company-wide reading.
  const reachesData = !noDepartment || [...permissions].some((code) => code.endsWith(".read.all"));
  const access = new Map<string, Set<string>>();
  const grant = (module: string, page: string) => access.set(module, (access.get(module) ?? new Set()).add(page));
  if (reachesData) {
    for (const [module, pages] of Object.entries(PAGE_ACCESS)) {
      for (const [page, codes] of Object.entries(pages)) if (codes.some((code) => permissions.has(code))) grant(module, page);
    }
    for (const def of REGISTERS) if (permissions.has(def.permissions.read)) grant(def.module, def.page);
  }
  const navigation: NavModule[] = [...access.entries()].map(([module, pages]) => ({ module, pages: ["Dashboard", ...pages] }));

  const creatable: CreatableKind[] = [
    ...REGISTERS.map((def) => {
      const reason = decide(def.permissions.create, def.page, def.managersCanCreate ? def.permissions.manage : undefined);
      return { module: def.module, page: def.page, label: def.noun.charAt(0).toUpperCase() + def.noun.slice(1), allowed: reason === null, reason };
    }),
    ...DEDICATED.map((item) => {
      const reason = decide(item.permission, item.page);
      return { module: item.module, page: item.page, label: item.label, allowed: reason === null, reason };
    }),
  ].sort((left, right) => left.module.localeCompare(right.module) || left.label.localeCompare(right.label));

  return {
    departments: departments.map((department) => ({ id: department.id, name: department.name })),
    permissions: [...permissions].sort(),
    creatable,
    navigation,
  };
}
