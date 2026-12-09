import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import OperationsClient from "@/components/operations-client";

export const dynamic = "force-dynamic";

export default async function Page() {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session) {
    redirect("/sign-in");
  }

  const isAdmin = await hasPermission(session.user.id, "system.users.read");

  return <OperationsClient user={{ name: session.user.name, email: session.user.email, isAdmin }} />;
}
