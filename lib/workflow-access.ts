import "server-only";

import { hasPermission } from "@/lib/permissions";

type ReadSettings = { readPermission: string; globalReadPermission?: string | null };

/**
 * Who may read a workflow module: its own read permission, or its company-wide
 * read permission where it has one (for example management reading HSE incidents).
 * Changing records still needs the module's manage or approve permission.
 */
export async function canReadWorkflowModule(userId: string, settings: ReadSettings): Promise<boolean> {
  if (await hasPermission(userId, settings.readPermission)) return true;
  return settings.globalReadPermission ? hasPermission(userId, settings.globalReadPermission) : false;
}
