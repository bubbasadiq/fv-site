import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getRegister } from "@/lib/registers/definitions";
import {
  createBlockReason,
  editBlockReason,
  offeredTransitions,
  ENTRY_SELECT,
  getRegisterAccess,
  lockRegister,
  NO_STORE,
  resolveRefLabels,
  verifyPeople,
  verifyRefs,
  verifyUnique,
} from "@/lib/registers/server";
import { generateReference, isObject, parseEntryInput, UUID_PATTERN } from "@/lib/registers/validation";

export const runtime = "nodejs";
class DuplicateValue extends Error {}
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ key: string }> };

export async function GET(request: Request, context: Context) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const def = getRegister((await context.params).key);
    if (!def) return NextResponse.json({ error: "Register not found." }, { status: 404 });

    const access = await getRegisterAccess(session.user.id, def);
    if (!access.canRead) return NextResponse.json({ error: "You do not have access to this register." }, { status: 403 });

    const url = new URL(request.url);
    const status = url.searchParams.get("status");
    const entries = await prisma.registerEntry.findMany({
      where: {
        registerKey: def.key,
        departmentId: { in: access.readableDepartmentIds },
        ...(status && def.statuses.includes(status) ? { status } : {}),
      },
      select: ENTRY_SELECT,
      orderBy: [{ createdAt: "desc" }, { reference: "asc" }],
      take: 500,
    });
    const refLabels = await resolveRefLabels(def, entries);
    const departments = await prisma.department.findMany({
      where: { id: { in: access.memberDepartmentIds } },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    });

    return NextResponse.json(
      {
        entries: entries.map((entry) => {
          const editReason = editBlockReason(access, def, entry, session.user.id);
          return { ...entry, canEdit: editReason === null, editReason, transitions: offeredTransitions(access, def, entry, session.user.id) };
        }),
        refLabels,
        departments,
        canCreate: createBlockReason(access, def) === null,
        createReason: createBlockReason(access, def),
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error("Register list failed.", error);
    return NextResponse.json({ error: "Records could not be loaded." }, { status: 500 });
  }
}

export async function POST(request: Request, context: Context) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const def = getRegister((await context.params).key);
    if (!def) return NextResponse.json({ error: "Register not found." }, { status: 404 });

    const access = await getRegisterAccess(session.user.id, def);
    if (!access.canRead || !access.canCreate) {
      return NextResponse.json({ error: `You cannot create a ${def.noun}.` }, { status: 403 });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "A valid JSON request body is required." }, { status: 400 });
    }
    if (!isObject(body) || Object.keys(body).some((key) => !["departmentId", "title", "data"].includes(key))) {
      return NextResponse.json({ error: "The request contains unsupported fields." }, { status: 400 });
    }
    if (typeof body.departmentId !== "string" || !UUID_PATTERN.test(body.departmentId)) {
      return NextResponse.json({ error: "A valid department is required." }, { status: 400 });
    }
    const departmentId = body.departmentId.toLowerCase();
    if (!access.memberDepartmentIds.includes(departmentId)) {
      return NextResponse.json({ error: "You are not assigned to the selected department." }, { status: 403 });
    }

    const parsed = parseEntryInput(def, body.title, body.data);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const refError = (await verifyRefs(def, departmentId, parsed.value.data)) ?? (await verifyPeople(def, departmentId, parsed.value.data));
    if (refError) return NextResponse.json({ error: refError }, { status: 400 });

    const reference = generateReference(def.prefix, randomUUID());
    const entry = await prisma.$transaction(async (tx) => {
      await lockRegister(tx, def);
      const duplicate = await verifyUnique(tx, def, parsed.value.data);
      if (duplicate) throw new DuplicateValue(duplicate);
      const created = await tx.registerEntry.create({
        data: {
          registerKey: def.key,
          reference,
          title: parsed.value.title,
          status: def.initialStatus,
          data: parsed.value.data,
          departmentId,
          createdByUserId: session.user.id,
        },
        select: ENTRY_SELECT,
      });
      await tx.auditEvent.create({
        data: {
          entityType: "RegisterEntry",
          entityId: created.id,
          action: "CREATE",
          actorUserId: session.user.id,
          actorLabel: session.user.name,
          summary: `Created ${def.noun} ${reference}`,
          changes: { registerKey: def.key, after: { title: created.title, status: created.status, data: parsed.value.data } },
        },
      });
      return created;
    });

    return NextResponse.json({ entry }, { status: 201, headers: NO_STORE });
  } catch (error) {
    if (error instanceof DuplicateValue) return NextResponse.json({ error: error.message }, { status: 409 });
    console.error("Register create failed.", error);
    return NextResponse.json({ error: "The record could not be saved." }, { status: 500 });
  }
}
