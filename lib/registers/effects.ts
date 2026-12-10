import "server-only";

import { randomUUID } from "node:crypto";
import type { Prisma } from "@/app/generated/prisma/client";
import type { RegisterDef, TransitionDef } from "./types";

export class EffectConflict extends Error {}

type Actor = { id: string; name: string };
type Entry = { id: string; reference: string; title: string; departmentId: string; data: unknown };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Payable amount after retention, to two decimal places. */
export function claimPayable(data: Record<string, unknown>): number {
  const claimed = Number(data.amountClaimed ?? 0);
  const retention = Math.min(Math.max(Number(data.retentionPercent ?? 0), 0), 100);
  return Math.round(claimed * (100 - retention)) / 100;
}

/**
 * Runs inside the status-change transaction. Returns the record data to save,
 * or throws EffectConflict to stop the change with a message for the user.
 */
export async function applyTransitionEffects(
  tx: Prisma.TransactionClient,
  def: RegisterDef,
  entry: Entry,
  transition: TransitionDef,
  data: Record<string, unknown>,
  actor: Actor,
): Promise<Record<string, unknown>> {
  let next = { ...data };
  if (transition.stamp) next[transition.stamp] = new Date().toISOString();

  if (def.key === "subcontract.claims" && transition.to === "CERTIFIED") {
    const subcontractor = await tx.registerEntry.findFirst({
      where: { id: String(next.subcontractor ?? ""), registerKey: "subcontract.register" },
      select: { title: true, status: true },
    });
    if (!subcontractor) throw new EffectConflict("The subcontractor on this claim no longer exists.");
    if (subcontractor.status !== "APPROVED") {
      throw new EffectConflict(`${subcontractor.title} is not an approved subcontractor, so this claim cannot be certified.`);
    }
    const payable = claimPayable(next);
    if (!(payable > 0)) throw new EffectConflict("The amount payable after retention must be more than zero.");
    const currency = typeof next.currency === "string" ? next.currency : "NGN";
    const finance = await tx.department.findUnique({ where: { code: "FINANCE" }, select: { id: true } });
    const reference = `PAY-${new Date().toISOString().slice(2, 7).replace("-", "")}-${randomUUID().slice(0, 8).toUpperCase()}`;
    const payment = await tx.departmentWorkflow.create({
      data: {
        workflowType: "FINANCE_PAYMENT",
        reference,
        title: `Subcontractor claim ${entry.reference}`.slice(0, 160),
        description: `${entry.title}. Certified from Projects. Raised automatically.`.slice(0, 2000),
        status: "SUBMITTED",
        counterparty: subcontractor.title.slice(0, 160),
        amount: payable.toFixed(2),
        currency,
        details: { invoiceReference: entry.reference.slice(0, 80), costCentre: String(next.project ?? "").slice(0, 80) || "Subcontract" },
        departmentId: finance?.id ?? entry.departmentId,
        createdByUserId: actor.id,
      },
      select: { id: true, reference: true },
    });
    await tx.auditEvent.create({
      data: {
        entityType: "DepartmentWorkflow", entityId: payment.id, action: "CREATE", actorUserId: actor.id, actorLabel: actor.name,
        summary: `Payment request ${payment.reference} raised from certified claim ${entry.reference}`,
        changes: { source: "SUBCONTRACT_CLAIM", claimId: entry.id, amount: payable.toFixed(2), currency },
      },
    });
    next = { ...next, amountCertified: payable, paymentReference: payment.reference };
  }

  return isObject(next) ? next : data;
}
