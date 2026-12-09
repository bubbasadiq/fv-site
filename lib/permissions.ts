import { prisma } from "@/lib/prisma";

export async function hasPermission(
  userId: string,
  permissionCode: string,
): Promise<boolean> {
  const assignment = await prisma.userRole.findFirst({
    where: {
      userId,
      role: {
        permissions: {
          some: {
            permission: {
              code: permissionCode,
            },
          },
        },
      },
    },
    select: {
      id: true,
    },
  });

  return assignment !== null;
}
