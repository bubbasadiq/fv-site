import { NextResponse } from "next/server";
import { auth } from "../../../../../lib/auth";
import { getScopedDepartmentIds } from "../../../../../lib/department-access";
import { hasPermission } from "../../../../../lib/permissions";
import {
  readPrivateDocument,
} from "../../../../../lib/vehicle-document-storage";
import { prisma } from "../../../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ALLOWED_CONTENT_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(request: Request, context: RouteContext) {
  try {
    const session = await auth.api.getSession({
      headers: request.headers,
    });

    if (!session) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      );
    }

    if (!(await hasPermission(session.user.id, "logistics.documents.read"))) {
      return NextResponse.json(
        { error: "You do not have permission to download vehicle documents." },
        { status: 403 },
      );
    }

    const { id } = await context.params;

    if (!UUID_PATTERN.test(id)) {
      return NextResponse.json(
        { error: "Invalid document ID." },
        { status: 400 },
      );
    }

    const departmentIds = await getScopedDepartmentIds(
      session.user.id,
      "logistics.documents.read.all",
    );
    const document = await prisma.vehicleDocument.findFirst({
      where: {
        id,
        departmentId: { in: departmentIds },
      },
      select: {
        id: true,
        vehicleRef: true,
        documentType: true,
        originalFilename: true,
        storageKey: true,
        contentType: true,
        sizeBytes: true,
      },
    });

    if (!document || !document.storageKey) {
      return NextResponse.json(
        { error: "Document not found." },
        { status: 404 },
      );
    }

    if (
      !document.contentType ||
      !ALLOWED_CONTENT_TYPES.has(document.contentType)
    ) {
      return NextResponse.json(
        { error: "Document content type is invalid." },
        { status: 500 },
      );
    }

    const bytes = await readPrivateDocument(document.storageKey);

    if (
      document.sizeBytes !== null &&
      bytes.byteLength !== document.sizeBytes
    ) {
      console.error("Vehicle document size does not match its metadata.");
      return NextResponse.json(
        { error: "The stored document failed an integrity check." },
        { status: 500 },
      );
    }

    await prisma.auditEvent.create({
      data: {
        entityType: "VehicleDocument",
        entityId: document.id,
        action: "DOWNLOAD_FILE",
        actorUserId: session.user.id,
        actorLabel: session.user.name,
        summary: `Downloaded ${document.documentType} for vehicle ${document.vehicleRef}`,
        changes: {
          vehicleRef: document.vehicleRef,
          documentType: document.documentType,
          filename: document.originalFilename,
        },
      },
    });

    const filename = (document.originalFilename || "document")
      .replace(/[\r\n"]/g, "_");

    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": document.contentType,
        "Content-Length": String(bytes.byteLength),
        "Content-Disposition":
          `attachment; filename="${filename.replace(/[^\x20-\x7E]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json(
      { error: "The document could not be downloaded." },
      { status: 500 },
    );
  }
}