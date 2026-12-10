import "server-only";

import { randomUUID } from "node:crypto";
import type { Prisma } from "@/app/generated/prisma/client";
import { auth } from "@/lib/auth";
import { getScopedDepartmentIds, getUserDepartments } from "@/lib/department-access";
import { hasPermission } from "@/lib/permissions";
import { NextResponse } from "next/server";

export const NO_STORE = { "Cache-Control": "private, no-store" };
export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const CATEGORIES = ["CEMENT_AGGREGATES", "STEEL", "BLOCKS_BRICKS", "TIMBER", "PLUMBING", "ELECTRICAL", "FINISHES", "PPE", "TOOLS", "FUEL_LUBRICANTS", "CONSUMABLES", "OTHER"] as const;
export const MAX_QUANTITY = 10_000_000;

export class InventoryConflict extends Error {}

type Tx = Prisma.TransactionClient;
type Session = NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>;

export type InventoryAccess = {
  canRead: boolean;
  canManage: boolean;
  canRequest: boolean;
  canApprove: boolean;
  memberDepartmentIds: string[];
  readableDepartmentIds: string[];
};

export async function getInventoryAccess(userId: string): Promise<InventoryAccess> {
  const [canRead, canManage, canRequest, canApprove, members, readable] = await Promise.all([
    hasPermission(userId, "inventory.read"),
    hasPermission(userId, "inventory.manage"),
    hasPermission(userId, "inventory.request"),
    hasPermission(userId, "inventory.approve"),
    getUserDepartments(userId),
    getScopedDepartmentIds(userId),
  ]);
  return { canRead, canManage, canRequest, canApprove, memberDepartmentIds: members.map((d) => d.id), readableDepartmentIds: readable };
}

/** Authenticates and loads inventory access; rejects users without inventory.read. */
export async function requireInventory(
  request: Request,
): Promise<{ session: Session; access: InventoryAccess } | { error: NextResponse }> {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return { error: NextResponse.json({ error: "Authentication required." }, { status: 401 }) };
  const access = await getInventoryAccess(session.user.id);
  if (!access.canRead) return { error: NextResponse.json({ error: "You do not have access to inventory." }, { status: 403 }) };
  return { session, access };
}

export async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    return typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function makeReference(prefix: string): string {
  const stamp = new Date().toISOString().slice(2, 7).replace("-", "");
  return `${prefix}-${stamp}-${randomUUID().slice(0, 8).toUpperCase()}`;
}

export function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= max ? trimmed : null;
}

export function optionalText(value: unknown, max: number): { ok: boolean; value: string | null } {
  if (value === undefined || value === null || value === "") return { ok: true, value: null };
  if (typeof value !== "string" || value.trim().length > max) return { ok: false, value: null };
  return { ok: true, value: value.trim() || null };
}

export function positiveQuantity(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= MAX_QUANTITY ? value : null;
}

export type LineInput = { itemId: string; quantity: number };

/** Parses [{itemId, quantity}] lines; rejects duplicates and invalid quantities. */
export function parseLines(value: unknown, max = 100): LineInput[] | string {
  if (!Array.isArray(value) || value.length === 0 || value.length > max) return `Provide between 1 and ${max} lines.`;
  const seen = new Set<string>();
  const lines: LineInput[] = [];
  for (const line of value) {
    if (typeof line !== "object" || line === null) return "Each line needs an item and a quantity.";
    const { itemId, quantity } = line as Record<string, unknown>;
    if (typeof itemId !== "string" || !UUID_PATTERN.test(itemId)) return "Each line needs a valid item.";
    const qty = positiveQuantity(quantity);
    if (qty === null) return "Quantities must be whole numbers greater than zero.";
    const id = itemId.toLowerCase();
    if (seen.has(id)) return "Each item can appear only once.";
    seen.add(id);
    lines.push({ itemId: id, quantity: qty });
  }
  return lines;
}

/**
 * Locks the item rows for the rest of the transaction so concurrent movements
 * on the same items serialise and balances cannot be double-spent.
 */
export async function lockItems(tx: Tx, itemIds: string[]): Promise<void> {
  const ids = [...new Set(itemIds)].sort();
  for (const id of ids) {
    await tx.$queryRaw`SELECT id FROM "InventoryItem" WHERE id = ${id}::uuid FOR UPDATE`;
  }
}

/** Current balance per item at one location. */
export async function balancesAt(tx: Tx, locationId: string, itemIds: string[]): Promise<Map<string, number>> {
  const rows = await tx.stockMovement.groupBy({
    by: ["itemId"],
    where: { locationId, itemId: { in: itemIds } },
    _sum: { quantity: true },
  });
  return new Map(rows.map((row) => [row.itemId, row._sum.quantity ?? 0]));
}

export async function audit(
  tx: Tx,
  session: Session,
  entityType: string,
  entityId: string,
  action: string,
  summary: string,
  changes: Prisma.InputJsonValue,
) {
  await tx.auditEvent.create({
    data: { entityType, entityId, action, actorUserId: session.user.id, actorLabel: session.user.name, summary, changes },
  });
}
