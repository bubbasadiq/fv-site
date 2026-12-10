import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getRegister } from "@/lib/registers/definitions";
import { getRegisterAccess, readScope } from "@/lib/registers/server";
import { UUID_PATTERN } from "@/lib/registers/validation";
import { contentDisposition } from "@/lib/storage/multipart";
import { OFFICE_TYPES, readPrivateDocument } from "@/lib/storage/vehicle-documents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp", ...Object.values(OFFICE_TYPES)]);

type Context = { params: Promise<{ key: string; id: string; attachmentId: string }> };

export async function GET(request: Request, context: Context) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const { key, id, attachmentId } = await context.params;
    const def = getRegister(key);
    if (!def || !def.attachments) return NextResponse.json({ error: "File not found." }, { status: 404 });
    if (!UUID_PATTERN.test(id) || !UUID_PATTERN.test(attachmentId)) {
      return NextResponse.json({ error: "Invalid file ID." }, { status: 400 });
    }
    const access = await getRegisterAccess(session.user.id, def);
    if (!access.canRead) return NextResponse.json({ error: "You do not have access to this register." }, { status: 403 });

    const attachment = await prisma.registerAttachment.findFirst({
      where: {
        id: attachmentId,
        entry: { id, registerKey: def.key, ...readScope(def, access) },
      },
      select: { id: true, originalFilename: true, storageKey: true, contentType: true, sizeBytes: true, entry: { select: { id: true, reference: true } } },
    });
    if (!attachment || !ALLOWED.has(attachment.contentType)) {
      return NextResponse.json({ error: "File not found." }, { status: 404 });
    }
    const bytes = await readPrivateDocument(attachment.storageKey);
    if (bytes.byteLength !== attachment.sizeBytes) {
      console.error("Attachment size does not match its metadata.");
      return NextResponse.json({ error: "The stored file failed an integrity check." }, { status: 500 });
    }
    await prisma.auditEvent.create({
      data: {
        entityType: "RegisterEntry",
        entityId: attachment.entry.id,
        action: "DOWNLOAD_FILE",
        actorUserId: session.user.id,
        actorLabel: session.user.name,
        summary: `Downloaded ${attachment.originalFilename} from ${attachment.entry.reference}`,
        changes: { attachmentId: attachment.id },
      },
    });
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": attachment.contentType,
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition": contentDisposition(attachment.originalFilename),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("Attachment download failed.", error);
    return NextResponse.json({ error: "The file could not be downloaded." }, { status: 500 });
  }
}
