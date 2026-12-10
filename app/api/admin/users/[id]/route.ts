import { hashPassword } from "better-auth/crypto";
import { NextResponse } from "next/server";
import { isObject, isStringArray, MIN_PASSWORD_LENGTH, NO_STORE, requireAdmin, temporaryPassword } from "@/lib/admin";
import { prisma } from "@/lib/prisma";
import { UUID_PATTERN } from "@/lib/registers/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };
class AdminConflict extends Error {}

/** Throws if the change would leave no active account holding SYSTEM_ADMIN. */
async function assertAdminRemains(tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) {
  const remaining = await tx.userRole.count({ where: { role: { code: "SYSTEM_ADMIN" }, user: { active: true } } });
  if (remaining < 1) throw new AdminConflict("At least one active System Administrator must remain.");
}

export async function PATCH(request: Request, context: Context) {
  try {
    const { id } = await context.params;
    if (!UUID_PATTERN.test(id)) return NextResponse.json({ error: "Invalid user ID." }, { status: 400 });

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "A valid JSON request body is required." }, { status: 400 });
    }
    if (!isObject(body) || typeof body.action !== "string") {
      return NextResponse.json({ error: "An action is required." }, { status: 400 });
    }
    const action = body.action;
    const needed = action === "setRoles" ? ["system.users.read", "system.roles.manage"] : ["system.users.read", "system.users.manage"];
    const gate = await requireAdmin(request, needed);
    if ("error" in gate) return gate.error;
    const { session } = gate;

    const user = await prisma.user.findUnique({
      where: { id },
      select: { id: true, name: true, email: true, active: true, roles: { select: { role: { select: { code: true } } } }, departments: { select: { departmentId: true } } },
    });
    if (!user) return NextResponse.json({ error: "User not found." }, { status: 404 });
    const self = user.id === session.user.id;
    const audit = (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0], auditAction: string, summary: string, changes: object) =>
      tx.auditEvent.create({ data: { entityType: "User", entityId: user.id, action: auditAction, actorUserId: session.user.id, actorLabel: session.user.name, summary, changes } });

    switch (action) {
      case "update": {
        const name = typeof body.name === "string" ? body.name.trim() : "";
        if (!name || name.length > 160) return NextResponse.json({ error: "Name must be between 1 and 160 characters." }, { status: 400 });
        await prisma.$transaction(async (tx) => {
          await tx.user.update({ where: { id: user.id }, data: { name } });
          await audit(tx, "USER_UPDATE", `Renamed ${user.email}`, { before: { name: user.name }, after: { name } });
        });
        return NextResponse.json({ ok: true }, { headers: NO_STORE });
      }

      case "setRoles": {
        if (!isStringArray(body.roleCodes, 13) || body.roleCodes.length === 0) {
          return NextResponse.json({ error: "Assign at least one role." }, { status: 400 });
        }
        const roleCodes = [...new Set(body.roleCodes)];
        const roles = await prisma.role.findMany({ where: { code: { in: roleCodes } }, select: { id: true, code: true } });
        if (roles.length !== roleCodes.length) return NextResponse.json({ error: "One or more roles do not exist." }, { status: 400 });
        if (self && !roleCodes.includes("SYSTEM_ADMIN")) {
          return NextResponse.json({ error: "You cannot remove your own System Administrator role." }, { status: 400 });
        }
        const before = user.roles.map(({ role }) => role.code);
        await prisma.$transaction(async (tx) => {
          await tx.userRole.deleteMany({ where: { userId: user.id } });
          await tx.userRole.createMany({ data: roles.map((role) => ({ userId: user.id, roleId: role.id })) });
          await assertAdminRemains(tx);
          await audit(tx, "USER_ROLES", `Changed roles for ${user.email}`, { before, after: roleCodes });
        });
        return NextResponse.json({ ok: true }, { headers: NO_STORE });
      }

      case "setDepartments": {
        if (!isStringArray(body.departmentIds) || body.departmentIds.some((value) => !UUID_PATTERN.test(value))) {
          return NextResponse.json({ error: "Departments must be a list of valid IDs." }, { status: 400 });
        }
        const departmentIds = [...new Set(body.departmentIds.map((value) => value.toLowerCase()))];
        const departments = await prisma.department.findMany({ where: { id: { in: departmentIds } }, select: { id: true, name: true } });
        if (departments.length !== departmentIds.length) return NextResponse.json({ error: "One or more departments do not exist." }, { status: 400 });
        await prisma.$transaction(async (tx) => {
          await tx.userDepartment.deleteMany({ where: { userId: user.id, departmentId: { notIn: departmentIds } } });
          for (const departmentId of departmentIds) {
            await tx.userDepartment.upsert({
              where: { userId_departmentId: { userId: user.id, departmentId } },
              create: { userId: user.id, departmentId },
              update: {},
            });
          }
          await audit(tx, "USER_DEPARTMENTS", `Changed departments for ${user.email}`, {
            before: user.departments.map((membership) => membership.departmentId),
            after: departmentIds,
          });
        });
        return NextResponse.json({ ok: true }, { headers: NO_STORE });
      }

      case "deactivate":
      case "reactivate": {
        const active = action === "reactivate";
        if (self && !active) return NextResponse.json({ error: "You cannot deactivate your own account." }, { status: 400 });
        if (user.active === active) return NextResponse.json({ ok: true }, { headers: NO_STORE });
        await prisma.$transaction(async (tx) => {
          await tx.user.update({ where: { id: user.id }, data: { active } });
          if (!active) {
            await tx.session.deleteMany({ where: { userId: user.id } });
            await assertAdminRemains(tx);
          }
          await audit(tx, active ? "USER_REACTIVATE" : "USER_DEACTIVATE", `${active ? "Reactivated" : "Deactivated"} ${user.email}`, { active });
        });
        return NextResponse.json({ ok: true }, { headers: NO_STORE });
      }

      case "resetPassword": {
        if (body.password !== undefined && body.password !== null && body.password !== "" &&
          (typeof body.password !== "string" || body.password.length < MIN_PASSWORD_LENGTH || body.password.length > 128)) {
          return NextResponse.json({ error: `Passwords must be ${MIN_PASSWORD_LENGTH} to 128 characters.` }, { status: 400 });
        }
        const generated = typeof body.password === "string" && body.password ? null : temporaryPassword();
        const passwordHash = await hashPassword(generated ?? (body.password as string));
        await prisma.$transaction(async (tx) => {
          const updated = await tx.account.updateMany({ where: { userId: user.id, providerId: "credential" }, data: { password: passwordHash } });
          if (updated.count !== 1) throw new AdminConflict("This account has no password sign-in to reset.");
          if (!self) await tx.session.deleteMany({ where: { userId: user.id } });
          await audit(tx, "USER_PASSWORD_RESET", `Reset password for ${user.email}`, { sessionsRevoked: !self });
        });
        return NextResponse.json({ ok: true, temporaryPassword: generated }, { headers: NO_STORE });
      }

      default:
        return NextResponse.json({ error: "Unsupported action." }, { status: 400 });
    }
  } catch (error) {
    if (error instanceof AdminConflict) return NextResponse.json({ error: error.message }, { status: 409 });
    console.error("Admin user update failed.", error);
    return NextResponse.json({ error: "The account could not be updated." }, { status: 500 });
  }
}
