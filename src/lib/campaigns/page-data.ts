import { redirect } from "next/navigation";
import { CSV_KIND } from "@/lib/client-sources/csv";
import { messageFields } from "@/lib/client-sources/message-fields";
import { relTime } from "@/components/crm/format";
import { prisma } from "@/lib/db";
import { formatPhoneDisplay } from "@/lib/leads";
import { requirePermissionForPage } from "@/lib/tenant-role";
import type { UiLang } from "@/lib/ui";
import { loadCampaignSettings, tenantWhatsAppAccount } from "./store";
import { expectedParamCount } from "./manage";
import { contactCounts, filledCounts, sampleLeads, samplePeople, type SamplePerson } from "./sample-people";

/** Owner/admin page guard. Templates stay available when the campaigns add-on is off. */
export async function templatePageAccess() {
  const access = await requirePermissionForPage("campaigns");
  const settings = await loadCampaignSettings(access.tenantId);
  return { ...access, settings };
}

/** Owner/admin page guard for the campaigns add-on. */
export async function campaignPageAccess() {
  const access = await templatePageAccess();
  if (!access.settings.enabled) redirect("/");
  return access;
}

export type EditorTemplate = { id: string; title: string; text: string; body: string; category: string; paramCount: number; examples: string[] };
export type MappedTag = { key: string; label: string; /** People with a phone who have a value. */ filled: number };
export type EditorSource = {
  id: string;
  label: string;
  kind: string;
  tags: MappedTag[];
  /** People with a usable phone. The sending rules can leave some of them out. */
  reachable: number;
  /** Of those, how many have a name. */
  named: number;
  /** "2 hours ago", "" before the first sync. */
  updated: string;
  /** False for a file, which changes only when a new one is uploaded. */
  syncs: boolean;
  /** A few people for the live preview. */
  people: SamplePerson[];
};

/** Fields of this source that a template variable can use. */
export function mappedTags(source: { kind: string; config: unknown }, lang: UiLang, filled: Map<string, number>): MappedTag[] {
  return messageFields(source).map((f) => ({ key: f.key, label: f.label[lang], filled: filled.get(f.key) ?? 0 }));
}

export async function editorData(tenantId: string, lang: UiLang, leadIds: string[] = []) {
  const [templates, sources, tenant, account, counts, leads] = await Promise.all([
    prisma.whatsAppTemplate.findMany({
      where: { tenantId, status: "APPROVED" },
      orderBy: { createdAt: "desc" },
      select: { id: true, title: true, text: true, body: true, category: true, examples: true },
    }),
    prisma.clientSource.findMany({
      where: { tenantId },
      orderBy: { createdAt: "asc" },
      select: { id: true, label: true, kind: true, config: true, lastSyncAt: true },
    }),
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
    tenantWhatsAppAccount(tenantId),
    contactCounts(tenantId),
    sampleLeads(tenantId, leadIds),
  ]);
  const [people, filled] = await Promise.all([
    Promise.all(sources.map((s) => samplePeople(tenantId, { sourceId: s.id }))),
    Promise.all(sources.map((s) => filledCounts(tenantId, s))),
  ]);
  return {
    templates: templates.map(
      (t): EditorTemplate => ({
        id: t.id,
        title: t.title,
        text: t.text,
        body: t.body,
        category: t.category,
        paramCount: expectedParamCount(t.body),
        examples: Array.isArray(t.examples) ? t.examples.filter((e): e is string => typeof e === "string") : [],
      }),
    ),
    sources: sources.map(
      (s, i): EditorSource => ({
        id: s.id,
        label: s.label,
        kind: s.kind,
        tags: mappedTags(s, lang, filled[i]),
        reachable: counts.get(s.id)?.reachable ?? 0,
        named: counts.get(s.id)?.named ?? 0,
        updated: s.lastSyncAt ? relTime(s.lastSyncAt.toISOString(), lang) : "",
        syncs: s.kind !== CSV_KIND,
        people: people[i],
      }),
    ),
    leads,
    hasClientSource: sources.length > 0,
    businessName: tenant?.name ?? "",
    whatsappPhone: account ? formatPhoneDisplay(account.phone) || account.phone : null,
  };
}

export type EditorData = Awaited<ReturnType<typeof editorData>>;

/** Lead ids from the leads page, kept only when they belong to this tenant. */
export async function pickedLeadIds(tenantId: string, raw: string | undefined): Promise<string[]> {
  const ids = (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 2000);
  if (!ids.length) return [];
  const rows = await prisma.lead.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true } });
  return rows.map((r) => r.id);
}
