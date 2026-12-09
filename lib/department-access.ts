import { prisma } from "@/lib/prisma";
import { hasPermission } from "@/lib/permissions";

export type DepartmentOption = {
  id: string;
  name: string;
};

export async function getUserDepartments(
  userId: string,
): Promise<DepartmentOption[]> {
  const memberships = await prisma.userDepartment.findMany({
    where: { userId },
    select: {
      department: {
        select: { id: true, name: true },
      },
    },
    orderBy: { departmentId: "asc" },
  });

  return memberships.map(({ department }) => department);
}

export async function hasDepartmentAccess(
  userId: string,
  departmentId: string,
): Promise<boolean> {
  const membership = await prisma.userDepartment.findUnique({
    where: {
      userId_departmentId: { userId, departmentId },
    },
    select: { id: true },
  });

  return membership !== null;
}

export async function getScopedDepartmentIds(
  userId: string,
  globalReadPermission?: string,
): Promise<string[]> {
  if (
    globalReadPermission &&
    (await hasPermission(userId, globalReadPermission))
  ) {
    const departments = await prisma.department.findMany({
      select: { id: true },
      orderBy: { code: "asc" },
    });

    return departments.map(({ id }) => id);
  }

  const memberships = await prisma.userDepartment.findMany({
    where: { userId },
    select: { departmentId: true },
    orderBy: { departmentId: "asc" },
  });

  return memberships.map(({ departmentId }) => departmentId);
}
