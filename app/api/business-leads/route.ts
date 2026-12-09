import { NextResponse } from "next/server";
import { auth } from "../../../lib/auth";
import { getUserDepartments, hasDepartmentAccess } from "../../../lib/department-access";
import { parseLeadCreate } from "../../../lib/business-lead-validation";
import { hasPermission } from "../../../lib/permissions";
import { prisma } from "../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    if (!(await hasPermission(session.user.id, "business.leads.read"))) {
      return NextResponse.json({ error: "You do not have permission to read business leads." }, { status: 403 });
    }
    const [departments, canManage] = await Promise.all([
      getUserDepartments(session.user.id),
      hasPermission(session.user.id, "business.leads.manage"),
    ]);
    const leads = await prisma.businessLead.findMany({
      where: { departmentId: { in: departments.map((department) => department.id) } },
      include: { department: { select: { name: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: 200,
    });
    return NextResponse.json(
      { leads, canManage },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    console.error("Business lead list request failed.");
    return NextResponse.json({ error: "Business leads could not be loaded." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const [canRead, canManage] = await Promise.all([
      hasPermission(session.user.id, "business.leads.read"),
      hasPermission(session.user.id, "business.leads.manage"),
    ]);
    if (!canRead || !canManage) {
      return NextResponse.json({ error: "You do not have permission to manage business leads." }, { status: 403 });
    }
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "A valid JSON request body is required." }, { status: 400 });
    }
    const parsed = parseLeadCreate(body);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    if (!(await hasDepartmentAccess(session.user.id, parsed.value.departmentId))) {
      return NextResponse.json({ error: "You are not assigned to the selected department." }, { status: 403 });
    }
    const lead = await prisma.$transaction(async (tx) => {
      const created = await tx.businessLead.create({
        data: { ...parsed.value, createdByUserId: session.user.id },
        include: { department: { select: { name: true } } },
      });
      await tx.auditEvent.create({
        data: {
          entityType: "BusinessLead",
          entityId: created.id,
          action: "CREATE",
          actorUserId: session.user.id,
          actorLabel: session.user.name,
          summary: "Created business lead",
          changes: { departmentId: created.departmentId, status: created.status },
        },
      });
      return created;
    });
    return NextResponse.json({ lead }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch {
    console.error("Business lead creation failed.");
    return NextResponse.json({ error: "The business lead could not be saved." }, { status: 500 });
  }
}
