import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getRegister } from "@/lib/registers/definitions";
import { getRegisterAccess, NO_STORE } from "@/lib/registers/server";
import { UUID_PATTERN } from "@/lib/registers/validation";
import { readBoundedFormData, safeOriginalFilename, sameOriginRequest } from "@/lib/storage/multipart";
import {
  MAX_DOCUMENT_SIZE,
  removePrivateDocument,
  savePrivateDocument,
  verifyAttachmentSignature,
} from "@/lib/storage/vehicle-documents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_ATTACHMENTS_PER_ENTRY = 25;

type Context = { params: Promise<{ key: string; id: string }> };

export async function POST(request: Request, context: Context) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { key, id } = await context.params;
  const def = getRegister(key);
  if (!def || !def.attachments) return NextResponse.json({ error: "Attachments are not available here." }, { status: 404 });
  if (!UUID_PATTERN.test(id)) return NextResponse.json({ error: "Invalid record ID." }, { status: 400 });
  if (!sameOriginRequest(request)) return NextResponse.json({ error: "Request origin could not be verified." }, { status: 403 });

  const access = await getRegisterAccess(session.user.id, def);
  const entry = await prisma.registerEntry.findFirst({
    where: { id, registerKey: def.key, departmentId: { in: access.memberDepartmentIds } },
    select: { id: true, reference: true, createdByUserId: true, _count: { select: { attachments: true } } },
  });
  if (!access.canRead || !entry) return NextResponse.json({ error: "Record not found." }, { status: 404 });
  if (!(access.canManage || (access.canCreate && entry.createdByUserId === session.user.id))) {
    return NextResponse.json({ error: "You cannot attach files to this record." }, { status: 403 });
  }
  if (entry._count.attachments >= MAX_ATTACHMENTS_PER_ENTRY) {
    return NextResponse.json({ error: `A record can hold at most ${MAX_ATTACHMENTS_PER_ENTRY} files.` }, { status: 400 });
  }

  const form = await readBoundedFormData(request);
  if (!form.ok) return NextResponse.json({ error: form.error }, { status: form.status });
  const file = form.formData.get("file");
  if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: "Choose a non-empty file." }, { status: 400 });
  if (file.size > MAX_DOCUMENT_SIZE) return NextResponse.json({ error: "Files must be 10 MB or smaller." }, { status: 413 });

  let storageKey: string | null = null;
  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    const verified = verifyAttachmentSignature(bytes);
    if (!verified) {
      return NextResponse.json({ error: "Upload a PDF, Word, Excel, PowerPoint, JPEG, PNG or WEBP file. Macro-enabled Office files are not accepted." }, { status: 415 });
    }
    storageKey = await savePrivateDocument(bytes, verified.extension);
    const originalFilename = safeOriginalFilename(file.name);
    const attachment = await prisma.$transaction(async (tx) => {
      const created = await tx.registerAttachment.create({
        data: {
          entryId: entry.id,
          originalFilename,
          storageKey: storageKey!,
          contentType: verified.contentType,
          sizeBytes: bytes.length,
          uploadedByUserId: session.user.id,
        },
        select: { id: true, originalFilename: true, contentType: true, sizeBytes: true, createdAt: true },
      });
      await tx.auditEvent.create({
        data: {
          entityType: "RegisterEntry",
          entityId: entry.id,
          action: "ATTACH_FILE",
          actorUserId: session.user.id,
          actorLabel: session.user.name,
          summary: `Attached ${originalFilename} to ${entry.reference}`,
          changes: { attachmentId: created.id, filename: originalFilename, sizeBytes: bytes.length, contentType: verified.contentType },
        },
      });
      return created;
    });
    return NextResponse.json({ attachment }, { status: 201, headers: NO_STORE });
  } catch (error) {
    if (storageKey) {
      try {
        await removePrivateDocument(storageKey);
      } catch {
        console.error("Failed to clean up an uncommitted attachment file.");
      }
    }
    console.error("Attachment upload failed.", error);
    return NextResponse.json({ error: "The file could not be saved. Check storage configuration." }, { status: 500 });
  }
}
