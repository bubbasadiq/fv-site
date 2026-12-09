import "server-only";

import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";

export const NO_STORE = { "Cache-Control": "private, no-store" };
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_PASSWORD_LENGTH = 12;

type Session = NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>;

/** Resolves the session and checks every listed permission. */
export async function requireAdmin(
  request: Request,
  permissions: string[],
): Promise<{ session: Session } | { error: NextResponse }> {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return { error: NextResponse.json({ error: "Authentication required." }, { status: 401 }) };
  const checks = await Promise.all(permissions.map((code) => hasPermission(session.user.id, code)));
  if (checks.some((allowed) => !allowed)) {
    return { error: NextResponse.json({ error: "You do not have permission for this administration task." }, { status: 403 }) };
  }
  return { session };
}

/** Readable temporary password, shown to the administrator once. */
export function temporaryPassword(): string {
  return `Fv-${randomBytes(12).toString("base64url")}`;
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isStringArray(value: unknown, max = 50): value is string[] {
  return Array.isArray(value) && value.length <= max && value.every((item) => typeof item === "string");
}
