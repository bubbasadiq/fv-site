import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { NextResponse } from "next/server";
import { EMAIL_PATTERN, isObject, isStringArray, MIN_PASSWORD_LENGTH, NO_STORE, requireAdmin, temporaryPassword } from "@/lib/admin";
import { prisma } from "@/lib/prisma";
import { UUID_PATTERN } from "@/lib/registers/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const gate = await requireAdmin(request, ["system.users.read"]);
    if ("error" in gate) return gate.error;
    const [users, roles, departments] = await Promise.all([
      prisma.user.findMany({
        select: {
          id: true,
          name: true,
          email: true,
          active: true,
          createdAt: true,
          roles: { select: { role: { select: { code: true, name: true } } } },
          departments: { select: { department: { select: { id: true, name: true } } } },
          sessions: { select: { updatedAt: true }, orderBy: { updatedAt: "desc" }, take: 1 },
        },
        orderBy: [{ active: "desc" }, { name: "asc" }],
      }),
      prisma.role.findMany({ select: { code: true, name: true, description: true }, orderBy: { name: "asc" } }),
      prisma.department.findMany({ select: { id: true, code: true, name: true }, orderBy: { name: "asc" } }),
    ]);
    return NextResponse.json(
      {
        users: users.map((user) => ({
          id: user.id,
          name: user.name,
          email: user.email,
          active: user.active,
          createdAt: user.createdAt,
          lastActiveAt: user.sessions[0]?.updatedAt ?? null,
          roles: user.roles.map(({ role }) => role),
          departments: user.departments.map(({ department }) => department),
        })),
        roles,
        departments,
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error("Admin user list failed.", error);
    return NextResponse.json({ error: "Users could not be loaded." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const gate = await requireAdmin(request, ["system.users.read", "system.users.manage", "system.roles.manage"]);
    if ("error" in gate) return gate.error;
    const { session } = gate;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "A valid JSON request body is required." }, { status: 400 });
    }
    if (!isObject(body) || Object.keys(body).some((key) => !["name", "email", "password", "roleCodes", "departmentIds"].includes(key))) {
      return NextResponse.json({ error: "The request contains unsupported fields." }, { status: 400 });
    }
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!name || name.length > 160) return NextResponse.json({ error: "Name must be between 1 and 160 characters." }, { status: 400 });
    if (!EMAIL_PATTERN.test(email) || email.length > 254) return NextResponse.json({ error: "A valid email address is required." }, { status: 400 });
    if (body.password !== undefined && body.password !== null && body.password !== "" &&
      (typeof body.password !== "string" || body.password.length < MIN_PASSWORD_LENGTH || body.password.length > 128)) {
      return NextResponse.json({ error: `Passwords must be ${MIN_PASSWORD_LENGTH} to 128 characters.` }, { status: 400 });
    }
    if (!isStringArray(body.roleCodes, 13) || body.roleCodes.length === 0) {
      return NextResponse.json({ error: "Assign at least one role." }, { status: 400 });
    }
    if (!isStringArray(body.departmentIds) || body.departmentIds.some((id) => !UUID_PATTERN.test(id))) {
      return NextResponse.json({ error: "Departments must be a list of valid IDs." }, { status: 400 });
    }
    const roleCodes = [...new Set(body.roleCodes)];
    const departmentIds = [...new Set(body.departmentIds.map((id) => id.toLowerCase()))];
    const generated = typeof body.password === "string" && body.password ? null : temporaryPassword();
    const password = generated ?? (body.password as string);

    const [roles, departments, existing] = await Promise.all([
      prisma.role.findMany({ where: { code: { in: roleCodes } }, select: { id: true, code: true } }),
      prisma.department.findMany({ where: { id: { in: departmentIds } }, select: { id: true, name: true } }),
      prisma.user.findUnique({ where: { email }, select: { id: true } }),
    ]);
    if (roles.length !== roleCodes.length) return NextResponse.json({ error: "One or more roles do not exist." }, { status: 400 });
    if (departments.length !== departmentIds.length) return NextResponse.json({ error: "One or more departments do not exist." }, { status: 400 });
    if (existing) return NextResponse.json({ error: "An account with this email already exists." }, { status: 409 });

    const passwordHash = await hashPassword(password);
    const userId = randomUUID();
    await prisma.$transaction(async (tx) => {
      await tx.user.create({ data: { id: userId, name, email, emailVerified: true } });
      await tx.account.create({ data: { id: randomUUID(), accountId: userId, providerId: "credential", userId, password: passwordHash } });
      await tx.userRole.createMany({ data: roles.map((role) => ({ userId, roleId: role.id })) });
      if (departments.length) await tx.userDepartment.createMany({ data: departments.map((department) => ({ userId, departmentId: department.id })) });
      await tx.auditEvent.create({
        data: {
          entityType: "User",
          entityId: userId,
          action: "USER_CREATE",
          actorUserId: session.user.id,
          actorLabel: session.user.name,
          summary: `Created account for ${name} (${email})`,
          changes: { userId, email, roles: roleCodes, departments: departments.map((department) => department.name) },
        },
      });
    });
    return NextResponse.json(
      { user: { id: userId, name, email }, temporaryPassword: generated },
      { status: 201, headers: NO_STORE },
    );
  } catch (error) {
    console.error("Admin user creation failed.", error);
    return NextResponse.json({ error: "The account could not be created." }, { status: 500 });
  }
}
