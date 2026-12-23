import "server-only";

import { getScopedDepartmentIds, getUserDepartments } from "@/lib/department-access";
import { hasPermission } from "@/lib/permissions";
import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import type { OfferedTransition, RegisterDef, TransitionDef } from "./types";
import { refFields } from "./validation";
import { getRegister as REGISTER_LOOKUP } from "./definitions";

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
    canCreate: canCreate || (def.managersCanCreate === true && canManage),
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
  return editBlockReason(access, def, entry, userId) === null;
}

type EntryLike = { status: string; departmentId: string; createdByUserId: string | null; data?: unknown };

/** Returns null when the user may make the change, otherwise the reason they cannot. */
export function transitionBlockReason(
  access: RegisterAccess,
  def: RegisterDef,
  transition: TransitionDef,
  entry: EntryLike,
  userId: string,
): string | null {
  if (!access.memberDepartmentIds.includes(entry.departmentId)) {
    return "Only members of this record's department can change it.";
  }
  const creator = entry.createdByUserId === userId;
  switch (transition.level) {
    case "owner":
      return access.canManage || (access.canCreate && creator) ? null : "Only the person who created this, or a manager, can do this.";
    case "manage":
      return access.canManage ? null : "Your role cannot make this change.";
    case "approve":
      // Separation of duties: the creator never approves their own entry.
      if (creator) return "You created this, so someone else must approve it.";
      return access.canApprove ? null : "Your role cannot approve this.";
    case "assignee": {
      const field = def.assigneeField;
      const assignee = field ? (entry.data as Record<string, unknown> | null)?.[field] : undefined;
      return access.canManage || (typeof assignee === "string" && assignee === userId)
        ? null
        : "Only the person assigned, or a manager, can do this.";
    }
  }
}

export function canPerformTransition(
  access: RegisterAccess,
  def: RegisterDef,
  transition: TransitionDef,
  entry: EntryLike,
  userId: string,
): boolean {
  return transitionBlockReason(access, def, transition, entry, userId) === null;
}

/** Every transition from the current status, each marked allowed or blocked with a reason. */
export function offeredTransitions(
  access: RegisterAccess,
  def: RegisterDef,
  entry: EntryLike,
  userId: string,
): OfferedTransition[] {
  return (def.transitions[entry.status] ?? []).map((transition) => {
    const reason = transitionBlockReason(access, def, transition, entry, userId);
    return { ...transition, allowed: reason === null, reason };
  });
}

export function availableTransitions(
  access: RegisterAccess,
  def: RegisterDef,
  entry: EntryLike,
  userId: string,
): TransitionDef[] {
  return offeredTransitions(access, def, entry, userId).filter((transition) => transition.allowed);
}

/** Why the user cannot create in this register, or null when they can. */
export function createBlockReason(access: RegisterAccess, def: RegisterDef): string | null {
  if (!access.canCreate) return `Your role can view ${def.page.toLowerCase()} but cannot add new ones.`;
  if (access.memberDepartmentIds.length === 0) return "You are not in a department yet. Ask an administrator to add you to one.";
  return null;
}

/** Whether the user may edit fields, or the reason they cannot. */
export function editBlockReason(
  access: RegisterAccess,
  def: RegisterDef,
  entry: EntryLike,
  userId: string,
): string | null {
  if (!def.editable.includes(entry.status)) return "Records cannot be edited in this status.";
  if (!access.memberDepartmentIds.includes(entry.departmentId)) return "Only members of this record's department can edit it.";
  if (access.canManage || (access.canCreate && entry.createdByUserId === userId)) return null;
  return "Only the person who created this, or a manager, can edit it.";
}

/**
 * Every user field must name an active person who belongs to the record's
 * department. Returns an error message or null.
 */
export async function verifyPeople(
  def: RegisterDef,
  departmentId: string,
  data: Record<string, string | number>,
): Promise<string | null> {
  for (const field of def.fields.filter((item) => item.type === "user")) {
    const value = data[field.key];
    if (value === undefined) continue;
    const person = await prisma.user.findFirst({
      where: { id: String(value), active: true, departments: { some: { departmentId } } },
      select: { id: true },
    });
    if (!person) return `${field.label} must be an active member of the record's department.`;
  }
  return null;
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
    const targetDef = REGISTER_LOOKUP(field.ref!);
    const shared = targetDef?.sharedWhen
      ? [{
          status: { in: targetDef.sharedWhen.statuses },
          ...(targetDef.sharedWhen.field ? { data: { path: [targetDef.sharedWhen.field.key], equals: targetDef.sharedWhen.field.equals } } : {}),
        }]
      : [];
    const target = await prisma.registerEntry.findFirst({
      where: { id: String(value), registerKey: field.ref!, OR: [{ departmentId }, ...shared] },
      select: { id: true },
    });
    if (!target) {
      return targetDef?.sharedWhen
        ? `${field.label} must be a vetted record, or one in the same department.`
        : `${field.label} must be a record in the same department.`;
    }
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
  const people = new Set<string>();
  for (const field of def.fields.filter((item) => item.type === "user")) {
    for (const entry of entries) {
      const value = (entry.data as Record<string, unknown> | null)?.[field.key];
      if (typeof value === "string") people.add(value);
    }
  }
  if (ids.size === 0 && people.size === 0) return {};
  const [targets, users] = await Promise.all([
    ids.size ? prisma.registerEntry.findMany({ where: { id: { in: [...ids] } }, select: { id: true, reference: true, title: true } }) : [],
    people.size ? prisma.user.findMany({ where: { id: { in: [...people] } }, select: { id: true, name: true } }) : [],
  ]);
  return Object.fromEntries([
    ...targets.map((target) => [target.id, `${target.reference}, ${target.title}`]),
    ...users.map((person) => [person.id, person.name]),
  ]);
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

/** Which entries a reader may see: their departments, plus anything the register shares company-wide. */
export function readScope(def: RegisterDef, access: RegisterAccess): Prisma.RegisterEntryWhereInput {
  const own: Prisma.RegisterEntryWhereInput = { departmentId: { in: access.readableDepartmentIds } };
  if (!def.sharedWhen) return own;
  const shared: Prisma.RegisterEntryWhereInput = {
    status: { in: def.sharedWhen.statuses },
    ...(def.sharedWhen.field ? { data: { path: [def.sharedWhen.field.key], equals: def.sharedWhen.field.equals } } : {}),
  };
  return { OR: [own, shared] };
}
