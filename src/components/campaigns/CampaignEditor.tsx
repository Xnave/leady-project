"use client";

import { BellRing, CalendarClock, CheckCircle2, CircleAlert, Info, Megaphone, MessagesSquare, Save, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, type FormEvent } from "react";
import { Toast } from "@/components/Toast";
import { isolate, specProblem } from "@/lib/campaigns/display";
import type { EditorData } from "@/lib/campaigns/page-data";
import type { ReplyOutcome } from "@/lib/campaigns/outcomes";
import type { Audience, ParamSpec, SendWindow } from "@/lib/campaigns/rules";
import { CAMPAIGN_SEND_GAP_DEFAULT_MS, CAMPAIGN_SEND_GAP_MAX_MS, CAMPAIGN_SEND_GAP_MIN_MS, DEFAULT_SEND_WINDOW } from "@/lib/campaigns/rules";
import { fillUi, type UiCopy, type UiLang } from "@/lib/ui";
import { CampaignActions } from "./CampaignActions";
import { CampaignConfirm } from "./CampaignConfirm";
import { CampaignPreview } from "./CampaignPreview";
import { CampaignReminders, followUpDraft, followUpSteps, hoursOf } from "./CampaignReminders";
import { CampaignReplies, type RepliesDraft } from "./CampaignReplies";
import { CampaignSchedule, daysFromWindow, windowFromDays, windowProblem, type DayDraft } from "./CampaignSchedule";
import { CampaignHead, Note, SectionHead } from "./parts";
import { specsFor, TemplateVariables, variableCount } from "./TemplateVariables";

type Copy = UiCopy["campaigns"]["run"];

export type EditorInitial = {
  id: string;
  name: string;
  templateId: string;
  audience: Audience;
  params: ParamSpec[];
  scheduledAt: string | null;
  sendWindow: SendWindow | null;
  followUps?: unknown;
  agentReplies?: boolean;
  replyOutcomes?: ReplyOutcome[];
  sendGapMs?: number | null;
};

function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function CampaignEditor({
  copy,
  stages,
  lang,
  data,
  pickedLeadIds,
  initial,
  live = false,
}: {
  copy: Copy;
  stages: UiCopy["crm"]["stages"];
  lang: UiLang;
  data: EditorData;
  pickedLeadIds: string[];
  initial: EditorInitial | null;
  /** An already scheduled campaign: save the setup, without the first-send confirmation. */
  live?: boolean;
}) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const f = copy.form;
  const initialLeads = initial?.audience.kind === "leads" ? initial.audience.leadIds : pickedLeadIds;
  const initialClients = initial?.audience.kind === "clients" ? initial.audience : null;

  const [id, setId] = useState(initial?.id ?? "");
  const [name, setName] = useState(initial?.name ?? "");
  const [templateId, setTemplateId] = useState(initial?.templateId ?? data.templates[0]?.id ?? "");
  const [followUps, setFollowUps] = useState(() => followUpDraft(initial?.followUps, initial?.params ?? []));
  const [replies, setReplies] = useState<RepliesDraft>({ agentReplies: initial?.agentReplies ?? true, outcomes: initial?.replyOutcomes ?? [] });
  const [gapSeconds, setGapSeconds] = useState(() => {
    const stored = initial?.sendGapMs;
    const seconds = stored == null || stored < CAMPAIGN_SEND_GAP_MIN_MS ? CAMPAIGN_SEND_GAP_DEFAULT_MS / 1000 : Math.round(stored / 1000);
    return String(Math.min(CAMPAIGN_SEND_GAP_MAX_MS / 1000, Math.max(CAMPAIGN_SEND_GAP_MIN_MS / 1000, seconds)));
  });
  const [audienceKind, setAudienceKind] = useState<"clients" | "leads">(initialLeads.length ? "leads" : "clients");
  const [sourceId, setSourceId] = useState(initialClients?.sourceId ?? (data.sources.length === 1 ? data.sources[0].id : "all"));
  const [params, setParams] = useState<ParamSpec[]>(initial?.params ?? []);
  const [days, setDays] = useState<DayDraft[]>(() => daysFromWindow(initial?.sendWindow ?? DEFAULT_SEND_WINDOW));
  /** Untouched hours stay unset, so the campaign keeps following the default. */
  const [ownHours, setOwnHours] = useState(Boolean(initial?.sendWindow));
  const [schedule, setSchedule] = useState(toLocalInput(initial?.scheduledAt ?? null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const [dirty, setDirty] = useState(!initial);
  const [confirming, setConfirming] = useState("");
  const [toast, setToast] = useState<string | null>(null);

  const template = data.templates.find((t) => t.id === templateId);
  const specs = useMemo(() => specsFor(template, params), [template, params]);
  /** The chosen source, or every source when all are included. None for picked leads. */
  const sources = useMemo(
    () => (audienceKind === "clients" ? data.sources.filter((s) => sourceId === "all" || s.id === sourceId) : []),
    [audienceKind, sourceId, data.sources],
  );
  const sourceTags = useMemo(() => [...new Map(sources.flatMap((s) => s.tags).map((t) => [t.key, t])).values()], [sources]);
  const people = audienceKind === "leads" ? data.leads : sources.flatMap((s) => s.people).slice(0, 5);
  const reachable = audienceKind === "leads" ? initialLeads.length : sources.reduce((sum, s) => sum + s.reachable, 0);
  const number = (n: number) => n.toLocaleString(lang);

  const reminderSteps = followUps.reminders.map((r) => {
    const own = data.templates.find((t) => t.id === r.templateId);
    return { template: own, specs: specsFor(own, r.params), hours: hoursOf(r.hours) };
  });
  const steps = [{ template, specs, hours: 0 }, ...reminderSteps];
  const fieldKeys = sourceTags.map((t) => t.key);
  const hoursProblem = windowProblem(days);
  const ready = {
    name: name.trim() !== "",
    template: steps.every((s) => s.template),
    values: steps.every((s) => s.specs.every((spec) => !specProblem(spec, fieldKeys))),
    window: !hoursProblem,
  };
  const checks = ["name", "template", "values", "window"] as const;
  const firstOpen = days.find((d) => d.open);

  const touch = () => {
    setDirty(true);
    setError("");
  };

  function errorText(code: string | undefined): string {
    return copy.errors[(code ?? "failed") as keyof Copy["errors"]] ?? copy.errors.failed;
  }

  function body() {
    const audience: Audience =
      audienceKind === "leads"
        ? { kind: "leads", leadIds: initialLeads }
        : {
            kind: "clients",
            sourceId,
            startedYearsAgoMin: null,
            startedYearsAgoMax: null,
            confidence: [],
            includeNoStartedAt: true,
          };
    const rawGap = Math.round(Number(gapSeconds) * 1000);
    return {
      name,
      templateId,
      followUps: followUpSteps(followUps, data.templates),
      agentReplies: replies.agentReplies,
      replyOutcomes: replies.outcomes,
      audience,
      params: specs,
      scheduledAt: schedule ? new Date(schedule).toISOString() : null,
      sendWindow: ownHours ? windowFromDays(days) : null,
      sendGapMs: Number.isInteger(rawGap) ? Math.min(CAMPAIGN_SEND_GAP_MAX_MS, Math.max(CAMPAIGN_SEND_GAP_MIN_MS, rawGap)) : CAMPAIGN_SEND_GAP_DEFAULT_MS,
    };
  }

  /** The browser points at an empty required field. The rest is marked on the page. */
  function valid(needed: readonly (typeof checks)[number][]): boolean {
    if (!form.current?.reportValidity()) return false;
    const missing = needed.find((key) => !ready[key]);
    if (!missing) return true;
    setShowErrors(true);
    setError(missing === "window" && hoursProblem ? f[hoursProblem] : `${f.ready.title}: ${f.ready[missing]}`);
    return false;
  }

  async function save(): Promise<{ id: string; needsReconfirm: boolean } | null> {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(id ? `/api/campaigns/runs/${encodeURIComponent(id)}` : "/api/campaigns/runs", {
        method: id ? "PUT" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body()),
      });
      const out = (await res.json().catch(() => ({}))) as { id?: string; error?: string; detail?: string; needsReconfirm?: boolean };
      const savedId = id || out.id || "";
      if (!res.ok || !savedId) {
        setError(errorText(out.error) + (out.detail ? ` (${out.detail})` : ""));
        return null;
      }
      setId(savedId);
      setDirty(false);
      return { id: savedId, needsReconfirm: Boolean(out.needsReconfirm) };
    } catch {
      setError(copy.errors.failed);
      return null;
    } finally {
      setBusy(false);
    }
  }

  const open = (campaignId: string) => {
    router.replace(`/campaigns/${encodeURIComponent(campaignId)}`);
    router.refresh();
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid(live ? checks : ["name", "window"])) return;
    const saved = await save();
    if (!saved) return;
    if (saved.needsReconfirm) {
      setToast(f.needsReconfirm);
      router.refresh();
    } else if (live || !initial) open(saved.id);
    else setToast(f.saved);
  }

  async function scheduleSend() {
    if (!valid(checks)) return;
    const campaignId = dirty || !id ? (await save())?.id : id;
    if (campaignId) setConfirming(campaignId);
  }

  const head = (
    <CampaignHead
      back={live && id ? `/campaigns/${encodeURIComponent(id)}` : "/campaigns"}
      backLabel={copy.back}
      root={copy.tabs.campaigns}
      crumb={initial ? f.crumbEdit : f.crumbNew}
      title={initial?.name || f.crumbNew}
      actions={
        data.templates.length ? (
          <>
            {initial && !live ? <CampaignActions id={initial.id} status="draft" copy={copy} /> : null}
            <button type="submit" className={live ? "btn" : "btn-secondary"} disabled={busy} aria-busy={busy}>
              <Save size={16} aria-hidden="true" /> {busy ? f.saving : live ? f.saveChanges : f.saveDraft}
            </button>
            {live ? null : (
              <button type="button" className="btn" disabled={busy} onClick={() => void scheduleSend()}>
                <CalendarClock size={16} aria-hidden="true" /> {f.scheduleSend}
              </button>
            )}
          </>
        ) : null
      }
    >
      <p>{live ? f.introLive : f.introDraft}</p>
    </CampaignHead>
  );

  if (!data.templates.length)
    return (
      <div className="cmp">
        {head}
        <p className="muted">{f.noApproved}</p>
      </div>
    );

  return (
    <>
      <form ref={form} className="cmp" onSubmit={(e) => void submit(e)}>
        {head}
        {error ? (
          <p className="cmp-warning bad" role="alert">
            <CircleAlert size={16} aria-hidden="true" /> {error}
          </p>
        ) : null}
        {toast ? <Toast text={toast} onDone={() => setToast(null)} /> : null}

        <div className="cmp-grid">
          <div className="cmp-main">
            <section className="cmp-section" aria-labelledby="cmp-message">
              <SectionHead icon={<Megaphone size={17} aria-hidden="true" />} id="cmp-message" title={f.messageTitle} hint={f.messageHint} />
              <div className="card cmp-card">
                <div className="cmp-fields">
                  <label>
                    {f.name}
                    <input value={name} maxLength={80} required autoComplete="off" placeholder={f.namePlaceholder} onChange={(e) => (setName(e.target.value), touch())} />
                  </label>
                  <label>
                    {f.template}
                    <select value={templateId} onChange={(e) => (setTemplateId(e.target.value), setParams([]), touch())}>
                      {template ? null : <option value={templateId}>{f.reminderTemplateGone}</option>}
                      {data.templates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title}
                        </option>
                      ))}
                    </select>
                    {template ? (
                      <small className="cmp-hint">
                        {f.categories[template.category as keyof typeof f.categories] ?? template.category} · {variableCount(template.paramCount, f)}
                      </small>
                    ) : null}
                  </label>
                </div>
                {template ? (
                  <TemplateVariables
                    key={template.id}
                    copy={f}
                    template={template}
                    specs={specs}
                    sourceTags={sourceTags}
                    showErrors={showErrors}
                    onChange={(next) => (setParams(next), touch())}
                  />
                ) : null}
              </div>
            </section>

            <section className="cmp-section" aria-labelledby="cmp-follow">
              <SectionHead icon={<BellRing size={17} aria-hidden="true" />} id="cmp-follow" title={f.followUp} hint={f.followUpHint} />
              <CampaignReminders
                copy={f}
                lang={lang}
                templates={data.templates}
                sourceTags={sourceTags}
                openerParams={specs}
                showErrors={showErrors}
                value={followUps}
                onChange={(next) => (setFollowUps(next), touch())}
              />
            </section>

            <section className="cmp-section" aria-labelledby="cmp-replies">
              <SectionHead icon={<MessagesSquare size={17} aria-hidden="true" />} id="cmp-replies" title={f.replies} hint={f.repliesHint} />
              <CampaignReplies copy={copy} stages={stages} value={replies} onChange={(next) => (setReplies(next), touch())} />
            </section>

            <section className="cmp-section" aria-labelledby="cmp-audience">
              <SectionHead icon={<Users size={17} aria-hidden="true" />} id="cmp-audience" title={f.audience} hint={f.audienceHint} />
              <div className="card cmp-card">
                {initialLeads.length ? (
                  <div className="cmp-choices two" role="radiogroup" aria-labelledby="cmp-audience">
                    <label className="cmp-choice">
                      <input type="radio" name="audience" checked={audienceKind === "leads"} onChange={() => (setAudienceKind("leads"), touch())} />
                      <span>
                        <strong>{f.audienceLeads}</strong>
                        <small>{fillUi(f.leadsPicked, { n: number(initialLeads.length) })}</small>
                      </span>
                    </label>
                    <label className="cmp-choice">
                      <input type="radio" name="audience" checked={audienceKind === "clients"} disabled={!data.hasClientSource} onChange={() => (setAudienceKind("clients"), touch())} />
                      <span>
                        <strong>{f.audienceClients}</strong>
                        {data.hasClientSource ? null : <small>{f.noClientSource}</small>}
                      </span>
                    </label>
                  </div>
                ) : data.hasClientSource ? null : (
                  <p className="cmp-hint">{f.noClientSource}</p>
                )}
                {audienceKind === "clients" && data.hasClientSource ? (
                  <>
                    <label>
                      {f.source}
                      <select value={sourceId} onChange={(e) => (setSourceId(e.target.value), touch())}>
                        <option value="all">{f.sourceAll}</option>
                        {data.sources.map((s) => (
                          <option key={s.id} value={s.id}>
                            {fillUi(f.sourceOption, { name: isolate(s.label || s.kind), n: number(s.reachable) })}
                          </option>
                        ))}
                      </select>
                      {sources.length === 1 ? (
                        <small className="cmp-hint">
                          {sources[0].updated ? `${fillUi(f.sourceUpdated, { when: sources[0].updated })} · ` : ""}
                          {sources[0].syncs ? f.sourceSyncs : f.sourceFile}
                        </small>
                      ) : null}
                    </label>
                    <div className="cmp-audience-foot">
                      <Note icon={<Info size={16} aria-hidden="true" />}>{f.sourceHint}</Note>
                      <span className="cmp-count">
                        <Users size={16} aria-hidden="true" /> {fillUi(f.audienceUpTo, { n: number(reachable) })}
                      </span>
                    </div>
                  </>
                ) : null}
              </div>
            </section>

            <CampaignSchedule
              copy={f}
              schedule={schedule}
              days={days}
              gapSeconds={gapSeconds}
              onSchedule={(next) => (setSchedule(next), touch())}
              onDays={(next) => (setDays(next), setOwnHours(true), touch())}
              onGap={(next) => (setGapSeconds(next), touch())}
            />
          </div>

          <aside className="cmp-side">
            <CampaignPreview
              key={`${audienceKind}:${sourceId}`}
              copy={f}
              lang={lang}
              businessName={data.businessName}
              people={people}
              searchIn={audienceKind === "clients" ? sourceId : null}
              opener={steps[0]}
              openerTime={schedule ? schedule.slice(11, 16) : (firstOpen?.start ?? "")}
              reminders={reminderSteps}
              taskHours={followUps.reminders.length && followUps.task ? hoursOf(followUps.taskHours) : null}
            />
            <section className="card cmp-card cmp-ready" aria-labelledby="cmp-ready">
              <h2 id="cmp-ready">{f.ready.title}</h2>
              <ul>
                {checks.map((key) => (
                  <li key={key} className={ready[key] ? "done" : ""}>
                    {ready[key] ? <CheckCircle2 size={16} aria-hidden="true" /> : <CircleAlert size={16} aria-hidden="true" />}
                    {f.ready[key]}
                  </li>
                ))}
              </ul>
              <dl>
                <div>
                  <dt>{f.source}</dt>
                  <dd>{audienceKind === "leads" ? f.audienceLeads : sourceId === "all" ? f.sourceAll : sources[0]?.label || sources[0]?.kind || "-"}</dd>
                </div>
                <div>
                  <dt>{f.ready.recipients}</dt>
                  <dd>{number(reachable)}</dd>
                </div>
                <div>
                  <dt>{f.ready.reminders}</dt>
                  <dd>{f.followChoices[followUps.reminders.length].title}</dd>
                </div>
              </dl>
              {live || checks.every((key) => ready[key]) ? null : <p className="cmp-hint">{f.ready.note}</p>}
            </section>
          </aside>
        </div>
      </form>

      {confirming ? (
        <CampaignConfirm
          campaignId={confirming}
          copy={copy}
          lang={lang}
          onConfirmed={() => open(confirming)}
          onClose={() => {
            setConfirming("");
            // A campaign saved from the "new" page now has its own address.
            if (!initial) open(confirming);
          }}
        />
      ) : null}
    </>
  );
}
