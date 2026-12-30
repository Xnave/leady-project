import Link from "next/link";
import { notFound } from "next/navigation";
import { BellRing, CheckCircle2, Database, MessageCircle, MessagesSquare, Pencil, Route } from "lucide-react";
import { Fragment } from "react";
import { CampaignActions } from "@/components/campaigns/CampaignActions";
import { CampaignEditor, type EditorInitial } from "@/components/campaigns/CampaignEditor";
import { CampaignRecipients } from "@/components/campaigns/CampaignRecipients";
import { Bubble, CampaignHead, SectionHead, WhatsAppTag } from "@/components/campaigns/parts";
import { absTime, relTime } from "@/components/crm/format";
import { parseAudience, parseParamSpecs } from "@/lib/campaigns/engine";
import { campaignSendWindow } from "@/lib/campaigns/rules";
import { waitText, windowSummary } from "@/lib/campaigns/display";
import { campaignDetail, campaignMessages } from "@/lib/campaigns/manage";
import { campaignPageAccess, editorData } from "@/lib/campaigns/page-data";
import { outcomeText, parseReplyOutcomes } from "@/lib/campaigns/outcomes";
import { contactCounts } from "@/lib/campaigns/sample-people";
import { getUiLang } from "@/lib/cookies";
import { prisma } from "@/lib/db";
import { fillUi, uiCopy } from "@/lib/ui";

export const dynamic = "force-dynamic";

const EDITABLE = ["draft", "paused", "scheduled", "sending"];

export default async function CampaignPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ edit?: string }>;
}) {
  const { tenantId } = await campaignPageAccess();
  const { id } = await params;
  const { edit } = await searchParams;
  const detail = await campaignDetail(tenantId, id);
  if (!detail) notFound();
  const lang = await getUiLang();
  const ui = uiCopy(lang);
  const run = ui.campaigns.run;
  const c = detail.campaign;
  if (c.status === "draft" || (edit === "1" && EDITABLE.includes(c.status))) {
    const audience = parseAudience(c.audience);
    const initial: EditorInitial | null = audience
      ? {
          id: c.id,
          name: c.name,
          templateId: c.templateId,
          audience,
          params: parseParamSpecs(c.params),
          scheduledAt: c.scheduledAt?.toISOString() ?? null,
          sendWindow: c.sendWindow == null ? null : campaignSendWindow(c.sendWindow),
          followUps: c.followUps,
          agentReplies: c.agentReplies,
          replyOutcomes: parseReplyOutcomes(c.replyOutcomes),
          sendGapMs: c.sendGapMs,
        }
      : null;
    return (
      <CampaignEditor
        copy={run}
        stages={ui.crm.stages}
        lang={lang}
        data={await editorData(tenantId, lang, audience?.kind === "leads" ? audience.leadIds : [])}
        pickedLeadIds={[]}
        initial={initial}
        live={c.status !== "draft"}
      />
    );
  }

  const m = detail.metrics;
  const status = run.statuses[c.status as keyof typeof run.statuses] ?? c.status;
  const pause = c.status === "paused" && c.pauseReason ? run.pauseReasons[c.pauseReason as keyof typeof run.pauseReasons] : "";
  const wait = (c.status === "scheduled" || c.status === "sending") && c.waitReason ? run.waitReasons[c.waitReason as keyof typeof run.waitReasons] : "";
  const d = run.detail;
  const audience = parseAudience(c.audience);
  const outcomes = parseReplyOutcomes(c.replyOutcomes);
  // Someone who got it reads better than someone who was skipped.
  const reachable = detail.recent.filter((r) => (r.contactId || r.leadId) && !r.phone.startsWith("none:"));
  const sample = reachable.find((r) => r.status === "sent") ?? reachable[0] ?? null;
  const [sources, counts, messages] = await Promise.all([
    audience?.kind === "clients" ? prisma.clientSource.findMany({ where: { tenantId }, select: { id: true, label: true, kind: true } }) : [],
    audience?.kind === "clients" ? contactCounts(tenantId) : new Map<string, number>(),
    campaignMessages(c, sample),
  ]);
  const number = (n: number) => n.toLocaleString(lang);
  const after = (ms: number) => fillUi(d.after, { wait: waitText(Math.round(ms / 3_600_000), lang) });
  const from = (() => {
    if (audience?.kind !== "clients") return { name: run.form.audienceLeads, size: fillUi(run.form.leadsPicked, { n: number(audience?.leadIds.length ?? 0) }) };
    const all = !audience.sourceId || audience.sourceId === "all";
    const one = sources.find((s) => s.id === audience.sourceId);
    const people = all ? [...counts.values()].reduce((a, b) => a + b, 0) : (counts.get(audience.sourceId ?? "") ?? 0);
    return { name: all ? run.form.sourceAll : one?.label || one?.kind || "-", size: fillUi(d.people, { n: number(people) }) };
  })();
  const total = m.sent + m.queued + m.sending + m.failed + m.skipped + m.unknown;
  const share = (n: number) => (total === 0 ? 0 : (n / total) * 100);
  const sentOf = fillUi(d.sentOf, { sent: number(m.sent), total: number(total) });
  const metricLabel = (key: keyof typeof m) => (key === "sending" ? run.statuses.sending : run.sendStatuses[key]);
  const reminderName = (i: number) => run.form.reminderNames[i];

  return (
    <div className="cmp">
      <CampaignHead
        back="/campaigns"
        backLabel={run.back}
        root={run.tabs.campaigns}
        crumb={d.crumb}
        title={c.name}
        actions={
          <>
            <CampaignActions id={c.id} status={c.status} copy={run} />
            {EDITABLE.includes(c.status) ? (
              <Link className="btn" href={`/campaigns/${encodeURIComponent(c.id)}?edit=1`}>
                <Pencil size={16} aria-hidden="true" /> {run.cols.edit}
              </Link>
            ) : null}
          </>
        }
      >
        <div className="cmp-meta">
          <span className={`cmp-pill is-${c.status}`}>{status}</span>
          <span>
            <Database size={14} aria-hidden="true" /> {d.source}: <bdi>{from.name}</bdi>
          </span>
          <span>
            <MessageCircle size={14} aria-hidden="true" /> WhatsApp · <bdi>{c.template.title}</bdi>
          </span>
          {c.scheduledAt ? <span>{absTime(c.scheduledAt.toISOString(), lang)}</span> : null}
          {c.batchSize ? <span>{fillUi(d.batchOf, { n: c.batchSize })}</span> : null}
          <span className="muted">{fillUi(d.updated, { when: relTime(c.updatedAt.toISOString(), lang) })}</span>
        </div>
      </CampaignHead>
      {pause ? <p className="cmp-warning">{pause}</p> : null}
      {wait ? <p className="cmp-warning calm">{wait}</p> : null}

      <section className="card cmp-card" aria-labelledby="cmp-path">
        <SectionHead icon={<Route size={17} aria-hidden="true" />} id="cmp-path" title={d.path.title} hint={d.path.hint} />
        <ol className="cmp-path">
          <li>
            <span className="cmp-icon">
              <Database size={17} aria-hidden="true" />
            </span>
            <div>
              <span className="cmp-eyebrow">{d.path.who}</span>
              <strong dir="auto">{from.name}</strong>
              <small>{from.size}</small>
            </div>
          </li>
          <li>
            <span className="cmp-icon">
              <MessageCircle size={17} aria-hidden="true" />
            </span>
            <div>
              <span className="cmp-eyebrow">{d.path.first}</span>
              <strong dir="auto">{c.template.title}</strong>
              <small>{windowSummary(campaignSendWindow(c.sendWindow), run.form.weekdays, run.form.dayClosed)}</small>
            </div>
          </li>
          <li className={messages.reminders.length ? "" : "quiet"}>
            <span className="cmp-icon">
              <BellRing size={17} aria-hidden="true" />
            </span>
            <div>
              <span className="cmp-eyebrow">{d.path.noAnswer}</span>
              {messages.reminders.length ? null : <strong>{run.form.followChoices[0].title}</strong>}
              {messages.reminders.map((r, i) => (
                <span key={i} className="cmp-path-reminder">
                  <strong>{reminderName(i)}</strong> {after(r.delayMs)}
                </span>
              ))}
              <small>
                {!messages.reminders.length
                  ? run.form.followNote.none
                  : messages.taskAfterMs == null
                    ? run.form.followNote.stop
                    : fillUi(run.form.followNote.task, { wait: waitText(Math.round(messages.taskAfterMs / 3_600_000), lang) })}
              </small>
            </div>
          </li>
        </ol>
      </section>

      <section className="card cmp-card" aria-labelledby="cmp-progress">
        <div className="cmp-progress-head">
          <h2 id="cmp-progress">{d.metrics}</h2>
          <strong>
            {sentOf}
            {detail.counts.progress.answered ? ` · ${fillUi(d.answered, { n: number(detail.counts.progress.answered) })}` : ""}
          </strong>
        </div>
        <div className="cmp-bar" role="img" aria-label={sentOf}>
          <span className="is-sent" style={{ width: `${share(m.sent)}%` }} />
          <span className="is-skipped" style={{ width: `${share(m.skipped)}%` }} />
          <span className="is-failed" style={{ width: `${share(m.failed)}%` }} />
        </div>
        <dl className="cmp-stats">
          {(["sent", "queued", "sending", "skipped", "failed", "unknown"] as const).map((key) => (
            <div key={key} className={m[key] ? `is-${key}` : ""}>
              <dt>{metricLabel(key)}</dt>
              <dd>{number(m[key])}</dd>
            </div>
          ))}
        </dl>
        {Object.keys(detail.skipReasons).length ? (
          <ul className="cmp-reasons">
            {Object.entries(detail.skipReasons).map(([reason, n]) => (
              <li key={reason}>
                {run.skipReasons[reason as keyof typeof run.skipReasons] ?? reason}: <b>{number(n)}</b>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <div className="cmp-grid">
        <CampaignRecipients
          campaignId={c.id}
          lang={lang}
          rows={detail.recent.map((s) => ({
            id: s.id,
            name: s.name,
            phone: s.phone,
            status: s.status,
            skipReason: s.skipReason,
            error: s.error,
            sentAt: s.sentAt?.toISOString() ?? null,
            leadId: s.leadId,
            contactId: s.contactId,
            remindersSent: s.remindersSent,
            repliedAt: s.repliedAt?.toISOString() ?? null,
            outcome: s.outcome,
            outcomeLabel: s.outcomeLabel,
            outcomeReason: s.outcomeReason,
            manual: s.outcomeSource === "manual",
            newerReply: Boolean(s.outcomeSource === "manual" && s.lastReplyAt && s.outcomeAt && s.lastReplyAt > s.outcomeAt),
            step:
              s.outcome === "postponed" && s.suggestedStepAt
                ? { text: s.suggestedStepText ?? "", at: s.suggestedStepAt.toISOString() }
                : null,
          }))}
          counts={detail.counts}
          outcomes={outcomes}
          copy={run}
        />
        <aside className="cmp-side">
          <section className="card cmp-card cmp-preview-card" aria-labelledby="cmp-sent">
            <div className="cmp-preview-head">
              <div>
                <span className="cmp-eyebrow">{d.messageSent}</span>
                <h2 id="cmp-sent">
                  <Link href="/campaigns?tab=templates">{c.template.title}</Link>
                </h2>
              </div>
              <WhatsAppTag />
            </div>
            <div className="cmp-thread">
              {sample ? <span className="cmp-when">{fillUi(d.sampleFor, { name: sample.name || "-" })}</span> : null}
              <Bubble>{messages.opener.text}</Bubble>
              {messages.reminders.map((r, i) => (
                <Fragment key={i}>
                  <span className="cmp-when">
                    {reminderName(i)} · {after(r.delayMs)}
                  </span>
                  <Bubble>{r.text || run.form.reminderTemplateGone}</Bubble>
                </Fragment>
              ))}
            </div>
          </section>
          <section className="card cmp-card cmp-ready" aria-labelledby="cmp-answers">
            <h2 id="cmp-answers">{run.form.replies}</h2>
            <ul>
              <li className={c.agentReplies ? "done" : ""}>
                <MessagesSquare size={16} aria-hidden="true" /> {c.agentReplies ? d.agentOn : d.agentOff}
              </li>
              {outcomes.length ? (
                <li className="done">
                  <CheckCircle2 size={16} aria-hidden="true" />
                  {fillUi(d.sortedInto, { labels: outcomes.map((o) => outcomeText(o.key, o.label, run.outcomes)).join(", ") })}
                </li>
              ) : null}
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
