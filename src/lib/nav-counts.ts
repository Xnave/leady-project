import { cache } from "react";
import { countMailboxUnread } from "@/lib/crm/mailbox";
import { needsWhere } from "@/lib/crm/needs";
import { countClientsNeedingYou } from "@/lib/documents/clients-nav";
import { prisma } from "@/lib/db";
import { logCrmPerf } from "@/lib/perf";

export type NavCounts = {
  /** The "needs you" count. */
  leads: number;
  /** Clients whose document file waits on the team (open documents task). */
  clients: number;
  /** Unread live (non-demo) conversations for תיבת הודעות. */
  inbox: number;
};

export const getNavCounts = cache(async (tenantId: string): Promise<NavCounts> => {
  const started = Date.now();
  // Demo leads count here on purpose (owner request, 7cc16f2); the CRM list hides
  // them unless "show demo" is on. Mailbox unread excludes demo-*.
  const [leads, clients, inbox] = await Promise.all([
    prisma.lead.count({ where: { tenantId, ...needsWhere(new Date()) } }),
    countClientsNeedingYou(tenantId),
    countMailboxUnread(tenantId),
  ]);
  logCrmPerf("crm.nav_counts", { tenantId, leads, clients, inbox, ms: Date.now() - started });
  return { leads, clients, inbox };
});
