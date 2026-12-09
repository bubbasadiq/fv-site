import { NextResponse } from "next/server";
import { auth } from "../../../lib/auth";
import { getUserDepartments } from "../../../lib/department-access";
import { hasPermission } from "../../../lib/permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 },
      );
    }

    const [departments, canReadAllRecords, canReadAllVehicleDocuments] =
      await Promise.all([
        getUserDepartments(session.user.id),
        hasPermission(session.user.id, "records.read.all"),
        hasPermission(session.user.id, "logistics.documents.read.all"),
      ]);

    return NextResponse.json(
      { departments, canReadAllRecords, canReadAllVehicleDocuments },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    console.error("Department access request failed.");
    return NextResponse.json(
      { error: "Department access could not be loaded." },
      { status: 500 },
    );
  }
}