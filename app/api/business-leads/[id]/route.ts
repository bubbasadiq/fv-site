import { NextResponse } from "next/server";
import { auth } from "../../../../lib/auth";
import { getUserDepartments } from "../../../../lib/department-access";
import { isLeadId, LEAD_TRANSITIONS, parseLeadUpdate } from "../../../../lib/business-lead-validation";
import { hasPermission } from "../../../../lib/permissions";
import { prisma } from "../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
class LeadConflict extends Error {}

export async function GET(request: Request, context: Context) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    if (!(await hasPermission(session.user.id, "business.leads.read"))) {
      return NextResponse.json({ error: "You do not have permission to read business leads." }, { status: 403 });
    }
    const { id } = await context.params;
    if (!isLeadId(id)) return NextResponse.json({ error: "Invalid lead ID." }, { status: 400 });
    const [departments, canManage] = await Promise.all([
      getUserDepartments(session.user.id),
      hasPermission(session.user.id, "business.leads.manage"),
    ]);
    const lead = await prisma.businessLead.findFirst({
      where: { id, departmentId: { in: departments.map((department) => department.id) } },
      include: { department: { select: { name: true } } },
    });
    if (!lead) return NextResponse.json({ error: "Business lead not found." }, { status: 404 });
    const auditEvents = await prisma.auditEvent.findMany({
      where: { entityType: "BusinessLead", entityId: id },
      select: { id: true, action: true, actorLabel: true, summary: true, changes: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    return NextResponse.json(
      { lead, auditEvents, canManage },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    console.error("Business lead detail request failed.");
    return NextResponse.json({ error: "Business lead details could not be loaded." }, { status: 500 });
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const [canRead, canManage, departments] = await Promise.all([
      hasPermission(session.user.id, "business.leads.read"),
      hasPermission(session.user.id, "business.leads.manage"),
      getUserDepartments(session.user.id),
    ]);
    if (!canRead || !canManage) {
      return NextResponse.json({ error: "You do not have permission to manage business leads." }, { status: 403 });
    }
    const { id } = await context.params;
    if (!isLeadId(id)) return NextResponse.json({ error: "Invalid lead ID." }, { status: 400 });
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "A valid JSON request body is required." }, { status: 400 });
    }
    const parsed = parseLeadUpdate(body);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const existing = await prisma.businessLead.findFirst({
      where: { id, departmentId: { in: departments.map((department) => department.id) } },
    });
    if (!existing) return NextResponse.json({ error: "Business lead not found." }, { status: 404 });
    const { version, ...data } = parsed.value;
    if (version !== existing.version) {
      return NextResponse.json({ error: "The lead changed. Reload before saving." }, { status: 409 });
    }
    if (data.status !== existing.status && !LEAD_TRANSITIONS[existing.status].includes(data.status)) {
      return NextResponse.json({ error: `A lead cannot move from ${existing.status} to ${data.status}.` }, { status: 409 });
    }
    const lead = await prisma.$transaction(async (tx) => {
      const updated = await tx.businessLead.updateMany({
        where: {
          id,
          version,
          department: { members: { some: { userId: session.user.id } } },
        },
        data: { ...data, version: { increment: 1 } },
      });
      if (updated.count !== 1) throw new LeadConflict();
      const saved = await tx.businessLead.findUniqueOrThrow({
        where: { id },
        include: { department: { select: { name: true } } },
      });
      const changedFields = (["organisation", "contactName", "contactEmail", "contactPhone", "notes", "followUpDate", "status"] as const)
        .filter((field) => {
          const before = existing[field];
          const after = saved[field];
          return (before instanceof Date ? before.toISOString() : before) !== (after instanceof Date ? after.toISOString() : after);
        });
      const values: Record<string, { from: string | null; to: string | null }> = {};
      for (const field of changedFields) {
        const before = existing[field];
        const after = saved[field];
        values[field] = {
          from: before instanceof Date ? before.toISOString().slice(0, 10) : before,
          to: after instanceof Date ? after.toISOString().slice(0, 10) : after,
        };
      }
      await tx.auditEvent.create({
        data: {
          entityType: "BusinessLead",
          entityId: saved.id,
          action: existing.status === saved.status ? "UPDATE" : "STATUS_CHANGE",
          actorUserId: session.user.id,
          actorLabel: session.user.name,
          summary: "Updated business lead",
          changes: { fields: changedFields, values, version: saved.version },
        },
      });
      return saved;
    });
    return NextResponse.json({ lead }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof LeadConflict) {
      return NextResponse.json({ error: "The lead or your department access changed. Reload and retry." }, { status: 409 });
    }
    console.error("Business lead update failed.");
    return NextResponse.json({ error: "The business lead could not be updated." }, { status: 500 });
  }
}
