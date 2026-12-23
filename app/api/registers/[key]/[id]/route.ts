import { NextResponse } from "next/server";
import { postRecordEvent } from "@/lib/messages/service";
import { applyTransitionEffects, EffectConflict } from "@/lib/registers/effects";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getRegister } from "@/lib/registers/definitions";
import {
  editBlockReason,
  offeredTransitions,
  transitionBlockReason,
  ENTRY_SELECT,
  getRegisterAccess, readScope,
  lockRegister,
  NO_STORE,
  resolveRefLabels,
  verifyPeople,
  verifyRefs,
  verifyUnique,
} from "@/lib/registers/server";
import { isObject, parseEntryInput, systemValues, UUID_PATTERN } from "@/lib/registers/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ key: string; id: string }> };
class Conflict extends Error {}

async function load(request: Request, context: Context) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return { error: NextResponse.json({ error: "Authentication required." }, { status: 401 }) };
  const { key, id } = await context.params;
  const def = getRegister(key);
  if (!def) return { error: NextResponse.json({ error: "Register not found." }, { status: 404 }) };
  if (!UUID_PATTERN.test(id)) return { error: NextResponse.json({ error: "Invalid record ID." }, { status: 400 }) };
  const access = await getRegisterAccess(session.user.id, def);
  if (!access.canRead) return { error: NextResponse.json({ error: "You do not have access to this register." }, { status: 403 }) };
  const entry = await prisma.registerEntry.findFirst({
    where: { id, registerKey: def.key, ...readScope(def, access) },
    select: ENTRY_SELECT,
  });
  if (!entry) return { error: NextResponse.json({ error: "Record not found." }, { status: 404 }) };
  return { session, def, access, entry };
}

export async function GET(request: Request, context: Context) {
  try {
    const loaded = await load(request, context);
    if ("error" in loaded) return loaded.error;
    const { session, def, access, entry } = loaded;
    const [auditEvents, attachments, refLabels] = await Promise.all([
      prisma.auditEvent.findMany({
        where: { entityType: "RegisterEntry", entityId: entry.id },
        select: { id: true, action: true, actorLabel: true, summary: true, changes: true, createdAt: true },
        orderBy: { createdAt: "desc" },
        take: 100,
      }),
      prisma.registerAttachment.findMany({
        where: { entryId: entry.id },
        select: { id: true, originalFilename: true, contentType: true, sizeBytes: true, createdAt: true, uploadedBy: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
      }),
      resolveRefLabels(def, [entry]),
    ]);
    return NextResponse.json(
      {
        entry: {
          ...entry,
          canEdit: editBlockReason(access, def, entry, session.user.id) === null,
          editReason: editBlockReason(access, def, entry, session.user.id),
          canAttach: Boolean(def.attachments) && access.memberDepartmentIds.includes(entry.departmentId) && (access.canManage || (access.canCreate && entry.createdByUserId === session.user.id)),
          transitions: offeredTransitions(access, def, entry, session.user.id),
        },
        auditEvents,
        attachments,
        refLabels,
      },
      { headers: NO_STORE },
    );
  } catch (error) {
    console.error("Register detail failed.", error);
    return NextResponse.json({ error: "The record could not be loaded." }, { status: 500 });
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    const loaded = await load(request, context);
    if ("error" in loaded) return loaded.error;
    const { session, def, access, entry } = loaded;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "A valid JSON request body is required." }, { status: 400 });
    }
    if (!isObject(body) || typeof body.version !== "number" || !Number.isSafeInteger(body.version) || body.version < 1) {
      return NextResponse.json({ error: "A record version is required." }, { status: 400 });
    }
    const version = body.version;

    if (body.action === "update") {
      if (Object.keys(body).some((key) => !["action", "version", "title", "data"].includes(key))) {
        return NextResponse.json({ error: "The request contains unsupported fields." }, { status: 400 });
      }
      const editReason = editBlockReason(access, def, entry, session.user.id);
      if (editReason) return NextResponse.json({ error: editReason }, { status: 403 });
      const parsed = parseEntryInput(def, body.title, body.data);
      if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
      const refError = (await verifyRefs(def, entry.departmentId, parsed.value.data)) ?? (await verifyPeople(def, entry.departmentId, parsed.value.data));
      if (refError) return NextResponse.json({ error: refError }, { status: 400 });

      const saved = await prisma.$transaction(async (tx) => {
        await lockRegister(tx, def);
        const duplicate = await verifyUnique(tx, def, parsed.value.data, entry.id);
        if (duplicate) throw new Conflict(duplicate);
        const changed = await tx.registerEntry.updateMany({
          where: { id: entry.id, version, status: entry.status },
          data: { title: parsed.value.title, data: { ...parsed.value.data, ...systemValues(def, entry.data) }, version: { increment: 1 } },
        });
        if (changed.count !== 1) throw new Conflict("This record changed. Reload before saving.");
        await tx.auditEvent.create({
          data: {
            entityType: "RegisterEntry",
            entityId: entry.id,
            action: "UPDATE",
            actorUserId: session.user.id,
            actorLabel: session.user.name,
            summary: `Updated ${def.noun} ${entry.reference}`,
            changes: {
              registerKey: def.key,
              before: { title: entry.title, data: entry.data as object },
              after: { title: parsed.value.title, data: parsed.value.data },
            },
          },
        });
        return tx.registerEntry.findUniqueOrThrow({ where: { id: entry.id }, select: ENTRY_SELECT });
      });
      return NextResponse.json({ entry: saved }, { headers: NO_STORE });
    }

    if (body.action === "transition") {
      if (Object.keys(body).some((key) => !["action", "version", "status", "note"].includes(key))) {
        return NextResponse.json({ error: "The request contains unsupported fields." }, { status: 400 });
      }
      const transition = (def.transitions[entry.status] ?? []).find((item) => item.to === body.status);
      if (!transition) return NextResponse.json({ error: "That status change is not allowed." }, { status: 400 });
      const blocked = transitionBlockReason(access, def, transition, entry, session.user.id);
      if (blocked) return NextResponse.json({ error: blocked }, { status: 403 });
      if (body.note !== undefined && body.note !== null && (typeof body.note !== "string" || body.note.trim().length > 1000)) {
        return NextResponse.json({ error: "Notes must be 1,000 characters or fewer." }, { status: 400 });
      }
      const note = typeof body.note === "string" ? body.note.trim() || null : null;
      if (transition.requireNote && !note) {
        return NextResponse.json({ error: "A note is required for this change." }, { status: 400 });
      }
      const nextData = transition.noteField && note
        ? { ...(entry.data as Record<string, unknown>), [transition.noteField]: note.slice(0, 5000) }
        : (entry.data as Record<string, unknown>);
      const guard = def.guards?.[transition.to]?.(nextData);
      if (guard) return NextResponse.json({ error: guard }, { status: 400 });

      const saved = await prisma.$transaction(async (tx) => {
        const finalData = await applyTransitionEffects(tx, def, entry, transition, nextData, { id: session.user.id, name: session.user.name });
        const dataChanged = finalData !== nextData || Boolean(transition.noteField);
        const changed = await tx.registerEntry.updateMany({
          where: { id: entry.id, version, status: entry.status },
          data: { status: transition.to, version: { increment: 1 }, ...(dataChanged ? { data: finalData as object } : {}) },
        });
        if (changed.count !== 1) throw new Conflict("This record changed. Reload before retrying.");
        await tx.auditEvent.create({
          data: {
            entityType: "RegisterEntry",
            entityId: entry.id,
            action: "STATUS_CHANGE",
            actorUserId: session.user.id,
            actorLabel: session.user.name,
            summary: `${transition.label}: ${def.noun} ${entry.reference}`,
            changes: { registerKey: def.key, from: entry.status, to: transition.to, note },
          },
        });
        if (def.key === "subcontract.claims") await postRecordEvent(tx, "SUBCONTRACT_CLAIM", entry.id, `${session.user.name}: ${transition.label.toLowerCase()}${note ? `, ${note}` : ""}`);
        return tx.registerEntry.findUniqueOrThrow({ where: { id: entry.id }, select: ENTRY_SELECT });
      });
      return NextResponse.json({ entry: saved }, { headers: NO_STORE });
    }

    return NextResponse.json({ error: "Unsupported action." }, { status: 400 });
  } catch (error) {
    if (error instanceof Conflict || error instanceof EffectConflict) return NextResponse.json({ error: error.message }, { status: 409 });
    console.error("Register update failed.", error);
    return NextResponse.json({ error: "The record could not be updated." }, { status: 500 });
  }
}
