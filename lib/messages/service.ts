import "server-only";

import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { MESSAGES_PERMISSION, RECORD_TYPES, canUseMessages, conversationAccess, isRecordType, readableRecord, type RecordType } from "./access";

export const MAX_BODY = 4000;
export const MAX_DIRECT_MEMBERS = 9;
const CHANNEL_NAME = /^[a-z0-9][a-z0-9-]{1,39}$/;

export class MessageError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

/** Everyone who may use Messages, active accounts only. */
export async function messagingPeople(): Promise<{ id: string; name: string; email: string }[]> {
  const users = await prisma.user.findMany({
    where: {
      roles: { some: { role: { permissions: { some: { permission: { code: MESSAGES_PERMISSION } } } } } },
      active: true,
    },
    select: { id: true, name: true, email: true },
    orderBy: { name: "asc" },
  });
  return users;
}

export async function isMessagingUser(userId: string): Promise<boolean> {
  return canUseMessages(userId);
}

type ListedConversation = {
  id: string;
  kind: "CHANNEL" | "DIRECT" | "RECORD";
  name: string;
  isPrivate: boolean;
  joined: boolean;
  unread: number;
  mentions: number;
  lastMessageAt: string | null;
  recordType: string | null;
  recordId: string | null;
};

/** Conversations this person can read, with unread counts. Public channels are listed even when not joined. */
export async function listConversations(userId: string): Promise<ListedConversation[]> {
  const conversations = await prisma.conversation.findMany({
    where: {
      OR: [
        { kind: "CHANNEL", isPrivate: false },
        { members: { some: { userId, status: "ACTIVE" } } },
      ],
    },
    select: {
      id: true, kind: true, name: true, isPrivate: true, title: true, recordType: true, recordId: true, lastMessageAt: true,
      members: { select: { userId: true, status: true, lastReadAt: true, user: { select: { name: true } } } },
    },
    orderBy: [{ lastMessageAt: { sort: "desc", nulls: "last" } }, { createdAt: "asc" }],
    take: 300,
  });

  const out: ListedConversation[] = [];
  for (const conversation of conversations) {
    const mine = conversation.members.find((member) => member.userId === userId && member.status === "ACTIVE");
    if (conversation.kind === "RECORD") {
      if (!mine || !isRecordType(conversation.recordType) || !conversation.recordId) continue;
      // Losing access to the record also hides its discussion.
      if (!(await readableRecord(userId, conversation.recordType, conversation.recordId))) continue;
    }
    let unread = 0;
    let mentions = 0;
    if (mine) {
      const since = mine.lastReadAt ?? new Date(0);
      [unread, mentions] = await Promise.all([
        prisma.message.count({ where: { conversationId: conversation.id, parentId: null, createdAt: { gt: since }, deletedAt: null, NOT: { authorUserId: userId } } }),
        prisma.message.count({ where: { conversationId: conversation.id, createdAt: { gt: since }, deletedAt: null, mentions: { has: userId } } }),
      ]);
    }
    const name = conversation.kind === "CHANNEL"
      ? conversation.name ?? "channel"
      : conversation.kind === "DIRECT"
        ? conversation.members.filter((member) => member.userId !== userId).map((member) => member.user.name).join(", ") || "Just you"
        : conversation.title ?? "Record discussion";
    out.push({
      id: conversation.id, kind: conversation.kind, name, isPrivate: conversation.isPrivate, joined: Boolean(mine), unread, mentions,
      lastMessageAt: conversation.lastMessageAt?.toISOString() ?? null, recordType: conversation.recordType, recordId: conversation.recordId,
    });
  }
  return out;
}

export async function createChannel(userId: string, input: { name: unknown; isPrivate: unknown; memberIds: unknown }) {
  const name = typeof input.name === "string" ? input.name.trim().toLowerCase().replace(/^#/, "").replace(/\s+/g, "-") : "";
  if (!CHANNEL_NAME.test(name)) throw new MessageError("Use 2 to 40 lowercase letters, numbers or dashes for the channel name.");
  const isPrivate = input.isPrivate === true;
  const memberIds = await validPeople(input.memberIds, userId);
  if (await prisma.conversation.findUnique({ where: { name }, select: { id: true } })) throw new MessageError(`#${name} already exists.`, 409);
  return prisma.$transaction(async (tx) => {
    const conversation = await tx.conversation.create({ data: { kind: "CHANNEL", name, isPrivate, createdByUserId: userId } });
    await tx.conversationMember.createMany({ data: [userId, ...memberIds].map((id) => ({ conversationId: conversation.id, userId: id, addedByUserId: userId })) });
    await audit(tx, userId, "conversation.created", conversation.id, `Created ${isPrivate ? "private" : "public"} channel #${name}`);
    return conversation;
  });
}

/** Opens the direct conversation between these people, creating it the first time. */
export async function openDirect(userId: string, memberIds: unknown) {
  const others = await validPeople(memberIds, userId);
  if (others.length === 0) throw new MessageError("Choose at least one person.");
  if (others.length + 1 > MAX_DIRECT_MEMBERS) throw new MessageError(`A direct conversation holds up to ${MAX_DIRECT_MEMBERS} people. Make a private channel instead.`);
  const everyone = [...new Set([userId, ...others])].sort();
  const directKey = everyone.join(",");
  const existing = await prisma.conversation.findUnique({ where: { directKey }, select: { id: true } });
  if (existing) return existing;
  return prisma.$transaction(async (tx) => {
    const conversation = await tx.conversation.create({ data: { kind: "DIRECT", directKey, isPrivate: true, createdByUserId: userId }, select: { id: true } });
    await tx.conversationMember.createMany({ data: everyone.map((id) => ({ conversationId: conversation.id, userId: id, addedByUserId: userId })) });
    return conversation;
  });
}

/** The discussion on a record. Created on first use with the opener and the person who raised the record. */
export async function recordDiscussion(userId: string, type: RecordType, recordId: string, create: boolean) {
  const record = await readableRecord(userId, type, recordId);
  if (!record) throw new MessageError("Record not found.", 404);
  let conversation = await prisma.conversation.findUnique({ where: { recordType_recordId: { recordType: type, recordId } }, select: { id: true } });
  if (!conversation && create) {
    const starters = [userId];
    if (record.createdByUserId && record.createdByUserId !== userId && (await canUseMessages(record.createdByUserId)) && (await readableRecord(record.createdByUserId, type, recordId))) {
      starters.push(record.createdByUserId);
    }
    try {
      conversation = await prisma.$transaction(async (tx) => {
        const created = await tx.conversation.create({
          data: { kind: "RECORD", isPrivate: true, recordType: type, recordId, title: `${record.reference}, ${record.title}`.slice(0, 200), createdByUserId: userId },
          select: { id: true },
        });
        await tx.conversationMember.createMany({ data: starters.map((id) => ({ conversationId: created.id, userId: id, addedByUserId: userId })) });
        await tx.message.create({ data: { conversationId: created.id, body: `Discussion started on ${RECORD_TYPES[type].label.toLowerCase()} ${record.reference}` } });
        await audit(tx, userId, "conversation.created", created.id, `Started the discussion on ${record.reference}`);
        return created;
      });
    } catch {
      // Two people opened it at once; use the one that won.
      conversation = await prisma.conversation.findUnique({ where: { recordType_recordId: { recordType: type, recordId } }, select: { id: true } });
    }
  }
  return { record, conversationId: conversation?.id ?? null };
}

type MemberAction = "join" | "leave" | "request" | "approve" | "decline" | "add";

export async function changeMembers(userId: string, conversationId: string, action: MemberAction, targetIds: unknown) {
  const conversation = await prisma.conversation.findUnique({ where: { id: conversationId } });
  if (!conversation) throw new MessageError("Conversation not found.", 404);
  const access = await conversationAccess(userId, conversation);
  const label = conversation.kind === "CHANNEL" ? `#${conversation.name}` : conversation.title ?? "the conversation";

  if (action === "join") {
    if (!access.canJoin) throw new MessageError("You cannot join this conversation.", 403);
    await prisma.conversationMember.upsert({
      where: { conversationId_userId: { conversationId, userId } },
      create: { conversationId, userId, addedByUserId: userId, lastReadAt: new Date() },
      update: { status: "ACTIVE" },
    });
    return;
  }
  if (action === "leave") {
    if (!access.isMember) throw new MessageError("You are not in this conversation.", 400);
    if (conversation.kind === "DIRECT") throw new MessageError("Direct conversations cannot be left.");
    await prisma.$transaction(async (tx) => {
      await tx.conversationMember.delete({ where: { conversationId_userId: { conversationId, userId } } });
      await tx.message.create({ data: { conversationId, body: `${await nameOf(userId)} left` } });
    });
    return;
  }
  if (action === "request") {
    if (!access.canRequest) throw new MessageError(access.requested ? "You have already asked to join." : "You cannot ask to join this conversation.", 403);
    await prisma.conversationMember.create({ data: { conversationId, userId, status: "REQUESTED" } });
    await prisma.$transaction((tx) => audit(tx, userId, "conversation.join_requested", conversationId, `Asked to join ${label}`));
    return;
  }

  // Everything below changes who is in the conversation, which only members may do.
  if (!access.isMember) throw new MessageError("Only people in this conversation can change who is in it.", 403);
  if (conversation.kind === "DIRECT") throw new MessageError("Start a new direct conversation, or make a private channel, to include more people.");
  if (conversation.kind === "CHANNEL" && !conversation.isPrivate) throw new MessageError("Anyone can join a public channel.");
  const ids = await validPeople(targetIds, userId);
  if (ids.length === 0) throw new MessageError("Choose at least one person.");

  if (action === "decline") {
    await prisma.conversationMember.deleteMany({ where: { conversationId, userId: { in: ids }, status: "REQUESTED" } });
    return;
  }
  const added: string[] = [];
  for (const id of ids) {
    if (conversation.kind === "RECORD") {
      // A record discussion is only for people who can open the record.
      if (!access.record || !(await readableRecord(id, access.record.type, access.record.id))) {
        throw new MessageError(`${await nameOf(id)} cannot open this record, so they cannot join its discussion.`, 403);
      }
    }
    const existing = await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId, userId: id } } });
    if (action === "approve" && existing?.status !== "REQUESTED") continue;
    if (existing?.status === "ACTIVE") continue;
    added.push(id);
  }
  if (added.length === 0) return;
  await prisma.$transaction(async (tx) => {
    for (const id of added) {
      await tx.conversationMember.upsert({
        where: { conversationId_userId: { conversationId, userId: id } },
        create: { conversationId, userId: id, addedByUserId: userId },
        update: { status: "ACTIVE", addedByUserId: userId },
      });
    }
    const names = await Promise.all(added.map(nameOf));
    await tx.message.create({ data: { conversationId, body: `${await nameOf(userId)} added ${names.join(", ")}` } });
    await audit(tx, userId, "conversation.members_added", conversationId, `Added ${names.join(", ")} to ${label}`);
  });
}

export type PostInput = { body?: unknown; parentId?: unknown; mentions?: unknown; recordRef?: unknown };

export async function postMessage(userId: string, conversationId: string, input: PostInput) {
  const conversation = await prisma.conversation.findUnique({ where: { id: conversationId } });
  if (!conversation) throw new MessageError("Conversation not found.", 404);
  const access = await conversationAccess(userId, conversation);
  if (!access.canRead) throw new MessageError("You are not in this conversation.", 403);
  const body = typeof input.body === "string" ? input.body.trim() : "";
  if (!body) throw new MessageError("Write a message first.");
  if (body.length > MAX_BODY) throw new MessageError(`Keep messages under ${MAX_BODY} characters.`);

  let parentId: string | null = null;
  if (typeof input.parentId === "string" && input.parentId) {
    const parent = await prisma.message.findFirst({ where: { id: input.parentId, conversationId, parentId: null, deletedAt: null }, select: { id: true } });
    if (!parent) throw new MessageError("That message is no longer there.", 404);
    parentId = parent.id;
  }

  // A shared record shows as a card. It is only attached when the author can open it.
  let recordRef: Prisma.InputJsonValue | undefined;
  if (input.recordRef && typeof input.recordRef === "object") {
    const ref = input.recordRef as { type?: unknown; id?: unknown };
    if (!isRecordType(ref.type) || typeof ref.id !== "string") throw new MessageError("That record cannot be shared.");
    const record = await readableRecord(userId, ref.type, ref.id);
    if (!record) throw new MessageError("Record not found.", 404);
    recordRef = { type: record.type, id: record.id, reference: record.reference, title: record.title, status: record.status };
  }

  // Mentions notify people who can read the conversation. In a record discussion,
  // mentioning someone who can open the record also brings them in.
  const requested = await validPeople(input.mentions, userId, true);
  const mentions: string[] = [];
  const toAdd: string[] = [];
  for (const id of requested) {
    if (conversation.kind === "CHANNEL" && !conversation.isPrivate) { mentions.push(id); continue; }
    const member = await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId, userId: id } }, select: { status: true } });
    if (member?.status === "ACTIVE") { mentions.push(id); continue; }
    if (conversation.kind === "RECORD" && access.record && (await readableRecord(id, access.record.type, access.record.id))) {
      toAdd.push(id);
      mentions.push(id);
    }
  }

  const now = new Date();
  return prisma.$transaction(async (tx) => {
    if (conversation.kind === "CHANNEL" && !conversation.isPrivate && !access.isMember) {
      await tx.conversationMember.upsert({
        where: { conversationId_userId: { conversationId, userId } },
        create: { conversationId, userId, addedByUserId: userId, lastReadAt: now },
        update: { status: "ACTIVE" },
      });
    }
    if (toAdd.length) {
      for (const id of toAdd) {
        await tx.conversationMember.upsert({
          where: { conversationId_userId: { conversationId, userId: id } },
          create: { conversationId, userId: id, addedByUserId: userId },
          update: { status: "ACTIVE", addedByUserId: userId },
        });
      }
      const names = await Promise.all(toAdd.map(nameOf));
      await tx.message.create({ data: { conversationId, body: `${await nameOf(userId)} added ${names.join(", ")}`, createdAt: new Date(now.getTime() - 1) } });
      await audit(tx, userId, "conversation.members_added", conversationId, `Added ${names.join(", ")} by mentioning them`);
    }
    const message = await tx.message.create({
      data: { conversationId, authorUserId: userId, body, parentId, mentions, recordRef },
      select: { id: true },
    });
    await tx.conversation.update({ where: { id: conversationId }, data: { lastMessageAt: now } });
    await tx.conversationMember.updateMany({ where: { conversationId, userId }, data: { lastReadAt: now } });
    return message;
  });
}

export async function deleteMessage(userId: string, messageId: string) {
  const message = await prisma.message.findUnique({ where: { id: messageId }, select: { authorUserId: true, deletedAt: true } });
  if (!message || message.deletedAt) throw new MessageError("Message not found.", 404);
  if (message.authorUserId !== userId) throw new MessageError("You can only delete your own messages.", 403);
  await prisma.message.update({ where: { id: messageId }, data: { deletedAt: new Date(), body: "" } });
}

/** Adds a line to a record's discussion when something happens to the record. Does nothing if there is no discussion. */
export async function postRecordEvent(tx: Prisma.TransactionClient, type: RecordType, recordId: string, text: string) {
  const conversation = await tx.conversation.findUnique({ where: { recordType_recordId: { recordType: type, recordId } }, select: { id: true } });
  if (!conversation) return;
  await tx.message.create({ data: { conversationId: conversation.id, body: text.slice(0, 400) } });
  await tx.conversation.update({ where: { id: conversation.id }, data: { lastMessageAt: new Date() } });
}

async function validPeople(value: unknown, selfId: string, allowEmpty = false): Promise<string[]> {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((id) => typeof id !== "string")) throw new MessageError("Choose people from the list.");
  const ids = [...new Set(value as string[])].filter((id) => id !== selfId);
  if (ids.length > 50) throw new MessageError("Choose fewer people.");
  if (ids.length === 0) return allowEmpty ? [] : [];
  const allowed = new Set((await messagingPeople()).map((person) => person.id));
  const unknown = ids.filter((id) => !allowed.has(id));
  if (unknown.length) throw new MessageError("Some of those people do not use Messages.", 400);
  return ids;
}

async function nameOf(userId: string): Promise<string> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
  return user?.name ?? "Someone";
}

async function audit(tx: Prisma.TransactionClient, actorUserId: string, action: string, entityId: string, summary: string) {
  // Message content never goes in the audit log, only who joined or created what.
  await tx.auditEvent.create({ data: { actorUserId, action, entityType: "Conversation", entityId, summary } });
}
