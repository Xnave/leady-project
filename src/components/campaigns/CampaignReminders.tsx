"use client";

import { Clock3 } from "lucide-react";
import { useRef } from "react";
import { specProblem, waitText } from "@/lib/campaigns/display";
import type { EditorTemplate, MappedTag } from "@/lib/campaigns/page-data";
import { MAX_REMINDERS, parseFollowUps, type FollowUpStep, type ParamSpec } from "@/lib/campaigns/rules";
import { fillUi, type UiCopy, type UiLang } from "@/lib/ui";
import { Note } from "./parts";
import { Switch } from "./Switch";
import { specsFor, TemplateVariables, variableCount } from "./TemplateVariables";

type FormCopy = UiCopy["campaigns"]["run"]["form"];
const HOUR_MS = 60 * 60 * 1000;
const MAX_HOURS = 24 * 30;
const DEFAULT_HOURS = "48";

type ReminderDraft = { templateId: string; hours: string; params: ParamSpec[] };
export type FollowUpDraft = { reminders: ReminderDraft[]; task: boolean; taskHours: string };

/** `openerParams` fills reminders saved before each one had its own variables. */
export function followUpDraft(raw: unknown, openerParams: ParamSpec[]): FollowUpDraft {
  const steps = parseFollowUps(raw);
  const hours = (step: FollowUpStep) => String(Math.max(1, Math.round(step.delayMs / HOUR_MS)));
  const task = steps.find((step) => step.onSilence === "escalate");
  return {
    reminders: steps.flatMap((step) =>
      step.onSilence === "send" && step.templateId ? [{ templateId: step.templateId, hours: hours(step), params: step.params ?? openerParams }] : [],
    ),
    // On by default. A saved campaign keeps what it has.
    task: steps.length === 0 || Boolean(task),
    taskHours: task ? hours(task) : DEFAULT_HOURS,
  };
}

/** What a typed delay counts as. An empty or impossible one is the default. */
export function hoursOf(typed: string): number {
  const n = Math.round(Number(typed));
  return n >= 1 && n <= MAX_HOURS ? n : Number(DEFAULT_HOURS);
}

function delayMs(hours: string): number {
  return hoursOf(hours) * HOUR_MS;
}

/** The task follows a reminder. A campaign with no reminder is a single send. */
export function followUpSteps(draft: FollowUpDraft, templates: EditorTemplate[]): FollowUpStep[] {
  if (!draft.reminders.length) return [];
  return [
    ...draft.reminders.map((r) => ({
      templateId: r.templateId,
      delayMs: delayMs(r.hours),
      onSilence: "send" as const,
      params: specsFor(
        templates.find((t) => t.id === r.templateId),
        r.params,
      ),
    })),
    ...(draft.task ? [{ templateId: null, delayMs: delayMs(draft.taskHours), onSilence: "escalate" as const }] : []),
  ];
}

export function CampaignReminders({
  copy: f,
  lang,
  templates,
  sourceTags,
  openerParams,
  showErrors,
  value,
  onChange,
}: {
  copy: FormCopy;
  lang: UiLang;
  templates: EditorTemplate[];
  sourceTags: MappedTag[];
  openerParams: ParamSpec[];
  showErrors: boolean;
  value: FollowUpDraft;
  onChange: (next: FollowUpDraft) => void;
}) {
  const { reminders } = value;
  // Choosing fewer reminders and then more again brings back what was filled in.
  const removed = useRef<ReminderDraft[]>([]);

  function setReminder(index: number, patch: Partial<ReminderDraft>) {
    onChange({ ...value, reminders: reminders.map((r, i) => (i === index ? { ...r, ...patch } : r)) });
  }

  function setCount(count: number) {
    const known = [...reminders, ...removed.current.slice(reminders.length)];
    removed.current = known;
    const fresh = { templateId: templates[0]?.id ?? "", hours: DEFAULT_HOURS, params: openerParams };
    onChange({ ...value, reminders: Array.from({ length: count }, (_, i) => known[i] ?? fresh) });
  }

  return (
    <div className="card cmp-card">
      <div className="cmp-choices" role="radiogroup" aria-labelledby="cmp-follow">
        {f.followChoices.slice(0, MAX_REMINDERS + 1).map((choice, count) => (
          <label key={count} className="cmp-choice">
            <input type="radio" name="reminders" checked={reminders.length === count} onChange={() => setCount(count)} />
            <span>
              <strong>{choice.title}</strong>
              <small>{choice.detail}</small>
            </span>
          </label>
        ))}
      </div>

      {reminders.map((reminder, index) => {
        const template = templates.find((t) => t.id === reminder.templateId);
        const specs = specsFor(template, reminder.params);
        const bad = showErrors && specs.some((s) => specProblem(s, sourceTags.map((t) => t.key)));
        return (
          <section key={index} className="cmp-sub" aria-label={f.reminderNames[index]}>
            <h3>{f.reminderNames[index]}</h3>
            <div className="cmp-fields">
              <label>
                {f.template}
                <select value={reminder.templateId} onChange={(e) => setReminder(index, { templateId: e.target.value, params: openerParams })}>
                  {template ? null : <option value={reminder.templateId}>{f.reminderTemplateGone}</option>}
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </select>
              </label>
              <HoursField
                label={index === 0 ? f.reminderAfterOpener : f.reminderAfterPrevious}
                lang={lang}
                value={reminder.hours}
                onChange={(hours) => setReminder(index, { hours })}
              />
            </div>
            {template ? (
              <details className="cmp-more">
                <summary>
                  {f.reminderMessage} · {variableCount(specs.length, f)}
                  {bad ? <span className="cmp-error">{f.valueMissing}</span> : null}
                </summary>
                <TemplateVariables
                  key={template.id}
                  copy={f}
                  template={template}
                  specs={specs}
                  sourceTags={sourceTags}
                  showErrors={showErrors}
                  onChange={(params) => setReminder(index, { params })}
                />
              </details>
            ) : null}
          </section>
        );
      })}

      {reminders.length ? (
        <section className="cmp-sub">
          <Switch checked={value.task} onChange={(task) => onChange({ ...value, task })} label={f.followUpTask} />
          {value.task ? (
            <div className="cmp-fields">
              <HoursField label={f.followUpTaskAfter} lang={lang} value={value.taskHours} onChange={(taskHours) => onChange({ ...value, taskHours })} />
            </div>
          ) : null}
        </section>
      ) : null}

      <Note icon={<Clock3 size={16} aria-hidden="true" />}>
        {!reminders.length ? f.followNote.none : value.task ? fillUi(f.followNote.task, { wait: waitText(hoursOf(value.taskHours), lang) }) : f.followNote.stop}
      </Note>
    </div>
  );
}

function HoursField({ label, lang, value, onChange }: { label: string; lang: UiLang; value: string; onChange: (value: string) => void }) {
  const hours = hoursOf(value);
  return (
    <label>
      {label}
      <input type="number" required min={1} max={MAX_HOURS} step={1} value={value} onChange={(e) => onChange(e.target.value)} />
      {hours >= 24 && hours % 24 === 0 ? <small className="cmp-hint">= {waitText(hours, lang)}</small> : null}
    </label>
  );
}
