import path from "node:path";
import { NextResponse } from "next/server";
import { auth } from "../../../lib/auth";
import { hasDepartmentAccess } from "../../../lib/department-access";
import {
  MAX_DOCUMENT_SIZE,
  removePrivateDocument,
  savePrivateDocument,
  verifyDocumentSignature,
} from "../../../lib/vehicle-document-storage";
import { hasPermission } from "../../../lib/permissions";
import { prisma } from "../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_FILENAME_LENGTH = 255;
const MAX_MULTIPART_SIZE = MAX_DOCUMENT_SIZE + 64 * 1024;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function safeOriginalFilename(value: string): string {
  const base = path.basename(value.replace(/\\/g, "/"));
  const cleaned = base
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/[<>:"|?*]/g, "_")
    .trim()
    .slice(0, MAX_FILENAME_LENGTH);

  return cleaned || "document";
}

function sameOriginRequest(request: Request): boolean {
  const origin = request.headers.get("origin");
  const expectedOrigin = process.env.BETTER_AUTH_URL;
  if (!origin || !expectedOrigin) return false;

  try {
    return new URL(origin).origin === new URL(expectedOrigin).origin;
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  const session = await auth.api.getSession({
    headers: request.headers,
  });

  if (!session) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401 },
    );
  }

  if (!(await hasPermission(session.user.id, "logistics.documents.manage"))) {
    return NextResponse.json(
      { error: "You do not have permission to manage vehicle documents." },
      { status: 403 },
    );
  }

  if (!sameOriginRequest(request)) {
    return NextResponse.json(
      { error: "Request origin could not be verified." },
      { status: 403 },
    );
  }

  const contentType = request.headers.get("content-type");
  if (!contentType?.toLowerCase().startsWith("multipart/form-data;")) {
    return NextResponse.json(
      { error: "A valid multipart form is required." },
      { status: 400 },
    );
  }

  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength)) {
      return NextResponse.json(
        { error: "A valid content length is required." },
        { status: 400 },
      );
    }

    if (Number(contentLength) > MAX_MULTIPART_SIZE) {
      return NextResponse.json(
        { error: "The upload request is too large." },
        { status: 413 },
      );
    }
  }

  const reader = request.body?.getReader();
  if (!reader) {
    return NextResponse.json(
      { error: "A multipart request body is required." },
      { status: 400 },
    );
  }

  const chunks: Uint8Array[] = [];
  let requestSize = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      requestSize += value.byteLength;
      if (requestSize > MAX_MULTIPART_SIZE) {
        await reader.cancel();
        return NextResponse.json(
          { error: "The upload request is too large." },
          { status: 413 },
        );
      }

      chunks.push(value);
    }
  } catch {
    return NextResponse.json(
      { error: "The multipart request body could not be read." },
      { status: 400 },
    );
  }

  const requestBody = new Uint8Array(requestSize);
  let requestOffset = 0;
  let formData: FormData;
  for (const chunk of chunks) {
    requestBody.set(chunk, requestOffset);
    requestOffset += chunk.byteLength;
  }

  try {
    formData = await new Response(requestBody, {
      headers: { "Content-Type": contentType },
    }).formData();
  } catch {
    return NextResponse.json(
      { error: "A valid multipart form is required." },
      { status: 400 },
    );
  }

  const file = formData.get("file");
  const departmentIdValue = formData.get("departmentId");
  const vehicleRefValue = formData.get("vehicleRef");
  const documentTypeValue = formData.get("documentType");
  const expiryDateValue = formData.get("expiryDate");

  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json(
      { error: "Choose a non-empty document file." },
      { status: 400 },
    );
  }

  if (file.size > MAX_DOCUMENT_SIZE) {
    return NextResponse.json(
      { error: "Files must be 10 MB or smaller." },
      { status: 413 },
    );
  }

  if (
    typeof departmentIdValue !== "string" ||
    !UUID_PATTERN.test(departmentIdValue.trim())
  ) {
    return NextResponse.json(
      { error: "A valid department is required." },
      { status: 400 },
    );
  }

  if (
    typeof vehicleRefValue !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(vehicleRefValue.trim())
  ) {
    return NextResponse.json(
      { error: "A valid vehicle reference is required." },
      { status: 400 },
    );
  }

  if (
    typeof documentTypeValue !== "string" ||
    !documentTypeValue.trim() ||
    documentTypeValue.trim().length > 120
  ) {
    return NextResponse.json(
      { error: "A valid document type is required." },
      { status: 400 },
    );
  }

  let expiryDate: Date | null = null;

  if (expiryDateValue !== null && expiryDateValue !== "") {
    if (
      typeof expiryDateValue !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(expiryDateValue)
    ) {
      return NextResponse.json(
        { error: "Expiry date must use YYYY-MM-DD format." },
        { status: 400 },
      );
    }

    const parsed = new Date(`${expiryDateValue}T00:00:00.000Z`);
    if (
      Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== expiryDateValue
    ) {
      return NextResponse.json(
        { error: "Expiry date is invalid." },
        { status: 400 },
      );
    }

    expiryDate = parsed;
  }

  const vehicleRef = vehicleRefValue.trim();
  const documentType = documentTypeValue.trim();
  const departmentId = departmentIdValue.trim();
  const originalFilename = safeOriginalFilename(file.name);

  if (!(await hasDepartmentAccess(session.user.id, departmentId))) {
    return NextResponse.json(
      { error: "You are not assigned to the selected department." },
      { status: 403 },
    );
  }

  let storageKey: string | null = null;

  try {
    const bytes = Buffer.from(await file.arrayBuffer());
    const verifiedType = verifyDocumentSignature(bytes);

    if (!verifiedType) {
      return NextResponse.json(
        { error: "The file content is not a supported PDF, JPEG, PNG, or WEBP document." },
        { status: 415 },
      );
    }

    storageKey = await savePrivateDocument(bytes, verifiedType.extension);

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.vehicleDocument.findUnique({
        where: {
          departmentId_vehicleRef_documentType: {
            departmentId,
            vehicleRef,
            documentType,
          },
        },
      });

      const document = await tx.vehicleDocument.upsert({
        where: {
          departmentId_vehicleRef_documentType: {
            departmentId,
            vehicleRef,
            documentType,
          },
        },
        create: {
          vehicleRef,
          documentType,
          departmentId,
          originalFilename,
          storageKey: storageKey!,
          contentType: verifiedType.contentType,
          sizeBytes: bytes.length,
          expiryDate,
          uploadedAt: new Date(),
          uploadedByUserId: session.user.id,
        },
        update: {
          originalFilename,
          storageKey: storageKey!,
          contentType: verifiedType.contentType,
          sizeBytes: bytes.length,
          expiryDate: expiryDateValue === null ? undefined : expiryDate,
          uploadedAt: new Date(),
          uploadedByUserId: session.user.id,
        },
      });

      await tx.auditEvent.create({
        data: {
          entityType: "VehicleDocument",
          entityId: document.id,
          action: existing ? "REPLACE_FILE" : "UPLOAD_FILE",
          actorUserId: session.user.id,
          actorLabel: session.user.name,
          summary: `${existing ? "Replaced" : "Uploaded"} ${documentType} for vehicle ${vehicleRef}`,
          changes: {
            vehicleRef,
            documentType,
            filename: originalFilename,
            sizeBytes: bytes.length,
            contentType: verifiedType.contentType,
            previousStorageKey: existing?.storageKey ?? null,
            storageKey,
          },
        },
      });

      return {
        document,
        previousStorageKey: existing?.storageKey ?? null,
      };
    });

    // Remove the old file only after the database transaction succeeds.
    if (
      result.previousStorageKey &&
      result.previousStorageKey !== storageKey
    ) {
      try {
        await removePrivateDocument(result.previousStorageKey);
      } catch {
        // The database now points to the new file. A failed cleanup leaves
        // an orphan for later maintenance, not a broken current document.
        console.error("Previous vehicle document file cleanup failed.");
      }
    }

    return NextResponse.json(
      {
        document: {
          id: result.document.id,
          vehicleRef: result.document.vehicleRef,
          documentType: result.document.documentType,
          originalFilename: result.document.originalFilename,
          sizeBytes: result.document.sizeBytes,
          contentType: result.document.contentType,
          expiryDate: result.document.expiryDate,
          uploadedAt: result.document.uploadedAt,
        },
      },
      { status: 201 },
    );
  } catch {
    if (storageKey) {
      try {
        await removePrivateDocument(storageKey);
      } catch {
        console.error("Failed to clean up an uncommitted vehicle document file.");
      }
    }

    return NextResponse.json(
      { error: "The document could not be saved. Check server configuration and database availability." },
      { status: 500 },
    );
  }
}