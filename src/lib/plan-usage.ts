/**
 * UI-only package framing for the sidebar meter. No enforcement yet —
 * the ceiling is a product placeholder until real packages ship.
 */
import { cache } from "react";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

export const PLAN_MESSAGE_LIMIT = 10_000;

const NOT_DEMO: Prisma.LeadWhereInput = { NOT: { externalUserId: { startsWith: "demo-" } } };

export type PlanUsage = {
  used: number;
  limit: number;
};

export const loadPlanUsage = cache(async (tenantId: string): Promise<PlanUsage> => {
  const used = await prisma.message.count({
    where: { tenantId, conversation: { lead: NOT_DEMO } },
  });
  return { used, limit: PLAN_MESSAGE_LIMIT };
});
