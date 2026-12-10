import "server-only";

import type { InventoryAccess } from "./server";

export const REQUEST_SELECT = {
  id: true,
  reference: true,
  project: true,
  requiredBy: true,
  notes: true,
  status: true,
  version: true,
  departmentId: true,
  createdByUserId: true,
  createdAt: true,
  updatedAt: true,
  department: { select: { name: true } },
  createdBy: { select: { name: true } },
  approvedBy: { select: { name: true } },
  lines: {
    select: { itemId: true, quantity: true, issuedQuantity: true, item: { select: { code: true, name: true, unit: true } } },
    orderBy: { item: { name: "asc" } },
  },
} as const;

type RequestRow = {
  status: string;
  departmentId: string;
  createdByUserId: string | null;
  requiredBy: Date | null;
  lines: { quantity: number; issuedQuantity: number }[];
};

export function serialiseRequest<T extends RequestRow>(row: T) {
  return { ...row, requiredBy: row.requiredBy ? row.requiredBy.toISOString().slice(0, 10) : null };
}

export function requestCapabilities(row: RequestRow, access: InventoryAccess, userId: string) {
  const member = access.memberDepartmentIds.includes(row.departmentId);
  const owner = member && access.canRequest && row.createdByUserId === userId;
  const nothingIssued = row.lines.every((line) => line.issuedQuantity === 0);
  const creator = row.createdByUserId === userId;
  let waitingOn: string | null = null;
  if (row.status === "DRAFT" && !owner) waitingOn = "Only the person who raised this request can submit it.";
  else if (row.status === "SUBMITTED") {
    if (creator) waitingOn = "You raised this request, so someone else must approve it.";
    else if (!access.canApprove) waitingOn = "Waiting for approval by a project manager, operations lead or the COO.";
    else if (!member) waitingOn = "Only approvers in this request's department can approve it.";
  } else if ((row.status === "APPROVED" || row.status === "PARTIALLY_ISSUED") && !(member && access.canManage)) {
    waitingOn = "Approved. Waiting for stores to issue the stock.";
  }
  return {
    waitingOn,
    canEdit: row.status === "DRAFT" && owner,
    canSubmit: row.status === "DRAFT" && owner,
    canDecide: row.status === "SUBMITTED" && member && access.canApprove && row.createdByUserId !== userId,
    canCancel:
      ((row.status === "DRAFT" || row.status === "SUBMITTED") && (owner || (member && access.canManage))) ||
      (row.status === "APPROVED" && nothingIssued && member && (access.canManage || access.canApprove)),
    canIssue: (row.status === "APPROVED" || row.status === "PARTIALLY_ISSUED") && member && access.canManage,
    canClose: row.status === "PARTIALLY_ISSUED" && member && (access.canManage || access.canApprove),
  };
}
