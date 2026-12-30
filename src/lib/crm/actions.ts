import type { Prisma } from "@prisma/client";
import { appendAdminDecision } from "@/lib/admin-decisions";
import { prisma } from "@/lib/db";
import { safeRefreshLeadState } from "./refresh";
import type { PipelineStage } from "./types";

export type Actor = { actorUserId: string; actorLabel: string };

async function assertLead(tenantId: string, leadId: string) {
  const lead = await prisma.lead.findFirst({ where: { id: leadId, tenantId }, select: { id: true, pipelineStage: true } });
  if (!lead) throw new CrmNotFound();
  return lead;
}

export class CrmNotFound extends Error {}

export async function setManualStage(o: {
  tenantId: string;
  leadId: string;
  stage: PipelineStage;
  reason: string;
  actor: Actor;
}) {
  const lead = await assertLead(o.tenantId, o.leadId);
  const now = new Date();
  await prisma.$transaction([
    prisma.lead.update({
      where: { id: lead.id },
      data: { pipelineStage: o.stage, pipelineStageSource: "manual", pipelineStageReason: o.reason, pipelineStageChangedAt: now },
    }),
    prisma.leadStageEvent.create({
      data: {
        tenantId: o.tenantId,
        leadId: lead.id,
        from: lead.pipelineStage,
        to: o.stage,
        source: "manual",
        reason: o.reason,
        actorUserId: o.actor.actorUserId,
      },
    }),
    appendAdminDecision({
      tenantId: o.tenantId,
      leadId: lead.id,
      category: "lead",
      action: "stage",
      actorUserId: o.actor.actorUserId,
      actorLabel: o.actor.actorLabel,
      details: { from: lead.pipelineStage, to: o.stage, reason: o.reason },
    }),
  ]);
  // The write is committed; a refresh failure must not turn it into a 500.
  await safeRefreshLeadState(o.tenantId, lead.id, { now });
}

export async function setNextStep(o: {
  tenantId: string;
  leadId: string;
  text: string | null;
  at: Date | null;
  actor: Actor;
}) {
  const lead = await assertLead(o.tenantId, o.leadId);
  const done = o.at === null;
  await prisma.$transaction([
    prisma.lead.update({
      where: { id: lead.id },
      data: { nextStepText: done ? null : o.text, nextStepAt: o.at, nextStepSource: done ? "done" : "manual" },
    }),
    appendAdminDecision({
      tenantId: o.tenantId,
      leadId: lead.id,
      category: "lead",
      action: done ? "next_step_done" : "next_step_set",
      actorUserId: o.actor.actorUserId,
      actorLabel: o.actor.actorLabel,
      details: done ? {} : { text: o.text, at: o.at?.toISOString() },
    }),
  ]);
  await safeRefreshLeadState(o.tenantId, lead.id);
}

/**
 * The next step a campaign reply asked for ("talk to me in a month"), or null when the
 * reply asks for none. A step a person set is never touched. `previousAt` is the time
 * suggested before for the same person: once someone closed it, it does not come back.
 */
export async function syncAutoNextStep(
  tx: Prisma.TransactionClient,
  o: { tenantId: string; leadId: string; step: { text: string; at: Date } | null; previousAt: Date | null },
): Promise<void> {
  const lead = await tx.lead.findFirst({
    where: { id: o.leadId, tenantId: o.tenantId },
    select: { nextStepText: true, nextStepAt: true, nextStepSource: true },
  });
  if (!lead) return;
  if (lead.nextStepAt && lead.nextStepSource !== "auto") return;
  if (!o.step && !lead.nextStepAt) return;
  if (o.step) {
    const sameTime = (d: Date | null) => d?.getTime() === o.step?.at.getTime();
    if (!lead.nextStepAt && lead.nextStepSource === "done" && sameTime(o.previousAt)) return;
    if (sameTime(lead.nextStepAt) && lead.nextStepText === o.step.text) return;
  }
  const written = await tx.lead.updateMany({
    // Unchanged since it was read, so an edit made meanwhile wins.
    where: { id: o.leadId, tenantId: o.tenantId, nextStepAt: lead.nextStepAt, nextStepSource: lead.nextStepSource },
    data: { nextStepText: o.step?.text ?? null, nextStepAt: o.step?.at ?? null, nextStepSource: o.step ? "auto" : "" },
  });
  if (written.count === 0) return;
  await tx.adminDecisionLog.create({
    data: {
      tenantId: o.tenantId,
      leadId: o.leadId,
      category: "lead",
      action: o.step ? "next_step_auto" : "next_step_auto_removed",
      actorUserId: "system",
      actorLabel: "",
      details: o.step ? { text: o.step.text, at: o.step.at.toISOString() } : {},
    },
  });
}

export async function snoozeLead(o: { tenantId: string; leadId: string; until: Date; actor: Actor }) {
  const lead = await prisma.lead.findFirst({
    where: { id: o.leadId, tenantId: o.tenantId },
    select: { id: true, attentionReason: true },
  });
  if (!lead) throw new CrmNotFound();
  if (lead.attentionReason !== "cold" && lead.attentionReason !== "reminder") return false;
  await prisma.$transaction([
    prisma.lead.update({ where: { id: lead.id }, data: { snoozedUntil: o.until } }),
    appendAdminDecision({
      tenantId: o.tenantId,
      leadId: lead.id,
      category: "lead",
      action: "snooze",
      actorUserId: o.actor.actorUserId,
      actorLabel: o.actor.actorLabel,
      details: { until: o.until.toISOString(), reason: lead.attentionReason },
    }),
  ]);
  return true;
}

export async function addNote(o: { tenantId: string; leadId: string; body: string; pinned: boolean; actor: Actor }) {
  await assertLead(o.tenantId, o.leadId);
  return prisma.leadNote.create({
    data: {
      tenantId: o.tenantId,
      leadId: o.leadId,
      authorUserId: o.actor.actorUserId,
      authorLabel: o.actor.actorLabel,
      body: o.body,
      pinned: o.pinned,
    },
  });
}

export async function updateNote(o: { tenantId: string; leadId: string; noteId: string; body?: string; pinned?: boolean }) {
  const res = await prisma.leadNote.updateMany({
    where: { id: o.noteId, leadId: o.leadId, tenantId: o.tenantId },
    data: { ...(o.body !== undefined ? { body: o.body } : {}), ...(o.pinned !== undefined ? { pinned: o.pinned } : {}) },
  });
  if (res.count === 0) throw new CrmNotFound();
}

export async function deleteNote(o: { tenantId: string; leadId: string; noteId: string }) {
  const res = await prisma.leadNote.deleteMany({ where: { id: o.noteId, leadId: o.leadId, tenantId: o.tenantId } });
  if (res.count === 0) throw new CrmNotFound();
}
