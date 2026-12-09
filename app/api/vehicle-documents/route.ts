import { NextResponse } from "next/server";
import { auth } from "../../../lib/auth";
import {
  getScopedDepartmentIds,
} from "../../../lib/department-access";
import { hasPermission } from "../../../lib/permissions";
import { prisma } from "../../../lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(request: Request) {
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
        { error: "You do not have permission to view vehicle documents." },
        { status: 403 },
      );
    }

    const url = new URL(request.url);
    const vehicleRef = url.searchParams.get("vehicleRef")?.trim();
    const requestedDepartmentId = url.searchParams.get("departmentId")?.trim();

    if (
      vehicleRef &&
      !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(vehicleRef)
    ) {
      return NextResponse.json(
        { error: "Invalid vehicle reference." },
        { status: 400 },
      );
    }

    const scopedDepartmentIds = await getScopedDepartmentIds(
      session.user.id,
      "logistics.documents.read.all",
    );
    if (
      requestedDepartmentId &&
      (!UUID_PATTERN.test(requestedDepartmentId) ||
        !scopedDepartmentIds.includes(requestedDepartmentId))
    ) {
      return NextResponse.json(
        { error: "You are not assigned to the selected department." },
        { status: 403 },
      );
    }

    const documents = await prisma.vehicleDocument.findMany({
      where: {
        departmentId: {
          in: requestedDepartmentId
            ? [requestedDepartmentId]
            : scopedDepartmentIds,
        },
        ...(vehicleRef ? { vehicleRef } : {}),
      },
      select: {
        id: true,
        vehicleRef: true,
        documentType: true,
        originalFilename: true,
        contentType: true,
        sizeBytes: true,
        expiryDate: true,
        uploadedAt: true,
        uploadedBy: {
          select: { name: true },
        },
        createdAt: true,
        updatedAt: true,
      },
      orderBy: [
        { vehicleRef: "asc" },
        { documentType: "asc" },
      ],
      take: 500,
    });

    return NextResponse.json(
      { documents },
      {
        headers: {
          "Cache-Control": "private, no-store",
        },
      },
    );
  } catch {
    return NextResponse.json(
      { error: "Vehicle documents could not be loaded." },
      { status: 500 },
    );
  }
}