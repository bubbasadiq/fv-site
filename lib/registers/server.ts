import "server-only";

import { getScopedDepartmentIds, getUserDepartments } from "@/lib/department-access";
import { hasPermission } from "@/lib/permissions";
import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import type { RegisterDef, TransitionDef } from "./types";
import { refFields } from "./validation";

export type RegisterAccess = {
  canRead: boolean;
  canCreate: boolean;
  canManage: boolean;
  canApprove: boolean;
  /** Departments the user belongs to; writes are limited to these. */
  memberDepartmentIds: string[];
  /** Departments the user may read. */
  readableDepartmentIds: string[];
};

export async function getRegisterAccess(userId: string, def: RegisterDef): Promise<RegisterAccess> {
  const [canRead, canCreate, canManage, canApprove, members, readable] = await Promise.all([
    hasPermission(userId, def.permissions.read),
    hasPermission(userId, def.permissions.create),
    hasPermission(userId, def.permissions.manage),
    def.permissions.approve ? hasPermission(userId, def.permissions.approve) : Promise.resolve(false),
    getUserDepartments(userId),
    getScopedDepartmentIds(userId, def.permissions.readAll),
  ]);
  return {
    canRead,
    canCreate,
    canManage,
    canApprove,
    memberDepartmentIds: members.map((department) => department.id),
    readableDepartmentIds: readable,
  };
}

export function canEditEntry(
  access: RegisterAccess,
  def: RegisterDef,
  entry: { status: string; departmentId: string; createdByUserId: string | null },
  userId: string,
): boolean {
  if (!def.editable.includes(entry.status)) return false;
  if (!access.memberDepartmentIds.includes(entry.departmentId)) return false;
  return access.canManage || (access.canCreate && entry.createdByUserId === userId);
}

export function canPerformTransition(
  access: RegisterAccess,
  transition: TransitionDef,
  entry: { departmentId: string; createdByUserId: string | null },
  userId: string,
): boolean {
  if (!access.memberDepartmentIds.includes(entry.departmentId)) return false;
  switch (transition.level) {
    case "owner":
      return access.canManage || (access.canCreate && entry.createdByUserId === userId);
    case "manage":
      return access.canManage;
    case "approve":
      // Separation of duties: the creator never approves their own entry.
      return access.canApprove && entry.createdByUserId !== userId;
  }
}

export function availableTransitions(
  access: RegisterAccess,
  def: RegisterDef,
  entry: { status: string; departmentId: string; createdByUserId: string | null },
  userId: string,
): TransitionDef[] {
  return (def.transitions[entry.status] ?? []).filter((transition) =>
    canPerformTransition(access, transition, entry, userId),
  );
}

/**
 * Checks that every ref field points at an existing entry of the target register
 * in the same department. Returns an error message or null.
 */
export async function verifyRefs(
  def: RegisterDef,
  departmentId: string,
  data: Record<string, string | number>,
): Promise<string | null> {
  for (const field of refFields(def)) {
    const value = data[field.key];
    if (value === undefined) continue;
    const target = await prisma.registerEntry.findFirst({
      where: { id: String(value), registerKey: field.ref!, departmentId },
      select: { id: true },
    });
    if (!target) return `${field.label} must be a record in the same department.`;
  }
  return null;
}

/**
 * Enforces fields marked unique across the whole register, ignoring case.
 * Callers hold a register-level advisory lock so two writers cannot race.
 */
export async function verifyUnique(
  tx: Prisma.TransactionClient,
  def: RegisterDef,
  data: Record<string, string | number>,
  excludeId?: string,
): Promise<string | null> {
  for (const field of def.fields.filter((item) => item.unique)) {
    const value = data[field.key];
    if (value === undefined) continue;
    const clash = await tx.$queryRaw<{ reference: string }[]>`
      SELECT reference FROM "RegisterEntry"
      WHERE "registerKey" = ${def.key}
        AND lower(data->>${field.key}) = lower(${String(value)})
        AND (${excludeId ?? null}::uuid IS NULL OR id <> ${excludeId ?? null}::uuid)
      LIMIT 1`;
    if (clash.length) return `${field.label} ${value} is already used by ${clash[0].reference}.`;
  }
  return null;
}

/** Serialises writes to one register when it has unique fields. */
export async function lockRegister(tx: Prisma.TransactionClient, def: RegisterDef): Promise<void> {
  if (!def.fields.some((field) => field.unique)) return;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`register:${def.key}`}))`;
}

/** Maps referenced entry ids to "REFERENCE, title" labels for display. */
export async function resolveRefLabels(
  def: RegisterDef,
  entries: { data: unknown }[],
): Promise<Record<string, string>> {
  const ids = new Set<string>();
  for (const field of refFields(def)) {
    for (const entry of entries) {
      const value = (entry.data as Record<string, unknown> | null)?.[field.key];
      if (typeof value === "string") ids.add(value);
    }
  }
  if (ids.size === 0) return {};
  const targets = await prisma.registerEntry.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, reference: true, title: true },
  });
  return Object.fromEntries(targets.map((target) => [target.id, `${target.reference}, ${target.title}`]));
}

export const ENTRY_SELECT = {
  id: true,
  registerKey: true,
  reference: true,
  title: true,
  status: true,
  data: true,
  version: true,
  departmentId: true,
  createdByUserId: true,
  createdAt: true,
  updatedAt: true,
  department: { select: { name: true } },
  createdBy: { select: { name: true } },
} as const;

export const NO_STORE = { "Cache-Control": "private, no-store" };
