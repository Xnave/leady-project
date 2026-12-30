"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState, type CSSProperties } from "react";
import { LeadPeek } from "@/components/crm/LeadPeek";
import { initials, relTime } from "@/components/crm/format";
import { Icon, type IconName } from "@/components/crm/Icon";
import { avatarDotClass } from "@/components/crm/rows";
import { crmApi } from "@/components/crm/crm-client";
import type { HomeData } from "@/lib/crm/home";
import { NEEDS_REASONS, RANKED_STAGES, type FollowUpReason, type PipelineStage } from "@/lib/crm/types";
import type { LeadRowDTO } from "@/lib/crm/view";
import { fillUi, type UiCopy, type UiLang } from "@/lib/ui";

const FU_ICON: Record<FollowUpReason, IconName> = { handoff: "hand", approval: "clock", reminder: "bell", cold: "cold" };

const STAGE_TONE: Record<(typeof RANKED_STAGES)[number] | "postponed", string> = {
  new: "new",
  talking: "talking",
  qualified: "qualified",
  link_sent: "link",
  pending: "pending",
  won: "won",
  postponed: "postponed",
};

function locale(lang: UiLang): string {
  return lang === "he" ? "he-IL" : "en-GB";
}

export function HomeDashboard({
  data,
  ui,
  lang,
  nowIso,
  tz,
  wonLabel,
  showClientsNeeds,
  showUpcoming,
  upcomingTitle,
}: {
  data: HomeData;
  ui: UiCopy;
  lang: UiLang;
  nowIso: string;
  tz: string;
  wonLabel: string;
  showClientsNeeds: boolean;
  showUpcoming: boolean;
  upcomingTitle: string;
}) {
  const now = useMemo(() => new Date(nowIso), [nowIso]);
  const router = useRouter();
  const [peekId, setPeekId] = useState<string | null>(null);

  const peekRows = useMemo(() => {
    const byId = new Map<string, LeadRowDTO>();
    for (const r of data.needs) byId.set(r.id, r);
    return byId;
  }, [data.needs]);

  const peekRow = peekId ? peekRows.get(peekId) ?? null : null;

  const markRead = useCallback((ids: string[]) => {
    for (const id of ids) void crmApi.setUnread(id, false);
  }, []);

  const openLead = useCallback(
    (id: string) => {
      if (data.clientFileIds.includes(id)) {
        router.push(`/clients/${id}`);
        return;
      }
      if (data.recent.some((r) => r.id === id)) {
        router.push(`/inbox?leadId=${id}`);
        return;
      }
      setPeekId(id);
      const row = peekRows.get(id);
      if (row?.unread) markRead([id]);
    },
    [data.clientFileIds, data.recent, markRead, peekRows, router],
  );

  const closePeek = useCallback(() => setPeekId(null), []);

  const { counts } = data;
  const stats = [
    {
      label: ui.home.metricNeeds,
      value: counts.needs,
      note: ui.home.metricNeedsNote,
      accent: "teal" as const,
      href: "/leads?tab=needs",
      icon: "hand" as IconName,
    },
    {
      label: ui.home.metricNewLeads,
      value: data.week.newLeads,
      note: ui.home.metricPeriodWeek,
      accent: "purple" as const,
      href: "/leads?tab=all",
      icon: "plus" as IconName,
    },
    {
      label: ui.home.metricAgentReplies,
      value: data.week.agentReplies,
      note: ui.home.metricPeriodWeek,
      accent: "blue" as const,
      icon: "msg" as IconName,
    },
    {
      label: ui.home.metricActive,
      value: counts.active,
      note: ui.home.metricActiveNote,
      accent: "amber" as const,
      href: "/leads?tab=active",
      icon: "flag" as IconName,
    },
  ];

  return (
    <>
      <section className="home-stat-grid home-reveal" aria-label={ui.home.weekTitle} style={{ "--i": 2 } as CSSProperties}>
        {stats.map((s) => (
          <StatCard key={s.label} {...s} />
        ))}
      </section>

      <PipelineStrip counts={counts} ui={ui} wonLabel={wonLabel} />

      <div className="home-grid home-grid-main home-reveal" style={{ "--i": 3 } as CSSProperties}>
        <AttentionPanel
          data={data}
          ui={ui}
          lang={lang}
          now={now}
          showClientsNeeds={showClientsNeeds}
          onOpenLead={openLead}
        />
        <ActivityPanel data={data} ui={ui} />
      </div>

      <div
        className={`home-grid home-reveal${data.agent ? " home-grid-secondary" : ""}`}
        style={{ "--i": 4 } as CSSProperties}
      >
        <RecentPanel data={data} ui={ui} lang={lang} now={now} onOpenLead={openLead} />
        {data.agent ? <AgentCard data={data} ui={ui} /> : null}
      </div>

      {showUpcoming ? (
        <div className="home-reveal" style={{ "--i": 5 } as CSSProperties}>
          <UpcomingPanel data={data} ui={ui} lang={lang} tz={tz} title={upcomingTitle} onOpenLead={openLead} />
        </div>
      ) : null}

      <LeadPeek
        leadId={peekId}
        peekRow={peekRow}
        onClose={closePeek}
        onChanged={() => {
          router.refresh();
        }}
        ui={ui}
        lang={lang}
        wonLabel={wonLabel}
      />
    </>
  );
}

function StatCard({
  label,
  value,
  note,
  accent,
  href,
  icon,
}: {
  label: string;
  value: number;
  note: string;
  accent: "teal" | "purple" | "blue" | "amber";
  href?: string;
  icon: IconName;
}) {
  const body = (
    <>
      <div className="stat-top">
        <span>{label}</span>
        <span className={`stat-icon ${accent}`} aria-hidden="true">
          <Icon name={icon} small />
        </span>
      </div>
      <div className="stat-bottom">
        <span className="stat-value">{value}</span>
        <span className="stat-note">{note}</span>
      </div>
    </>
  );
  return href ? (
    <Link href={href} className="stat-card">
      {body}
    </Link>
  ) : (
    <div className="stat-card">{body}</div>
  );
}

function PanelHead({
  id,
  title,
  count,
  href,
  ui,
  countClass,
}: {
  id: string;
  title: string;
  count?: number;
  href?: string;
  ui: UiCopy;
  countClass?: string;
}) {
  return (
    <div className="home-panel-head">
      <h2 id={id}>
        {title}
        {count != null && count > 0 ? <span className={countClass ?? "home-count"}>{count}</span> : null}
      </h2>
      {href ? (
        <Link href={href} className="home-more">
          {ui.home.viewAll}
        </Link>
      ) : null}
    </div>
  );
}

function PipelineStrip({
  counts,
  ui,
  wonLabel,
}: {
  counts: HomeData["counts"];
  ui: UiCopy;
  wonLabel: string;
}) {
  const stages = ([...RANKED_STAGES, "postponed"] as const).filter((s) => (s !== "link_sent" && s !== "postponed") || counts.byStage[s] > 0);
  const total = stages.reduce((sum, s) => sum + counts.byStage[s], 0);
  const label = (s: PipelineStage) => (s === "won" ? wonLabel : ui.crm.stages[s]);
  const href = (s: PipelineStage) => (s === "won" ? "/leads?tab=won" : `/leads?tab=active&stage=${s}`);
  if (total === 0) return null;
  return (
    <section className="home-pipeline-strip home-reveal card" aria-label={ui.home.pipelineTitle} style={{ "--i": 2.5 } as CSSProperties}>
      <div className="home-pipeline-strip-label">{ui.home.pipelineTitle}</div>
      <ol className="home-stages home-stages-inline">
        {stages.map((s) => (
          <li key={s}>
            <Link href={href(s)} className="home-stage">
              <span className="home-stage-label">
                <span className={`home-stage-swatch tone-${STAGE_TONE[s]}`} aria-hidden="true" />
                {label(s)}
              </span>
              <span className="home-stage-n">{counts.byStage[s]}</span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}

function ActivityPanel({ data, ui }: { data: HomeData; ui: UiCopy }) {
  const [period, setPeriod] = useState<"week" | "month">("week");
  const periodData = period === "week" ? data.activityWeek : data.activityMonth;
  const days = periodData.days;
  // Scale so the tallest bar reaches the top tick (no nice-round padding).
  const max = Math.max(1, ...days.map((d) => Math.max(d.current, d.prior)));
  const ticks = [max, Math.round((max * 3) / 4), Math.round(max / 2), Math.round(max / 4), 0];
  const title = period === "week" ? ui.home.activityTitle : ui.home.activityTitleMonth;
  const currentLabel = period === "week" ? ui.home.activityCurrentWeek : ui.home.activityCurrentMonth;
  const priorLabel = period === "week" ? ui.home.activityPriorWeek : ui.home.activityPriorMonth;
  const change = periodData.changePct;
  const changeText =
    change == null ? null : `${change > 0 ? "+" : ""}${change % 1 === 0 ? change : change.toFixed(1)}%`;

  return (
    <section className="card home-panel home-activity" aria-labelledby="home-activity-title">
      <div className="home-activity-head">
        <div className="home-activity-titles">
          <p className="home-activity-kicker">{ui.home.activityKicker}</p>
          <h2 id="home-activity-title">{title}</h2>
        </div>
        <label className="home-activity-period">
          <span className="sr-only">{ui.home.activityPeriodWeek}</span>
          <select
            value={period}
            onChange={(e) => setPeriod(e.target.value === "month" ? "month" : "week")}
          >
            <option value="week">{ui.home.activityPeriodWeek}</option>
            <option value="month">{ui.home.activityPeriodMonth}</option>
          </select>
        </label>
      </div>
      <div className="home-activity-summary">
        <div>
          <strong>{periodData.inProgress}</strong>
          <span>{ui.home.activityInProgress}</span>
        </div>
        {changeText ? (
          <div
            className={`home-activity-pct${change != null && change < 0 ? " is-down" : ""}`}
            title={ui.home.activityInProgressHint}
          >
            {changeText}
          </div>
        ) : null}
      </div>
      <div className="home-chart-wrap">
        <div className="home-chart-axis" aria-hidden="true">
          {ticks.map((t, i) => (
            <span key={`${t}-${i}`}>{t}</span>
          ))}
        </div>
        <div className="home-chart-content">
          <div className="home-chart-gridlines" aria-hidden="true">
            {ticks.map((_, i) => (
              <i key={i} />
            ))}
          </div>
          <div
            className={`home-chart${period === "month" ? " is-month" : ""}`}
            role="img"
            aria-label={`${ui.home.activityAxisLeads}: ${title}`}
          >
            {days.map((d, i) => {
              const showLabel = period === "week" || i === 0 || i === days.length - 1 || i % 5 === 0;
              return (
                <div className="home-chart-col" key={d.key}>
                  <div className="home-chart-bars">
                    <span
                      className="home-chart-bar home-chart-bar-current"
                      style={{ height: `${(d.current / max) * 100}%` }}
                      title={`${currentLabel}: ${d.current}`}
                    />
                    <span
                      className="home-chart-bar home-chart-bar-prior"
                      style={{ height: `${(d.prior / max) * 100}%` }}
                      title={`${priorLabel}: ${d.prior}`}
                    />
                  </div>
                  <small>{showLabel ? d.label : "\u00a0"}</small>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <div className="home-chart-legend">
        <span>
          <i className="home-chart-dot current" />
          {currentLabel}
        </span>
        <span>
          <i className="home-chart-dot prior" />
          {priorLabel}
        </span>
        <span className="home-chart-axis-hint">{ui.home.activityAxisLeads}</span>
      </div>
    </section>
  );
}

function AttentionPanel({
  data,
  ui,
  lang,
  now,
  showClientsNeeds,
  onOpenLead,
}: {
  data: HomeData;
  ui: UiCopy;
  lang: UiLang;
  now: Date;
  showClientsNeeds: boolean;
  onOpenLead: (id: string) => void;
}) {
  const { counts, needs } = data;
  const reasons = NEEDS_REASONS.filter((r) => counts.byReason[r] > 0);
  const attentionCount = counts.needs + (showClientsNeeds ? data.clientsNeedsCount : 0);

  return (
    <section className="card home-panel home-needs" aria-labelledby="home-needs-title">
      <PanelHead
        id="home-needs-title"
        title={ui.crm.tabs.needs}
        count={attentionCount}
        href={counts.needs > 0 ? "/leads?tab=needs" : showClientsNeeds ? "/clients?tab=needs" : undefined}
        ui={ui}
        countClass="attention-count"
      />
      {reasons.length > 0 || counts.cold > 0 || showClientsNeeds ? (
        <div className="home-reasons">
          {reasons.map((r) => (
            <Link key={r} href={`/leads?tab=needs&reason=${r}`} className={`crm-fu crm-fu-${r}`}>
              <Icon name={FU_ICON[r]} small />
              {ui.crm.reasons[r]}
              <span className="crm-fu-age">{counts.byReason[r]}</span>
            </Link>
          ))}
          {counts.cold > 0 ? (
            <Link href="/leads?tab=cold" className="crm-fu crm-fu-cold">
              <Icon name="cold" small />
              {fillUi(ui.home.coldLink, { n: counts.cold })}
            </Link>
          ) : null}
          {showClientsNeeds ? (
            <Link href="/clients?tab=needs" className="crm-fu crm-fu-approval">
              <Icon name="file" small />
              {ui.home.clientsNeedsBadge}
              <span className="crm-fu-age">{data.clientsNeedsCount}</span>
            </Link>
          ) : null}
        </div>
      ) : null}
      {needs.length > 0 || (showClientsNeeds && data.clientsNeeds.length > 0) ? (
        <ul className="home-list">
          {needs.map((r) => (
            <li key={r.id}>
              <button type="button" data-row={r.id} className="home-row attention-row" onClick={() => onOpenLead(r.id)}>
                <span className="crm-av" aria-hidden="true">
                  {initials(r.name)}
                  <span className={`crm-av-ch ${avatarDotClass(r)}`} />
                </span>
                <span className="home-row-main">
                  <span className="home-row-name">
                    <bdi>{r.name}</bdi>
                  </span>
                  <span className="home-row-sub">
                    <bdi>{r.stand || r.handle}</bdi>
                  </span>
                </span>
                <span className="home-row-side">
                  {r.followUpReason ? (
                    <span className={`crm-fu crm-fu-${r.followUpReason}`}>
                      <Icon name={FU_ICON[r.followUpReason]} small />
                      {ui.crm.reasons[r.followUpReason]}
                    </span>
                  ) : null}
                  <span className="home-row-time">{relTime(r.followUpAt ?? r.lastAt, lang, now)}</span>
                </span>
              </button>
            </li>
          ))}
          {showClientsNeeds
            ? data.clientsNeeds.map((c) => (
                <li key={`client-${c.leadId}`}>
                  <Link href={`/clients/${c.leadId}`} className="home-row attention-row">
                    <span className="crm-av" aria-hidden="true">
                      {initials(c.name)}
                    </span>
                    <span className="home-row-main">
                      <span className="home-row-name">
                        <bdi>{c.name}</bdi>
                      </span>
                      <span className="home-row-sub">{ui.home.clientsNeedsDetail}</span>
                    </span>
                    <span className="home-row-side">
                      <span className="home-tag wait">{ui.home.clientsNeedsBadge}</span>
                      <span className="home-row-time">{relTime(c.at, lang, now)}</span>
                    </span>
                  </Link>
                </li>
              ))
            : null}
        </ul>
      ) : (
        <div className="home-empty home-empty-clear">
          <span className="home-empty-mark" aria-hidden="true">
            <Icon name="check" />
          </span>
          <div>
            <p className="home-empty-title">{ui.home.allClearTitle}</p>
            <p className="home-empty-body">{ui.home.allClearBody}</p>
          </div>
        </div>
      )}
    </section>
  );
}

function UpcomingPanel({
  data,
  ui,
  lang,
  tz,
  title,
  onOpenLead,
}: {
  data: HomeData;
  ui: UiCopy;
  lang: UiLang;
  tz: string;
  title: string;
  onOpenLead: (id: string) => void;
}) {
  const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale(lang), { ...opts, timeZone: tz }).format(new Date(iso));
  return (
    <section className="card home-panel home-upcoming" aria-labelledby="home-upcoming-title">
      <PanelHead id="home-upcoming-title" title={title} ui={ui} />
      {data.upcoming.length > 0 ? (
        <ul className="home-list">
          {data.upcoming.map((u) => {
            const when = u.endAt
              ? `${fmt(u.startAt, { day: "numeric", month: "short" })} - ${fmt(u.endAt, { day: "numeric", month: "short" })}`
              : fmt(u.startAt, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
            return (
              <li key={u.id}>
                <button type="button" className="home-row" onClick={() => onOpenLead(u.leadId)}>
                  <span className="home-date-tile" aria-hidden="true">
                    <span className="home-date-dow">{fmt(u.startAt, { weekday: "short" })}</span>
                    <span className="home-date-day">{fmt(u.startAt, { day: "numeric" })}</span>
                  </span>
                  <span className="home-row-main">
                    <span className="home-row-name">
                      <bdi>{u.name}</bdi>
                    </span>
                    <span className="home-row-sub">{[u.headline, u.timeText || when].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className={`home-tag${u.status === "approved" ? " ok" : " wait"}`}>
                    {u.status === "approved" ? ui.home.upcomingApproved : ui.home.upcomingPending}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="home-empty">
          <span className="home-empty-mark muted-mark" aria-hidden="true">
            <Icon name="cal" />
          </span>
          <p className="home-empty-body">{ui.home.upcomingEmpty}</p>
        </div>
      )}
    </section>
  );
}

function RecentPanel({
  data,
  ui,
  lang,
  now,
  onOpenLead,
}: {
  data: HomeData;
  ui: UiCopy;
  lang: UiLang;
  now: Date;
  onOpenLead: (id: string) => void;
}) {
  const who = (role: string) =>
    role === "agent" ? `${ui.home.agentWrote}: ` : role === "human" ? `${ui.home.youWrote}: ` : "";
  return (
    <section className="card home-panel home-recent" aria-labelledby="home-recent-title">
      <PanelHead
        id="home-recent-title"
        title={ui.home.recentTitle}
        count={data.recent.length}
        href={data.recent.length > 0 ? "/leads?tab=all" : undefined}
        ui={ui}
      />
      {data.recent.length > 0 ? (
        <ul className="home-list">
          {data.recent.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                data-row={c.id}
                className={`home-row${c.unread ? " unread" : ""}`}
                onClick={() => onOpenLead(c.id)}
              >
                <span className="crm-av" aria-hidden="true">
                  {initials(c.name)}
                  <span className={`crm-av-ch ${c.channel === "whatsapp" ? "wa" : "ig"}`} />
                </span>
                <span className="home-row-main">
                  <span className="home-row-name">
                    <bdi>{c.name}</bdi>
                  </span>
                  <span className="home-row-sub">
                    {who(c.lastRole)}
                    <bdi>{c.lastText || ui.common.empty}</bdi>
                  </span>
                </span>
                <span className="home-row-side">
                  <span className="home-row-time">{relTime(c.at, lang, now)}</span>
                  {c.unread ? <span className="home-unread" aria-hidden="true" /> : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="home-empty">
          <span className="home-empty-mark muted-mark" aria-hidden="true">
            <Icon name="msg" />
          </span>
          <div>
            <p className="home-empty-body">{ui.home.recentEmpty}</p>
            <Link href="/demo" className="btn btn-secondary home-empty-cta">
              {ui.home.tryChat}
            </Link>
          </div>
        </div>
      )}
    </section>
  );
}

function AgentCard({ data, ui }: { data: HomeData; ui: UiCopy }) {
  const agent = data.agent!;
  const channelLabel = (p: "whatsapp" | "instagram" | "facebook") =>
    p === "whatsapp" ? ui.common.whatsapp : p === "facebook" ? ui.common.facebook : ui.common.instagram;
  const connected = agent.channels.filter((c) => c.connected);
  const missing = agent.channels.filter((c) => !c.connected);

  return (
    <section className="card home-panel agent-card" aria-labelledby="home-agent-title">
      <div className="agent-topline">
        <span className="agent-icon" aria-hidden="true">
          <Icon name="msg" />
        </span>
        <h2 id="home-agent-title">{ui.home.agentTitle}</h2>
        <span className={`agent-live${agent.channelsLive ? "" : " off"}`}>
          <i />
          {agent.channelsLive ? ui.home.agentChannelsLive : ui.home.agentChannelsOff}
        </span>
      </div>

      {!agent.repliesEnabled ? <p className="agent-blurb">{ui.home.agentBlurbPaused}</p> : null}

      <dl className="agent-persona">
        <div>
          <dt>{ui.home.agentPersonaStyle}</dt>
          <dd>{agent.persona.styleLabel}</dd>
        </div>
        {agent.name ? (
          <div>
            <dt>{ui.home.agentPersonaName}</dt>
            <dd>{agent.name}</dd>
          </div>
        ) : null}
        <div>
          <dt>{ui.home.agentPersonaGender}</dt>
          <dd>{agent.persona.gender}</dd>
        </div>
        <div>
          <dt>{ui.home.agentPersonaTone}</dt>
          <dd>{agent.persona.tone}</dd>
        </div>
        <div>
          <dt>{ui.home.agentPersonaLength}</dt>
          <dd>{agent.persona.length}</dd>
        </div>
      </dl>

      <div className="agent-channels">
        {connected.length > 0 ? (
          <ul className="agent-channel-list">
            {connected.map((c) => (
              <li key={c.provider}>
                <i className="agent-channel-dot" aria-hidden="true" />
                <span>
                  {channelLabel(c.provider)} · {ui.home.agentChannelConnected}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {missing.length > 0 ? (
          <div className="agent-connects">
            {missing.map((c) => (
              <Link
                key={c.provider}
                href="/channels"
                className="agent-connect"
              >
                {c.provider === "whatsapp"
                  ? ui.home.agentConnectWhatsApp
                  : c.provider === "facebook"
                    ? ui.home.agentConnectMessenger
                    : ui.home.agentConnectInstagram}
              </Link>
            ))}
          </div>
        ) : null}
      </div>

      <div className="agent-stats agent-stats-2">
        <div>
          <strong>{data.week.agentReplies}</strong>
          <span>{ui.home.agentStatReplies}</span>
        </div>
        <div>
          <strong>{data.counts.needs}</strong>
          <span>{ui.home.agentStatNeeds}</span>
        </div>
      </div>

      <div className="agent-footer">
        <Link href="/settings/agent" className="agent-link">
          {ui.home.agentManage}
        </Link>
        <Link href="/demo" className="agent-try">
          {ui.home.agentTry}
        </Link>
      </div>
    </section>
  );
}
