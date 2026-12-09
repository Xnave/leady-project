/**
 * Production-shaped helper for HTTP mock CRM → Inngest sync → campaign wake.
 *
 * Prerequisites: npm run dev, npm run inngest:start, npm run mock-crm,
 * HTTP ClientSource + following campaign configured (see docs/campaign-crm-e2e.md).
 *
 *   CAMPAIGN_CRM_TENANT_ID=... \
 *   CAMPAIGN_CRM_SOURCE_ID=... \
 *   CAMPAIGN_CRM_CAMPAIGN_ID=... \
 *   npm run campaign-crm:e2e -- --sync --wait-ms 120000
 *
 * Does not invent a local wake shortcut: sync goes through Inngest like production.
 */
import { prisma } from "@/lib/db";
import { inngest } from "@/inngest/client";
import { syncEvent } from "@/lib/client-sources/dispatch";

function argFlag(name: string): boolean {
  return process.argv.includes(name);
}

function argValue(name: string, fallback: string): string {
  const i = process.argv.indexOf(name);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1]!;
  return fallback;
}

function env(name: string): string {
  const v = process.env[name]?.trim() ?? "";
  if (!v) throw new Error(`Missing ${name}`);
  return v;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

async function main(): Promise<void> {
  try {
    process.loadEnvFile();
  } catch {
    /* optional */
  }

  const tenantId = env("CAMPAIGN_CRM_TENANT_ID");
  const sourceId = env("CAMPAIGN_CRM_SOURCE_ID");
  const campaignId = process.env.CAMPAIGN_CRM_CAMPAIGN_ID?.trim() || "";
  const mockUrl = (process.env.MOCK_CRM_URL ?? "http://127.0.0.1:4099").replace(/\/+$/, "");
  const waitMs = Number(argValue("--wait-ms", "120000"));
  const doSync = argFlag("--sync");

  const health = await fetch(`${mockUrl}/health`).then((r) => r.json() as Promise<{ clients: number; dripMs: number }>);
  console.log(JSON.stringify({ msg: "campaign_crm.mock_health", ...health, mockUrl }));

  const beforeContacts = await prisma.contact.count({ where: { tenantId, sourceId } });
  console.log(JSON.stringify({ msg: "campaign_crm.contacts_before", count: beforeContacts }));

  if (doSync) {
    const ids = await inngest.send(syncEvent(tenantId, sourceId, "incremental"));
    console.log(JSON.stringify({ msg: "campaign_crm.sync_sent", ids, mode: "incremental" }));
  } else {
    console.log(JSON.stringify({ msg: "campaign_crm.sync_skipped", hint: "pass --sync to send client-sources/sync.requested" }));
  }

  const deadline = Date.now() + (Number.isFinite(waitMs) ? waitMs : 120_000);
  let created = 0;
  let sendRow: { id: string; status: string; contactId: string | null; phone: string } | null = null;

  while (Date.now() < deadline) {
    const after = await prisma.contact.count({ where: { tenantId, sourceId } });
    created = after - beforeContacts;
    if (campaignId && created > 0) {
      const newest = await prisma.contact.findFirst({
        where: { tenantId, sourceId },
        orderBy: { createdAt: "desc" },
        select: { id: true, phone: true },
      });
      if (newest) {
        const row = await prisma.campaignSend.findFirst({
          where: { tenantId, campaignId, OR: [{ contactId: newest.id }, { phone: newest.phone }] },
          select: { id: true, status: true, contactId: true, phone: true },
          orderBy: { createdAt: "desc" },
        });
        if (row) sendRow = row;
      }
    }
    if (created > 0 && (!campaignId || sendRow)) break;
    await sleep(2_000);
  }

  const campaign = campaignId
    ? await prisma.campaign.findFirst({
        where: { id: campaignId, tenantId },
        select: { status: true, waitReason: true },
      })
    : null;

  let knownUnknown: Record<string, unknown> | null = null;
  if (sendRow?.contactId) {
    const contact = await prisma.contact.findFirst({
      where: { id: sendRow.contactId, tenantId },
      select: { id: true, phone: true, leadId: true },
    });
    const leadByPhone = contact?.phone
      ? await prisma.lead.findFirst({
          where: { tenantId, externalUserId: contact.phone },
          select: { id: true, externalUserId: true },
        })
      : null;
    const conv = sendRow.id
      ? await prisma.campaignSend.findFirst({
          where: { id: sendRow.id, tenantId },
          select: { leadId: true, status: true, error: true, threadRecordedAt: true },
        })
      : null;
    const conversation = conv?.leadId
      ? await prisma.conversation.findFirst({
          where: { tenantId, leadId: conv.leadId },
          orderBy: { updatedAt: "desc" },
          select: { id: true, leadId: true, lifecycleReason: true },
        })
      : null;
    knownUnknown = {
      contactLeadId: contact?.leadId ?? null,
      sendLeadId: conv?.leadId ?? null,
      sendStatus: conv?.status ?? sendRow.status,
      sendError: conv?.error ?? null,
      threadRecordedAt: conv?.threadRecordedAt ?? null,
      priorOrLinkedLeadId: leadByPhone?.id ?? null,
      conversation,
      note:
        conv?.error === "dry_run"
          ? "dry_run: no lead/thread expected; use allowlisted phone + Zernio for known/unknown"
          : contact?.leadId && leadByPhone && contact.leadId === leadByPhone.id
            ? "known_or_linked"
            : conversation?.lifecycleReason === "campaign"
              ? "unknown_new_campaign_thread"
              : "inspect_manually",
    };
  }

  console.log(
    JSON.stringify({
      msg: "campaign_crm.result",
      contactsCreated: created,
      campaign,
      campaignSend: sendRow,
      knownUnknown,
      ok: created > 0 && (!campaignId || Boolean(sendRow)),
    }),
  );

  if (created <= 0) {
    console.error("No new contacts. Wait for MOCK_CRM drip, then re-run with --sync (Inngest must be running).");
    process.exitCode = 1;
  } else if (campaignId && !sendRow) {
    console.error("Contact created but no CampaignSend yet. Check waiting_for_clients wake in Inngest.");
    process.exitCode = 1;
  }

  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect().catch(() => {});
  process.exit(1);
});
