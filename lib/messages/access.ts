import "server-only";

import { getScopedDepartmentIds } from "@/lib/department-access";
import { hasPermission } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";

export const MESSAGES_PERMISSION = "messages.use";

/** Records that can carry a discussion. */
export const RECORD_TYPES = {
  PURCHASE_ORDER: { label: "Purchase order", module: "Procurement", page: "Purchase Orders" },
  PURCHASE_REQUEST: { label: "Purchase request", module: "Procurement", page: "Purchase Requests" },
  SUBCONTRACT_CLAIM: { label: "Subcontractor claim", module: "Projects & Construction", page: "Subcontractor Claims" },
  INCIDENT: { label: "Incident", module: "HSE & Incidents", page: "Incidents and Hazards" },
  PROJECT: { label: "Project", module: "Projects & Construction", page: "Projects" },
} as const;

export type RecordType = keyof typeof RECORD_TYPES;

export function isRecordType(value: unknown): value is RecordType {
  return typeof value === "string" && Object.hasOwn(RECORD_TYPES, value);
}

export type RecordSummary = {
  type: RecordType;
  id: string;
  reference: string;
  title: string;
  status: string;
  createdByUserId: string | null;
  module: string;
  page: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function canUseMessages(userId: string): Promise<boolean> {
  return hasPermission(userId, MESSAGES_PERMISSION);
}

/**
 * Returns the record when this person may open it under the same rules as the
 * record's own page, otherwise null. Used for every record discussion read and write.
 */
export async function readableRecord(userId: string, type: RecordType, id: string): Promise<RecordSummary | null> {
  if (!UUID.test(id)) return null;
  const where = RECORD_TYPES[type];
  const base = { type, id, module: where.module, page: where.page };

  if (type === "PURCHASE_ORDER") {
    if (!(await hasPermission(userId, "procurement.read"))) return null;
    const departments = await getScopedDepartmentIds(userId);
    const order = await prisma.purchaseOrder.findFirst({
      where: { id, departmentId: { in: departments } },
      select: { reference: true, status: true, createdByUserId: true, supplier: { select: { name: true } } },
    });
    return order ? { ...base, reference: order.reference, title: `Purchase order to ${order.supplier.name}`, status: order.status, createdByUserId: order.createdByUserId } : null;
  }
  if (type === "PURCHASE_REQUEST" || type === "INCIDENT") {
    const [workflowType, read, global] = type === "PURCHASE_REQUEST"
      ? ["PROCUREMENT_REQUEST", "procurement.read", undefined]
      : ["HSE_INCIDENT", "hse.records.manage", "hse.records.read.all"];
    if (!(await hasPermission(userId, read)) && !(global && (await hasPermission(userId, global)))) return null;
    const departments = await getScopedDepartmentIds(userId, global);
    const workflow = await prisma.departmentWorkflow.findFirst({
      where: { id, workflowType: workflowType as "PROCUREMENT_REQUEST" | "HSE_INCIDENT", departmentId: { in: departments } },
      select: { reference: true, title: true, status: true, createdByUserId: true },
    });
    return workflow ? { ...base, reference: workflow.reference, title: workflow.title, status: workflow.status, createdByUserId: workflow.createdByUserId } : null;
  }
  if (type === "SUBCONTRACT_CLAIM") {
    if (!(await hasPermission(userId, "subcontractors.read"))) return null;
    const departments = await getScopedDepartmentIds(userId, "subcontractors.read.all");
    const entry = await prisma.registerEntry.findFirst({
      where: { id, registerKey: "subcontract.claims", departmentId: { in: departments } },
      select: { reference: true, title: true, status: true, createdByUserId: true },
    });
    return entry ? { ...base, reference: entry.reference, title: entry.title, status: entry.status, createdByUserId: entry.createdByUserId } : null;
  }
  if (!(await hasPermission(userId, "projects.read"))) return null;
  const departments = await getScopedDepartmentIds(userId, "projects.read.all");
  const project = await prisma.project.findFirst({
    where: { id, departmentId: { in: departments } },
    select: { code: true, name: true, status: true, createdByUserId: true },
  });
  return project ? { ...base, reference: project.code, title: project.name, status: project.status, createdByUserId: project.createdByUserId } : null;
}

type ConversationLike = {
  id: string;
  kind: "CHANNEL" | "DIRECT" | "RECORD";
  isPrivate: boolean;
  recordType: string | null;
  recordId: string | null;
};

export type ConversationAccess = {
  /** May read and post. */
  canRead: boolean;
  /** Active member. */
  isMember: boolean;
  /** Has asked to join a record discussion. */
  requested: boolean;
  /** Not a member, but may see who is in it and ask to join (record discussions only). */
  canRequest: boolean;
  /** Public channel the person has not joined yet. */
  canJoin: boolean;
  record: RecordSummary | null;
};

/**
 * The single rule for reading a conversation. No role, including administrators
 * and management, reads a private channel, direct conversation or record
 * discussion without being an active member of it.
 */
export async function conversationAccess(userId: string, conversation: ConversationLike): Promise<ConversationAccess> {
  const none: ConversationAccess = { canRead: false, isMember: false, requested: false, canRequest: false, canJoin: false, record: null };
  if (!(await canUseMessages(userId))) return none;
  const membership = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId: conversation.id, userId } },
    select: { status: true },
  });
  const isMember = membership?.status === "ACTIVE";
  const requested = membership?.status === "REQUESTED";

  if (conversation.kind === "CHANNEL") {
    if (!conversation.isPrivate) return { ...none, canRead: true, isMember, canJoin: !isMember };
    return { ...none, canRead: isMember, isMember };
  }
  if (conversation.kind === "DIRECT") return { ...none, canRead: isMember, isMember };

  if (!isRecordType(conversation.recordType) || !conversation.recordId) return none;
  const record = await readableRecord(userId, conversation.recordType, conversation.recordId);
  if (!record) return none;
  return { canRead: isMember, isMember, requested, canRequest: !isMember && !requested, canJoin: false, record };
}
