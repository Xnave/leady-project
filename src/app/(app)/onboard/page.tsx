import { OnboardWizard } from "@/components/OnboardWizard";
import { PageHeader } from "@/components/PageHeader";
import { DigestSettingsForm, type DigestPreview } from "@/components/crm/DigestSettingsForm";
import { bookingCollectFromFlow } from "@/lib/flow/booking-collect";
import { resolveBookingStance } from "@/lib/flow/catalog";
import { prisma } from "@/lib/db";
import { loadInstanceConfig } from "@/lib/capability-instances";
import { publicDocumentConfig } from "@/lib/flow/document-config";
import { parseBookingConfig } from "@/lib/flow/booking-config";
import { DIGEST_SECTORS, DIGEST_TEMPLATES, digestTemplatePreview, type DigestSector } from "@/lib/crm/digest-templates";
import { getUiLang } from "@/lib/cookies";
import { requirePermissionForPage, visibleScreenKeys } from "@/lib/tenant-role";
import type { FlowDefinition, TalkStage } from "@/lib/flow/types";
import { uiCopy } from "@/lib/ui";

export const dynamic = "force-dynamic";

export default async function OnboardPage() {
  const { tenantId } = await requirePermissionForPage("setup");
  const lang = await getUiLang();
  const ui = uiCopy(lang);
  const tenant = await prisma.tenant.findFirst({ where: { id: tenantId } });
  if (!tenant) return <p className="empty-state">{ui.errors.noTenant}</p>;
  const [bookingConfig, reservationConfig, documentConfig] = await Promise.all([
    loadInstanceConfig({ tenantId, capabilityId: "booking" }),
    loadInstanceConfig({ tenantId, capabilityId: "reservations" }),
    loadInstanceConfig({ tenantId, capabilityId: "documents" }),
  ]);
  const booking = parseBookingConfig(bookingConfig);
  const agent = await prisma.agent.findFirst({ where: { tenantId } });
  const flow = agent?.flow as FlowDefinition | undefined;
  const talk = flow?.stages?.talk as TalkStage | undefined;
  const capabilities = talk?.capabilities ?? undefined;
  const bookingStance = resolveBookingStance({
    catalogId: agent?.catalogId,
    stage: talk,
  });
  const screens = await visibleScreenKeys();
  const digestPreviews = Object.fromEntries(
    DIGEST_SECTORS.map((sector) => {
      const template = DIGEST_TEMPLATES[sector];
      return [sector, { body: digestTemplatePreview(template, tenant.name), footer: template.footer, button: template.button }];
    }),
  ) as Record<DigestSector, DigestPreview>;

  return (
    <div>
      <PageHeader title={ui.page.setupTitle} blurb={ui.page.setupBlurb} />
      <OnboardWizard
        digest={screens.includes("digest") ? (
          <DigestSettingsForm
            labels={{
              digestEnabled: ui.crm.digestEnabled,
              digestHour: ui.crm.digestHour,
              digestFeatureOff: ui.crm.digestFeatureOff,
              digestSector: ui.crm.digestSector,
              digestSectorAuto: ui.crm.digestSectorAuto,
              digestSectorNames: ui.crm.digestSectorNames,
              digestConnect: ui.crm.digestConnect,
              digestConnectOpen: ui.crm.digestConnectOpen,
              digestConnectedTo: ui.crm.digestConnectedTo,
              digestDisconnect: ui.crm.digestDisconnect,
              digestNoPlatformNumber: ui.crm.digestNoPlatformNumber,
              digestWhatsAppTitle: ui.crm.digestWhatsAppTitle,
              digestSettingsTitle: ui.crm.digestSettingsTitle,
              digestStatusOn: ui.crm.digestStatusOn,
              digestStatusOff: ui.crm.digestStatusOff,
              digestStepCopy: ui.crm.digestStepCopy,
              digestStepSend: ui.crm.digestStepSend,
              digestCopy: ui.crm.digestCopy,
              digestCopied: ui.crm.digestCopied,
              digestCodeExpiry: ui.crm.digestCodeExpiry,
              digestNewCode: ui.crm.digestNewCode,
              digestRefresh: ui.crm.digestRefresh,
              digestPreview: ui.crm.digestPreview,
              digestConnectIntro: ui.crm.digestConnectIntro,
              alertsTitle: ui.crm.alertsTitle,
              alertsBlurb: ui.crm.alertsBlurb,
              alertsEnabled: ui.crm.alertsEnabled,
              alertApprovals: ui.crm.alertApprovals,
              alertHandoffs: ui.crm.alertHandoffs,
              alertsNeedConnect: ui.crm.alertsNeedConnect,
              quietHoursEnabled: ui.crm.quietHoursEnabled,
              quietFrom: ui.crm.quietFrom,
              quietTo: ui.crm.quietTo,
              quietMode: ui.crm.quietMode,
              quietModeNames: ui.crm.quietModeNames,
              save: ui.common.save,
              saving: ui.common.saving,
              saved: ui.crm.saved,
              loadFailed: ui.crm.loadFailed,
            }}
            previews={digestPreviews}
          />
        ) : null}
        uiLang={lang}
        name={tenant.name}
        phone={tenant.phone ?? ""}
        intro={tenant.intro ?? ""}
        knowledgeText={agent?.knowledgeText ?? ""}
        catalogId={agent?.catalogId ?? "inbox"}
        capabilities={capabilities}
        bookingStance={bookingStance}
        chatLanguage={
          tenant && "chatLanguage" in tenant && typeof tenant.chatLanguage === "string"
            ? tenant.chatLanguage
            : "multi"
        }
        idleResetDays={tenant.idleResetDays ?? 5}
        venueAddress={booking.venueAddress}
        venueHours={booking.venueHours}
        bookingRequestTemplate={booking.messageTemplates.request ?? ""}
        bookingApprovedTemplate={booking.messageTemplates.approved ?? ""}
        bookingRejectedTemplate={booking.messageTemplates.rejected ?? ""}
        reservationConfig={reservationConfig}
        documentConfig={publicDocumentConfig(documentConfig)}
        bookingCollect={bookingCollectFromFlow(flow)}
        persona={agent?.persona}
      />
    </div>
  );
}
