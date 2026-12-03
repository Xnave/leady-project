/**
 * Operator mailbox: live (non-demo) conversations for תיבת הודעות.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { leadDisplayName } from "@/lib/leads";
import { loadLeadView } from "@/lib/crm/view-lead";
import type { LeadViewDTO } from "@/lib/crm/view";
import type { UiCopy, UiLang } from "@/lib/ui";

const NOT_DEMO: Prisma.LeadWhereInput = { NOT: { externalUserId: { startsWith: "demo-" } } };

export type MailboxThread = {
  id: string;
  name: string;
  channel: string;
  conversationId: string | null;
  conversationStatus: string | null;
  preview: string;
  lastRole: string | null;
  at: string;
  unread: boolean;
  stage: string | null;
  followUpReason: string | null;
};

export type MailboxData = {
  threads: MailboxThread[];
  counts: { all: number; unread: number };
  selected: LeadViewDTO | null;
};

function baseWhere(tenantId: string): Prisma.LeadWhereInput {
  return {
    tenantId,
    ...NOT_DEMO,
    lastLeadMessageAt: { not: null },
  };
}

export async function countMailboxUnread(tenantId: string): Promise<number> {
  return prisma.lead.count({
    where: { ...baseWhere(tenantId), adminUnread: true },
  });
}

export async function loadMailbox(o: {
  tenantId: string;
  ui: UiCopy;
  lang: UiLang;
  leadId?: string | null;
  tab?: "all" | "unread";
  q?: string;
  channel?: "whatsapp" | "instagram" | "facebook" | null;
  take?: number;
}): Promise<MailboxData> {
  const take = o.take ?? 60;
  const where: Prisma.LeadWhereInput = {
    ...baseWhere(o.tenantId),
    ...(o.tab === "unread" ? { adminUnread: true } : {}),
    ...(o.channel ? { channel: { provider: o.channel } } : {}),
  };

  const [rows, all, unread] = await Promise.all([
    prisma.lead.findMany({
      where,
      orderBy: { lastLeadMessageAt: "desc" },
      take,
      select: {
        id: true,
        displayName: true,
        externalUserId: true,
        fields: true,
        adminUnread: true,
        lastLeadMessageAt: true,
        pipelineStage: true,
        attentionReason: true,
        channel: { select: { provider: true } },
        conversations: {
          orderBy: { updatedAt: "desc" },
          take: 1,
          select: {
            id: true,
            status: true,
            messages: {
              orderBy: { createdAt: "desc" },
              take: 1,
              select: { role: true, text: true, createdAt: true },
            },
          },
        },
      },
    }),
    prisma.lead.count({ where: baseWhere(o.tenantId) }),
    countMailboxUnread(o.tenantId),
  ]);

  const q = (o.q ?? "").trim().toLowerCase();
  let threads: MailboxThread[] = rows.map((l) => {
    const convo = l.conversations[0];
    const last = convo?.messages[0];
    return {
      id: l.id,
      name: leadDisplayName(l),
      channel: l.channel.provider,
      conversationId: convo?.id ?? null,
      conversationStatus: convo?.status ?? null,
      preview: (last?.text ?? "").replace(/\s+/g, " ").trim(),
      lastRole: last?.role ?? null,
      at: (last?.createdAt ?? l.lastLeadMessageAt ?? new Date()).toISOString(),
      unread: l.adminUnread,
      stage: l.pipelineStage,
      followUpReason: l.attentionReason,
    };
  });

  if (q) {
    threads = threads.filter(
      (t) => t.name.toLowerCase().includes(q) || t.preview.toLowerCase().includes(q),
    );
  }

  let selectedId = o.leadId?.trim() || null;
  if (selectedId && !threads.some((t) => t.id === selectedId)) {
    // Selected lead may be filtered out of the current tab; still try to load it.
  }
  if (!selectedId && threads.length > 0) selectedId = threads[0]!.id;

  const selected =
    selectedId != null
      ? await loadLeadView(o.tenantId, selectedId, o.ui, o.lang, "lite")
      : null;

  // Drop demo / missing selections quietly.
  const selectedOk =
    selected && !selected.demo
      ? selected
      : selectedId && threads[0]
        ? await loadLeadView(o.tenantId, threads[0].id, o.ui, o.lang, "lite")
        : null;

  return {
    threads,
    counts: { all, unread },
    selected: selectedOk && !selectedOk.demo ? selectedOk : null,
  };
}
