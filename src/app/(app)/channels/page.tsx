import { cookies } from "next/headers";
import {
  ChannelAgentRepliesToggle,
  ChannelReplyScope,
  ChannelStatusMark,
  ChannelsReplyState,
  TenantAgentRepliesToggle,
} from "@/components/AgentRepliesControls";
import { FacebookPagePicker } from "@/components/channels/FacebookPagePicker";
import { ReplyPauses } from "@/components/channels/ReplyPauses";
import { WhatsAppPaymentDot } from "@/components/channels/WhatsAppPaymentNote";
import { WhatsAppPaymentGuideButton } from "@/components/channels/WhatsAppPaymentGuideButton";
import { ConnectChannelButton } from "@/components/ConnectChannelButton";
import { PageHeader } from "@/components/PageHeader";
import { FACEBOOK_CONNECT_COOKIE } from "@/lib/channels/facebook-connect";
import { whatsAppPaymentForTenant } from "@/lib/channels/whatsapp-payment";
import { getUiLang } from "@/lib/cookies";
import { prisma } from "@/lib/db";
import { requirePermissionForPage } from "@/lib/tenant-role";
import { fillUi, uiCopy } from "@/lib/ui";
import { zernioConfigured } from "@/lib/zernio";

export const dynamic = "force-dynamic";

function isLiveChannel(ch: {
  providerAccountId: string;
  providerExternalId: string | null;
}) {
  return (
    !ch.providerAccountId.startsWith("demo-") &&
    !String(ch.providerExternalId ?? "").startsWith("local-")
  );
}

export default async function ChannelsPage({
  searchParams,
}: {
  searchParams: Promise<{ connected?: string; error?: string; facebookPages?: string }>;
}) {
  const { connected, error, facebookPages } = await searchParams;
  const { tenantId } = await requirePermissionForPage("channels");
  const lang = await getUiLang();
  const ui = uiCopy(lang);
  const [tenant, channels, payment, pauses, jar] = await Promise.all([
    prisma.tenant.findFirst({
      where: { id: tenantId },
      select: { agentRepliesEnabled: true },
    }),
    prisma.channelConnection.findMany({
      where: { tenantId },
      include: { agent: true },
    }),
    whatsAppPaymentForTenant(tenantId),
    prisma.suppression.findMany({
      where: { tenantId },
      select: { phone: true },
      orderBy: { createdAt: "desc" },
    }),
    cookies(),
  ]);
  const ready = zernioConfigured();
  const liveWa = channels.find((ch) => ch.provider === "whatsapp" && isLiveChannel(ch));
  const liveIg = channels.find((ch) => ch.provider === "instagram" && isLiveChannel(ch));
  const liveFb = channels.find((ch) => ch.provider === "facebook" && isLiveChannel(ch));
  const showPagePicker = facebookPages === "1" || Boolean(jar.get(FACEBOOK_CONNECT_COOKIE)?.value);

  const toggleLabels = {
    agentRepliesTitle: ui.channels.agentRepliesTitle,
    agentRepliesHint: ui.channels.agentRepliesHint,
    agentRepliesSwitch: ui.channels.agentRepliesSwitch,
    agentRepliesOn: ui.channels.agentRepliesOn,
    agentRepliesOff: ui.channels.agentRepliesOff,
    channelAgentReplies: ui.channels.channelAgentReplies,
    repliesEyebrow: ui.channels.repliesEyebrow,
    saveFailed: ui.channels.agentRepliesSaveFailed,
  };

  const rows = [
    {
      provider: "whatsapp" as const,
      mark: "W",
      label: ui.common.whatsapp,
      live: liveWa,
      connectLabel: liveWa ? ui.channels.manageChannel : ui.common.connectWhatsApp,
    },
    {
      provider: "instagram" as const,
      mark: "IG",
      label: ui.common.instagram,
      live: liveIg,
      connectLabel: liveIg ? ui.channels.manageChannel : ui.common.connectInstagram,
    },
    {
      provider: "facebook" as const,
      mark: "f",
      label: ui.common.facebook,
      live: liveFb,
      connectLabel: liveFb ? ui.channels.manageChannel : ui.common.connectFacebook,
    },
  ];
  const liveCount = rows.filter((row) => row.live?.enabled).length;
  const health = liveCount > 0 ? "ok" : "none";
  const paymentStatus = payment?.status ?? "";
  const success =
    connected === "instagram"
      ? ui.channels.instagramConnectedSuccess
      : connected === "facebook"
        ? ui.channels.facebookConnectedSuccess
        : connected
          ? ui.channels.connectedSuccess
          : "";

  const tenantReplies = tenant?.agentRepliesEnabled !== false;

  return (
    <ChannelsReplyState initialTenantEnabled={tenantReplies}>
    <div className="channel-page">
      <PageHeader title={ui.page.channelsTitle} blurb={ui.channels.blurb} />
      {success ? <div className="status-banner ok">{success}</div> : null}
      {error ? <div className="status-banner warn">{error}</div> : null}
      {!ready ? <p className="muted">{ui.common.zernioMissing}</p> : null}

      <section className={`channel-health ${health}`} aria-live="polite">
        <span className="channel-health-mark" aria-hidden="true">
          {health === "ok" ? "✓" : "!"}
        </span>
        <div>
          <strong>{fillUi(ui.channels.healthCount, { n: liveCount })}</strong>
          <small>{health === "ok" ? ui.channels.healthLiveBody : ui.channels.healthNoneBody}</small>
        </div>
        <span className={`badge${health === "ok" ? "" : " badge-warn"}`}>
          {health === "ok" ? ui.channels.healthLivePill : ui.channels.healthNonePill}
        </span>
      </section>

      {showPagePicker ? (
        <FacebookPagePicker
          title={ui.channels.pagePickerTitle}
          hint={ui.channels.pagePickerHint}
          empty={ui.channels.pagePickerEmpty}
          submit={ui.channels.pagePickerSubmit}
          failed={ui.channels.pagePickerFailed}
          expired={ui.channels.pagePickerExpired}
        />
      ) : null}

      {!liveWa && ready ? (
        <div className="card">
          <h2>{ui.channels.connectStepsTitle}</h2>
          <ol className="connect-steps">
            <li>{ui.channels.stepConnect}</li>
            <li>{ui.channels.stepVerify}</li>
            <li>{ui.channels.stepLive}</li>
          </ol>
        </div>
      ) : null}

      <div className="channel-grid">
        {rows.map((row) => {
          const account = row.live?.providerAccountId;
          const card = (
            <>
            <div className="channel-card-top">
              <div className="channel-brand">
                <div className={`channel-logo ${row.provider}`} aria-hidden="true">
                  {row.mark}
                </div>
                {account ? (
                  <span dir="ltr" className="channel-account ltr-isolate">
                    {account}
                  </span>
                ) : null}
              </div>
              <ChannelStatusMark
                connected={Boolean(row.live?.enabled)}
                channelPaused={row.live?.agentRepliesEnabled === false}
                connectedLabel={ui.channels.statusConnected}
                disconnectedLabel={ui.channels.statusDisconnected}
              />
            </div>
            <div className="channel-title">
              <h2>{row.label}</h2>
            </div>
            {row.live ? (
              <div className="channel-meta">
                <div className="channel-reply-line">
                  <span>
                    <i />
                    {ui.channels.incomingReplies}
                  </span>
                  <ChannelAgentRepliesToggle labels={toggleLabels} />
                </div>
              </div>
            ) : (
              <>
                <p>{ui.channels.connectPrompt}</p>
                <div className="channel-empty-note">{ui.channels.emptyNote}</div>
              </>
            )}
            {row.provider === "whatsapp" && row.live ? (
              <div className={`channel-payment-alert${paymentStatus === "active" ? " ok" : paymentStatus === "" ? " pending" : ""}`} role="status">
                <div className="channel-payment-copy">
                  <WhatsAppPaymentDot payment={payment} copy={ui.whatsappPayment} lang={lang} />
                  {paymentStatus === "active" ? null : <small>{ui.channels.paymentHint}</small>}
                </div>
                {paymentStatus !== "active" ? (
                  <WhatsAppPaymentGuideButton
                    label={ui.channels.paymentGuide}
                    closeLabel={ui.campaigns.close}
                    copy={{
                      confirmPayment: ui.campaigns.confirmPayment,
                      confirmPaymentLink: ui.campaigns.confirmPaymentLink,
                      confirmPaymentAccount: ui.campaigns.confirmPaymentAccount,
                    }}
                  />
                ) : null}
              </div>
            ) : null}
            {ready ? (
              <ConnectChannelButton
                provider={row.provider}
                label={row.connectLabel}
                errorLabel={ui.errors.connectFailed}
                primary={!row.live}
              />
            ) : null}
            </>
          );
          return (
          <article
            className={`channel-card ${row.provider}-channel ${row.live?.enabled ? "is-connected" : "is-disconnected"}`}
            key={row.provider}
          >
            {row.live ? (
              <ChannelReplyScope
                channelId={row.live.id}
                initialEnabled={row.live.agentRepliesEnabled !== false}
                labels={toggleLabels}
              >
                {card}
              </ChannelReplyScope>
            ) : (
              card
            )}
          </article>
          );
        })}
      </div>

      <TenantAgentRepliesToggle
        initialEnabled={tenantReplies}
        labels={toggleLabels}
      >
        <ReplyPauses
          initialPhones={pauses.map((row) => row.phone)}
          title={ui.channels.pauseTitle}
          hint={ui.channels.pauseHint}
          placeholder={ui.channels.pausePlaceholder}
          addLabel={ui.channels.pauseAdd}
          removeLabel={ui.channels.pauseRemove}
          invalidLabel={ui.channels.pauseInvalid}
          emptyLabel={ui.channels.pauseEmpty}
        />
      </TenantAgentRepliesToggle>
    </div>
    </ChannelsReplyState>
  );
}
